// The route of `vitrine access` (docs/access.md): does Vitrine have what a session needs? On the
// terminals bridge, with its checks, and on top of them a command on this machine only, as the
// routes of `vitrine vault` (vault-agent-routes.ts): the caller found the same way, by its process,
// else the session id it sends, else a shell outside any session.
//
// It searches, by the words asked, the vault's entries the caller may use (names, sites, user
// names and which fields each holds), the connections (where each login comes from) and the skills
// on the machine; the command adds Vitrine's own commands and the question tool. Nothing answered
// holds a value, a token or a code: entries are read as summaries, connections as their views.
// The vault off, locked or not set up is said as such, never as "nothing"; locked also raises
// the Inbox notification the vault's commands raise. Every search is a line of the vault's record
// (act `access`): the words and how many things were found.
import type { Context, Hono } from 'hono';
import {
  type AccessHaystack,
  type AccessQuery,
  accessQuery,
  accessScore,
  clipLine,
  shellQuote,
} from '../core/access.ts';
import { listConnections, whereText } from '../core/connection-list.ts';
import type { Db } from '../core/db.ts';
import type { Credentials } from '../core/providers/credentials.ts';
import { getSettings } from '../core/settings.ts';
import { listingOf, type SkillPlaces, skillIndex, skillPlaces } from '../core/skills.ts';
import { callerVaults, FOUND_BY, vaultCallerOf } from '../core/vault/agent.ts';
import { type FindSession, sessionByProcess } from '../core/vault/caller.ts';
import { listEntries } from '../core/vault/contents.ts';
import { VaultError } from '../core/vault/errors.ts';
import type { Vault } from '../core/vault/vault.ts';
import type {
  AccessHit,
  AccessResponse,
  AccessVaultState,
  Connection,
  ConnectionProvider,
  VaultEntrySummary,
} from '../shared/types.ts';
import { sharedCredentials } from './connection-routes.ts';
import { agentCallerOf, askToUnlock, fromCommand, type KnownCaller } from './vault-agent-routes.ts';

export const ACCESS_PREFIX = '/api/access';
export const ACCESS_COMMAND_ONLY = 'This route answers vitrine access on this machine only.';
export const ACCESS_VAULT_OFF =
  'The vault is off, so it holds nothing for sessions: the owner can turn it on in Settings, Vault.';
export const ACCESS_VAULT_LOCKED =
  'The vault is locked, so its entries could not be searched: the owner unlocks it on the Vault page (their Inbox asks them to). Run vitrine access again after.';
export const ACCESS_VAULT_NOT_SET_UP =
  'The vault is not set up, so it holds nothing yet: the owner sets it up on the Vault page.';
export const ACCESS_NOT_SEARCHED_MCP =
  'MCP servers configured in Claude Code: Vitrine does not read their settings; look at your own tool list';

/** The most commands the command may say it found, for the record. */
const MAX_COMMANDS = 1000;
const WHAT_MAX = 200;
const PROVIDER: Record<ConnectionProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
};

export interface AccessOptions {
  /** Finds the session behind a connection; tests hand their own. */
  findSession?: FindSession;
  /** Tells open pages that the Inbox changed. */
  notify?: (sessions?: readonly string[]) => void;
  /** Where gh's and glab's logins are asked; the machine's by default. */
  credentials?: Credentials;
  /** Where the skills are read; the machine's by default. */
  places?: () => SkillPlaces;
}

interface Part {
  hits: AccessHit[];
  searched: string | null;
  notSearched: string | null;
}

// ---------------------------------------------------------------------------------- the vault

/** What an entry holds, by field name: never a value. */
function fieldsOf(e: VaultEntrySummary): string[] {
  return [
    e.hasPassword ? 'password' : null,
    e.username ? 'user name' : null,
    e.totp ? '2FA' : null,
    e.hasNotes ? 'notes' : null,
    ...(e.fieldNames ?? []),
  ].filter((f): f is string => f !== null);
}

/** The commands that use an entry without showing a value: run for a value, code for 2FA. */
function entryUse(e: VaultEntrySummary): string[] {
  const use: string[] = [];
  if (e.hasPassword) {
    use.push(`vitrine vault run --env PASSWORD=${shellQuote(`${e.name}.password`)} -- <command>`);
  }
  for (const field of e.fieldNames ?? []) {
    use.push(`vitrine vault run --env VALUE=${shellQuote(`${e.name}.${field}`)} -- <command>`);
  }
  if (e.totp) use.push(`vitrine vault code ${shellQuote(e.name)}`);
  if (use.length === 0) use.push(`vitrine vault find ${shellQuote(e.name)}`);
  return use;
}

