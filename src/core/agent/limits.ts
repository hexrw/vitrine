// The Claude plan's limits as Claude Code's Agent SDK reports them (docs/usage.md, "Plan limits"):
// how much of the 5-hour window, the week and each model's week is used, and when each resets.
// Two sources, both on a Query Vitrine opens: the SDK's experimental usage method (the data behind
// Claude Code's /usage screen, which Claude Code reads from the claude.ai usage endpoint with its
// own login) and the rate-limit event a turn's stream carries when the figures change.
//
// The method's name and every field name of both live in this file and are read defensively:
// every field may be absent, an unknown window is kept as `other` with its key, and nothing here
// throws into a caller, so a renamed SDK is a change of one line. Nothing here reads a token, the
// Keychain or a credential file, or calls an Anthropic endpoint itself.
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { accountKey, accountLabel } from '../../shared/plan-accounts.ts';
import type {
  PlanLimitKind,
  PlanLimitSeverity,
  PlanLimits,
  PlanLimitsRead,
  PlanLimitWindow,
} from '../../shared/types.ts';
import { NO_LOGIN } from './claude.ts';
import type { AgentSdk } from './driver.ts';

/**
 * The Query's method behind /usage. Experimental: the SDK says its name will change once the API
 * is stable, and that it may be removed. Absent, the limits are `unsupported`.
 */
export const USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET';
/** The Query's description of the login (AccountInfo): an email, an organization, a plan. */
const ACCOUNT_METHOD = 'accountInfo';
/** The longest a read waits for the usage method's answer. */
export const READ_DEADLINE_MS = 15_000;
/** The longest it waits for the login's description after that. */
const ACCOUNT_DEADLINE_MS = 2000;

type Fields = Record<string, unknown>;

const fieldsOf = (v: unknown): Fields | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Fields) : null;
const numberOf = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
const textOf = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 200) : null;
const percentOf = (v: number): number => Math.min(100, Math.max(0, v));

/** A time as an ISO string, seconds or milliseconds since the epoch; null when it is none. */
export function timeOf(v: unknown): number | null {
  const n = numberOf(v);
  if (n !== null) return n > 0 ? (n < 1e12 ? n * 1000 : n) : null;
  const s = textOf(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** The windows the SDK names, by its key; any other key holding a window is kept as `other`. */
const NAMED: Record<string, { kind: PlanLimitKind; label: string }> = {
  five_hour: { kind: 'five-hour', label: '5-hour window' },
  seven_day: { kind: 'weekly', label: 'Weekly' },
  seven_day_opus: { kind: 'weekly-model', label: 'Opus' },
  seven_day_sonnet: { kind: 'weekly-model', label: 'Sonnet' },
  seven_day_oauth_apps: { kind: 'other', label: 'Weekly, apps' },
  seven_day_overage_included: { kind: 'other', label: 'Weekly, extra usage included' },
  overage: { kind: 'other', label: 'Extra usage' },
};
/** Keys of `rate_limits` that are not one window. */
const PER_MODEL = 'model_scoped';
const NOT_A_WINDOW = new Set([PER_MODEL, 'extra_usage']);
const ORDER: readonly PlanLimitKind[] = ['five-hour', 'weekly', 'weekly-model', 'other'];

/** The kind and label of a window the source calls `key`. */
export function windowName(key: string): { kind: PlanLimitKind; label: string } {
  return NAMED[key] ?? { kind: 'other', label: key.replace(/_/g, ' ') };
}

function severityOf(v: unknown): PlanLimitSeverity | null {
  return v === 'normal' || v === 'warning' || v === 'critical' ? v : null;
}

/** One window of the usage method's answer; null when it holds no share used. */
function windowOf(
  key: string,
  name: { kind: PlanLimitKind; label: string },
  value: unknown,
  readAt: number,
): PlanLimitWindow | null {
  const w = fieldsOf(value);
  // utilization, not utilization_precise: the SDK says only the first tells a limit reached.
  const used = numberOf(w?.utilization);
  if (!w || used === null) return null;
  return {
    key,
    kind: name.kind,
    label: name.label,
    usedPercent: percentOf(used),
    resetsAt: timeOf(w.resets_at),
    severity: severityOf(w.severity),
    readAt,
  };
}

/**
 * The usage method's answer (SDKControlGetUsageResponse) and the login's description
 * (AccountInfo, or null) as Vitrine's PlanLimits, or why there are none.
 */
export function planLimitsOf(response: unknown, account: unknown, now: number): PlanLimitsRead {
  const r = fieldsOf(response);
  if (!r) return { ok: false, reason: 'unavailable', detail: 'Claude Code gave no answer' };
  const a = fieldsOf(account);
  const plan = textOf(r.subscription_type) ?? textOf(a?.subscriptionType);
  const provider = textOf(a?.apiProvider);
  const limits = fieldsOf(r.rate_limits);
  if (!limits) {
    // false: an API key, Bedrock, Vertex, or a login without the profile scope (a setup token).
    if (r.rate_limits_available === false || (provider !== null && provider !== 'firstParty')) {
      return plan
        ? {
            ok: false,
            reason: 'unavailable',
            detail: 'this login cannot read the plan’s limits (it lacks the profile scope)',
          }
        : { ok: false, reason: 'not-a-subscription' };
    }
    return { ok: false, reason: 'unavailable', detail: 'the usage endpoint answered nothing' };
  }
  const windows: PlanLimitWindow[] = [];
  for (const [key, value] of Object.entries(limits)) {
    if (key === PER_MODEL && Array.isArray(value)) {
      for (const row of value) {
        const label = textOf(fieldsOf(row)?.display_name);
        if (!label) continue;
        const w = windowOf(`model:${label}`, { kind: 'weekly-model', label }, row, now);
        if (w) windows.push(w);
      }
    } else if (!NOT_A_WINDOW.has(key)) {
      const w = windowOf(key, windowName(key), value, now);
      if (w) windows.push(w);
    }
  }
  // Stable: five hours first, then the week, the models' weeks and the rest, each in its order.
  windows.sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind));
  const named = { email: textOf(a?.email), organization: textOf(a?.organization) };
  const label = named.email ?? named.organization;
  // The key and the short label the readings of several accounts are kept and shown by.
  const key = accountKey(named);
  return {
    ok: true,
    limits: {
      readAt: now,
      account: label,
      plan,
      windows,
      ...(key ? { accountKey: key, accountLabel: accountLabel(named) } : {}),
    } satisfies PlanLimits,
  };
}

