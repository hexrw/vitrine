// Why a routine's run failed, and what follows from it (docs/scheduling.md, "When a run fails"): a
// failure that passes by itself is tried once more after a wait and counts for nothing, one that
// cannot pass pauses the routine at once, any other counts toward the three that pause it. Plain
// functions of the facts; the runner (src/server/routine-runner.ts) hands them in.
import { lastTurn, stoppedBySleep, timeOf } from './after-sleep.ts';
import { type Gap, MINUTE } from './schedule.ts';

/** Where it failed: its check, starting its session, its session's turn, its command, or its session said so. */
export type FailureStep = 'check' | 'start' | 'session' | 'command' | 'said';

/** What was the matter, where that is known. */
export type FailureCause =
  | 'network'
  | 'overload'
  | 'limit'
  | 'machine'
  | 'folder'
  | 'missing'
  | 'barred'
  | 'login'
  | 'model';

/** passes: by itself; lasts: until a person does something; counts: nobody can tell. */
export type FailureKind = 'passes' | 'lasts' | 'counts';

export interface FailureFacts {
  step: FailureStep;
  /** What is told of it. */
  words: string;
  /** A word that names the cause: Vitrine's own (`folder`, `unread`, `barred`, `held`, `daemon`) or Claude Code's for a request. */
  code?: string | null;
  /** The exit of the check or the command. */
  exit?: number | null;
  /** The end of what the check or the command printed. */
  printed?: string | null;
  /** For a limit: when it resets. */
  until?: number | null;
}

const KINDS: Record<FailureCause, FailureKind> = {
  network: 'passes',
  overload: 'passes',
  limit: 'passes',
  machine: 'passes',
  folder: 'lasts',
  missing: 'lasts',
  barred: 'lasts',
  login: 'lasts',
  model: 'lasts',
};

/** The words that name a cause: an open set, one line for each Claude Code adds or changes. */
const CODES: Record<string, FailureCause> = {
  folder: 'folder',
  unread: 'missing',
  barred: 'barred',
  held: 'machine',
  daemon: 'machine',
  connection_failed: 'network',
  overloaded: 'overload',
  server_error: 'overload',
  rate_limit: 'overload',
  usage_limit_reached: 'limit',
  authentication_failed: 'login',
  oauth_org_not_allowed: 'login',
  account_on_hold: 'login',
  verification_required: 'login',
  billing_error: 'login',
  cloud_credential_error: 'login',
  model_not_found: 'model',
};

/** What the shell exits with for a command it cannot run, or cannot find. */
const NOT_FOUND: readonly number[] = [126, 127];

const NETWORK =
  /\b(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)\b|network (?:error|is unreachable|is down)|connection (?:error|failed|refused|reset|timed out)|fetch failed|could not resolve host|temporary failure in name resolution|socket hang up/i;
const OVERLOAD = /\boverloaded\b|too many requests|\b(?:429|502|503|529)\b/i;
const LIMIT = /usage limit|limit reached|out of extra usage/i;
const LOGIN =
  /not logged in|run \/login|failed to authenticate|invalid api key|authentication_error|oauth (?:token|session)|login (?:has )?expired/i;

/** The last lines of an output: what a program says as it gives up. */
const lastLines = (text: string, n = 5): string => text.trimEnd().split('\n').slice(-n).join('\n');

/**
 * What was the matter, or null when nobody can tell. A session's own words are never read for it:
 * "the login page fails" is its work, not Vitrine's login. Of what a program printed only the
 * causes that pass are read, so that a word in an output never pauses a routine.
 */
export function causeOf(f: FailureFacts): FailureCause | null {
  if (f.step === 'said') return null;
  if (f.code && Object.hasOwn(CODES, f.code)) return CODES[f.code] ?? null;
  if (f.step === 'check' || f.step === 'command') {
    if (f.exit !== null && f.exit !== undefined && NOT_FOUND.includes(f.exit)) return 'missing';
    const said = lastLines(f.printed ?? '');
    return NETWORK.test(said) ? 'network' : OVERLOAD.test(said) ? 'overload' : null;
  }
  if (LOGIN.test(f.words)) return 'login';
  if (LIMIT.test(f.words)) return 'limit';
  if (NETWORK.test(f.words)) return 'network';
  return OVERLOAD.test(f.words) ? 'overload' : null;
}