function vaultPart(
  db: Db,
  vault: Vault,
  caller: KnownCaller,
  q: AccessQuery,
  notify: AccessOptions['notify'],
): Part & { state: AccessVaultState; message: string | null } {
  const none = (state: AccessVaultState, message: string) => ({
    hits: [],
    searched: null,
    notSearched: `the vault: ${message}`,
    state,
    message,
  });
  if (getSettings(db).vault !== true) return none('off', ACCESS_VAULT_OFF);
  try {
    const vaults = callerVaults(vault, caller);
    const byId = new Map(vaults.map((v) => [v.id, v]));
    const entries = listEntries(vault, { vaultIds: vaults.map((v) => v.id) });
    const hits: AccessHit[] = [];
    for (const e of entries) {
      const fields = fieldsOf(e);
      const haystack: AccessHaystack = {
        name: e.name,
        keys: [e.site, e.username, ...(e.fieldNames ?? [])],
        gives: [
          'login',
          ...(e.totp ? (['code'] as const) : []),
          ...((e.fieldNames ?? []).length > 0 ? (['token'] as const) : []),
        ],
      };
      const score = accessScore(q, haystack);
      if (score <= 0) continue;
      const v = byId.get(e.vaultId);
      const what = [
        e.site || null,
        e.username ? `user ${e.username}` : null,
        `holds ${fields.join(', ') || 'nothing yet'}`,
      ].filter(Boolean);
      hits.push({
        kind: 'vault',
        name: e.name,
        what: clipLine(what.join(' · '), WHAT_MAX),
        where: `the ${v?.name ?? 'Global'} vault`,
        usable: true,
        reach: v?.global
          ? 'yes: every session may use the Global vault'
          : 'yes: this session’s project vault',
        use: entryUse(e),
        score,
      });
    }
    const names = vaults.map((v) => v.name).join(', ');
    return {
      hits,
      searched: `the vault (${names}): ${entries.length} entries this session may use, by name, site and user name`,
      notSearched: null,
      state: 'searched',
      message: null,
    };
  } catch (error) {
    if (!(error instanceof VaultError)) throw error;
    if (error.code === 'locked') {
      askToUnlock(db, vault, caller, notify);
      return none('locked', ACCESS_VAULT_LOCKED);
    }
    if (error.code === 'not-set-up') return none('not-set-up', ACCESS_VAULT_NOT_SET_UP);
    // Every refusal of the vault is fixed text: never a value.
    return none('unreadable', `the vault could not be read (${error.message})`);
  }
}

// ---------------------------------------------------------------------------- connections

/** How a session uses a login Vitrine reads: gh's and glab's own are this machine's to use. */
function connectionUse(c: Connection): { usable: boolean; reach: string; use: string[] } {
  const hostFlag =
    c.host === 'github.com' || c.host === 'gitlab.com' ? '' : ` --hostname ${c.host}`;
  if (c.source === 'gh') {
    return {
      usable: true,
      reach: 'yes: gh is logged in on this machine',
      use: [`gh auth status${hostFlag}`, `gh <command>${hostFlag ? ` (GH_HOST=${c.host})` : ''}`],
    };
  }
  if (c.source === 'glab') {
    return {
      usable: true,
      reach: 'yes: glab is logged in on this machine',
      use: [`glab auth status${hostFlag}`, 'glab <command>'],
    };
  }
  const name = PROVIDER[c.provider];
  const ask = `else ask the owner with ask_owner: Vitrine holds a ${name} login for ${c.host} (${whereText(c)}) that sessions cannot read`;
  if (c.provider === 'jira') {
    return {
      usable: false,
      reach:
        'Vitrine’s own: it reads this site’s tickets itself; the token is not handed to sessions',
      use: ['use the Jira tools this session has, if any', ask],
    };
  }
  const cli = c.provider === 'github' ? 'gh' : 'glab';
  return {
    usable: false,
    reach: `Vitrine’s own (its sync and ticket search); the token is not handed to sessions`,
    use: [`${cli} auth status${hostFlag} (${cli} may have its own login)`, ask],
  };
}

