// A mailbox read through a Composio app (docs/mail.md, "Through Composio"; src/core/mail/composio.ts,
// src/server/mail-composio.ts, relay.ts mailToolCall): `vitrine mail`'s routes in this process
// against tests/composio-stub.ts answering with the invented mails of tests/mail-fixtures.ts, never
// the real service. List, search, read, code and link work; only the read tools ever reach the
// stub; the mail is typed data the command fences in the untrusted markers; every call is recorded
// with its sizes alone and counted against the caps; the vault's project rule is the only rule
// (the app's own scope is not asked); a session of a project whose vault it is not gets nothing.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { COMPOSIO_API_VARIABLE } from '../src/core/composio/client.ts';
import { forgetRelay } from '../src/core/composio/relay.ts';
import { type StoredComposioLogin, saveComposioLogin } from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import { forgetMailIds, MAIL_TOOL_NAMES } from '../src/core/mail/composio.ts';
import type { MailIn } from '../src/core/mail/extract.ts';
import { asUntrustedText, type MailMessage, type MailSummary } from '../src/core/mail/imap.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { createEntry, createVault, mailboxOf } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { mailAgentRoutes } from '../src/server/mail-agent-routes.ts';
import { SESSION_HEADER } from '../src/server/vault-agent-routes.ts';
import { type FakeComposio, startFakeComposio } from './composio-stub.ts';
import { FIXTURES } from './mail-fixtures.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-mail-composio-'));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.VITRINE_TOKEN_HELPERS = 'off';

const KEY = 'ak_MARKERmailKey0123456789abcdef';
const USER = 'vitrine_00000000f00d';
const MASTER = 'correct horse battery staple';
const ACCOUNT = 'ca_gmail1';
const LOGIN: StoredComposioLogin = {
  region: 'us',
  key: KEY,
  userId: USER,
  account: 'project Agents in Example Org',
  problem: null,
  checkedAt: 1,
  connectedAt: 1,
};

const codeFixture = FIXTURES.find((f) => f.name === 'plain text, known format');
const linkFixture = FIXTURES.find((f) => f.expect.link?.kind === 'one' && !f.options);
if (!codeFixture || !linkFixture) throw new Error('mail-fixtures changed: pick other mails');
const CODE = '482913';

let composio: FakeComposio;
const db = open();
const vault = new Vault({
  dir: join(HOME, 'data', 'vault'),
  cost: { N: 2 ** 14, r: 8, p: 1 },
  tickMs: 0,
  record: (use) => recordUse(db, use),
});
const app = new Hono();
mailAgentRoutes(app, db, vault, { findSession: async () => null });
const answers: string[] = [];

/** The mails the fake's Gmail holds now, newest first. */
let served: { id: string; mail: MailIn; at: number }[] = [];

/** A fixture as the raw mail Gmail's raw format would give. */
function rawMail(m: MailIn, at: number): string {
  const boundary = 'b-test-1';
  const domain = m.from.address.split('@')[1] ?? 'example.com';
  const head = [
    `From: ${m.from.name ? `${m.from.name} ` : ''}<${m.from.address}>`,
    'To: agents.example@gmail.com',
    `Subject: ${m.subject}`,
    `Date: ${new Date(at).toUTCString()}`,
    `Message-ID: <${at}@${domain}>`,
    ...(m.dkim === 'absent'
      ? []
      : [
          `Authentication-Results: mx.example.net; dkim=${m.dkim === 'pass' ? 'pass' : 'fail'} header.d=${domain}`,
        ]),
    ...(m.headers.listId ? [`List-Id: ${m.headers.listId}`] : []),
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const parts: string[] = [];
  if (m.text !== undefined) {
    parts.push(`--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${m.text}`);
  }
  if (m.html !== undefined) {
    parts.push(`--${boundary}\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${m.html}`);
  }
  return `${head.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--\r\n`;
}

/** The fake's Gmail tools, answering as Composio's are assumed to (src/core/mail/composio.ts). */
function gmailAnswer(name: string, args: unknown): string | null {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name === 'GMAIL_FETCH_EMAILS') {
    return JSON.stringify({
      successful: true,
      error: null,
      data: {
        messages: served.map((s) => ({
          messageId: s.id,
          threadId: s.id,
          messageTimestamp: new Date(s.at).toISOString(),
          sender: s.mail.from.name
            ? `${s.mail.from.name} <${s.mail.from.address}>`
            : s.mail.from.address,
          subject: s.mail.subject,
          labelIds: ['INBOX', 'UNREAD'],
        })),
      },
    });
  }
  if (name === 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID') {
    const s = served.find((x) => x.id === a.message_id);
    return JSON.stringify(
      s
        ? {
            successful: true,
            error: null,
            data: { raw: Buffer.from(rawMail(s.mail, s.at)).toString('base64url') },
          }
        : { successful: false, error: 'Requested entity was not found.', data: null },
    );
  }
  return null;
}

