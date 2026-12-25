// The routes of `vitrine vault` (docs/vault.md, "For sessions"), under /api/vault/agent on the
// terminals bridge: the bridge's checks (a loopback peer, the terminal token), and on top of them a
// command, never a page (no Origin, no Sec-Fetch header), from this machine, not through a proxy.
// The page's own routes (vault-routes.ts) stay the page's.
//
// The caller is the Claude session above the process at the other end of the connection
// (src/core/vault/caller.ts), else the session id the command sends, else a shell outside any
// session; each line of the record says which. A session uses Global and its project's vaults, as
// the owner decided: no card on first use, every use recorded. A shell uses Global alone: a session
// can make itself look like one (agent.ts, callerVaults). A locked vault
// answers so and raises one Inbox notification (folded by its key) asking the owner to unlock.
//
// The only answers holding a value are get and run (the values asked for) and code (the code).
// Nothing here logs a body or puts a value in an error.
import { eq } from 'drizzle-orm';
import type { Context, Hono, Next } from 'hono';
import type { Db } from '../core/db.ts';
import { HostedError } from '../core/hosted.ts';
import { raiseQuietly } from '../core/inbox.ts';
import * as t from '../core/schema.ts';
import { getSettings } from '../core/settings.ts';
import {
  type AgentCaller,
  callerVaults,
  FOUND_BY,
  GENERATED_LENGTH,
  generatePassword,
  targetVault,
  vaultCallerOf,
} from '../core/vault/agent.ts';
import { type FindSession, sessionByProcess } from '../core/vault/caller.ts';
import { createEntry, listEntries } from '../core/vault/contents.ts';
import { VaultError } from '../core/vault/errors.ts';
import { anyCode, anyValue, callerEntries, resolveAny } from '../core/vault/stores.ts';
import type { Vault } from '../core/vault/vault.ts';
import type { Warden } from '../core/vault/warden.ts';
import type {
  VaultAgentAmbiguous,
  VaultAgentCodeResponse,
  VaultAgentGetResponse,
  VaultAgentListResponse,
  VaultAgentRunResponse,
  VaultAlsoMatched,
  VaultEntryResponse,
  VaultEntrySummary,
} from '../shared/types.ts';
import { callerOf as askedBy, peerAddressOf } from './gate.ts';
import { CALLER_GONE, CALLER_GONE_STATUS, hungUp } from './peers.ts';
import { body, STATUS, VAULT_AGENT_PREFIX, wardenRefusal } from './vault-routes.ts';

/** The header a command sends its session id in (a fallback: the process walk comes first). */
export const SESSION_HEADER = 'x-vitrine-session';
export const AGENT_OFF = 'The vault is off: the owner turns it on in Settings, Vault.';
export const AGENT_LOCKED =
  'The vault is locked: the owner unlocks it on the Vault page (their Inbox asks them to). Run the command again after.';
export const AGENT_NOT_SET_UP =
  'The vault is not set up yet: the owner sets it up on the Vault page.';
export const AGENT_COMMAND_ONLY = 'These routes answer vitrine vault on this machine only.';

const SESSION_ID = /^[\w.-]{1,128}$/;
/** How often a session's find and list are recorded: one line a minute at most. */
const LISTED_EVERY_MS = 60_000;
const MAX_USES = 20;

export interface VaultAgentOptions {
  /** The Vaultwarden accesses, found and used beside the vault's own entries (stores.ts). */
  warden?: Warden;
  /** Finds the session behind a connection; tests hand their own. */
  findSession?: FindSession;
  /** Tells open pages that the Inbox changed. */
  notify?: (sessions?: readonly string[]) => void;
}

/** A name that fits several entries; the route answers their names. */
class Ambiguous extends Error {
  constructor(readonly matches: VaultAgentAmbiguous['matches']) {
    super('ambiguous');
  }
}

