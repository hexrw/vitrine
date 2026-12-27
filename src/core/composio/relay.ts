// Composio's relay (docs/composio.md, "The relay"): the tools of the apps in a hosted session's
// scope, and its calls to them, through the scope's Composio session (scopes.ts). Every call is
// checked here before anything is sent: a session Vitrine hosts; never Composio's own meta tools
// (COMPOSIO_*) nor jira, github or gitlab; a toolkit in the caller's scope; in read mode only a
// tool Composio's listing marks read-only (readOnlyHint), whatever Composio's own filter did; the
// caps. Every call, refused or sent, is recorded in composio_calls with its sizes, never its
// arguments or its result. A tool call is never retried: a retry could repeat a side effect.
//
// The scope session's MCP endpoint is spoken to as MCP's Streamable HTTP: initialize once a
// process, then JSON-RPC POSTs, an answer as JSON or server-sent events. Not confirmed, each one
// function below: that the endpoint wants initialize, and its listing's `annotations.readOnlyHint`.
import { and, count, eq, gte, inArray } from 'drizzle-orm';
import type {
  ComposioAgentCallResponse,
  ComposioAgentTool,
  ComposioAgentToolsResponse,
} from '../../shared/types.ts';
import { type Db, newId } from '../db.ts';
import { MAIL_TOOL_NAMES } from '../mail/composio.ts';
import { sayHere } from '../say.ts';
import * as t from '../schema.ts';
import { getSettings } from '../settings.ts';
import { type AppsContext, REFUSED_TOOLKITS } from './apps.ts';
import type { ComposioAnswer } from './client.ts';
import {
  type CallerScope,
  configHash,
  dropEmptyScopes,
  forgetScopeSession,
  mailScopeOf,
  type ScopeFailure,
  type ScopeMode,
  type ScopeSession,
  scopeFor,
  scopeSession,
  scopeSessionBody,
  scopeVersion,
  toolkitModes,
} from './scopes.ts';

/** How a relayed tool is named: the kind, then Composio's slug, which starts with the app's. */
export const TOOL_PREFIX = { read: 'app_read_', write: 'app_write_' } as const;
/** Composio's own tools: search, a proxy to any API call, code on its side. Never relayed. */
export const META_PREFIX = 'COMPOSIO_';
/** The longest full name (mcp__vitrine__…) offered; longer tools are left out. Not confirmed. */
export const NAME_MAX = 64;
export const DESCRIPTION_MAX = 1000;
export const SCHEMA_MAX = 8000;
/** A scope's listing is asked again after this; on a failure the last good one stays. */
export const TOOLS_FRESH_MS = 5 * 60_000;
/** The most of a result handed back, in characters of its JSON. */
export const RESULT_MAX = 100_000;
/** The most of a call's arguments accepted, in characters of their JSON. */
export const ARGS_MAX = 100_000;
export const HOUR_MS = 60 * 60_000;
export const DAY_MS = 24 * HOUR_MS;
export const DEFAULT_PER_HOUR = 120;
export const DEFAULT_PER_DAY = 2000;
const PROTOCOL = '2025-06-18';
const MCP_SERVER_NAME = 'mcp__vitrine__';

export const RELAY_WORDS = {
  outside:
    'Connected apps are offered only to sessions Vitrine hosts: start this work as a hosted session (New session).',
  none: 'No app the owner connected through Composio reaches this session’s project.',
  unknown: (name: string) =>
    `${name} is not one of this session’s app tools: list the vitrine server’s tools again.`,
  meta: 'Composio’s own tools (COMPOSIO_…) are never offered to sessions.',
  own: (name: string) =>
    `${name} is one of Vitrine’s own connections: use gh, glab or Vitrine’s Jira connection, never a Composio tool.`,
  scope: (toolkit: string) =>
    `The app ${toolkit} is not connected for this session’s project: the owner chooses its projects in Settings, Composio.`,
  mode: (toolkit: string) =>
    `The app ${toolkit} is connected read only: this tool is not marked as reading. The owner can allow all tools in Settings, Composio.`,
  perHour: (n: number) =>
    `This session made ${n} app calls in the last hour, its limit: wait, or ask the owner to raise “Calls a session may make in an hour” in Settings, Composio.`,
  perDay: (n: number) =>
    `Sessions made ${n} app calls in the last 24 hours, ${sayHere('the limit for this Mac')}: wait, or ask the owner to raise “Calls all sessions may make in a day” in Settings, Composio.`,
  down: 'Composio could not be reached or had a problem: try again in a few minutes.',
  key: 'Composio refused Vitrine’s key: the owner checks it in Settings, Composio.',
  args: 'The arguments are not an object, or larger than 100,000 characters.',
  mailTool: 'Vitrine reads a mailbox through Composio with its read-only tools alone.',
  mailApp:
    'The mailbox’s Composio app is not connected now: the owner reconnects it in Settings, Composio, or changes the mailbox on the Vault page.',
} as const;

