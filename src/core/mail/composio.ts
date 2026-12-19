// A mailbox read through a Composio app (docs/mail.md, "Through Composio"): for providers that
// give no IMAP password (Gmail, Outlook), the vault entry names a connected app's account instead
// of a host and a password, and Vitrine's server reads it with the app's read-only tools alone,
// through the same reader seam as IMAP (MailReader, imap.ts). The tools are the constants below
// and nothing else is ever called: list, search, fetch; nothing that sends, deletes, labels or
// marks read. A mail read whole is its raw bytes where the tool gives them, else rebuilt as a
// plain MIME mail from the tool's fields, then parsed by mime.ts, so the extractor and the
// untrusted markers see one shape whatever the transport.
//
// Not confirmed (each one function below): the tools' argument names (`listArgs`, `searchArgs`,
// `readArgs`), their answers' shapes (`answerOf`, `messagesOf`, `summaryOf`, `rawOf`), and whether
// Gmail's raw format or Outlook's headers carry Authentication-Results and List-Id.
import { createHash, randomBytes } from 'node:crypto';
import {
  LIMITS,
  type ListOptions,
  MailError,
  type MailFolder,
  type MailMessage,
  type MailReader,
  type MailSummary,
  messageOf,
  type SearchOptions,
} from './imap.ts';
import {
  decodeCharset,
  decodeWords,
  header,
  type MailAddress,
  type MimeMail,
  parseAddresses,
  parseDate,
  parseMail,
  parseParams,
} from './mime.ts';

/** The apps a mailbox may be read through: mail providers that give no IMAP password. */
export const COMPOSIO_MAIL_TOOLKITS = ['gmail', 'outlook'] as const;
export type ComposioMailToolkit = (typeof COMPOSIO_MAIL_TOOLKITS)[number];
export const isMailToolkit = (s: unknown): s is ComposioMailToolkit =>
  typeof s === 'string' && (COMPOSIO_MAIL_TOOLKITS as readonly string[]).includes(s);

/** The only tools a mailbox through Composio calls, each one reading. */
export const MAIL_READ_TOOLS = {
  gmail: {
    list: 'GMAIL_FETCH_EMAILS',
    search: 'GMAIL_FETCH_EMAILS',
    read: 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
  },
  outlook: {
    list: 'OUTLOOK_LIST_MESSAGES',
    search: 'OUTLOOK_SEARCH_MESSAGES',
    read: 'OUTLOOK_GET_MESSAGE',
  },
} as const satisfies Record<ComposioMailToolkit, { list: string; search: string; read: string }>;

/** Every name above: relay.ts refuses any other before a request. */
export const MAIL_TOOL_NAMES: ReadonlySet<string> = new Set(
  Object.values(MAIL_READ_TOOLS).flatMap((t) => Object.values(t)),
);

/** The one folder a mailbox through Composio has here. */
export const COMPOSIO_FOLDER = 'INBOX';

/** One tool call: the tool's answer as text; failures thrown by the caller's wrapper. */
export type MailToolCall = (tool: string, args: Record<string, unknown>) => Promise<string>;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

// --------------------------------------------------------------------------------- uids

/** Each account's uids and the provider's ids they stand for, filled by every list. */
const ids = new Map<string, Map<number, string>>();
const IDS_KEPT = 5000;

/** A provider's message id as a uid: 48 bits of its hash, the same in every process. */
export function uidOf(id: string): number {
  const n = Number.parseInt(createHash('sha256').update(id).digest('hex').slice(0, 12), 16);
  return n === 0 ? 1 : n;
}

function remember(account: string, id: string): number {
  const uid = uidOf(id);
  let kept = ids.get(account);
  if (!kept) {
    kept = new Map();
    ids.set(account, kept);
  }
  kept.delete(uid);
  kept.set(uid, id);
  if (kept.size > IDS_KEPT) {
    const oldest = kept.keys().next().value;
    if (oldest !== undefined) kept.delete(oldest);
  }
  return uid;
}

/** For tests: forget the uids. */
export function forgetMailIds(): void {
  ids.clear();
}

// ------------------------------------------------------------------ arguments (not confirmed)