/** A command on this machine: a loopback peer, no proxy header, nothing a browser sends. */
export function fromCommand(c: Context): boolean {
  const headers = c.req.raw.headers;
  // This machine, as the gate decided (a loopback peer, no proxy header).
  if (askedBy(c).kind !== 'local') return false;
  for (const name of headers.keys()) {
    if (name === 'origin' || name.startsWith('sec-fetch-')) return false;
  }
  return true;
}

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;

/** A caller, and whether the store knows its session. */
export type KnownCaller = AgentCaller & { known: boolean };

/**
 * The session behind the request: by its process, else by the id it sent, else a shell. A caller
 * that hung up before it was looked at is refused: what it asked would be done for whatever session
 * it named, though nobody waits for the answer.
 */
export async function agentCallerOf(
  db: Db,
  findSession: FindSession,
  c: Context,
): Promise<KnownCaller> {
  const peer = peerAddressOf(c);
  let above: Awaited<ReturnType<FindSession>> = null;
  try {
    // Bun knows no address either once the connection is closed.
    above = peer ? await findSession(peer) : 'gone';
  } catch {
    // Not told: by the id it sent.
  }
  if (above === 'gone' && (await hungUp(c.req.raw))) {
    throw new HostedError(CALLER_GONE, CALLER_GONE_STATUS);
  }
  const found = above === 'gone' ? null : (above?.sessionId ?? null);
  const header = c.req.header(SESSION_HEADER)?.trim() ?? '';
  const sent = SESSION_ID.test(header) ? header : null;
  const sessionId = found ?? sent;
  if (sessionId === null) {
    return { sessionId: null, hostedId: null, projectId: null, foundBy: 'shell', known: false };
  }
  const row = db
    .select({ projectId: t.sessions.projectId })
    .from(t.sessions)
    .where(eq(t.sessions.id, sessionId))
    .get();
  const hosted = db
    .select({ id: t.hostedSessions.id })
    .from(t.hostedSessions)
    .where(eq(t.hostedSessions.claudeSessionId, sessionId))
    .get();
  return {
    sessionId,
    hostedId: hosted?.id ?? null,
    projectId: row?.projectId ?? null,
    foundBy: found ? 'process' : 'sent',
    known: row !== undefined,
  };
}

/** What a notification about the caller is about: its session, else the vault's setting. */
const aboutOf = (caller: KnownCaller) =>
  caller.sessionId && caller.known
    ? { type: 'session' as const, id: caller.sessionId }
    : { type: 'setting' as const, id: 'vault' };

/** One notification, folded by its key however often sessions find the vault locked. */
export function askToUnlock(
  db: Db,
  vault: Vault,
  caller: KnownCaller,
  notify?: (sessions?: readonly string[]) => void,
): void {
  raiseQuietly(
    db,
    {
      kind: 'vault',
      title: 'A session needs the vault: unlock it',
      body: 'A session asked for a login or a 2FA code while the vault was locked. Unlock it on the Vault page; the session runs its command again after.',
      about: aboutOf(caller),
      key: 'vault:locked',
    },
    { now: vault.now() },
    notify,
  );
}