/** What a recorded call came to. */
export type CallOutcome =
  | 'ok'
  | 'tool-error'
  | 'refused-caller'
  | 'refused-unknown'
  | 'refused-meta'
  | 'refused-own'
  | 'refused-scope'
  | 'refused-mode'
  | 'refused-args'
  | 'capped'
  | 'down'
  | 'limited'
  | 'key'
  | 'failed';

/** Outcomes of calls that reached Composio: the ones the caps count. */
const SENT: readonly CallOutcome[] = ['ok', 'tool-error', 'down', 'limited', 'key', 'failed'];

/** The caller as the routes found it (vault-agent-routes.ts, agentCallerOf). */
export interface RelayCaller {
  sessionId: string | null;
  hostedId: string | null;
  projectId: string | null;
}

export type RelayOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; status: 403 | 404 | 422 | 429 | 502 | 503; code: CallOutcome; error: string };

const refuse = (
  status: 403 | 404 | 422 | 429 | 502 | 503,
  code: CallOutcome,
  error: string,
): RelayOutcome<never> => ({ ok: false, status, code, error });

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** The app a slug belongs to among the scope's toolkits: the longest whose name starts it. */
export function toolkitOf(slug: string, toolkits: Iterable<string>): string | null {
  const upper = slug.toUpperCase();
  let best: string | null = null;
  for (const tk of toolkits) {
    if (upper.startsWith(`${tk.toUpperCase()}_`) && (best === null || tk.length > best.length)) {
      best = tk;
    }
  }
  return best;
}

/** A tool of jira, github or gitlab, by its slug: refused whatever a scope holds. */
export const ownToolkitTool = (slug: string): boolean =>
  toolkitOf(slug, REFUSED_TOOLKITS.keys()) !== null;

/** Not confirmed: Composio's MCP listing marks reading tools with MCP's readOnlyHint. */
export const readOnlyOf = (tool: Record<string, unknown>): boolean =>
  obj(tool.annotations)?.readOnlyHint === true;

/** Without `description` and `examples`, all the way down. */
function withoutWords(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutWords);
  const o = obj(value);
  if (!o) return value;
  return Object.fromEntries(
    Object.entries(o)
      .filter(([k]) => k !== 'description' && k !== 'examples')
      .map(([k, v]) => [k, withoutWords(v)]),
  );
}

/** A schema within SCHEMA_MAX: as given, else without its words, else an open object. */
export function cutSchema(schema: unknown): Record<string, unknown> {
  const given = obj(schema) ?? { type: 'object' };
  if (JSON.stringify(given).length <= SCHEMA_MAX) return given;
  const bare = obj(withoutWords(given)) ?? {};
  if (JSON.stringify(bare).length <= SCHEMA_MAX) return bare;
  return { type: 'object', additionalProperties: true };
}

const cutText = (words: string, max: number) =>
  words.length <= max ? words : `${words.slice(0, max - 1)}…`;

/**
 * The tools a scope offers, from its MCP listing: never a meta tool or one of Vitrine's own
 * connections, only a toolkit of the scope, and in read mode only a tool marked read-only.
 */
