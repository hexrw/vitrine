// The routes of `vitrine mail` (docs/mail.md, "For sessions"), under /api/mail/agent on the
// terminals bridge, with the checks of `vitrine vault`'s routes (vault-agent-routes.ts): the
// bridge's (a loopback peer, the terminal token), then a command on this machine, never a page,
// not through a proxy; the caller found by its process, else the session id it sends, else a shell
// outside any session. On top: the vault on and the `mailboxes` setting on. A session reads the
// mailboxes in the Global vault and its project's (all or nothing: every folder, every mail,
// whole); a shell, Global's alone. A locked vault answers so and raises the vault's notification.
//
// Each request signs in, reads, logs out and closes under one deadline (src/core/mail/imap.ts):
// no connection outlives its request. Each use is a line of the vault's record (act `mail`: which
// mailbox, which kind of read, how the caller was found; never a folder, a subject, an address or
// a body), one a minute per caller, mailbox and kind. Mail comes back as typed data; the command
// prints every string of it between the reader's untrusted markers. A mail server's failure is
// one plain sentence, never the password.
import type { Context, Hono, Next } from 'hono';
import type { CallOutcome } from '../core/composio/relay.ts';
import type { Db } from '../core/db.ts';
import { findCodeOrLink } from '../core/mail/codes.ts';
import {
  type ImapOptions,
  LIMITS,
  MailError,
  type MailErrorCode,
  type MailReader,
  withMailbox,
} from '../core/mail/imap.ts';
import { getSettings } from '../core/settings.ts';
import { callerVaults, FOUND_BY, vaultCallerOf } from '../core/vault/agent.ts';
import { type FindSession, sessionByProcess } from '../core/vault/caller.ts';
import {
  composioMailbox,
  listEntries,
  listVaults,
  mailboxAccount,
  mailboxesFor,
} from '../core/vault/contents.ts';
import { VaultError } from '../core/vault/errors.ts';
import type { Vault } from '../core/vault/vault.ts';
import type {
  MailAgentBox,
  MailAgentBoxesResponse,
  MailAgentBoxRefusal,
  MailAgentCountsResponse,
  MailAgentFindResponse,
  MailAgentFoldersResponse,
  MailAgentListResponse,
  MailAgentReadResponse,
  VaultEntrySummary,
} from '../shared/types.ts';
import { composioMailReader } from './mail-composio.ts';
import {
  AGENT_LOCKED,
  AGENT_NOT_SET_UP,
  agentCallerOf,
  askToUnlock,
  fromCommand,
  type KnownCaller,
} from './vault-agent-routes.ts';
import { body, STATUS } from './vault-routes.ts';

export const MAIL_PREFIX = '/api/mail';
export const MAIL_AGENT_PREFIX = `${MAIL_PREFIX}/agent`;
export const MAIL_VAULT_OFF =
  'Mailboxes live in the vault, which is off: the owner turns it on in Settings, Vault.';
export const MAIL_OFF =
  'Reading mailboxes is off: the owner turns it on in Settings, Vault (Mailboxes).';
export const NO_MAILBOX =
  'No mailbox is in reach: the owner adds one on the Vault page (Add mailbox), in the Global vault for every session or in this project’s vault for its sessions.';
export const MAIL_COMMAND_ONLY = 'These routes answer vitrine mail on this machine only.';

/** One line of the record a minute per caller, mailbox and kind of read. */
const RECORD_EVERY_MS = 60_000;
/** The folded uses remembered at most; older ones are forgotten first. */
const MAX_FOLDED = 1000;
const DEFAULT_LIMIT = 20;

/** What a request read, as the record names it. */
export type MailKind = 'folders' | 'list' | 'search' | 'read' | 'code' | 'link';

export interface MailAgentOptions {
  /** Finds the session behind a connection; tests hand their own. */
  findSession?: FindSession;
  /** Tells open pages that the Inbox changed. */
  notify?: (sessions?: readonly string[]) => void;
  /** The reader's options: the tests' certificate authority, a shorter deadline. */
  imap?: ImapOptions;
}

/** A refusal with its status, code and sentence; `boxes` for a mailbox to name. */
export class Refusal extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 429 | 500 | 502 | 503 | 504,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;

const wholeIn = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;

/** Every exact match of the password out of a sentence (belt and braces: none is built with it). */
const scrub = (sentence: string, password: string): string =>
  password.length >= 4 ? sentence.split(password).join('•••') : sentence;