const gmailQuote = (s: string) => s.replace(/["\\()]/g, ' ').trim();

/** The list call's arguments: INBOX, newest first, from `since` on. */
export function listArgs(toolkit: ComposioMailToolkit, o: ListOptions, limit: number): Obj {
  if (toolkit === 'gmail') return gmailArgs(o.since ?? null, null, null, limit);
  return {
    user_id: 'me',
    folder: 'inbox',
    top: limit,
    orderby: ['receivedDateTime desc'],
    ...(o.since ? { filter: `receivedDateTime ge ${new Date(o.since).toISOString()}` } : {}),
  };
}

/** The search call's arguments: text anywhere and the sender, as the provider searches. */
export function searchArgs(toolkit: ComposioMailToolkit, o: SearchOptions, limit: number): Obj {
  if (toolkit === 'gmail') return gmailArgs(o.since ?? null, o.from ?? null, o.text ?? null, limit);
  const kql = [
    o.from ? `from:${gmailQuote(o.from)}` : null,
    o.text ? `"${gmailQuote(o.text)}"` : null,
    o.since ? `received>=${new Date(o.since).toISOString().slice(0, 10)}` : null,
  ].filter(Boolean);
  return { user_id: 'me', query: kql.join(' AND '), size: limit };
}

function gmailArgs(since: number | null, from: string | null, text: string | null, limit: number) {
  const query = [
    'in:inbox',
    since ? `after:${Math.floor(since / 1000)}` : null,
    from ? `from:(${gmailQuote(from)})` : null,
    text ? `"${gmailQuote(text)}"` : null,
  ].filter(Boolean);
  return {
    user_id: 'me',
    query: query.join(' '),
    max_results: limit,
    include_payload: true,
    verbose: false,
  };
}

/** The read call's arguments: the whole mail, raw where the provider gives it. */
export function readArgs(toolkit: ComposioMailToolkit, id: string): Obj {
  if (toolkit === 'gmail') return { user_id: 'me', message_id: id, format: 'raw' };
  return { user_id: 'me', message_id: id };
}

// -------------------------------------------------------------------- answers (not confirmed)

/** The tool's answer: Composio's JSON, its `data` when it has one; an error as a MailError. */
export function answerOf(text: string, toolkit: string): Obj {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new MailError('protocol', `The ${toolkit} app answered something Vitrine cannot read.`);
  }
  const o = obj(v);
  if (!o)
    throw new MailError('protocol', `The ${toolkit} app answered something Vitrine cannot read.`);
  if (o.successful === false || (o.error && !o.data)) {
    // The app's own words are not repeated: they come from outside.
    throw new MailError('protocol', `The ${toolkit} app answered with an error.`);
  }
  return obj(o.data) ?? o;
}

const LIST_KEYS = ['messages', 'value', 'emails', 'items', 'results'];

/** The mails of a list or search answer, wherever the answer holds them. */
export function messagesOf(data: Obj): Obj[] {
  for (const key of LIST_KEYS) {
    const v = data[key];
    if (Array.isArray(v)) return v.map(obj).filter((m): m is Obj => m !== null);
  }
  const inner = obj(data.response_data) ?? obj(data.data);
  return inner ? messagesOf(inner) : [];
}

/** A message's id, as the provider names it. */
const idOf = (m: Obj): string | null => str(m.messageId) ?? str(m.id) ?? str(m.message_id);

/** Gmail's payload headers, when the answer carries them. */
const payloadHeaders = (m: Obj): { name: string; value: string }[] => {
  const list = obj(m.payload)?.headers;
  if (!Array.isArray(list)) return [];
  return list
    .map(obj)
    .filter((h): h is Obj => h !== null)
    .map((h) => ({ name: String(h.name ?? ''), value: String(h.value ?? '') }));
};

const graphAddress = (v: unknown): MailAddress | null => {
  const e = obj(obj(v)?.emailAddress);
  const address = str(e?.address);
  return address ? { address, name: str(e?.name) } : null;
};

const dateOf = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = str(v);
  if (!s) return null;
  if (/^\d{10,}$/.test(s)) return Number(s);
  const at = Date.parse(s);
  return Number.isNaN(at) ? null : at;
};

/** A list's mail as a summary: never its body. */
export function summaryOf(m: Obj, uid: number): MailSummary {
  const h = payloadHeaders(m);
  const fromHeader = h.find((x) => x.name.toLowerCase() === 'from')?.value ?? str(m.sender) ?? null;
  const subject = str(m.subject) ?? h.find((x) => x.name.toLowerCase() === 'subject')?.value ?? '';
  const labels = Array.isArray(m.labelIds) ? m.labelIds : [];
  const unread = m.isRead === false || labels.includes('UNREAD');
  return {
    uid,
    folder: COMPOSIO_FOLDER,
    date:
      dateOf(m.messageTimestamp) ??
      dateOf(m.internalDate) ??
      dateOf(m.receivedDateTime) ??
      parseDate(h.find((x) => x.name.toLowerCase() === 'date')?.value ?? null),
    from: graphAddress(m.from) ?? parseAddresses(fromHeader)[0] ?? null,
    subject: decodeWords(subject),
    size: typeof m.sizeEstimate === 'number' ? m.sizeEstimate : 0,
    flags: unread ? [] : ['\\Seen'],
  };
}