export function failureKind(f: FailureFacts): FailureKind {
  const cause = causeOf(f);
  return cause === null ? 'counts' : KINDS[cause];
}

/** How long a failure that passes is waited out, by how many runs in a row failed so before it. */
export const PASS_WAITS_MS = [5 * MINUTE, 15 * MINUTE, 30 * MINUTE, 60 * MINUTE] as const;
/** A session run that could not start, for a reason nobody can tell, is tried again after these. */
export const RETRY_AFTER_MS = [5 * MINUTE, 30 * MINUTE] as const;
/** After a limit's reset, whose time can be some seconds early. */
const AFTER_RESET_MS = MINUTE;

export interface FailedRun {
  failure: FailureFacts;
  /** The owner's Run now: they are there and see it, so nothing is tried again. */
  trigger: 'schedule' | 'now' | 'retry';
  attempt: number;
  /** Runs before it, in a row, that failed for a reason that passes; their retries not counted. */
  passedOver: number;
  now: number;
  /** Its next time by its rule, or its end: a retry comes before it or not at all. */
  before: number | null;
  /** Its session goes on by itself once a plan limit resets: another run would double its work. */
  goesOn?: boolean;
}

export type AfterFailure =
  /** One more run at `at`; `tell`: the Inbox hears of this one already. */
  | { do: 'retry'; at: number; tell: boolean }
  /** Nothing more, and it is not counted. */
  | { do: 'leave' }
  /** The routine pauses at once. */
  | { do: 'pause' }
  /** One of the three in a row that pause it. */
  | { do: 'count' };

export function afterFailure(run: FailedRun): AfterFailure {
  const { failure: f, trigger, attempt, now } = run;
  const kind = failureKind(f);
  if (kind === 'lasts') return { do: 'pause' };
  if (kind === 'counts') {
    const wait = f.step === 'start' ? RETRY_AFTER_MS[attempt - 1] : undefined;
    return wait === undefined || trigger === 'now'
      ? { do: 'count' }
      : { do: 'retry', at: now + wait, tell: true };
  }
  if (trigger === 'now' || attempt > 1 || run.goesOn) return { do: 'leave' };
  const wait = PASS_WAITS_MS[Math.min(run.passedOver, PASS_WAITS_MS.length - 1)] ?? 0;
  const reset = f.until ? f.until + AFTER_RESET_MS : 0;
  const at = Math.max(now + wait, reset);
  return run.before !== null && at >= run.before
    ? { do: 'leave' }
    : { do: 'retry', at, tell: false };
}

// ------------------------------------------------------------- a turn an error ended

type Entry = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const isEntry = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The failure a transcript's end shows: the last turn of its main chain, no older than `since`, is
 * the entry Claude Code writes when a request failed for good. Null for a turn that ended as turns do,
 * and for one this computer's sleep cut (`gaps`, `sdk`: stoppedBySleep), which is carried on.
 */
export function failedTurn(
  entries: readonly unknown[],
  since: number,
  gaps: readonly Gap[] = [],
  sdk = false,
): FailureFacts | null {
  const last = lastTurn(entries);
  if (last?.type !== 'assistant' || last.isApiErrorMessage !== true) return null;
  const at = timeOf(last);
  if (at === null || at < since || stoppedBySleep(last, gaps, sdk)) return null;
  const quota = isEntry(last.quotaLimits) ? last.quotaLimits : null;
  const codes = [str(last.apiError), str(last.error)].filter((c) => c !== null);
  const content = isEntry(last.message) ? last.message.content : null;
  const text = (Array.isArray(content) ? content : [])
    .map((part) => (isEntry(part) ? (str(part.text) ?? '') : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const limited = quota?.status === 'rejected';
  const reset = typeof quota?.resetsAt === 'number' ? quota.resetsAt : null;
  return {
    step: 'session',
    words: text.slice(0, 200) || 'Claude’s request failed',
    code: limited
      ? 'usage_limit_reached'
      : (codes.find((c) => Object.hasOwn(CODES, c)) ?? codes[0] ?? null),
    // Seconds since the epoch, as Claude Code writes them; milliseconds are taken too.
    until: reset === null ? null : reset < 1e12 ? reset * 1000 : reset,
  };
}