export function vaultAgentRoutes(
  app: Hono,
  db: Db,
  vault: Vault,
  options: VaultAgentOptions = {},
): void {
  const findSession = options.findSession ?? sessionByProcess;
  const callerOf = (c: Context) => agentCallerOf(db, findSession, c);
  const listedAt = new Map<string, number>();

  const guard = async (c: Context, next: Next) => {
    if (getSettings(db).vault !== true) {
      vault.lock('off');
      return c.json({ error: AGENT_OFF, code: 'off' }, 403);
    }
    if (!fromCommand(c)) return c.json({ error: AGENT_COMMAND_ONLY, code: 'refused' }, 403);
    await next();
  };
  app.use(VAULT_AGENT_PREFIX, guard);
  app.use(`${VAULT_AGENT_PREFIX}/*`, guard);

  /** Answers what `act` gives; refusals as the page's routes, plus locked and ambiguous. */
  async function answer(
    c: Context,
    act: (caller: KnownCaller) => object | Promise<object>,
    status: 200 | 201 = 200,
  ): Promise<Response> {
    const caller = await callerOf(c);
    try {
      return c.json(await act(caller), status);
    } catch (error) {
      if (error instanceof Ambiguous) {
        const refusal: VaultAgentAmbiguous = {
          error: 'That name fits several entries: name one by its id.',
          code: 'ambiguous',
          matches: error.matches,
        };
        return c.json(refusal, 409);
      }
      if (error instanceof VaultError) {
        // Locked, or locked just now because its file changed on disk: the owner unlocks again.
        if (error.code === 'locked' || error.code === 'changed') {
          askToUnlock(db, vault, caller, options.notify);
          return c.json({ error: AGENT_LOCKED, code: 'locked' }, 423);
        }
        if (error.code === 'not-set-up') {
          return c.json({ error: AGENT_NOT_SET_UP, code: 'not-set-up' }, 409);
        }
        return c.json({ error: error.message, code: error.code }, STATUS[error.code]);
      }
      const refused = wardenRefusal(error);
      if (refused) return c.json(refused.body, refused.status);
      throw error;
    }
  }

  const warden = options.warden ?? null;

  /**
   * The entry a name or id points at among the caller's vaults and Vaultwarden accesses, and the
   * entries of the same name the order passed over (stores.ts); several of one rank: Ambiguous.
   */
  async function pick(
    caller: AgentCaller,
    ref: unknown,
  ): Promise<{ entry: VaultEntrySummary; also: VaultAlsoMatched[] }> {
    if (typeof ref !== 'string') throw new VaultError('bad-input', 'Name an entry.');
    const found = await resolveAny(vault, warden, caller, ref);
    if ('matches' in found) throw new Ambiguous(found.matches);
    return found;
  }

  /** The `also` of an answer: absent when nothing was passed over. */
  const alsoOf = (also: VaultAlsoMatched[]) => (also.length > 0 ? { also } : {});

  // ------------------------------------------------------------------ find and list
  app.get(VAULT_AGENT_PREFIX, (c) =>
    answer(c, async (caller) => {
      const q = text(c.req.query('q'), 200);
      const { vaults, entries, notes } = await callerEntries(vault, warden, caller, q);
      const who = caller.sessionId ?? 'shell';
      const now = vault.now();
      if (now - (listedAt.get(who) ?? Number.NEGATIVE_INFINITY) >= LISTED_EVERY_MS) {
        listedAt.set(who, now);
        vault.record(vaultCallerOf(caller), {
          act: 'listed',
          detail: `${q ? `find "${q.slice(0, 100)}"` : 'list'}; ${FOUND_BY[caller.foundBy]}`,
        });
      }
      return {
        caller: {
          sessionId: caller.sessionId,
          projectId: caller.projectId,
          foundBy: caller.foundBy,
        },
        vaults,
        entries,
        ...(notes.length > 0 ? { notes } : {}),
      } satisfies VaultAgentListResponse;
    }),
  );

  // ---------------------------------------------------------------------------- code
  app.post(`${VAULT_AGENT_PREFIX}/code`, (c) =>
    answer(c, async (caller) => {
      const { entry, also } = await pick(caller, (await body(c)).entry);
      const code = await anyCode(
        vault,
        warden,
        entry,
        vaultCallerOf(caller),
        FOUND_BY[caller.foundBy],
      );
      return {
        ...code,
        entry: { id: entry.id, name: entry.name },
        ...alsoOf(also),
      } satisfies VaultAgentCodeResponse;
    }),
  );

  // ----------------------------------------------------------------------------- get
  app.post(`${VAULT_AGENT_PREFIX}/get`, (c) =>
    answer(c, async (caller) => {
      const b = await body(c);
      const { entry, also } = await pick(caller, b.entry);
      const field = text(b.field, 200) ?? 'password';
      const value = await anyValue(vault, warden, entry, field, vaultCallerOf(caller), {
        act: 'reveal',
        note: FOUND_BY[caller.foundBy],
      });
      return {
        entry: { id: entry.id, name: entry.name },
        field,
        value,
        ...alsoOf(also),
      } satisfies VaultAgentGetResponse;
    }),
  );

  // ----------------------------------------------------------------------------- run
  // Every entry is found before any value is handed out, so a wrong name hands out nothing.
  app.post(`${VAULT_AGENT_PREFIX}/run`, (c) =>
    answer(c, async (caller) => {
      const b = await body(c);
      const program = (text(b.program, 200) ?? 'a program')
        .split('/')
        .pop()
        ?.replace(/[^\w.@+-]/g, '')
        .slice(0, 100);
      const asked = Array.isArray(b.uses) ? b.uses : [];
      if (asked.length === 0 || asked.length > MAX_USES) {
        throw new VaultError('bad-input', `Name 1 to ${MAX_USES} values to hand the program.`);
      }
      const uses: { entry: VaultEntrySummary; field: string }[] = [];
      const also = new Map<string, VaultAlsoMatched>();
      for (const u of asked as unknown[]) {
        const use = (u ?? {}) as Record<string, unknown>;
        const field = text(use.field, 200);
        if (!field) throw new VaultError('bad-input', 'Each value names its entry and its field.');
        const found = await pick(caller, use.entry);
        for (const other of found.also) also.set(other.id, other);
        uses.push({ entry: found.entry, field });
      }
      const by = vaultCallerOf(caller);
      const note = `program ${program || 'unnamed'}; ${FOUND_BY[caller.foundBy]}`;
      const values: string[] = [];
      for (const { entry, field } of uses) {
        values.push(await anyValue(vault, warden, entry, field, by, { act: 'run', note }));
      }
      return { values, ...alsoOf([...also.values()]) } satisfies VaultAgentRunResponse;
    }),
  );

  // ----------------------------------------------------------------------------- add
  // A session's own login: the values came on its standard input, or the password is made here
  // and never answered. The owner hears of it in the Inbox.
  app.post(`${VAULT_AGENT_PREFIX}/add`, (c) =>
    answer(
      c,
      async (caller) => {
        const b = await body(c);
        const name = text(b.name, 200);
        if (!name) throw new VaultError('bad-input', 'Name the entry.');
        const vaults = callerVaults(vault, caller);
        const target = targetVault(vaults, text(b.vault, 100));
        const taken = listEntries(vault, { vaultId: target.id }).some(
          (e) => e.name.toLowerCase() === name.toLowerCase(),
        );
        if (taken) {
          throw new VaultError(
            'in-use',
            'An entry by that name is in that vault already: give this one another name.',
          );
        }
        const length =
          b.generate === true ? GENERATED_LENGTH : typeof b.generate === 'number' ? b.generate : 0;
        if (length && typeof b.password === 'string' && b.password !== '') {
          throw new VaultError('bad-input', 'Give a password or ask for one, not both.');
        }
        const entry = createEntry(
          vault,
          {
            vaultId: target.id,
            name,
            site: b.site ?? null,
            username: b.username ?? null,
            password: length ? generatePassword(length) : (b.password ?? null),
            totp: b.totp ?? null,
            notes: b.notes ?? null,
          },
          vaultCallerOf(caller),
          `${length ? 'password generated; ' : ''}${FOUND_BY[caller.foundBy]}`,
        );
        if (caller.sessionId) {
          raiseQuietly(
            db,
            {
              kind: 'vault',
              title: `A session added “${entry.name}” to the vault`,
              body: `In ${target.name}. It shows on the Vault page, where the owner can change, move or delete it.`,
              about: aboutOf(caller),
              key: `vault:add:${entry.id}`,
            },
            { now: vault.now() },
            options.notify,
          );
        }
        return { entry } satisfies VaultEntryResponse;
      },
      201,
    ),
  );
}
