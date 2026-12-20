// The vault page's routes (docs/vault.md, "Routes"), on the terminals bridge's app so each one gets
// its checks: Origin, a loopback peer or the board access token, the terminal token. On top of
// those every vault route answers only this board's own page on this machine: Sec-Fetch-Site
// same-origin (every browser sends it, a command does not), a loopback peer and no proxy header.
// It is no sandbox: a process of the owner's can forge headers. The agents' commands have their own
// routes under /api/vault/agent, with their own checks (vault-agent-routes.ts); this guard leaves
// them to it.
//
// With the `vault` setting off every route answers 403 before anything reads the file, and an
// unlocked vault locks. No answer but reveal, an export and an opened export file holds a secret
// value; code holds the current code. A restore never goes through this server: `vitrine restore`
// refuses while it answers, and an open vault whose file changes on disk locks (vault.ts).

import { eq } from 'drizzle-orm';
import type { Context, Hono, Next } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Db } from '../core/db.ts';
import { checkMailbox, checkReader } from '../core/mail/check.ts';
import {
  type ImapAccount,
  type ImapOptions,
  MailError,
  type MailErrorCode,
} from '../core/mail/imap.ts';
import { presetFor } from '../core/mail/providers.ts';
import * as t from '../core/schema.ts';
import { getSettings } from '../core/settings.ts';
import {
  type ComposioMailbox,
  composioMailbox,
  createEntries,
  createEntry,
  createVault,
  deleteEntry,
  deleteVault,
  entryCode,
  getEntry,
  listEntries,
  listVaults,
  mailboxAccount,
  mailboxOf,
  revealValue,
  updateEntry,
  updateVault,
} from '../core/vault/contents.ts';
import { VaultError, type VaultErrorCode } from '../core/vault/errors.ts';
import { exportPlain, exportSealed, openExport } from '../core/vault/export.ts';
import { listUses } from '../core/vault/uses.ts';
import { PAGE, type Vault, type VaultProof } from '../core/vault/vault.ts';
import { itemSummary, type Warden, WardenError } from '../core/vault/warden.ts';
import type {
  VaultCodeResponse,
  VaultEntriesResponse,
  VaultEntryResponse,
  VaultExportResponse,
  VaultImportOpenResponse,
  VaultMailboxTestResponse,
  VaultRevealField,
  VaultRevealResponse,
  VaultSaved,
  VaultSetupResponse,
  VaultStatusResponse,
  VaultsResponse,
  VaultUsesResponse,
  VaultwardenAccessResponse,
  VaultwardenResponse,
  VaultwardenTestResponse,
} from '../shared/types.ts';
import { callerOf } from './gate.ts';
import { composioMailReader } from './mail-composio.ts';

export const VAULT_PREFIX = '/api/vault';
export const VAULT_AGENT_PREFIX = `${VAULT_PREFIX}/agent`;
export const VAULT_OFF = 'The vault is off: turn it on in Settings, Vault.';
export const VAULT_PAGE_ONLY = 'The vault opens only from its page in this board, on this Mac.';

export const STATUS: Record<VaultErrorCode, ContentfulStatusCode> = {
  'not-set-up': 409,
  'set-up': 409,
  locked: 423,
  'wrong-password': 401,
  'wrong-recovery-key': 401,
  damaged: 500,
  truncated: 500,
  'unknown-version': 500,
  'not-found': 404,
  'bad-input': 400,
  'in-use': 409,
  changed: 423,
  'too-soon': 429,
};

const REVEAL_FIELDS: readonly VaultRevealField[] = ['password', 'notes', 'totp', 'field'];

/** This board's page, on this machine, not through a proxy. */
function fromOwnPage(c: Context): boolean {
  if (c.req.header('sec-fetch-site') !== 'same-origin') return false;
  // This machine, as the gate decided: no paired device, no board access token.
  return callerOf(c).kind === 'local';
}

/** The largest body a vault route reads: an entry at every field's limit fits well inside. */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;
export const TOO_LARGE = 'The request is larger than the vault takes (4 MiB).';