/** Why a read failed, from what it threw. */
export function failureOf(error: unknown): PlanLimitsRead {
  const said = (error instanceof Error ? error.message : String(error)).slice(0, 300);
  return NO_LOGIN.test(said)
    ? { ok: false, reason: 'no-login', detail: said }
    : { ok: false, reason: 'unavailable', detail: said };
}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Calls the method `name` of `target` when it has one; undefined when it has none. */
function callOf(target: object, name: string, arg?: unknown): Promise<unknown> | undefined {
  const method = (target as Fields)[name];
  if (typeof method !== 'function') return undefined;
  const answer: unknown = arg === undefined ? method.call(target) : method.call(target, arg);
  return Promise.resolve(answer);
}

/**
 * The plan's limits, asked of an open Query (an SDK Query while its claude runs). Never throws:
 * a Query without the method is `unsupported`; nothing is sent as a model turn in its place.
 */
export async function readPlanLimits(
  query: object,
  options: { now?: () => number; deadlineMs?: number } = {},
): Promise<PlanLimitsRead> {
  const now = options.now ?? Date.now;
  let asked: Promise<unknown> | undefined;
  try {
    // skipBehaviors: no scan of the last seven days' transcripts, which the limits do not need.
    asked = callOf(query, USAGE_METHOD, { skipBehaviors: true });
  } catch (error) {
    return failureOf(error);
  }
  if (!asked) return { ok: false, reason: 'unsupported' };
  try {
    const response = await within(asked, options.deadlineMs ?? READ_DEADLINE_MS);
    let account: unknown = null;
    try {
      const told = callOf(query, ACCOUNT_METHOD);
      account = told ? await within(told, ACCOUNT_DEADLINE_MS) : null;
    } catch {
      account = null;
    }
    return planLimitsOf(response, account, now());
  } catch (error) {
    return failureOf(error);
  }
}

// ------------------------------------------------------------ the rate-limit event

export type LimitStatus = 'allowed' | 'allowed_warning' | 'rejected';