// ---------------------------------------------------------------------- a mail rebuilt

const ASCII = /^[\x20-\x7e]*$/;
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const word = (s: string) => `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;

/** A header's value as MIME carries it: non-ASCII as encoded words, an address kept readable. */
function encodeHeader(value: string): string {
  const v = oneLine(value);
  if (ASCII.test(v)) return v;
  const m = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(v);
  return m ? `${word((m[1] ?? '').replace(/^"|"$/g, ''))} <${m[2]}>` : word(v);
}

const LEFT_OUT = new Set(['content-type', 'content-transfer-encoding', 'mime-version']);

/** A plain MIME mail from headers and its text and HTML, each part UTF-8 in base64. */
export function buildMime(
  headers: readonly { name: string; value: string }[],
  parts: readonly { type: 'text/plain' | 'text/html'; content: string }[],
): Buffer {
  const head = headers
    .filter((h) => h.name && /^[!-9;-~]+$/.test(h.name) && !LEFT_OUT.has(h.name.toLowerCase()))
    .map((h) => `${h.name}: ${encodeHeader(h.value)}`);
  head.push('MIME-Version: 1.0');
  const body = (p: { type: string; content: string }) => [
    `Content-Type: ${p.type}; charset=utf-8`,
    'Content-Transfer-Encoding: base64',
    '',
    ...(Buffer.from(p.content, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g) ?? []),
  ];
  const [only] = parts;
  if (parts.length <= 1) {
    return Buffer.from(
      [...head, ...body(only ?? { type: 'text/plain', content: '' })].join('\r\n'),
    );
  }
  const boundary = `vitrine-${randomBytes(8).toString('hex')}`;
  const lines = [...head, `Content-Type: multipart/alternative; boundary="${boundary}"`, ''];
  for (const p of parts) lines.push(`--${boundary}`, ...body(p));
  lines.push(`--${boundary}--`, '');
  return Buffer.from(lines.join('\r\n'));
}

/** Gmail's payload tree: its first text and HTML bodies, decoded by their charsets. */
function payloadParts(
  payload: Obj | null,
): { type: 'text/plain' | 'text/html'; content: string }[] {
  const found = new Map<'text/plain' | 'text/html', string>();
  const walk = (p: Obj | null, depth: number) => {
    if (!p || depth > 12) return;
    const type = String(p.mimeType ?? '').toLowerCase();
    const data = str(obj(p.body)?.data);
    if ((type === 'text/plain' || type === 'text/html') && data && !found.has(type)) {
      const ct = payloadHeaders({ payload: p }).find(
        (h) => h.name.toLowerCase() === 'content-type',
      );
      const charset = ct ? (parseParams(ct.value).params.get('charset') ?? null) : null;
      found.set(type, decodeCharset(Buffer.from(data, 'base64url'), charset));
    }
    if (Array.isArray(p.parts)) for (const child of p.parts) walk(obj(child), depth + 1);
  };
  walk(payload, 0);
  return [...found].map(([type, content]) => ({ type, content }));
}

/** The raw bytes of a read answer: given raw, else rebuilt from the fields the tool answered. */
export function rawOf(data: Obj): Buffer {
  const message = obj(data.message) ?? data;
  const raw = str(message.raw) ?? str(data.raw);
  if (raw) return Buffer.from(raw, raw.includes('-') || raw.includes('_') ? 'base64url' : 'base64');
  const gmail = payloadHeaders(message);
  if (gmail.length > 0) {
    const parts = payloadParts(obj(message.payload));
    const text = str(message.messageText);
    return buildMime(
      gmail,
      parts.length > 0 ? parts : [{ type: 'text/plain', content: text ?? '' }],
    );
  }
  // Outlook's message (Microsoft Graph's fields), else Composio's flattened Gmail mail.
  const graphHeaders = Array.isArray(message.internetMessageHeaders)
    ? message.internetMessageHeaders
        .map(obj)
        .filter((h): h is Obj => h !== null)
        .map((h) => ({ name: String(h.name ?? ''), value: String(h.value ?? '') }))
    : [];
  const who = (a: MailAddress | null) =>
    a ? (a.name ? `${a.name} <${a.address}>` : a.address) : null;
  const recipients = Array.isArray(message.toRecipients)
    ? message.toRecipients.map(graphAddress).map(who).filter(Boolean).join(', ')
    : (str(message.to) ?? '');
  const date = dateOf(message.receivedDateTime) ?? dateOf(message.messageTimestamp);
  const own = [
    { name: 'From', value: who(graphAddress(message.from)) ?? str(message.sender) ?? '' },
    { name: 'To', value: recipients },
    { name: 'Subject', value: str(message.subject) ?? '' },
    { name: 'Date', value: date === null ? '' : new Date(date).toUTCString() },
    { name: 'Message-ID', value: str(message.internetMessageId) ?? '' },
  ].filter((h) => h.value !== '');
  const has = new Set(graphHeaders.map((h) => h.name.toLowerCase()));
  const headers = [...graphHeaders, ...own.filter((h) => !has.has(h.name.toLowerCase()))];
  const b = obj(message.body);
  const content = str(b?.content) ?? str(message.messageText) ?? str(message.bodyPreview) ?? '';
  const html = String(b?.contentType ?? '').toLowerCase() === 'html';
  return buildMime(headers, [{ type: html ? 'text/html' : 'text/plain', content }]);
}

// ---------------------------------------------------------------------------- the reader

const newestFirst = (a: MailSummary, b: MailSummary) =>
  (b.date ?? 0) - (a.date ?? 0) || b.uid - a.uid;

const clamp = (limit: number | undefined) =>
  Math.max(1, Math.min(limit ?? LIMITS.listLimit, LIMITS.listLimit));

function onlyInbox(folder: string | undefined): void {
  if (folder !== undefined && folder.toUpperCase() !== COMPOSIO_FOLDER) {
    throw new MailError(
      'no-folder',
      'A mailbox read through Composio has one folder here, INBOX: name no other.',
    );
  }
}

/**
 * The read-only reader of a mailbox through Composio: `call` reaches the app (relay.ts,
 * mailToolCall), `account` keys the uids this process remembers for it.
 */
export function composioReader(
  call: MailToolCall,
  toolkit: ComposioMailToolkit,
  account: string,
): MailReader {
  const tools = MAIL_READ_TOOLS[toolkit];
  const summaries = async (tool: string, args: Obj, since: number | null, limit: number) => {
    const data = answerOf(await call(tool, args), toolkit);
    const out: MailSummary[] = [];
    for (const m of messagesOf(data)) {
      const id = idOf(m);
      if (!id) continue;
      const s = summaryOf(m, remember(account, id));
      if (since !== null && s.date !== null && s.date < since) continue;
      out.push(s);
    }
    return out.sort(newestFirst).slice(0, limit);
  };
  const reader: MailReader = {
    async folders(): Promise<MailFolder[]> {
      return [
        {
          name: COMPOSIO_FOLDER,
          delimiter: null,
          flags: [],
          specialUse: 'inbox',
          selectable: true,
        },
      ];
    },
    async list(options: ListOptions = {}) {
      onlyInbox(options.folder);
      const limit = clamp(options.limit);
      return summaries(tools.list, listArgs(toolkit, options, limit), options.since ?? null, limit);
    },
    async search(options: SearchOptions) {
      onlyInbox(options.folder);
      const limit = clamp(options.limit);
      return summaries(
        tools.search,
        searchArgs(toolkit, options, limit),
        options.since ?? null,
        limit,
      );
    },
    async parsed(uid: number, options: { folder?: string; maxBytes?: number } = {}) {
      onlyInbox(options.folder);
      let id = ids.get(account)?.get(uid);
      if (!id) {
        // Listed by another process (a restart since): the newest mails name it again.
        await reader.list({ limit: LIMITS.listLimit });
        id = ids.get(account)?.get(uid);
      }
      if (!id) return null;
      const data = answerOf(await call(tools.read, readArgs(toolkit, id)), toolkit);
      const whole = rawOf(data);
      const max = Math.min(options.maxBytes ?? LIMITS.fetchBytes, LIMITS.fetchBytes);
      const cut = whole.length > max;
      const mime: MimeMail = parseMail(cut ? whole.subarray(0, max) : whole, cut);
      const h = mime.headers;
      const summary: MailSummary = {
        ...summaryOf(obj(data.message) ?? data, uid),
        size: whole.length,
      };
      if (!summary.from) summary.from = parseAddresses(header(h, 'from'))[0] ?? null;
      if (!summary.subject) summary.subject = decodeWords(header(h, 'subject') ?? '');
      if (summary.date === null) summary.date = parseDate(header(h, 'date'));
      return { summary, mime, cut };
    },
    async read(uid: number, options: { folder?: string } = {}): Promise<MailMessage> {
      const got = await reader.parsed(uid, options);
      if (!got) throw new MailError('not-found', `No mail ${uid} in INBOX: list the mails again.`);
      return messageOf(got);
    },
  };
  return reader;
}
