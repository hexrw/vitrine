// Composio's scope sessions (docs/composio.md, "The relay"): one Composio session per scope that
// has apps, `global` (the apps for all projects) and each project with apps of its own (global's
// and its own), made with only that scope's toolkits, their connected accounts pinned, and for a
// read-only app only the tools Composio does not tag as writing. Kept in composio_sessions with a
// hash of the configuration: made the first time a session of the scope needs it, changed when
// the scope's apps, accounts or modes change (the hash differs), dropped when its last app goes.
// The relay (relay.ts) checks every call against the same scope again on this side.
//
// Composio's fields that its documentation does not show are each one constant or one function
// below, listed in docs/composio.md, "Not confirmed".
import { createHash } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { type Db, newId } from '../db.ts';
import * as t from '../schema.ts';
import { APP_PATHS, type AppsContext, REFUSED_TOOLKITS } from './apps.ts';

/** The scope of the apps for all projects. */
export const GLOBAL_SCOPE = 'global';
/** The scope of a mailbox through Composio: its account's own read-only session. */
export const mailScopeOf = (accountId: string): string => `mail:${accountId}`;

/** Tags whose tools a read-only app's toolkit hides at Composio (design §3, tool-access). */
export const WRITE_TAGS = ['destructiveHint', 'createHint', 'updateHint'] as const;

/** Not confirmed: a change keeps the session's id and address (updating-sessions). */
export const scopeSessionPath = (id: string) =>
  `/api/v3.1/tool_router/session/${encodeURIComponent(id)}`;

export type ScopeMode = 'read' | 'all';

/** An app as a scope holds it: its toolkit, its pinned account, its mode. */
export interface ScopeApp {
  toolkit: string;
  accountId: string;
  mode: ScopeMode;
}

/** A scope and its apps; null scope: no app reaches the caller. */
export interface CallerScope {
  scope: string;
  apps: ScopeApp[];
}

/** The scope's session as the relay uses it. */
export interface ScopeSession {
  scope: string;
  sessionId: string;
  mcpPath: string;
  configHash: string;
  /** Each toolkit's mode in the scope: read when any of its apps there is read only. */
  modes: Map<string, ScopeMode>;
}

export type ScopeFailure = { status: number | null; problem: string };

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