/**
 * A request's body as text, or null when it is over MAX_BODY_BYTES. A refused body is still read
 * to its end, nothing of it kept: left unread, it stalls the next request on the same connection.
 * A chunked body (no Content-Length) is held only up to the limit.
 */
async function cappedText(req: Request): Promise<string | null> {
  const reader = req.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size <= MAX_BODY_BYTES) chunks.push(value);
      else chunks.length = 0;
    }
  } catch {
    return '';
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString('utf8');
}

/** A request's JSON object; one over MAX_BODY_BYTES is refused before it is parsed. */
export async function body(c: Context): Promise<Record<string, unknown>> {
  const text = await cappedText(c.req.raw);
  if (text === null) throw new VaultError('bad-input', TOO_LARGE);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new VaultError('bad-input', 'Expected a JSON object.');
  }
  return value as Record<string, unknown>;
}

/** A password or a recovery key from a request; the value is never echoed. */
function proofOf(b: Record<string, unknown>): VaultProof {
  if (typeof b.password === 'string') return { password: b.password };
  if (typeof b.recoveryKey === 'string') return { recoveryKey: b.recoveryKey };
  throw new VaultError('bad-input', 'Give the master password or the recovery key.');
}

/** The master password alone (the recovery key is no proof for these). */
function passwordOf(
  b: Record<string, unknown>,
  key = 'password',
  what = 'the master password',
): string {
  const value = b[key];
  if (typeof value !== 'string' || value === '') {
    throw new VaultError('bad-input', `Give ${what}.`);
  }
  return value;
}

function newPasswordOf(b: Record<string, unknown>, key: string): string {
  const value = b[key];
  if (typeof value !== 'string') throw new VaultError('bad-input', 'Give the new master password.');
  return value;
}

/** Answers what `act` gives; a vault refusal answers its words and code, never a value. */
async function run(
  c: Context,
  act: () => object | Promise<object>,
  status: 200 | 201 = 200,
): Promise<Response> {
  try {
    return c.json(await act(), status);
  } catch (error) {
    if (error instanceof VaultError) {
      return c.json({ error: error.message, code: error.code }, STATUS[error.code]);
    }
    const refused = wardenRefusal(error);
    if (refused) return c.json(refused.body, refused.status);
    throw error;
  }
}

/**
 * A Vaultwarden failure as a refusal: 503 when `bw` is missing or too old, 404 an item gone, else
 * 502 (the server or `bw` refused). Its words are scrubbed of every secret (warden.ts).
 */
export function wardenRefusal(error: unknown): {
  status: ContentfulStatusCode;
  body: { error: string; code: 'vaultwarden'; failure: string };
} | null {
  if (!(error instanceof WardenError)) return null;
  const status =
    error.failure === 'missing' || error.failure === 'too-old'
      ? 503
      : error.failure === 'not-found'
        ? 404
        : 502;
  return { status, body: { error: error.message, code: 'vaultwarden', failure: error.failure } };
}

/** The longest user name and password a mailbox's Test takes, as an entry's (contents.ts). */
const MAX_USERNAME = 500;
const MAX_PASSWORD = 10_000;

const bad = (message: string) => new VaultError('bad-input', message);

/** A user name from a Test's body; null when absent or empty. */
function usernameOf(b: Record<string, unknown>): string | null {
  if (b.username === undefined || b.username === null) return null;
  if (typeof b.username !== 'string' || b.username.length > MAX_USERNAME) {
    throw bad(`The user name is text of at most ${MAX_USERNAME} characters.`);
  }
  return b.username.trim() || null;
}

/**
 * The dialog's typed sign-in: the address and its server (the preset's when host and port are
 * absent, as an entry's), the user name (the address by default) and the password. A provider the
 * presets mark not yet is refused before any connection.
 */