/** A reader's failure as one plain sentence about the mailbox, and its status. */
export function mailRefusal(
  error: MailError,
  box: { name: string },
  server: { host: string; port: number },
): Refusal {
  const where = `${server.host}:${server.port}`;
  const name = `“${box.name}”`;
  const unreachable = (status: 502 | 504, sentence: string) =>
    new Refusal(status, 'unreachable', sentence, { reason: error.code });
  const said: Partial<Record<MailErrorCode, () => Refusal>> = {
    auth: () =>
      unreachable(
        502,
        `The mail server of ${name} refused its user name and password: the owner checks them on the Vault page (an app password may have been revoked).`,
      ),
    connect: () => unreachable(502, `The mail server of ${name} at ${where} could not be reached.`),
    tls: () =>
      unreachable(
        502,
        `The secure connection to ${name}’s mail server at ${where} failed: a server without TLS on that port, or a certificate that does not check.`,
      ),
    timeout: () => unreachable(504, `The mail server of ${name} did not answer in time.`),
    closed: () =>
      unreachable(502, `The mail server of ${name} closed the connection before answering.`),
    protocol: () =>
      unreachable(502, `The mail server of ${name} answered something Vitrine cannot read.`),
    'too-big': () =>
      unreachable(502, `The mail server of ${name} answered more than Vitrine reads at once.`),
    refused: () =>
      new Refusal(
        500,
        'refused',
        'Vitrine stopped a command that is not read-only before sending it; nothing was changed.',
      ),
    'no-folder': () => new Refusal(404, 'no-folder', error.message),
    'not-found': () => new Refusal(404, 'not-found', error.message),
    'bad-input': () => new Refusal(400, 'bad-input', error.message),
  };
  return said[error.code]?.() ?? unreachable(502, `The mail of ${name} could not be read.`);
}

/** Composio's outcomes as a refusal's status. */
function composioStatus(outcome: CallOutcome | 'off' | 'no-key'): Refusal['status'] {
  if (outcome === 'capped' || outcome === 'limited') return 429;
  if (outcome === 'down') return 503;
  if (outcome === 'off' || outcome.startsWith('refused-')) return 403;
  if (outcome === 'no-key') return 409;
  return 502;
}

