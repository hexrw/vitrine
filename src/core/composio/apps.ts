// Composio's apps (docs/composio.md, "Apps"): the accounts Vitrine's Composio user connected, each
// with Vitrine's row in composio_apps (its scope and mode), merged with what the service holds.
// Connecting asks a management session for a sign-in link (the page opens it in the tab it
// reserved and polls); Reconnect asks for a new sign-in; Remove revokes at the app's provider,
// deletes at Composio, then forgets the row, and a failure at the service leaves the row marked
// `removing` for Remove to try again. jira, github and gitlab are refused: those stay Vitrine's
// own connections. Nothing here reaches a Claude Code session yet.
//
// Composio's paths, bodies and fields that its documentation does not show are each one constant
// or one function below, listed in docs/composio.md, "Not confirmed".
import { and, count, eq } from 'drizzle-orm';
import type {
  ComposioApp,
  ComposioAppMode,
  ComposioAppScope,
  ComposioAppState,
  ComposioToolkit,
} from '../../shared/types.ts';
import type { StoredComposioLogin } from '../connections.ts';
import { type Db, newId } from '../db.ts';
import * as t from '../schema.ts';
import { type ComposioClient, composioBase } from './client.ts';

/** Composio's REST paths for the apps (D/reference/api-reference, v3.1). */
export const APP_PATHS = {
  toolkits: '/api/v3.1/toolkits',
  session: '/api/v3.1/tool_router/session',
  link: (session: string) => `/api/v3.1/tool_router/session/${encodeURIComponent(session)}/link`,
  accounts: '/api/v3.1/connected_accounts',
  account: (id: string) => `/api/v3.1/connected_accounts/${encodeURIComponent(id)}`,
  /** Not confirmed: a new sign-in for an account that keeps its id. */
  refresh: (id: string) => `/api/v3.1/connected_accounts/${encodeURIComponent(id)}/refresh`,
  revoke: (id: string) => `/api/v3.1/connected_accounts/${encodeURIComponent(id)}/revoke`,
} as const;

/** How long a sign-in is waited for, and how often the page asks (design §2: 5 s for 2 min). */
export const LINK_WAIT_MS = 2 * 60_000;
export const POLL_EVERY_MS = 5_000;

/**
 * The management session (design §2): Vitrine's user, connections managed, several accounts a
 * toolkit; never relayed to a session. Not confirmed: the field names.
 */
export const manageSessionBody = (userId: string) => ({
  user_id: userId,
  manage_connections: { enable: true },
  multi_account: { enable: true, max_accounts_per_toolkit: 10 },
});

/** The toolkits Vitrine keeps as its own connections: never connected here, never in a scope. */
export const REFUSED_TOOLKITS: ReadonlyMap<string, string> = new Map([
  ['jira', 'Jira'],
  ['github', 'GitHub'],
  ['gitlab', 'GitLab'],
]);

/** Why a toolkit cannot be connected here, in a sentence; null when it can. */
export function refusedToolkit(slug: string): string | null {
  const name = REFUSED_TOOLKITS.get(slug.trim().toLowerCase());
  return name
    ? `${name} stays one of Vitrine's own connections, not a Composio app: add it in Settings, Connections.`
    : null;
}

/** The host a sign-in page may be on: Composio's own, over https. Not confirmed: its exact host. */
export const LINK_HOST = 'composio.dev';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Whether a sign-in link may be opened: https on composio.dev, or this machine when the API is. */
export function linkAllowed(link: string, apiBase: string): boolean {
  let url: URL;
  let base: URL;
  try {
    url = new URL(link);
    base = new URL(apiBase);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:' && (host === LINK_HOST || host.endsWith(`.${LINK_HOST}`))) {
    return true;
  }
  const web = url.protocol === 'http:' || url.protocol === 'https:';
  return web && LOOPBACK.has(host) && LOOPBACK.has(base.hostname.toLowerCase());
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown, max = 200): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null;
const items = (body: unknown): unknown[] => {
  if (Array.isArray(body)) return body;
  const list = obj(body)?.items;
  return Array.isArray(list) ? list : [];
};