/** What a turn's `rate_limit_event` says (SDKRateLimitInfo), as the driver's `limit` event. */
export interface LimitInfo {
  status: LimitStatus;
  /** When the window resets, ms since the epoch. */
  resetsAt: number | null;
  /** The window: five_hour, seven_day, seven_day_opus... as Claude Code names it. */
  rateLimitType: string | null;
  /** The share of it used, 0 to 100, when the event carries one. */
  usedPercent: number | null;
}

/**
 * A rate_limit_event's rate_limit_info; null when its status is none of the three. Its
 * `utilization` has no unit in the SDK's types: a figure of 1 or less is read as a fraction.
 */
export function limitInfoOf(info: unknown): LimitInfo | null {
  const i = fieldsOf(info);
  const status = i?.status;
  if (status !== 'allowed' && status !== 'allowed_warning' && status !== 'rejected') return null;
  const used = numberOf(i?.utilization);
  return {
    status,
    resetsAt: timeOf(i?.resetsAt),
    rateLimitType: textOf(i?.rateLimitType),
    usedPercent: used === null ? null : percentOf(used <= 1 ? used * 100 : used),
  };
}

/**
 * The window an event is about, merged into what was known of it (`known`, the same key);
 * null when the event names no window or nothing gives a share used.
 */
export function windowOfEvent(
  event: LimitInfo,
  known: PlanLimitWindow | null,
  now: number,
): PlanLimitWindow | null {
  const key = event.rateLimitType;
  if (!key) return null;
  const used =
    event.usedPercent ?? (event.status === 'rejected' ? 100 : (known?.usedPercent ?? null));
  if (used === null) return null;
  const name = known ?? windowName(key);
  return {
    key,
    kind: name.kind,
    label: name.label,
    usedPercent: used,
    resetsAt: event.resetsAt ?? known?.resetsAt ?? null,
    severity:
      event.status === 'rejected'
        ? 'critical'
        : event.status === 'allowed_warning'
          ? 'warning'
          : 'normal',
    readAt: now,
  };
}

// ------------------------------------------------------------ a Query of its own

export interface ReadAloneOptions {
  sdk: AgentSdk;
  /** The claude to run. */
  claude: string;
  cwd: string;
  /** The claude process's environment (agentEnv): the machine's login, no API key. */
  env: Record<string, string>;
  /** How to start claude (foregroundSpawn), or null for the SDK's own way. */
  spawn?: ((o: SpawnOptions) => SpawnedProcess) | null;
  stderr?: (text: string) => void;
  now?: () => number;
  deadlineMs?: number;
}

/**
 * The limits read on a Query opened only for them: claude starts with nothing to say (no prompt is
 * ever sent), no tools, no MCP servers, no setting sources and no transcript kept, is asked, and
 * is closed at once. Never throws.
 */
export async function readPlanLimitsAlone(o: ReadAloneOptions): Promise<PlanLimitsRead> {
  let stop = () => {};
  const stopped = new Promise<void>((resolve) => {
    stop = resolve;
  });
  // Streaming input that never gives a message: the process stays open for control requests only.
  const nothing: AsyncIterable<never> = {
    [Symbol.asyncIterator]: () => ({
      next: () => stopped.then(() => ({ done: true as const, value: undefined })),
    }),
  };
  let query: ReturnType<AgentSdk['query']> | null = null;
  try {
    query = o.sdk.query({
      prompt: nothing,
      options: {
        pathToClaudeCodeExecutable: o.claude,
        cwd: o.cwd,
        env: o.env,
        settingSources: [],
        tools: [],
        skills: [],
        mcpServers: {},
        strictMcpConfig: true,
        allowedTools: [],
        permissionMode: 'dontAsk',
        persistSession: false,
        maxTurns: 1,
        ...(o.stderr ? { stderr: o.stderr } : {}),
        ...(o.spawn ? { spawnClaudeCodeProcess: o.spawn } : {}),
      },
    });
    // Its messages are read and dropped, so none waits on this side.
    const messages = query;
    void (async () => {
      try {
        for await (const _message of messages) {
          // nothing to do with them
        }
      } catch {
        // ends with the close below
      }
    })();
    return await readPlanLimits(query, {
      ...(o.now ? { now: o.now } : {}),
      ...(o.deadlineMs ? { deadlineMs: o.deadlineMs } : {}),
    });
  } catch (error) {
    return failureOf(error);
  } finally {
    stop();
    try {
      query?.close();
    } catch {
      // already ended
    }
  }
}