function parseIds(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

type AppRow = typeof t.composioApps.$inferSelect;

/** The user's connected apps a scope may hold: active, with an account, never a refused toolkit. */
function usableApps(db: Db, userId: string): AppRow[] {
  return db
    .select()
    .from(t.composioApps)
    .where(and(eq(t.composioApps.userId, userId), eq(t.composioApps.state, 'active')))
    .all()
    .filter((r) => r.accountId !== null && !REFUSED_TOOLKITS.has(r.toolkit.toLowerCase()));
}

const scopeAppOf = (r: AppRow): ScopeApp => ({
  toolkit: r.toolkit.toLowerCase(),
  accountId: r.accountId ?? '',
  mode: r.mode === 'all' ? 'all' : 'read',
});

/**
 * The scope a project's sessions use: the project's own when it has apps of its own (global's are
 * in it too), else global; null when no app reaches it. A session in no project gets global.
 */
export function scopeFor(db: Db, userId: string, projectId: string | null): CallerScope | null {
  const rows = usableApps(db, userId);
  const global = rows.filter((r) => r.scope !== 'projects').map(scopeAppOf);
  const own =
    projectId === null
      ? []
      : rows
          .filter((r) => r.scope === 'projects' && parseIds(r.projectIds).includes(projectId))
          .map(scopeAppOf);
  if (own.length > 0 && projectId !== null) return { scope: projectId, apps: [...global, ...own] };
  return global.length > 0 ? { scope: GLOBAL_SCOPE, apps: global } : null;
}

/** Every scope that has apps now. */
export function liveScopes(db: Db, userId: string): Set<string> {
  const scopes = new Set<string>();
  for (const r of usableApps(db, userId)) {
    if (r.scope !== 'projects') scopes.add(GLOBAL_SCOPE);
    else for (const id of parseIds(r.projectIds)) scopes.add(id);
    // A mailbox through Composio reads through its account's own session (relay.ts, mailToolCall).
    if (r.accountId) scopes.add(mailScopeOf(r.accountId));
  }
  return scopes;
}

/** Each toolkit's mode in a scope: read when any of its apps there is read only. */
export function toolkitModes(apps: readonly ScopeApp[]): Map<string, ScopeMode> {
  const modes = new Map<string, ScopeMode>();
  for (const a of apps) {
    modes.set(a.toolkit, modes.get(a.toolkit) === 'read' || a.mode === 'read' ? 'read' : 'all');
  }
  return modes;
}

/**
 * The body a scope's session is made with (design §1 and §3). Not confirmed: the direct-tools
 * preset's fields (`preload`, `search`, `workbench`, `manage_connections`, `execute`), the account
 * pin's shape and the tag filter's; Composio refuses unknown keys with a 400 rather than making an
 * unrestricted session.
 */
export function scopeSessionBody(userId: string, apps: readonly ScopeApp[]) {
  const modes = toolkitModes(apps);
  const toolkits = [...modes.keys()].sort();
  const accounts: Record<string, string[]> = {};
  for (const tk of toolkits) {
    accounts[tk] = [
      ...new Set(apps.filter((a) => a.toolkit === tk).map((a) => a.accountId)),
    ].sort();
  }
  const tools: Record<string, { tags: { disable: string[] } }> = {};
  for (const tk of toolkits) {
    if (modes.get(tk) === 'read') tools[tk] = { tags: { disable: [...WRITE_TAGS] } };
  }
  return {
    user_id: userId,
    toolkits: { enable: toolkits },
    connected_accounts: accounts,
    ...(Object.keys(tools).length > 0 ? { tools } : {}),
    preload: { tools: 'all' },
    search: { enable: false },
    workbench: { enable: false },
    manage_connections: { enable: false },
    execute: { enable_multi_execute: false },
  };
}

/**
 * Not confirmed: a change sends the same fields but the user, with the version it changes, and
 * `tools` always.
 */
export function scopeChangeBody(body: ReturnType<typeof scopeSessionBody>, version: string | null) {
  const { user_id: _user, ...rest } = body;
  // The tag filters always sent, empty when no app is read only: a partial change clears them.
  const change = { ...rest, tools: rest.tools ?? {} };
  if (version === null) return change;
  return { ...change, expected_config_version: /^\d+$/.test(version) ? Number(version) : version };
}

export const configHash = (body: unknown): string =>
  createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);

/** The version a caller's tool list has: its scope and that scope's configuration. */
export function scopeVersion(db: Db, userId: string, projectId: string | null): string {
  const found = scopeFor(db, userId, projectId);
  if (!found) return 'none';
  return `${found.scope}:${configHash(scopeSessionBody(userId, found.apps))}`;
}

/**
 * Where a made session's MCP endpoint is, as a path on the region's host (the key goes to that
 * host alone). Not confirmed: `mcp.url` (sessions-via-mcp); its own host is not used.
 */