/** An account as the service lists it: only what Vitrine shows, never its `data` beyond a name. */
export interface ServiceAccount {
  id: string;
  userId: string | null;
  toolkit: string;
  /** Composio's status, upper case: ACTIVE, INITIATED, FAILED, EXPIRED, INACTIVE. */
  status: string;
  label: string | null;
  alias: string | null;
  createdAt: number | null;
}

/**
 * The account's name as the service gives it. Not confirmed: which field carries it; read from a
 * label, else the address or user name the provider gave in `data` (nothing else of `data`).
 */
export function accountLabel(o: Record<string, unknown>): string | null {
  const data = obj(o.data) ?? obj(obj(o.state)?.val);
  return (
    text(o.label) ??
    text(o.account_label) ??
    text(data?.email) ??
    text(data?.user_email) ??
    text(data?.username) ??
    text(data?.login)
  );
}

export function readAccount(v: unknown): ServiceAccount | null {
  const o = obj(v);
  const id = text(o?.id) ?? text(o?.nanoid);
  const toolkit = text(obj(o?.toolkit)?.slug) ?? text(o?.toolkit_slug) ?? text(o?.toolkit);
  if (!o || !id || !toolkit) return null;
  const created = text(o.created_at);
  const at = created ? Date.parse(created) : Number.NaN;
  return {
    id,
    userId: text(o.user_id) ?? text(o.userId),
    toolkit: toolkit.toLowerCase(),
    status: (text(o.status) ?? 'UNKNOWN').toUpperCase(),
    label: accountLabel(o),
    alias: text(o.alias, 64),
    createdAt: Number.isNaN(at) ? null : at,
  };
}

const STATES: ReadonlyMap<string, ComposioAppState> = new Map([
  ['ACTIVE', 'active'],
  ['INITIATED', 'pending'],
  ['INITIALIZING', 'pending'],
  ['FAILED', 'failed'],
  ['EXPIRED', 'expired'],
  ['INACTIVE', 'inactive'],
]);

/** Composio's status as Vitrine's state; one it does not know reads as inactive. */
export const stateOf = (status: string): ComposioAppState =>
  STATES.get(status.toUpperCase()) ?? 'inactive';

/** The words a person reads. */
export const APP_WORDS = {
  late: 'The sign-in was not finished within 2 minutes; Reconnect opens a new one.',
  failed: 'Composio says the sign-in failed; Reconnect to try again.',
  expired: 'Composio says the sign-in expired; Reconnect opens a new one.',
  noLink: 'Composio answered without a sign-in page.',
  noSession: 'Composio made a session but did not name it.',
  removing: 'A removal of this app has not finished: Remove it again first.',
  noApp: 'No such Composio app.',
  pick: 'Choose an app from the list.',
  scope: 'Choose all projects, or one project at least.',
  mode: 'Choose read only or all tools.',
  linkHost: (host: string) =>
    `Composio's sign-in page was on ${host}, not on ${LINK_HOST}, so Vitrine did not open it.`,
  revoke: (name: string, why: string) =>
    `Composio could not revoke ${name}'s access at the app: ${why} The app stays listed; Remove again to try again.`,
  remove: (name: string, why: string) =>
    `Composio could not delete ${name}'s account: ${why} The app stays listed; Remove again to try again.`,
  noProject: (id: string) => `No project has the id ${id}.`,
} as const;

/** A route's answer: the value, or the status and a sentence. */
export type AppOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; status: 404 | 409 | 422 | 502; error: string };

const failed = (status: 404 | 409 | 422 | 502, error: string): AppOutcome<never> => ({
  ok: false,
  status,
  error,
});

/** What every call needs: the store, the kept login, a client for it, and the clock. */
export interface AppsContext {
  db: Db;
  login: StoredComposioLogin;
  client: ComposioClient;
  now?: () => number;
}

type Row = typeof t.composioApps.$inferSelect;