export function relayTools(listing: unknown, modes: Map<string, ScopeMode>): ComposioAgentTool[] {
  const raw = obj(listing)?.tools;
  const tools: ComposioAgentTool[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const tool = obj(item);
    const slug = typeof tool?.name === 'string' ? tool.name.trim() : '';
    if (!tool || !/^[A-Za-z0-9_-]+$/.test(slug)) continue;
    if (slug.toUpperCase().startsWith(META_PREFIX) || ownToolkitTool(slug)) continue;
    const toolkit = toolkitOf(slug, modes.keys());
    if (toolkit === null) continue;
    const readOnly = readOnlyOf(tool);
    if (modes.get(toolkit) === 'read' && !readOnly) continue;
    const name = `${readOnly ? TOOL_PREFIX.read : TOOL_PREFIX.write}${slug}`;
    if (`${MCP_SERVER_NAME}${name}`.length > NAME_MAX || seen.has(name)) continue;
    seen.add(name);
    tools.push({
      name,
      slug,
      toolkit,
      readOnly,
      description: cutText(
        typeof tool.description === 'string' ? tool.description : '',
        DESCRIPTION_MAX,
      ),
      inputSchema: cutSchema(tool.inputSchema),
    });
  }
  return tools;
}

/** The slug a relayed name carries, and the kind it claims; null for a name not relayed. */
export function slugOf(name: string): { slug: string; read: boolean } | null {
  if (name.startsWith(TOOL_PREFIX.read))
    return { slug: name.slice(TOOL_PREFIX.read.length), read: true };
  if (name.startsWith(TOOL_PREFIX.write)) {
    return { slug: name.slice(TOOL_PREFIX.write.length), read: false };
  }
  return null;
}

/**
 * The checks a call meets before Composio's listing is needed: a relayed name, never a meta tool
 * or one of Vitrine's own connections, a toolkit of the scope, and a writing tool only in all mode.
 */
export function precheck(
  name: string,
  modes: Map<string, ScopeMode>,
):
  | { toolkit: string; slug: string }
  | { code: CallOutcome; error: string; toolkit: string | null } {
  const parsed = slugOf(name);
  if (!parsed || parsed.slug === '') {
    return { code: 'refused-unknown', error: RELAY_WORDS.unknown(name), toolkit: null };
  }
  const { slug } = parsed;
  if (slug.toUpperCase().startsWith(META_PREFIX)) {
    return { code: 'refused-meta', error: RELAY_WORDS.meta, toolkit: null };
  }
  const own = toolkitOf(slug, REFUSED_TOOLKITS.keys());
  if (own !== null) return { code: 'refused-own', error: RELAY_WORDS.own(slug), toolkit: own };
  const toolkit = toolkitOf(slug, modes.keys());
  if (toolkit === null) {
    const app = slug.split('_')[0]?.toLowerCase() ?? slug;
    return { code: 'refused-scope', error: RELAY_WORDS.scope(app), toolkit: null };
  }
  if (!parsed.read && modes.get(toolkit) === 'read') {
    return { code: 'refused-mode', error: RELAY_WORDS.mode(toolkit), toolkit };
  }
  return { toolkit, slug };
}

// ------------------------------------------------------------------ the record and the caps

export interface CallRecord {
  caller: RelayCaller;
  scope: string | null;
  toolkit: string | null;
  tool: string;
  outcome: CallOutcome;
  ms: number | null;
  argsBytes: number | null;
  resultBytes: number | null;
  at: number;
}

/** One line of composio_calls: never the arguments or the result, only their sizes. */
export function recordCall(db: Db, r: CallRecord): void {
  db.insert(t.composioCalls)
    .values({
      id: newId(),
      at: r.at,
      sessionId: r.caller.sessionId,
      hostedId: r.caller.hostedId,
      projectId: r.caller.projectId,
      scope: r.scope,
      toolkit: r.toolkit,
      tool: r.tool.slice(0, 200),
      outcome: r.outcome,
      ms: r.ms,
      argsBytes: r.argsBytes,
      resultBytes: r.resultBytes,
    })
    .run();
}

/** Calls that reached Composio since `since`, one hosted session's or all. */
export function callsSince(db: Db, since: number, hostedId?: string): number {
  const row = db
    .select({ n: count() })
    .from(t.composioCalls)
    .where(
      and(
        gte(t.composioCalls.at, since),
        inArray(t.composioCalls.outcome, [...SENT]),
        ...(hostedId === undefined ? [] : [eq(t.composioCalls.hostedId, hostedId)]),
      ),
    )
    .get();
  return row?.n ?? 0;
}

/** The caps as set (design §6: 120 a session an hour, 2,000 a day for the install). */
export function caps(db: Db): { perHour: number; perDay: number } {
  const s = getSettings(db);
  return {
    perHour: s.composioCallsPerHour ?? DEFAULT_PER_HOUR,
    perDay: s.composioCallsPerDay ?? DEFAULT_PER_DAY,
  };
}