function typedAccount(b: Record<string, unknown>): ImapAccount {
  const server = mailboxOf(
    { address: b.address, host: b.host ?? null, port: b.port ?? null },
    null,
  );
  const preset = presetFor(server.address);
  if (preset?.notYet && server.host === preset.host) throw bad(preset.notYet);
  if (typeof b.password !== 'string' || b.password === '' || b.password.length > MAX_PASSWORD) {
    throw bad('Type the mailbox’s password to test it.');
  }
  return {
    host: server.host,
    port: server.port,
    username: usernameOf(b) ?? server.address,
    password: b.password,
  };
}

/** The Test's caller for Composio's record and caps: the owner's page, no session. */
const PAGE_CALLER = { sessionId: null, hostedId: null, projectId: null };

/** What Composio's failures read as in the Test's reasons. */
function testReason(outcome: string): MailErrorCode {
  if (outcome === 'down') return 'connect';
  if (outcome === 'limited' || outcome === 'capped') return 'timeout';
  if (outcome === 'failed' || outcome === 'tool-error') return 'protocol';
  return 'composio';
}

/** A mailbox through Composio's Test: its folder counted, its newest mail's time, as IMAP's. */
function testThroughComposio(db: Db, box: ComposioMailbox): Promise<VaultMailboxTestResponse> {
  return checkReader((work) =>
    work(
      composioMailReader(db, PAGE_CALLER, box, (outcome) => {
        throw new MailError(testReason(outcome), 'Composio did not read the mailbox.');
      }),
    ),
  );
}

export interface VaultRouteOptions {
  /** The mailbox Test's reader options: the tests' certificate authority, a shorter deadline. */
  imap?: ImapOptions;
  /** The Vaultwarden accesses (src/core/vault/warden.ts); their routes refuse without one. */
  warden?: Warden;
}