async function connectionPart(
  db: Db,
  caller: KnownCaller,
  q: AccessQuery,
  credentials: Credentials,
): Promise<Part> {
  let connections: Connection[];
  try {
    connections = await listConnections(db, credentials);
  } catch {
    return { hits: [], searched: null, notSearched: 'connections: they could not be read' };
  }
  const hits: AccessHit[] = [];
  for (const c of connections) {
    const name = `${PROVIDER[c.provider]} ${c.host}`;
    const score = accessScore(q, {
      name,
      keys: [c.provider, c.url, c.account, c.email, ...c.projects.map((p) => p.name)],
      gives: ['login', 'token'],
    });
    if (score <= 0) continue;
    const how = connectionUse(c);
    const ours = caller.projectId !== null && c.projects.some((p) => p.id === caller.projectId);
    hits.push({
      kind: 'connection',
      name,
      what: clipLine(
        [
          `${PROVIDER[c.provider]} login`,
          c.account ? `account ${c.account}` : null,
          ours ? 'used by this session’s project' : null,
          c.problem ? `last test: ${c.problem}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        WHAT_MAX,
      ),
      where: whereText(c),
      usable: how.usable,
      reach: how.reach,
      use: how.use,
      score,
    });
  }
  return {
    hits,
    searched: `connections: ${connections.length} GitHub, GitLab and Jira logins Vitrine reads, by provider, host and account`,
    notSearched: null,
  };
}

// --------------------------------------------------------------------------------- skills

function skillPart(db: Db, caller: KnownCaller, q: AccessQuery, places: () => SkillPlaces): Part {
  let found: ReturnType<typeof skillIndex>['found'];
  try {
    found = skillIndex(db, places()).found.filter((s) => !s.off);
  } catch {
    return { hits: [], searched: null, notSearched: 'skills: they could not be read' };
  }
  const reachable = (s: (typeof found)[number]) =>
    s.everywhere || (s.projectId !== null && s.projectId === caller.projectId);
  // The same skill in several checkouts shows once: the copy this session loads, if any.
  const ordered = [...found].sort((a, b) => Number(reachable(b)) - Number(reachable(a)));
  const seen = new Set<string>();
  const hits: AccessHit[] = [];
  for (const s of ordered) {
    if (seen.has(s.invocation)) continue;
    const description = listingOf(s.parsed).description;
    const score = accessScore(q, {
      name: s.invocation,
      keys: [s.name, s.source.name],
      text: description,
    });
    if (score <= 0) continue;
    seen.add(s.invocation);
    const usable = reachable(s);
    hits.push({
      kind: 'skill',
      name: s.invocation,
      what: clipLine(description ?? 'a skill', WHAT_MAX),
      where: `${s.source.kind} skill${s.source.name ? ` (${s.source.name})` : ''}`,
      usable,
      reach: usable
        ? 'yes: it loads in this session'
        : `only in sessions of ${s.source.name ?? 'another project'}`,
      use: [s.format === 'command' ? `/${s.invocation}` : `the Skill tool: ${s.invocation}`],
      score,
    });
  }
  return {
    hits,
    searched: `skills: ${found.length} installed on this machine, by name and description`,
    notSearched: null,
  };
}

// ---------------------------------------------------------------------------------- route

export function accessRoutes(app: Hono, db: Db, vault: Vault, options: AccessOptions = {}): void {
  const findSession = options.findSession ?? sessionByProcess;
  const places = options.places ?? (() => skillPlaces(db));

  app.get(ACCESS_PREFIX, async (c: Context) => {
    if (!fromCommand(c)) return c.json({ error: ACCESS_COMMAND_ONLY, code: 'refused' }, 403);
    const q = accessQuery(c.req.query('q') ?? '');
    if (q.words.length === 0) {
      return c.json({ error: 'Say what you need, in a few words.', code: 'bad-input' }, 400);
    }
    const commands = Math.min(
      MAX_COMMANDS,
      Math.max(0, Math.trunc(Number(c.req.query('commands') ?? 0)) || 0),
    );
    const caller = await agentCallerOf(db, findSession, c);
    const fromVault = vaultPart(db, vault, caller, q, options.notify);
    const connections = await connectionPart(
      db,
      caller,
      q,
      options.credentials ?? sharedCredentials(),
    );
    const skills = skillPart(db, caller, q, places);
    const parts = [fromVault, connections, skills];
    const hits = parts.flatMap((p) => p.hits).sort((a, b) => b.score - a.score);
    const total = hits.length + commands;
    vault.record(vaultCallerOf(caller), {
      act: 'access',
      detail:
        `access "${q.text.slice(0, 100)}": ` +
        (total === 0
          ? 'nothing found'
          : `${total} found (vault ${fromVault.hits.length}, connections ${connections.hits.length}, skills ${skills.hits.length}, commands ${commands})`) +
        `; vault ${fromVault.state}; ${FOUND_BY[caller.foundBy]}`,
    });
    return c.json({
      caller: { sessionId: caller.sessionId, projectId: caller.projectId, foundBy: caller.foundBy },
      hits,
      vault: { state: fromVault.state, message: fromVault.message },
      searched: parts.flatMap((p) => p.searched ?? []),
      notSearched: [...parts.flatMap((p) => p.notSearched ?? []), ACCESS_NOT_SEARCHED_MCP],
    } satisfies AccessResponse);
  });
}