/** Why one more call is refused, in a sentence; null when it is within both caps. */
export function capReached(db: Db, hostedId: string, now: number): string | null {
  const { perHour, perDay } = caps(db);
  const hour = callsSince(db, now - HOUR_MS, hostedId);
  if (hour >= perHour) return RELAY_WORDS.perHour(hour);
  const day = callsSince(db, now - DAY_MS);
  if (day >= perDay) return RELAY_WORDS.perDay(day);
  return null;
}

// ------------------------------------------------------------------ the scope's MCP endpoint

/** Composio failing, as an outcome and a sentence for the session. */
export function failureOf(answer: ScopeFailure): {
  code: CallOutcome;
  status: 429 | 502 | 503;
  error: string;
} {
  if (answer.status === 429) return { code: 'limited', status: 429, error: answer.problem };
  if (answer.status === 401 || answer.status === 403) {
    return { code: 'key', status: 502, error: RELAY_WORDS.key };
  }
  if (answer.status === null || answer.status >= 500) {
    return { code: 'down', status: 503, error: RELAY_WORDS.down };
  }
  return { code: 'failed', status: 502, error: answer.problem };
}

/** Each scope session's MCP session (`mcp-session-id`, possibly none), once initialized. */
const initialized = new Map<string, string | null>();
let rpcId = 0;

/** For tests: forget the MCP sessions and the listings. */
export function forgetRelay(): void {
  initialized.clear();
  listings.clear();
}

const MCP_HEADERS = {
  Accept: 'application/json, text/event-stream',
  'mcp-protocol-version': PROTOCOL,
};

function post(ctx: AppsContext, s: ScopeSession, message: object, retry: boolean) {
  const mcpSession = initialized.get(s.sessionId) ?? null;
  return ctx.client.request('POST', s.mcpPath, {
    body: { jsonrpc: '2.0', ...message },
    retry,
    headers: { ...MCP_HEADERS, ...(mcpSession ? { 'mcp-session-id': mcpSession } : {}) },
  });
}

/** Not confirmed that the endpoint wants it: MCP's initialize, once a process and session. */
async function initialize(ctx: AppsContext, s: ScopeSession): Promise<ComposioAnswer> {
  if (initialized.has(s.sessionId)) return { ok: true, status: 200, body: null };
  const answer = await post(
    ctx,
    s,
    {
      id: ++rpcId,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'vitrine', version: '1' },
      },
    },
    true,
  );
  if (!answer.ok) return answer;
  initialized.set(s.sessionId, answer.mcpSession ?? null);
  await post(ctx, s, { method: 'notifications/initialized' }, false);
  return answer;
}

/** One JSON-RPC request to the scope's endpoint: its result, or what failed. */
async function rpc(
  ctx: AppsContext,
  s: ScopeSession,
  method: string,
  params: object,
  retry: boolean,
): Promise<{ result: unknown } | { rpcError: string } | ScopeFailure> {
  const ready = await initialize(ctx, s);
  if (!ready.ok) return ready;
  const answer = await post(ctx, s, { id: ++rpcId, method, params }, retry);
  if (!answer.ok) {
    // Composio forgot the MCP session: initialize again next time.
    if (answer.status === 404) initialized.delete(s.sessionId);
    return answer;
  }
  const body = obj(answer.body);
  const error = obj(body?.error);
  if (error) {
    return { rpcError: typeof error.message === 'string' ? error.message : 'the call failed' };
  }
  return { result: body?.result ?? null };
}

// A failure has a status; a listing has a problem too (its note), but no status.
const isFailure = (v: object): v is ScopeFailure => 'status' in v && 'problem' in v;

/** Each scope session's last good listing (by its configuration), and when it was read. */
const listings = new Map<string, { at: number; tools: ComposioAgentTool[] }>();