export function mcpPathOf(body: unknown): string | null {
  const url = text(obj(obj(body)?.mcp)?.url) ?? text(obj(body)?.mcp_url);
  if (!url) return null;
  try {
    const u = new URL(url, 'https://composio.invalid');
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

/** Not confirmed: the configuration's version in a session's answer. */
export function configVersionOf(body: unknown): string | null {
  const o = obj(body);
  const v = o?.config_version ?? obj(o?.config)?.version ?? o?.version;
  return typeof v === 'number' || typeof v === 'string' ? String(v) : null;
}

export const SCOPE_WORDS = {
  noSession: 'Composio answered without a session or its tool address.',
} as const;

type SessionRow = typeof t.composioSessions.$inferSelect;

const rowOf = (db: Db, userId: string, scope: string): SessionRow | undefined =>
  db
    .select()
    .from(t.composioSessions)
    .where(and(eq(t.composioSessions.userId, userId), eq(t.composioSessions.scope, scope)))
    .get();

/** Forgets one scope's session (Composio forgot it, or its region changed). */
export function forgetScopeSession(db: Db, userId: string, scope: string): void {
  db.delete(t.composioSessions)
    .where(and(eq(t.composioSessions.userId, userId), eq(t.composioSessions.scope, scope)))
    .run();
}

/**
 * Drops the sessions of scopes that no longer have apps, and any of another Composio user (a
 * login changed). Asks Composio nothing: an unused session holds nothing a session can reach.
 */
export function dropEmptyScopes(db: Db, userId: string): number {
  const live = liveScopes(db, userId);
  let dropped = db
    .delete(t.composioSessions)
    .where(ne(t.composioSessions.userId, userId))
    .run().changes;
  for (const row of db
    .select({ scope: t.composioSessions.scope })
    .from(t.composioSessions)
    .where(eq(t.composioSessions.userId, userId))
    .all()) {
    if (!live.has(row.scope)) {
      forgetScopeSession(db, userId, row.scope);
      dropped++;
    }
  }
  return dropped;
}

/** Scopes being made or changed now: one request per scope however many sessions ask at once. */
const making = new Map<string, Promise<ScopeSession | ScopeFailure>>();

/**
 * The scope's session, made or changed first when its configuration is not the kept one. A change
 * Composio refuses as unknown (404) or out of date (409, 400) makes a new session instead.
 */
export function scopeSession(
  ctx: AppsContext,
  found: CallerScope,
): Promise<ScopeSession | ScopeFailure> {
  const key = `${ctx.login.userId} ${found.scope}`;
  const busy = making.get(key);
  if (busy) return busy;
  const work = ensure(ctx, found).finally(() => making.delete(key));
  making.set(key, work);
  return work;
}

async function ensure(ctx: AppsContext, found: CallerScope): Promise<ScopeSession | ScopeFailure> {
  const { db, login, client } = ctx;
  const body = scopeSessionBody(login.userId, found.apps);
  const hash = configHash(body);
  const modes = toolkitModes(found.apps);
  const view = (row: SessionRow): ScopeSession => ({
    scope: row.scope,
    sessionId: row.sessionId,
    mcpPath: row.mcpPath,
    configHash: row.configHash,
    modes,
  });
  const now = ctx.now?.() ?? Date.now();
  const row = rowOf(db, login.userId, found.scope);
  if (row && row.configHash === hash) return view(row);
  if (row) {
    const changed = await client.request('PATCH', scopeSessionPath(row.sessionId), {
      body: scopeChangeBody(body, row.configVersion),
    });
    if (changed.ok) {
      db.update(t.composioSessions)
        .set({
          configHash: hash,
          configVersion: configVersionOf(changed.body) ?? row.configVersion,
          mcpPath: mcpPathOf(changed.body) ?? row.mcpPath,
          updatedAt: now,
        })
        .where(eq(t.composioSessions.id, row.id))
        .run();
      const kept = rowOf(db, login.userId, found.scope);
      return kept ? view(kept) : { status: null, problem: SCOPE_WORDS.noSession };
    }
    if (![400, 404, 409].includes(changed.status ?? 0)) return changed;
  }
  const made = await client.request('POST', APP_PATHS.session, { body });
  if (!made.ok) return made;
  const o = obj(made.body);
  const sessionId = text(o?.session_id) ?? text(o?.id) ?? text(obj(o?.session)?.id);
  const mcpPath = mcpPathOf(made.body);
  if (!sessionId || !mcpPath) return { status: null, problem: SCOPE_WORDS.noSession };
  forgetScopeSession(db, login.userId, found.scope);
  db.insert(t.composioSessions)
    .values({
      id: newId(),
      userId: login.userId,
      scope: found.scope,
      sessionId,
      mcpPath,
      configHash: hash,
      configVersion: configVersionOf(made.body),
      createdAt: row?.createdAt ?? now,
      updatedAt: now,
    })
    .run();
  const kept = rowOf(db, login.userId, found.scope);
  return kept ? view(kept) : { status: null, problem: SCOPE_WORDS.noSession };
}

/** How many scopes have a session now, for the doctor. */
export function scopeSessionCount(db: Db, userId: string): number {
  return db
    .select({ id: t.composioSessions.id })
    .from(t.composioSessions)
    .where(eq(t.composioSessions.userId, userId))
    .all().length;
}