/** Toolkit names the catalogue gave, for accounts Vitrine has no row for. */
const toolkitNames = new Map<string, string>();

/** The management session's id per region, address and user; made again when Composio forgets it. */
const manageSessions = new Map<string, string>();

/** For tests: forget the management sessions made so far. */
export const forgetManageSessions = () => manageSessions.clear();

const sessionKey = (client: ComposioClient, userId: string) =>
  `${client.region} ${composioBase(client.region)} ${userId}`;

const nowOf = (ctx: { now?: () => number }) => ctx.now?.() ?? Date.now();

/** A service failure as a route answers it: Composio refusing the request's form is 422. */
const serviceFailed = (answer: { status: number | null; problem: string }) =>
  failed(answer.status === 400 || answer.status === 422 ? 422 : 502, answer.problem);

function parseIds(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function projectNames(db: Db): Map<string, string> {
  const rows = db.select({ id: t.projects.id, name: t.projects.name }).from(t.projects).all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

const STATE_NAMES: ReadonlySet<string> = new Set([
  'pending',
  'active',
  'failed',
  'expired',
  'inactive',
  'gone',
  'removing',
]);

function viewOf(row: Row, names: Map<string, string>): ComposioApp {
  const ids = row.scope === 'projects' ? parseIds(row.projectIds) : [];
  return {
    id: row.id,
    toolkit: row.toolkit,
    name: row.name ?? toolkitNames.get(row.toolkit) ?? row.toolkit,
    accountId: row.accountId,
    label: row.label,
    alias: row.alias,
    state: (STATE_NAMES.has(row.state) ? row.state : 'inactive') as ComposioAppState,
    problem: row.problem,
    scope: row.scope === 'projects' ? 'projects' : 'all',
    projectIds: ids,
    projectNames: ids.map((id) => names.get(id) ?? id),
    mode: row.mode === 'all' ? 'all' : 'read',
    own: true,
    linkExpiresAt: row.state === 'pending' ? row.linkExpiresAt : null,
    connectedAt: row.connectedAt,
    createdAt: row.createdAt,
  };
}

/** An account Vitrine has no row for: shown read-only, offered to no project. */
function foreignView(a: ServiceAccount, userId: string): ComposioApp {
  return {
    id: null,
    toolkit: a.toolkit,
    name: toolkitNames.get(a.toolkit) ?? a.toolkit,
    accountId: a.id,
    label: a.label,
    alias: a.alias,
    state: stateOf(a.status),
    problem: null,
    scope: 'projects',
    projectIds: [],
    projectNames: [],
    mode: 'read',
    own: a.userId === userId,
    linkExpiresAt: null,
    connectedAt: null,
    createdAt: a.createdAt,
  };
}

const rowsOf = (db: Db, userId: string): Row[] =>
  db
    .select()
    .from(t.composioApps)
    .where(eq(t.composioApps.userId, userId))
    .orderBy(t.composioApps.createdAt)
    .all();

const rowOf = (db: Db, userId: string, id: string): Row | null =>
  db
    .select()
    .from(t.composioApps)
    .where(and(eq(t.composioApps.id, id), eq(t.composioApps.userId, userId)))
    .get() ?? null;

function update(db: Db, row: Row, change: Partial<Row>, now: number): Row {
  const next = { ...row, ...change, updatedAt: now };
  db.update(t.composioApps)
    .set({ ...change, updatedAt: now })
    .where(eq(t.composioApps.id, row.id))
    .run();
  return next;
}

/**
 * A row brought up to date with what the service says of its account: `account` is the account,
 * null when the service no longer has it, undefined when none is known yet (a sign-in that has
 * not named one). A pending sign-in ends ACTIVE, FAILED or, for a first connect, EXPIRED, else
 * when its two minutes pass; a reconnect waits out a stale EXPIRED until then.
 */
export function syncRow(
  db: Db,
  row: Row,
  account: ServiceAccount | null | undefined,
  now: number,
): Row {
  if (row.state === 'removing') {
    return account?.label && account.label !== row.label
      ? update(db, row, { label: account.label }, now)
      : row;
  }
  const late = row.linkExpiresAt !== null && now > row.linkExpiresAt;
  let change: Partial<Row> = {};
  if (row.state === 'pending') {
    const said = account ? stateOf(account.status) : null;
    if (said === 'active') {
      change = { state: 'active', problem: null, linkExpiresAt: null, connectedAt: now };
    } else if (said === 'failed') {
      change = { state: 'failed', problem: APP_WORDS.failed, linkExpiresAt: null };
    } else if (said === 'expired' && row.connectedAt === null) {
      change = { state: 'expired', problem: APP_WORDS.expired, linkExpiresAt: null };
    } else if (late) {
      change = { state: 'expired', problem: APP_WORDS.late, linkExpiresAt: null };
    }
  } else if (account === null) {
    change = { state: 'gone' };
  } else if (account) {
    // A sign-in Vitrine stopped waiting for may still show INITIATED there: the row keeps its
    // state until the service says something else. One finished late connects it.
    const said = stateOf(account.status);
    if (said === 'active') {
      change = { state: said, problem: null, ...(row.connectedAt ? {} : { connectedAt: now }) };
    } else if (said !== 'pending') change = { state: said };
  }
  if (account) {
    if (account.id !== row.accountId) change.accountId = account.id;
    if (account.label && account.label !== row.label) change.label = account.label;
  }
  const differs = (Object.keys(change) as (keyof Row)[]).some((k) => change[k] !== row[k]);
  return differs ? update(db, row, change, now) : row;
}

/** Every page of the service's accounts for this query (at most 10 pages of 100). */
async function serviceAccounts(
  client: ComposioClient,
  query: Record<string, string>,
): Promise<ServiceAccount[] | { status: number | null; problem: string }> {
  const out: ServiceAccount[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const answer = await client.get(APP_PATHS.accounts, {
      ...query,
      limit: '100',
      ...(cursor ? { cursor } : {}),
    });
    if (!answer.ok) return answer;
    for (const v of items(answer.body)) {
      const a = readAccount(v);
      if (a) out.push(a);
    }
    cursor = text(obj(answer.body)?.next_cursor);
    if (!cursor) break;
  }
  return out;
}

/** The newest account of this row's user and toolkit that no row holds, made since it began. */
function adoptable(
  row: Row,
  found: readonly ServiceAccount[],
  held: ReadonlySet<string>,
): ServiceAccount | undefined {
  return found
    .filter(
      (a) =>
        a.toolkit === row.toolkit &&
        (a.userId === null || a.userId === row.userId) &&
        !held.has(a.id) &&
        (a.createdAt === null || a.createdAt >= row.createdAt - 60_000),
    )
    .at(-1);
}

/**
 * Every app: Vitrine's rows for its user, each brought up to date with the service's account,
 * then the service's accounts no row holds (another user's, or made elsewhere), read-only. When
 * the service cannot be read, the rows as last known and why.
 */
export async function listApps(
  ctx: AppsContext,
): Promise<{ apps: ComposioApp[]; problem: string | null }> {
  const now = nowOf(ctx);
  const rows = rowsOf(ctx.db, ctx.login.userId);
  const names = projectNames(ctx.db);
  const found = await serviceAccounts(ctx.client, {});
  if (!Array.isArray(found)) {
    const apps = rows.map((r) => viewOf(syncRow(ctx.db, r, undefined, now), names));
    return { apps, problem: found.problem };
  }
  const byId = new Map(found.map((a) => [a.id, a]));
  const held = new Set(rows.flatMap((r) => (r.accountId ? [r.accountId] : [])));
  const apps = rows.map((row) => {
    let account: ServiceAccount | null | undefined;
    if (row.accountId) account = byId.get(row.accountId) ?? null;
    else if (row.state === 'pending') {
      account = adoptable(row, found, held);
      if (account) held.add(account.id);
    }
    // A pending sign-in's account may not be listed yet: it is waited for, not gone.
    if (account === null && row.state === 'pending') account = undefined;
    return viewOf(syncRow(ctx.db, row, account, now), names);
  });
  for (const a of found) if (!held.has(a.id)) apps.push(foreignView(a, ctx.login.userId));
  return { apps, problem: null };
}

/** The catalogue searched by words (the toolkits Vitrine keeps as its own say why, last). */
export async function searchToolkits(
  ctx: AppsContext,
  words: string,
): Promise<AppOutcome<ComposioToolkit[]>> {
  const q = words.trim().slice(0, 100);
  const answer = await ctx.client.get(APP_PATHS.toolkits, {
    ...(q ? { search: q } : {}),
    limit: '30',
  });
  if (!answer.ok) return serviceFailed(answer);
  const toolkits: ComposioToolkit[] = [];
  for (const v of items(answer.body)) {
    const o = obj(v);
    const slug = text(o?.slug, 64)?.toLowerCase();
    if (!o || !slug) continue;
    const name = text(o.name, 80) ?? slug;
    toolkitNames.set(slug, name);
    toolkits.push({
      slug,
      name,
      description: text(obj(o.meta)?.description, 300) ?? text(o.description, 300),
      refused: refusedToolkit(slug),
    });
  }
  toolkits.sort((a, b) => Number(a.refused !== null) - Number(b.refused !== null));
  return { ok: true, value: toolkits };
}

/** The management session's id, made once per process and user. */
async function manageSession(
  ctx: AppsContext,
): Promise<{ id: string } | { status: number | null; problem: string }> {
  const key = sessionKey(ctx.client, ctx.login.userId);
  const known = manageSessions.get(key);
  if (known) return { id: known };
  const answer = await ctx.client.request('POST', APP_PATHS.session, {
    body: manageSessionBody(ctx.login.userId),
  });
  if (!answer.ok) return answer;
  const o = obj(answer.body);
  const id = text(o?.session_id) ?? text(o?.id) ?? text(obj(o?.session)?.id);
  if (!id) return { status: null, problem: APP_WORDS.noSession };
  manageSessions.set(key, id);
  return { id };
}

/** A sign-in page's address, checked; null when the answer names none. */
function linkOf(
  ctx: AppsContext,
  body: unknown,
): { link: string | null } | { status: null; problem: string } {
  const o = obj(body);
  const link = text(o?.redirect_url, 2000) ?? text(o?.redirectUrl, 2000) ?? text(o?.url, 2000);
  if (!link) return { link: null };
  if (!linkAllowed(link, composioBase(ctx.client.region))) {
    let host = link;
    try {
      host = new URL(link).host;
    } catch {
      // Not an address: said as it is.
    }
    return { status: null, problem: APP_WORDS.linkHost(host.slice(0, 100)) };
  }
  return { link };
}

/** A sign-in link for a toolkit through the management session (made anew if Composio forgot it). */
async function openLink(
  ctx: AppsContext,
  toolkit: string,
  alias: string | null,
): Promise<
  { link: string; accountId: string | null } | { status: number | null; problem: string }
> {
  for (let attempt = 0; ; attempt++) {
    const session = await manageSession(ctx);
    if ('problem' in session) return session;
    const answer = await ctx.client.request('POST', APP_PATHS.link(session.id), {
      body: { toolkit, ...(alias ? { alias } : {}) },
    });
    if (!answer.ok && answer.status === 404 && attempt === 0) {
      manageSessions.delete(sessionKey(ctx.client, ctx.login.userId));
      continue;
    }
    if (!answer.ok) return answer;
    const checked = linkOf(ctx, answer.body);
    if ('problem' in checked) return checked;
    if (!checked.link) return { status: null, problem: APP_WORDS.noLink };
    const o = obj(answer.body);
    return {
      link: checked.link,
      accountId: text(o?.connected_account_id) ?? text(o?.connectedAccountId),
    };
  }
}

/** Connect: a pending row (all projects, read only) and the sign-in page for the page's tab. */
export async function connectApp(
  ctx: AppsContext,
  input: Record<string, unknown>,
): Promise<AppOutcome<{ app: ComposioApp; link: string }>> {
  const toolkit = typeof input.toolkit === 'string' ? input.toolkit.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(toolkit)) return failed(422, APP_WORDS.pick);
  const refused = refusedToolkit(toolkit);
  if (refused) return failed(422, refused);
  const alias = text(input.alias, 64);
  const name = text(input.name, 80) ?? toolkitNames.get(toolkit) ?? null;
  const opened = await openLink(ctx, toolkit, alias);
  if ('problem' in opened) return serviceFailed(opened);
  const now = nowOf(ctx);
  const row: Row = {
    id: newId(),
    userId: ctx.login.userId,
    toolkit,
    name,
    accountId: opened.accountId,
    alias,
    label: null,
    state: 'pending',
    problem: null,
    scope: 'all',
    projectIds: '[]',
    mode: 'read',
    linkExpiresAt: now + LINK_WAIT_MS,
    connectedAt: null,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  ctx.db.insert(t.composioApps).values(row).run();
  return { ok: true, value: { app: viewOf(row, projectNames(ctx.db)), link: opened.link } };
}

/** The poll: the row brought up to date with its account at the service. */
export async function pollApp(ctx: AppsContext, id: string): Promise<AppOutcome<ComposioApp>> {
  const row = rowOf(ctx.db, ctx.login.userId, id);
  if (!row) return failed(404, APP_WORDS.noApp);
  const now = nowOf(ctx);
  let account: ServiceAccount | null | undefined;
  if (row.accountId) {
    const answer = await ctx.client.get(APP_PATHS.account(row.accountId));
    if (answer.ok) account = readAccount(answer.body) ?? undefined;
    else if (answer.status === 404) account = row.state === 'pending' ? undefined : null;
    else return serviceFailed(answer);
  } else if (row.state === 'pending') {
    const found = await serviceAccounts(ctx.client, {
      user_ids: row.userId,
      toolkit_slugs: row.toolkit,
    });
    if (!Array.isArray(found)) return serviceFailed(found);
    const held = new Set(
      rowsOf(ctx.db, row.userId).flatMap((r) => (r.accountId ? [r.accountId] : [])),
    );
    account = adoptable(row, found, held);
  }
  return { ok: true, value: viewOf(syncRow(ctx.db, row, account, now), projectNames(ctx.db)) };
}

/**
 * Reconnect: a new sign-in for the account (it keeps its id, so its scope stays pinned), or a new
 * link when the row has no account or the service no longer has it. The row waits again.
 */
export async function reconnectApp(
  ctx: AppsContext,
  id: string,
): Promise<AppOutcome<{ app: ComposioApp; link: string | null }>> {
  const row = rowOf(ctx.db, ctx.login.userId, id);
  if (!row) return failed(404, APP_WORDS.noApp);
  if (row.state === 'removing') return failed(409, APP_WORDS.removing);
  let link: string | null = null;
  let accountId = row.accountId;
  let fresh = accountId === null;
  if (accountId) {
    const answer = await ctx.client.request('POST', APP_PATHS.refresh(accountId));
    if (answer.ok) {
      const checked = linkOf(ctx, answer.body);
      if ('problem' in checked) return serviceFailed(checked);
      link = checked.link;
    } else if (answer.status === 404) fresh = true;
    else return serviceFailed(answer);
  }
  if (fresh) {
    const opened = await openLink(ctx, row.toolkit, row.alias);
    if ('problem' in opened) return serviceFailed(opened);
    link = opened.link;
    accountId = opened.accountId;
  }
  const now = nowOf(ctx);
  const next = update(
    ctx.db,
    row,
    { state: 'pending', problem: null, accountId, linkExpiresAt: now + LINK_WAIT_MS },
    now,
  );
  return { ok: true, value: { app: viewOf(next, projectNames(ctx.db)), link } };
}

/**
 * Remove: revoke the account's access at the app's provider (when it ever connected), delete it
 * at Composio, then forget the row. Composio answering 404 counts as done. A failure leaves the
 * row `removing` with why, and a revoke already done is not asked again.
 */
export async function removeApp(
  ctx: AppsContext,
  id: string,
): Promise<AppOutcome<{ revoked: boolean }>> {
  let row = rowOf(ctx.db, ctx.login.userId, id);
  if (!row) return failed(404, APP_WORDS.noApp);
  const name = row.name ?? toolkitNames.get(row.toolkit) ?? row.toolkit;
  row = update(ctx.db, row, { state: 'removing', problem: null }, nowOf(ctx));
  let revoked = row.revokedAt !== null;
  const accountId = row.accountId;
  if (accountId) {
    if (!revoked && row.connectedAt !== null) {
      const answer = await ctx.client.request('POST', APP_PATHS.revoke(accountId));
      if (!answer.ok && answer.status !== 404) {
        update(ctx.db, row, { problem: APP_WORDS.revoke(name, answer.problem) }, nowOf(ctx));
        return failed(502, APP_WORDS.revoke(name, answer.problem));
      }
      if (answer.ok) {
        revoked = true;
        row = update(ctx.db, row, { revokedAt: nowOf(ctx) }, nowOf(ctx));
      }
    }
    const answer = await ctx.client.request('DELETE', APP_PATHS.account(accountId));
    if (!answer.ok && answer.status !== 404) {
      update(ctx.db, row, { problem: APP_WORDS.remove(name, answer.problem) }, nowOf(ctx));
      return failed(502, APP_WORDS.remove(name, answer.problem));
    }
  }
  ctx.db.delete(t.composioApps).where(eq(t.composioApps.id, row.id)).run();
  return { ok: true, value: { revoked } };
}

/** Scope: all projects, or named known projects (one at least, at most 200). */
export function setScope(
  ctx: Pick<AppsContext, 'db' | 'login' | 'now'>,
  id: string,
  body: Record<string, unknown>,
): AppOutcome<ComposioApp> {
  const row = rowOf(ctx.db, ctx.login.userId, id);
  if (!row) return failed(404, APP_WORDS.noApp);
  const scope = body.scope;
  if (scope !== 'all' && scope !== 'projects') return failed(422, APP_WORDS.scope);
  const given = Array.isArray(body.projectIds) ? body.projectIds : [];
  const ids = [...new Set(given.filter((v): v is string => typeof v === 'string'))];
  const names = projectNames(ctx.db);
  if (scope === 'projects') {
    if (ids.length === 0 || ids.length > 200) return failed(422, APP_WORDS.scope);
    const unknown = ids.find((p) => !names.has(p));
    if (unknown) return failed(422, APP_WORDS.noProject(unknown.slice(0, 100)));
  }
  const change: { scope: ComposioAppScope; projectIds: string } = {
    scope,
    projectIds: JSON.stringify(scope === 'projects' ? ids : []),
  };
  return { ok: true, value: viewOf(update(ctx.db, row, change, nowOf(ctx)), names) };
}

/** Mode: read only (the default) or all tools. */
export function setMode(
  ctx: Pick<AppsContext, 'db' | 'login' | 'now'>,
  id: string,
  body: Record<string, unknown>,
): AppOutcome<ComposioApp> {
  const row = rowOf(ctx.db, ctx.login.userId, id);
  if (!row) return failed(404, APP_WORDS.noApp);
  const mode = body.mode;
  if (mode !== 'read' && mode !== 'all') return failed(422, APP_WORDS.mode);
  const change: { mode: ComposioAppMode } = { mode };
  const next = update(ctx.db, row, change, nowOf(ctx));
  return { ok: true, value: viewOf(next, projectNames(ctx.db)) };
}

/** How many of this user's apps were connected when last read: the doctor's count. */
export function connectedApps(db: Db, userId: string): number {
  const row = db
    .select({ n: count() })
    .from(t.composioApps)
    .where(and(eq(t.composioApps.userId, userId), eq(t.composioApps.state, 'active')))
    .get();
  return row?.n ?? 0;
}