/** The scope's tools: the listing when fresh, else asked (paged), else the last good one. */
async function scopeTools(
  ctx: AppsContext,
  s: ScopeSession,
  now: number,
): Promise<{ tools: ComposioAgentTool[]; problem: string | null } | ScopeFailure> {
  const key = `${s.sessionId} ${s.configHash}`;
  const kept = listings.get(key);
  if (kept && now - kept.at < TOOLS_FRESH_MS) return { tools: kept.tools, problem: null };
  const all: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const got = await rpc(ctx, s, 'tools/list', cursor ? { cursor } : {}, true);
    if (isFailure(got)) {
      if (kept) return { tools: kept.tools, problem: failureOf(got).error };
      return got;
    }
    if ('rpcError' in got) {
      if (kept) return { tools: kept.tools, problem: got.rpcError };
      return { status: 502, problem: got.rpcError };
    }
    const result = obj(got.result);
    if (Array.isArray(result?.tools)) all.push(...result.tools);
    cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : null;
    if (!cursor) break;
  }
  const tools = relayTools({ tools: all }, s.modes);
  listings.set(key, { at: now, tools });
  return { tools, problem: null };
}

/**
 * The caller scope's listing as this process keeps it, asking Composio nothing (`vitrine access`
 * reads it): its tools and whether it is fresh (TOOLS_FRESH_MS); null when none is kept for the
 * scope's present configuration.
 */
export function keptListing(
  db: Db,
  userId: string,
  projectId: string | null,
  now: number,
): { tools: ComposioAgentTool[]; fresh: boolean } | null {
  const found = scopeFor(db, userId, projectId);
  if (!found) return null;
  const hash = configHash(scopeSessionBody(userId, found.apps));
  const row = db
    .select({ sessionId: t.composioSessions.sessionId, configHash: t.composioSessions.configHash })
    .from(t.composioSessions)
    .where(and(eq(t.composioSessions.userId, userId), eq(t.composioSessions.scope, found.scope)))
    .get();
  if (!row || row.configHash !== hash) return null;
  const kept = listings.get(`${row.sessionId} ${hash}`);
  return kept ? { tools: kept.tools, fresh: now - kept.at < TOOLS_FRESH_MS } : null;
}

/** The scope the caller's tools come from: its session made or changed first. */
async function callerSession(
  ctx: AppsContext,
  caller: RelayCaller,
): Promise<{ found: CallerScope; session: ScopeSession } | null | ScopeFailure> {
  dropEmptyScopes(ctx.db, ctx.login.userId);
  const found = scopeFor(ctx.db, ctx.login.userId, caller.projectId);
  if (!found) return null;
  const session = await scopeSession(ctx, found);
  return isFailure(session) ? session : { found, session };
}

// ------------------------------------------------------------------ what the routes answer

/** The version of the caller's list; `none` for a caller Vitrine does not host. */
export function relayVersion(ctx: Pick<AppsContext, 'db' | 'login'>, caller: RelayCaller): string {
  if (caller.hostedId === null) return 'none';
  return scopeVersion(ctx.db, ctx.login.userId, caller.projectId);
}

/** The tools the caller may use: none outside a hosted session or with no app in reach. */
export async function listRelayTools(
  ctx: AppsContext,
  caller: RelayCaller,
): Promise<RelayOutcome<ComposioAgentToolsResponse>> {
  const version = relayVersion(ctx, caller);
  if (caller.hostedId === null) {
    return { ok: true, value: { version, tools: [], problem: RELAY_WORDS.outside } };
  }
  const found = await callerSession(ctx, caller);
  if (found === null) return { ok: true, value: { version, tools: [], problem: RELAY_WORDS.none } };
  if (isFailure(found)) {
    const f = failureOf(found);
    return refuse(f.status, f.code, f.error);
  }
  const listed = await scopeTools(ctx, found.session, ctx.now?.() ?? Date.now());
  if (isFailure(listed)) {
    const f = failureOf(listed);
    return refuse(f.status, f.code, f.error);
  }
  return { ok: true, value: { version, tools: listed.tools, problem: listed.problem } };
}

const sizeOf = (v: unknown): number => {
  try {
    return JSON.stringify(v ?? null).length;
  } catch {
    return 0;
  }
};

/** A result's content within RESULT_MAX: as given, else its texts joined and cut. */
export function cutContent(content: unknown[]): unknown[] {
  if (sizeOf(content) <= RESULT_MAX) return content;
  const texts = content
    .map((c) => obj(c))
    .filter((c) => c?.type === 'text' && typeof c.text === 'string')
    .map((c) => String(c?.text))
    .join('\n');
  return [
    {
      type: 'text',
      text: `${texts.slice(0, RESULT_MAX)}\n[Vitrine cut the result at ${RESULT_MAX} characters.]`,
    },
  ];
}

/**
 * One call: checked, capped, sent once, recorded. The caller's arguments and the result pass
 * through and are never kept or logged.
 */