export function vaultRoutes(
  app: Hono,
  db: Db,
  vault: Vault,
  options: VaultRouteOptions = {},
): void {
  const guard = async (c: Context, next: Next) => {
    const path = c.req.path;
    if (path === VAULT_AGENT_PREFIX || path.startsWith(`${VAULT_AGENT_PREFIX}/`)) return next();
    if (getSettings(db).vault !== true) {
      vault.lock('off');
      return c.json({ error: VAULT_OFF }, 403);
    }
    if (!fromOwnPage(c)) return c.json({ error: VAULT_PAGE_ONLY }, 403);
    await next();
  };
  app.use(VAULT_PREFIX, guard);
  app.use(`${VAULT_PREFIX}/*`, guard);

  const status = (): VaultStatusResponse => ({ status: vault.status() });

  app.get(VAULT_PREFIX, (c) => run(c, status));

  app.post(`${VAULT_PREFIX}/setup`, (c) =>
    run(
      c,
      async () => {
        const b = await body(c);
        const recoveryKey = await vault.setup(newPasswordOf(b, 'password'), PAGE);
        return { status: vault.status(), recoveryKey } satisfies VaultSetupResponse;
      },
      201,
    ),
  );

  app.post(`${VAULT_PREFIX}/unlock`, (c) =>
    run(c, async () => {
      await vault.unlock(proofOf(await body(c)), PAGE);
      return status();
    }),
  );

  app.post(`${VAULT_PREFIX}/lock`, (c) =>
    run(c, () => {
      vault.lock('owner', PAGE);
      return status();
    }),
  );

  app.post(`${VAULT_PREFIX}/password`, (c) =>
    run(c, async () => {
      const b = await body(c);
      await vault.changePassword(proofOf(b), newPasswordOf(b, 'newPassword'), PAGE);
      return status();
    }),
  );

  // A new recovery key: the master password again; the old key stops working.
  app.post(`${VAULT_PREFIX}/recovery`, (c) =>
    run(c, async () => {
      const recoveryKey = await vault.newRecoveryKey(passwordOf(await body(c)), PAGE);
      return { status: vault.status(), recoveryKey } satisfies VaultSetupResponse;
    }),
  );

  // ----------------------------------------------------------------- export and import
  // The master password again. `vitrine`: the vault in its own format under the file's own
  // password; `csv`: every entry with its values, which the page writes. Recorded, never a value.
  app.post(`${VAULT_PREFIX}/export`, (c) =>
    run(c, async () => {
      const b = await body(c);
      const password = passwordOf(b);
      if (b.format === 'vitrine') {
        const out = await exportSealed(
          vault,
          password,
          passwordOf(b, 'filePassword', 'the file’s own password'),
          PAGE,
        );
        return { count: out.count, file: out.file } satisfies VaultExportResponse;
      }
      if (b.format !== 'csv') throw new VaultError('bad-input', 'Export as vitrine or csv.');
      const entries = await exportPlain(vault, password, PAGE);
      return { count: entries.length, entries } satisfies VaultExportResponse;
    }),
  );

  // An exported vault file opened with its password: its entries for the page's preview. Nothing
  // is added here; the page adds what the owner keeps through POST /entries.
  app.post(`${VAULT_PREFIX}/import/open`, (c) =>
    run(c, async () => {
      const b = await body(c);
      if (typeof b.file !== 'string' || b.file === '') {
        throw new VaultError('bad-input', 'Give the exported file’s text.');
      }
      const entries = await openExport(
        vault,
        b.file,
        passwordOf(b, 'password', 'the file’s password'),
        PAGE,
      );
      return { entries } satisfies VaultImportOpenResponse;
    }),
  );

  // ---------------------------------------------------------------------------- vaults
  app.get(`${VAULT_PREFIX}/vaults`, (c) =>
    run(c, () => ({ vaults: listVaults(vault) }) satisfies VaultsResponse),
  );

  app.post(`${VAULT_PREFIX}/vaults`, (c) =>
    run(
      c,
      async () => {
        const b = await body(c);
        vault.use(); // locked or not set up answers before the project is looked up
        const project =
          typeof b.projectId === 'string'
            ? db
                .select({ id: t.projects.id })
                .from(t.projects)
                .where(eq(t.projects.id, b.projectId))
                .get()
            : undefined;
        if (!project) throw new VaultError('not-found', 'No such project.');
        return { vault: createVault(vault, b, PAGE) } satisfies VaultSaved;
      },
      201,
    ),
  );

  app.patch(`${VAULT_PREFIX}/vaults/:id`, (c) =>
    run(c, async () => {
      const b = await body(c);
      return { vault: updateVault(vault, c.req.param('id'), b, PAGE) } satisfies VaultSaved;
    }),
  );

  app.delete(`${VAULT_PREFIX}/vaults/:id`, (c) =>
    run(c, () => {
      deleteVault(vault, c.req.param('id'), PAGE);
      return { ok: true };
    }),
  );

  // --------------------------------------------------------------------------- entries
  app.get(`${VAULT_PREFIX}/entries`, (c) =>
    run(
      c,
      () =>
        ({
          entries: listEntries(vault, { q: c.req.query('q'), vaultId: c.req.query('vault') }),
        }) satisfies VaultEntriesResponse,
    ),
  );

  // One entry, or `{ entries: [...], note: 'import' }`: several in one write, all or none.
  app.post(`${VAULT_PREFIX}/entries`, (c) =>
    run(
      c,
      async () => {
        const b = await body(c);
        if (!('entries' in b))
          return { entry: createEntry(vault, b, PAGE) } satisfies VaultEntryResponse;
        const note = b.note === 'import' ? 'import' : null;
        return {
          entries: createEntries(vault, b.entries, PAGE, note),
        } satisfies VaultEntriesResponse;
      },
      201,
    ),
  );

  app.get(`${VAULT_PREFIX}/entries/:id`, (c) =>
    run(c, () => ({ entry: getEntry(vault, c.req.param('id')) }) satisfies VaultEntryResponse),
  );

  app.patch(`${VAULT_PREFIX}/entries/:id`, (c) =>
    run(c, async () => {
      const b = await body(c);
      return { entry: updateEntry(vault, c.req.param('id'), b, PAGE) } satisfies VaultEntryResponse;
    }),
  );

  app.delete(`${VAULT_PREFIX}/entries/:id`, (c) =>
    run(c, () => {
      deleteEntry(vault, c.req.param('id'), PAGE);
      return { ok: true };
    }),
  );

  app.post(`${VAULT_PREFIX}/entries/:id/reveal`, (c) =>
    run(c, async () => {
      const b = await body(c);
      const field = REVEAL_FIELDS.find((f) => f === b.field);
      if (!field) throw new VaultError('bad-input', 'Reveal takes password, notes, totp or field.');
      const name = typeof b.name === 'string' ? b.name : null;
      if (field === 'field' && name === null) {
        throw new VaultError('bad-input', 'Name the custom field to reveal.');
      }
      const value = revealValue(vault, c.req.param('id'), field, name, PAGE);
      return { field, name, value } satisfies VaultRevealResponse;
    }),
  );

  // `refresh`: the open sheet asking again as a step ends. Recorded, but no use of the vault's, so
  // an open page does not keep it from locking when idle.
  app.post(`${VAULT_PREFIX}/entries/:id/code`, (c) =>
    run(c, async () => {
      const b = await body(c).catch((): Record<string, unknown> => ({}));
      const refresh = b.refresh === true;
      const note = refresh ? 'asked again by the open page' : null;
      return entryCode(vault, c.req.param('id'), PAGE, note, !refresh) satisfies VaultCodeResponse;
    }),
  );

  // ---------------------------------------------------------------------------- mailbox Test
  // The owner's Test (docs/mail.md, "The owner's side"): one connection, signed in, the folders
  // counted, the newest mail's time read, signed out. The answer never holds a mail's sender,
  // subject or text, nor a word of the server's (src/core/mail/check.ts). Allowed with the
  // `mailboxes` setting off: the owner checks a mailbox before letting sessions read it.
  app.post(`${VAULT_PREFIX}/mailbox-test`, (c) =>
    run(c, async () => {
      vault.use();
      const b = await body(c);
      if (b.composio !== undefined && b.composio !== null) {
        // Through Composio: the newest mail listed with the app's read tool; no password.
        const box = mailboxOf(
          { address: b.address, transport: 'composio', composio: b.composio },
          null,
        );
        return (await testThroughComposio(db, {
          address: box.address,
          toolkit: box.composio?.toolkit ?? 'gmail',
          accountId: box.composio?.accountId ?? '',
        })) satisfies VaultMailboxTestResponse;
      }
      const account = typedAccount(b);
      return (await checkMailbox(account, options.imap)) satisfies VaultMailboxTestResponse;
    }),
  );

  app.post(`${VAULT_PREFIX}/entries/:id/test`, (c) =>
    run(c, async () => {
      const b = await body(c).catch((): Record<string, unknown> => ({}));
      const id = c.req.param('id');
      // The request is checked before the stored sign-in is taken, so a bad one records nothing.
      const username = usernameOf(b);
      const entry = getEntry(vault, id);
      if (entry.kind !== 'mailbox' || !entry.mailbox) {
        throw new VaultError('not-found', 'That entry is not a mailbox.');
      }
      if (entry.mailbox.transport === 'composio') {
        const box = composioMailbox(vault, id, PAGE, 'test; through Composio');
        return (await testThroughComposio(db, box)) satisfies VaultMailboxTestResponse;
      }
      const server =
        b.host !== undefined || b.port !== undefined
          ? mailboxOf({ host: b.host ?? undefined, port: b.port ?? undefined }, entry.mailbox)
          : entry.mailbox;
      const stored = mailboxAccount(vault, id, PAGE, 'test');
      const account: ImapAccount = {
        host: server.host,
        port: server.port,
        username: username ?? stored.username,
        password: stored.password,
      };
      return (await checkMailbox(account, options.imap)) satisfies VaultMailboxTestResponse;
    }),
  );

  // ----------------------------------------------------------------------- Vaultwarden
  // The accesses (docs/vault.md, "Vaultwarden"): behind this guard like every route here, and
  // behind the unlock (each act opens the vault's file). No answer holds an API key, a master
  // password or a value: Test and Sync now answer counts, the entries' route names only.
  const WARDEN = `${VAULT_PREFIX}/vaultwarden`;
  const warden = (): Warden => {
    if (!options.warden)
      throw new VaultError('not-found', 'Vaultwarden accesses are not available here.');
    return options.warden;
  };

  app.get(WARDEN, (c) =>
    run(c, async () => {
      const w = warden();
      const accesses = w.listAccesses();
      return { accesses, bw: await w.bwInfo() } satisfies VaultwardenResponse;
    }),
  );

  app.post(WARDEN, (c) =>
    run(
      c,
      async () => {
        const b = await body(c);
        vault.use(); // locked or not set up answers before the project is looked up
        if (b.projectId !== undefined && b.projectId !== null) {
          const project =
            typeof b.projectId === 'string'
              ? db
                  .select({ id: t.projects.id })
                  .from(t.projects)
                  .where(eq(t.projects.id, b.projectId))
                  .get()
              : undefined;
          if (!project) throw new VaultError('not-found', 'No such project.');
        }
        return { access: warden().addAccess(b, PAGE) } satisfies VaultwardenAccessResponse;
      },
      201,
    ),
  );

  /** Test or Sync now: counts, or the failure in plain words; never a value. */
  const check = (c: Context, what: 'test' | 'sync') =>
    run(c, async () => {
      const w = warden();
      const id = c.req.param('id') ?? '';
      const view = () => {
        const access = w.listAccesses().find((a) => a.id === id);
        if (!access) throw new VaultError('not-found', 'No such Vaultwarden access.');
        return access;
      };
      view();
      try {
        const counts = await w.check(id, PAGE, what);
        return {
          ok: true,
          items: counts.items,
          withCode: counts.withCode,
          failure: null,
          message: null,
          access: view(),
        } satisfies VaultwardenTestResponse;
      } catch (error) {
        if (!(error instanceof WardenError)) throw error;
        return {
          ok: false,
          items: null,
          withCode: null,
          failure: error.failure,
          message: error.message,
          access: view(),
        } satisfies VaultwardenTestResponse;
      }
    });
  app.post(`${WARDEN}/:id/test`, (c) => check(c, 'test'));
  app.post(`${WARDEN}/:id/sync`, (c) => check(c, 'sync'));

  app.delete(`${WARDEN}/:id`, (c) =>
    run(c, async () => {
      await warden().removeAccess(c.req.param('id'), PAGE);
      return { ok: true };
    }),
  );

  // An access's entries for the page's list: names, user names, addresses, which fields; read-only.
  app.get(`${WARDEN}/entries`, (c) =>
    run(c, async () => {
      const w = warden();
      const id = c.req.query('access') ?? '';
      if (!w.listAccesses().some((a) => a.id === id)) {
        throw new VaultError('not-found', 'No such Vaultwarden access.');
      }
      const q = (c.req.query('q') ?? '').trim().toLowerCase();
      const items = await w.items(id);
      const entries = items
        .filter(
          (i) =>
            q === '' ||
            i.name.toLowerCase().includes(q) ||
            i.uris.some((u) => u.toLowerCase().includes(q)),
        )
        .map((i) => itemSummary(id, i))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { entries } satisfies VaultEntriesResponse;
    }),
  );

  // ---------------------------------------------------------------------------- record
  // The record holds no value, but it names entries: like everything else here, it waits for an
  // unlock.
  app.get(`${VAULT_PREFIX}/uses`, (c) =>
    run(c, () => {
      vault.use();
      const limit = Number(c.req.query('limit'));
      return {
        uses: listUses(db, {
          entryId: c.req.query('entry') ?? null,
          limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
        }),
      } satisfies VaultUsesResponse;
    }),
  );
}