async function mail(path: string, session: string, data?: unknown) {
  const res = await app.request(
    `/api/mail/agent${path}`,
    {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', [SESSION_HEADER]: session },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    },
    { requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 40000 }) },
  );
  const text = await res.text();
  answers.push(text);
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown> };
}

function hosted(sessionId: string, projectId: string) {
  db.insert(t.projects)
    .values({ id: projectId, name: projectId, createdAt: 1, updatedAt: 1 })
    .onConflictDoNothing()
    .run();
  db.insert(t.sessions).values({ id: sessionId, projectId }).run();
  db.insert(t.hostedSessions)
    .values({
      id: `h-${sessionId}`,
      cwd: '/work/shop',
      title: sessionId,
      state: 'running',
      origin: 'new',
      claudeSessionId: sessionId,
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
}

const toolNames = () => composio.toolCalls.map((c) => c.name);

beforeAll(async () => {
  composio = startFakeComposio({ key: KEY });
  composio.answer = gmailAnswer;
  process.env[COMPOSIO_API_VARIABLE] = composio.url;
  saveComposioLogin(LOGIN);
  hosted('s-shop', 'p-shop');
  hosted('s-blog', 'p-blog');
  // The app is connected for another project only: the vault's rule alone decides the mailbox.
  db.insert(t.composioApps)
    .values({
      id: 'app-gmail',
      userId: USER,
      toolkit: 'gmail',
      name: 'Gmail',
      label: 'agents.example@gmail.com',
      accountId: ACCOUNT,
      state: 'active',
      scope: 'projects',
      projectIds: JSON.stringify(['p-other']),
      mode: 'read',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  await vault.setup(MASTER);
  const shop = createVault(vault, { name: 'Shop', projectId: 'p-shop' });
  createVault(vault, { name: 'Blog', projectId: 'p-blog' });
  createEntry(vault, {
    vaultId: shop.id,
    name: 'Shop gmail',
    kind: 'mailbox',
    mailbox: {
      address: 'agents.example@gmail.com',
      transport: 'composio',
      composio: { toolkit: 'gmail', accountId: ACCOUNT },
    },
  });
});

afterAll(() => {
  composio.stop();
  delete process.env[COMPOSIO_API_VARIABLE];
  // Only the read tools ever reached the fake, and the key reached no answer.
  for (const name of toolNames()) expect(MAIL_TOOL_NAMES.has(name)).toBe(true);
  for (const text of answers) expect(text).not.toContain(KEY);
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

beforeEach(() => {
  forgetRelay();
  forgetMailIds();
  setSettings(db, {
    vault: true,
    mailboxes: true,
    composio: true,
    composioCallsPerHour: 120,
    composioCallsPerDay: 2000,
  });
  db.delete(t.composioCalls).run();
  const now = Date.now();
  served = [
    { id: '18c0000000000002', mail: codeFixture.mail, at: now - 60_000 },
    { id: '18c0000000000001', mail: linkFixture.mail, at: now - 120_000 },
  ];
});

describe('reading', () => {
  test('the box shows as read through Composio, with one folder', async () => {
    const boxes = await mail('', 's-shop');
    expect(boxes.status).toBe(200);
    const [box] = boxes.json.boxes as { name: string; transport?: string }[];
    expect(box).toMatchObject({ name: 'Shop gmail', transport: 'composio' });
    const folders = await mail('/folders', 's-shop', {});
    expect((folders.json.folders as { name: string }[]).map((f) => f.name)).toEqual(['INBOX']);
    const other = await mail('/list', 's-shop', { folder: 'Archive' });
    expect(other.status).toBe(404);
  });

  test('list, then read one: typed data the command fences', async () => {
    const list = await mail('/list', 's-shop', {});
    expect(list.status).toBe(200);
    const mails = list.json.mails as MailSummary[];
    expect(mails.map((m) => m.subject)).toEqual([
      codeFixture.mail.subject,
      linkFixture.mail.subject,
    ]);
    const read = await mail('/read', 's-shop', { uid: mails[0]?.uid });
    expect(read.status).toBe(200);
    const one = read.json.mail as MailMessage;
    expect(one.text).toContain(CODE);
    const fenced = asUntrustedText(one);
    expect(fenced.startsWith('<<<E-MAIL ')).toBe(true);
    expect(fenced).toContain(CODE);
  });

  test('a uid from before a restart is found again by listing', async () => {
    const list = await mail('/list', 's-shop', {});
    const uid = (list.json.mails as MailSummary[])[0]?.uid;
    forgetMailIds();
    const read = await mail('/read', 's-shop', { uid });
    expect(read.status).toBe(200);
  });

  test('search sends the sender and the text as the provider searches', async () => {
    const found = await mail('/search', 's-shop', { from: 'example.com', text: 'sign-in' });
    expect(found.status).toBe(200);
    const last = composio.toolCalls.at(-1);
    expect(last?.name).toBe('GMAIL_FETCH_EMAILS');
    const query = String(((last?.arguments ?? {}) as Record<string, unknown>).query);
    expect(query).toContain('in:inbox');
    expect(query).toContain('from:(example.com)');
    expect(query).toContain('"sign-in"');
  });

  test('code and link, through the same extractor', async () => {
    served = served.slice(0, 1);
    const code = await mail('/find', 's-shop', { want: 'code', withinMinutes: 10 });
    expect(code.status).toBe(200);
    expect(code.json.answer).toMatchObject({ found: 'one', value: CODE });
    const link = linkFixture.expect.link;
    served = [{ id: '18c0000000000003', mail: linkFixture.mail, at: Date.now() - 30_000 }];
    const found = await mail('/find', 's-shop', { want: 'link', withinMinutes: 10 });
    expect(found.status).toBe(200);
    expect(found.json.answer).toMatchObject({
      found: 'one',
      value: link?.kind === 'one' ? link.value : '',
    });
  });
});

describe('the record and the caps', () => {
  test('every call is a row with its sizes, never the mail', async () => {
    await mail('/list', 's-shop', {});
    const rows = db.select().from(t.composioCalls).all();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(MAIL_TOOL_NAMES.has(r.tool)).toBe(true);
      expect(r.scope).toBe(`mail:${ACCOUNT}`);
      expect(r.outcome).toBe('ok');
      expect(typeof r.resultBytes).toBe('number');
    }
    expect(JSON.stringify(rows)).not.toContain(codeFixture.mail.subject);
  });

  test('past the hour cap: refused before a request', async () => {
    setSettings(db, { composioCallsPerHour: 1 });
    expect((await mail('/list', 's-shop', {})).status).toBe(200);
    const before = composio.toolCalls.length;
    const capped = await mail('/list', 's-shop', {});
    expect(capped.status).toBe(429);
    expect(capped.json.code).toBe('capped');
    expect(composio.toolCalls.length).toBe(before);
  });

  test('composio off: refused, nothing asked', async () => {
    setSettings(db, { composio: false });
    const before = composio.requests.length;
    const off = await mail('/list', 's-shop', {});
    expect(off.status).toBe(403);
    expect(off.json.code).toBe('off');
    expect(composio.requests.length).toBe(before);
  });
});

describe('who may read it', () => {
  test('the vault decides: another project’s session gets no mailbox, and nothing is asked', async () => {
    const before = composio.toolCalls.length;
    const boxes = await mail('', 's-blog');
    expect(boxes.json.boxes).toEqual([]);
    const list = await mail('/list', 's-blog', {});
    expect(list.status).toBe(404);
    expect(list.json.code).toBe('no-mailbox');
    expect(composio.toolCalls.length).toBe(before);
  });
});

describe('the entry', () => {
  test('through Composio: an app and an account, no server', () => {
    const box = mailboxOf(
      {
        address: 'agents.example@gmail.com',
        transport: 'composio',
        composio: { toolkit: 'gmail', accountId: ACCOUNT },
      },
      null,
    );
    expect(box).toEqual({
      address: 'agents.example@gmail.com',
      host: '',
      port: 0,
      security: 'tls',
      transport: 'composio',
      composio: { toolkit: 'gmail', accountId: ACCOUNT },
    });
    // A change of address keeps the app.
    expect(mailboxOf({ address: 'other.example@gmail.com' }, box).composio?.accountId).toBe(
      ACCOUNT,
    );
  });

  test('refused: another app, no account, a server given', () => {
    const base = { address: 'agents.example@gmail.com', transport: 'composio' };
    expect(() =>
      mailboxOf({ ...base, composio: { toolkit: 'slack', accountId: ACCOUNT } }, null),
    ).toThrow();
    expect(() => mailboxOf(base, null)).toThrow();
    expect(() =>
      mailboxOf(
        { ...base, host: 'imap.gmail.com', composio: { toolkit: 'gmail', accountId: ACCOUNT } },
        null,
      ),
    ).toThrow();
  });

  test('an IMAP entry keeps its old shape, and one through Composio may turn back to IMAP', () => {
    const imap = mailboxOf({ address: 'agents.example@gmail.com' }, null);
    expect(imap).toEqual({
      address: 'agents.example@gmail.com',
      host: 'imap.gmail.com',
      port: 993,
      security: 'tls',
    });
    const through = mailboxOf(
      {
        address: 'agents.example@gmail.com',
        transport: 'composio',
        composio: { toolkit: 'gmail', accountId: ACCOUNT },
      },
      null,
    );
    expect(mailboxOf({ transport: 'imap' }, through)).toEqual(imap);
  });
});