export async function relayCall(
  ctx: AppsContext,
  caller: RelayCaller,
  name: string,
  args: unknown,
): Promise<RelayOutcome<ComposioAgentCallResponse>> {
  const now = ctx.now?.() ?? Date.now();
  const started = performance.now();
  const argsBytes = args === undefined ? 0 : sizeOf(args);
  const line = (
    outcome: CallOutcome,
    scope: string | null,
    toolkit: string | null,
    resultBytes: number | null = null,
  ) =>
    recordCall(ctx.db, {
      caller,
      scope,
      toolkit,
      tool: name,
      outcome,
      ms:
        outcome.startsWith('refused-') || outcome === 'capped'
          ? null
          : Math.round(performance.now() - started),
      argsBytes,
      resultBytes,
      at: now,
    });
  if (caller.hostedId === null) {
    line('refused-caller', null, null);
    return refuse(403, 'refused-caller', RELAY_WORDS.outside);
  }
  if ((args !== undefined && !obj(args)) || argsBytes > ARGS_MAX) {
    line('refused-args', null, null);
    return refuse(422, 'refused-args', RELAY_WORDS.args);
  }
  dropEmptyScopes(ctx.db, ctx.login.userId);
  const found = scopeFor(ctx.db, ctx.login.userId, caller.projectId);
  const modes = toolkitModes(found?.apps ?? []);
  const checked = precheck(name, modes);
  if ('code' in checked) {
    line(checked.code, found?.scope ?? null, checked.toolkit);
    return refuse(403, checked.code, checked.error);
  }
  const scope = found?.scope ?? null;
  const capped = capReached(ctx.db, caller.hostedId, now);
  if (capped) {
    line('capped', scope, checked.toolkit);
    return refuse(429, 'capped', capped);
  }
  const ready = await callerSession(ctx, caller);
  if (ready === null) {
    line('refused-scope', scope, checked.toolkit);
    return refuse(403, 'refused-scope', RELAY_WORDS.scope(checked.toolkit));
  }
  if (isFailure(ready)) {
    const f = failureOf(ready);
    line(f.code, scope, checked.toolkit);
    return refuse(f.status, f.code, f.error);
  }
  const listed = await scopeTools(ctx, ready.session, now);
  if (isFailure(listed)) {
    const f = failureOf(listed);
    line(f.code, scope, checked.toolkit);
    return refuse(f.status, f.code, f.error);
  }
  // The listing decides last: the tool must be offered to this scope under this very name.
  const tool = listed.tools.find((x) => x.name === name);
  if (!tool) {
    const other = listed.tools.find((x) => x.slug === checked.slug);
    const code: CallOutcome = other ? 'refused-mode' : 'refused-unknown';
    line(code, scope, checked.toolkit);
    return refuse(403, code, other ? RELAY_WORDS.mode(checked.toolkit) : RELAY_WORDS.unknown(name));
  }
  const sent = await rpc(
    ctx,
    ready.session,
    'tools/call',
    { name: tool.slug, arguments: args ?? {} },
    false,
  );
  if (isFailure(sent)) {
    if (sent.status === 404) forgetScopeSession(ctx.db, ctx.login.userId, ready.session.scope);
    const f = failureOf(sent);
    line(f.code, scope, tool.toolkit);
    return refuse(f.status, f.code, f.error);
  }
  if ('rpcError' in sent) {
    line('tool-error', scope, tool.toolkit);
    return {
      ok: true,
      value: {
        content: [{ type: 'text', text: sent.rpcError }],
        isError: true,
        toolkit: tool.toolkit,
      },
    };
  }
  const result = obj(sent.result);
  const content = Array.isArray(result?.content) ? result.content : [];
  const isError = result?.isError === true;
  line(isError ? 'tool-error' : 'ok', scope, tool.toolkit, sizeOf(content));
  return { ok: true, value: { content: cutContent(content), isError, toolkit: tool.toolkit } };
}

// ------------------------------------------------------------- a mailbox through Composio

/** A mailbox through Composio's account (src/core/mail/composio.ts): the vault entry names it. */
export interface MailAccountRef {
  toolkit: string;
  accountId: string;
}

export type MailCallOutcome =
  | { ok: true; text: string; isError: boolean }
  | { ok: false; outcome: CallOutcome; error: string };