export function mailAgentRoutes(
  app: Hono,
  db: Db,
  vault: Vault,
  options: MailAgentOptions = {},
): void {
  const findSession = options.findSession ?? sessionByProcess;
  const recordedAt = new Map<string, number>();

  const guard = async (c: Context, next: Next) => {
    const settings = getSettings(db);
    if (settings.vault !== true) {
      vault.lock('off');
      return c.json({ error: MAIL_VAULT_OFF, code: 'off' }, 403);
    }
    if (settings.mailboxes !== true) return c.json({ error: MAIL_OFF, code: 'mail-off' }, 403);
    if (!fromCommand(c)) return c.json({ error: MAIL_COMMAND_ONLY, code: 'refused' }, 403);
    await next();
  };
  app.use(MAIL_AGENT_PREFIX, guard);
  app.use(`${MAIL_AGENT_PREFIX}/*`, guard);

  /** True once a minute per key: whether this use gets its own line in the record. */
  function due(key: string): boolean {
    const now = vault.now();
    if (now - (recordedAt.get(key) ?? Number.NEGATIVE_INFINITY) < RECORD_EVERY_MS) return false;
    recordedAt.delete(key);
    recordedAt.set(key, now);
    if (recordedAt.size > MAX_FOLDED) {
      const oldest = recordedAt.keys().next().value;
      if (oldest !== undefined) recordedAt.delete(oldest);
    }
    return true;
  }

  /** Answers what `act` gives; refusals as the vault's commands get them, plus the mail's own. */
  async function answer(
    c: Context,
    act: (caller: KnownCaller) => object | Promise<object>,
  ): Promise<Response> {
    const caller = await agentCallerOf(db, findSession, c);
    try {
      return c.json(await act(caller));
    } catch (error) {
      if (error instanceof Refusal) {
        return c.json({ error: error.message, code: error.code, ...error.extra }, error.status);
      }
      if (error instanceof VaultError) {
        if (error.code === 'locked' || error.code === 'changed') {
          askToUnlock(db, vault, caller, options.notify);
          return c.json({ error: AGENT_LOCKED, code: 'locked' }, 423);
        }
        if (error.code === 'not-set-up') {
          return c.json({ error: AGENT_NOT_SET_UP, code: 'not-set-up' }, 409);
        }
        return c.json({ error: error.message, code: error.code }, STATUS[error.code]);
      }
      throw error;
    }
  }

  /** The mailbox entries in the caller's reach, and the boxes they show as. */
  function reach(caller: KnownCaller): { entry: VaultEntrySummary; box: MailAgentBox }[] {
    const vaultName = new Map(callerVaults(vault, caller).map((v) => [v.id, v.name]));
    const entries = mailboxesFor(vault, caller.sessionId ? caller.projectId : null);
    return entries.map((entry) => ({
      entry,
      box: {
        id: entry.id,
        name: entry.name,
        address: entry.mailbox?.address ?? '',
        vault: vaultName.get(entry.vaultId) ?? '',
        transport: entry.mailbox?.transport === 'composio' ? 'composio' : 'imap',
      },
    }));
  }

  /** The mailbox a request names, by name, address or id; with one in reach, that one. */
  function pick(
    caller: KnownCaller,
    ref: unknown,
  ): { entry: VaultEntrySummary; box: MailAgentBox } {
    const all = reach(caller);
    if (all.length === 0) throw new Refusal(404, 'no-mailbox', NO_MAILBOX);
    const boxes = all.map((m) => m.box);
    const refusal = (status: 400 | 404 | 409, sentence: string, listed: MailAgentBox[]) =>
      new Refusal(status, 'box', sentence, {
        boxes: listed,
      } satisfies Partial<MailAgentBoxRefusal>);
    const named = text(ref, 320);
    if (named === null) {
      const [only] = all;
      if (all.length === 1 && only) return only;
      throw refusal(400, 'Several mailboxes are in reach: name one with --box.', boxes);
    }
    const lower = named.toLowerCase();
    const hits = all.filter(
      (m) =>
        m.entry.id === named ||
        m.box.name.toLowerCase() === lower ||
        m.box.address.toLowerCase() === lower,
    );
    const [hit] = hits;
    if (hits.length === 1 && hit) return hit;
    if (hits.length > 1) {
      throw refusal(
        409,
        'That name fits several mailboxes: name one by its address or id.',
        hits.map((m) => m.box),
      );
    }
    throw refusal(404, `No mailbox in reach is named “${named.slice(0, 100)}”.`, boxes);
  }

  /**
   * Signs in to the mailbox the request names, records the use (once a minute per caller, mailbox
   * and kind), runs `work` with the reader and closes: one connection under one deadline.
   */
  function withBox<T extends object>(
    c: Context,
    kindOf: MailKind | ((b: Record<string, unknown>) => MailKind),
    work: (reader: MailReader, b: Record<string, unknown>, box: MailAgentBox) => Promise<T>,
  ): Promise<Response> {
    return answer(c, async (caller) => {
      const b = await body(c);
      const kind = typeof kindOf === 'function' ? kindOf(b) : kindOf;
      const { entry, box } = pick(caller, b.box);
      const who = caller.sessionId ?? 'shell';
      if (entry.mailbox?.transport === 'composio') {
        const through = composioMailbox(
          vault,
          entry.id,
          vaultCallerOf(caller),
          `${kind}; through Composio; ${FOUND_BY[caller.foundBy]}`,
          due(`${who}\u0000${entry.id}\u0000${kind}`),
        );
        const reader = composioMailReader(db, caller, through, (outcome, error) => {
          throw new Refusal(composioStatus(outcome), outcome, error);
        });
        try {
          return await work(reader, b, box);
        } catch (error) {
          if (!(error instanceof MailError)) throw error;
          throw mailRefusal(error, box, { host: 'Composio', port: 443 });
        }
      }
      const account = mailboxAccount(
        vault,
        entry.id,
        vaultCallerOf(caller),
        `${kind}; ${FOUND_BY[caller.foundBy]}`,
        due(`${who}\u0000${entry.id}\u0000${kind}`),
      );
      try {
        return await withMailbox(account, (reader) => work(reader, b, box), {
          deadlineMs: LIMITS.deadlineMs,
          ...options.imap,
        });
      } catch (error) {
        if (!(error instanceof MailError)) throw error;
        const refusal = mailRefusal(error, box, account);
        throw new Refusal(
          refusal.status,
          refusal.code,
          scrub(refusal.message, account.password),
          refusal.extra,
        );
      }
    });
  }

  const folderOf = (b: Record<string, unknown>): string => text(b.folder, 1000) ?? 'INBOX';
  const sinceOf = (b: Record<string, unknown>): number | null =>
    typeof b.since === 'number' && Number.isFinite(b.since) && b.since >= 0 ? b.since : null;
  const limitOf = (b: Record<string, unknown>): number =>
    wholeIn(b.limit, 1, LIMITS.listLimit) ?? DEFAULT_LIMIT;

  // ---------------------------------------------------------------------- the mailboxes
  app.get(MAIL_AGENT_PREFIX, (c) =>
    answer(c, (caller) => {
      const boxes = reach(caller).map((m) => m.box);
      if (due(`${caller.sessionId ?? 'shell'}\u0000boxes`)) {
        vault.record(vaultCallerOf(caller), {
          act: 'listed',
          detail: `mailboxes; ${FOUND_BY[caller.foundBy]}`,
        });
      }
      return {
        caller: {
          sessionId: caller.sessionId,
          projectId: caller.projectId,
          foundBy: caller.foundBy,
        },
        boxes,
        hint: boxes.length === 0 ? NO_MAILBOX : null,
      } satisfies MailAgentBoxesResponse;
    }),
  );

  // ---------------------------------------------------------------- counts, for the doctor
  // How many mailboxes the vault holds, in Global and in projects' vaults: counts only, never a
  // name or an address, so `vitrine doctor` can say it from any shell. Nothing is recorded.
  app.get(`${MAIL_AGENT_PREFIX}/counts`, (c) =>
    answer(c, () => {
      const vaults = listVaults(vault);
      const global = new Set(vaults.filter((v) => v.global).map((v) => v.id));
      const boxes = listEntries(vault, { vaultIds: vaults.map((v) => v.id) }).filter(
        (e) => e.kind === 'mailbox',
      );
      const inGlobal = boxes.filter((e) => global.has(e.vaultId)).length;
      return {
        global: inGlobal,
        scoped: boxes.length - inGlobal,
      } satisfies MailAgentCountsResponse;
    }),
  );

  // ------------------------------------------------------------------------- folders
  app.post(`${MAIL_AGENT_PREFIX}/folders`, (c) =>
    withBox(c, 'folders', async (reader, _b, box) => {
      const folders = await reader.folders();
      return { box, folders } satisfies MailAgentFoldersResponse;
    }),
  );

  // ---------------------------------------------------------------------------- list
  app.post(`${MAIL_AGENT_PREFIX}/list`, (c) =>
    withBox(c, 'list', async (reader, b, box) => {
      const folder = folderOf(b);
      const mails = await reader.list({ folder, since: sinceOf(b), limit: limitOf(b) });
      return { box, folder, mails } satisfies MailAgentListResponse;
    }),
  );

  // -------------------------------------------------------------------------- search
  app.post(`${MAIL_AGENT_PREFIX}/search`, (c) =>
    withBox(
      c,
      (b) => {
        if (text(b.text, 500) === null && text(b.from, 320) === null) {
          throw new Refusal(400, 'bad-input', 'Search for some text, a sender or both.');
        }
        return 'search';
      },
      async (reader, b, box) => {
        const folder = folderOf(b);
        const mails = await reader.search({
          folder,
          text: text(b.text, 500),
          from: text(b.from, 320),
          since: sinceOf(b),
          limit: limitOf(b),
        });
        return { box, folder, mails } satisfies MailAgentListResponse;
      },
    ),
  );

  // ---------------------------------------------------------------------------- read
  // An IMAP uid is 32 bits; a mailbox read through Composio names a mail by 48 bits of its id's
  // hash (core/mail/composio.ts uidOf).
  const uidOf = (b: Record<string, unknown>): number | null => wholeIn(b.uid, 1, 2 ** 48 - 1);
  app.post(`${MAIL_AGENT_PREFIX}/read`, (c) =>
    withBox(
      c,
      (b) => {
        if (uidOf(b) === null) throw new Refusal(400, 'bad-input', 'Name a mail by its uid.');
        return 'read';
      },
      async (reader, b, box) => {
        const mail = await reader.read(uidOf(b) ?? 0, { folder: folderOf(b) });
        return { box, mail } satisfies MailAgentReadResponse;
      },
    ),
  );

  // ------------------------------------------------------------------- a code or a link
  app.post(`${MAIL_AGENT_PREFIX}/find`, (c) =>
    withBox(
      c,
      (b) => {
        if (b.want !== 'code' && b.want !== 'link') {
          throw new Refusal(400, 'bad-input', 'Ask for a code or a link.');
        }
        return b.want === 'link' ? 'link' : 'code';
      },
      async (reader, b, box) => {
        const within = typeof b.withinMinutes === 'number' ? b.withinMinutes : 10;
        const answer = await findCodeOrLink(reader, {
          want: b.want === 'link' ? 'link' : 'code',
          from: text(b.from, 320),
          withinMinutes: Number.isFinite(within) ? Math.round(within) : 10,
        });
        return { box, answer } satisfies MailAgentFindResponse;
      },
    ),
  );
}