/**
 * One tool call for `vitrine mail` over a mailbox through Composio (docs/mail.md, "Through
 * Composio"). Only a name of MAIL_TOOL_NAMES (composio.ts: list, search, fetch; nothing that
 * sends, deletes, labels or marks read), only an active app of this login holding that account
 * and toolkit, within the caps (a session's hour when hosted, the install's day always); through
 * the account's own read-only session (scope `mail:<account>`), never retried. The vault's project
 * rule decided who may read the mailbox: the app's own scope is not asked. Recorded in
 * composio_calls like a relayed call, sizes only. The result is the content's text, joined.
 */
export async function mailToolCall(
  ctx: AppsContext,
  caller: RelayCaller,
  account: MailAccountRef,
  tool: string,
  args: Record<string, unknown>,
): Promise<MailCallOutcome> {
  const now = ctx.now?.() ?? Date.now();
  const started = performance.now();
  const toolkit = account.toolkit.toLowerCase();
  const scope = mailScopeOf(account.accountId);
  const line = (outcome: CallOutcome, resultBytes: number | null = null) =>
    recordCall(ctx.db, {
      caller,
      scope,
      toolkit,
      tool,
      outcome,
      ms:
        outcome.startsWith('refused-') || outcome === 'capped'
          ? null
          : Math.round(performance.now() - started),
      argsBytes: sizeOf(args),
      resultBytes,
      at: now,
    });
  const refused = (outcome: CallOutcome, error: string): MailCallOutcome => {
    line(outcome);
    return { ok: false, outcome, error };
  };
  if (!MAIL_TOOL_NAMES.has(tool) || toolkitOf(tool, [toolkit]) !== toolkit) {
    return refused('refused-unknown', RELAY_WORDS.mailTool);
  }
  const app = ctx.db
    .select()
    .from(t.composioApps)
    .where(
      and(
        eq(t.composioApps.userId, ctx.login.userId),
        eq(t.composioApps.accountId, account.accountId),
      ),
    )
    .get();
  if (app?.state !== 'active' || app.toolkit.toLowerCase() !== toolkit) {
    return refused('refused-scope', RELAY_WORDS.mailApp);
  }
  const { perDay } = caps(ctx.db);
  const capped =
    caller.hostedId !== null
      ? capReached(ctx.db, caller.hostedId, now)
      : callsSince(ctx.db, now - DAY_MS) >= perDay
        ? RELAY_WORDS.perDay(callsSince(ctx.db, now - DAY_MS))
        : null;
  if (capped) return refused('capped', capped);
  const session = await scopeSession(ctx, {
    scope,
    apps: [{ toolkit, accountId: account.accountId, mode: 'read' }],
  });
  if (isFailure(session)) {
    const f = failureOf(session);
    line(f.code);
    return { ok: false, outcome: f.code, error: f.error };
  }
  const sent = await rpc(ctx, session, 'tools/call', { name: tool, arguments: args }, false);
  if (isFailure(sent)) {
    const f = failureOf(sent);
    line(f.code);
    return { ok: false, outcome: f.code, error: f.error };
  }
  if ('rpcError' in sent) {
    line('tool-error');
    return { ok: true, text: sent.rpcError, isError: true };
  }
  const result = obj(sent.result);
  const content = Array.isArray(result?.content) ? result.content : [];
  const isError = result?.isError === true;
  line(isError ? 'tool-error' : 'ok', sizeOf(content));
  const text = content
    .map((c) => {
      const o = obj(c);
      return o?.type === 'text' && typeof o.text === 'string' ? o.text : '';
    })
    .join('');
  return { ok: true, text, isError };
}

/** The doctor's line: scopes with a session, calls in the last 24 hours, the caps. */
export function relayDoctorLine(db: Db, userId: string | null, now = Date.now()): string {
  const { perHour, perDay } = caps(db);
  const sessions = userId
    ? db
        .select({ id: t.composioSessions.id })
        .from(t.composioSessions)
        .where(eq(t.composioSessions.userId, userId))
        .all().length
    : 0;
  const day = callsSince(db, now - DAY_MS);
  return (
    `${sessions} scope${sessions === 1 ? '' : 's'} with app tools; ${day} call${day === 1 ? '' : 's'} ` +
    `in the last 24 hours; caps ${perHour} a session an hour, ${perDay} a day`
  );
}
