// Whether Claude's turn is over, read from the end of the transcript (docs/compaction.md). Claude
// Code's live file says `shell` while a command of the session runs in the background, which reads as
// working everywhere: a session that keeps a server up would never be idle. Its transcript knows
// better: the last thing in it is a finished reply, and nothing is asked of a tool.
import { endEntries, lastTurn, timeOf } from './after-sleep.ts';
import { tail } from './compact.ts';

/** A reply that ends so goes on: a tool runs, or the model asked for another round. */
const GOES_ON: readonly unknown[] = ['tool_use', 'pause_turn'];
/** What Claude Code writes when the person stopped it. */
const INTERRUPTED = /^\[Request interrupted by user/;
/** Of a command of Claude Code's own (/model, /login): nothing answers it. */
const LOCAL = /^\s*<(?:command-name|local-command-)/;

/** The end read first, and at most, for the last turn. */
const FIRST_READ = 64 << 10;
const LAST_READ = 1 << 20;

/** The transcript's entries from its last turn on; empty when there is none, or no file. */
export function transcriptEnd(path: string | null): unknown[] {
  if (!path) return [];
  for (const bytes of [FIRST_READ, LAST_READ]) {
    const read = tail(path, bytes);
    if (!read) return [];
    const entries = endEntries(read.text.toString('utf8'), read.whole);
    if (entries.length > 0 || read.whole) return entries;
  }
  return [];
}

type Block = { type?: unknown; text?: unknown };
const blocksOf = (content: unknown): Block[] => (Array.isArray(content) ? content : []);
const firstText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  const found = blocksOf(content).find((part) => typeof part?.text === 'string');
  return typeof found?.text === 'string' ? found.text : '';
};
const contentOf = (entry: { message?: unknown }): unknown =>
  (entry.message as { content?: unknown } | undefined)?.content;

/** The last turn of these entries is over: a finished reply, an error in its place, or a summary. */
export function turnOver(entries: readonly unknown[]): boolean {
  const last = lastTurn(entries);
  if (!last) return false;
  if (last.type === 'user') {
    const said = firstText(contentOf(last));
    // What a compaction leaves behind; the person stopped it; a command nothing answers.
    return last.isCompactSummary === true || INTERRUPTED.test(said) || LOCAL.test(said);
  }
  if (last.isApiErrorMessage === true) return true;
  const stop = (last.message as { stop_reason?: unknown } | undefined)?.stop_reason;
  if (GOES_ON.includes(stop) || blocksOf(contentOf(last)).some((b) => b?.type === 'tool_use'))
    return false;
  // Some builds write no reason on the reply, but how long the turn took after it.
  return (
    typeof stop === 'string' ||
    entries.some((e) => (e as { subtype?: unknown } | null)?.subtype === 'turn_duration')
  );
}

/**
 * What ended a response in place of a reply. login, billing, model: only the owner can put it right;
 * limit: a usage limit; cut: all else (the computer slept, the connection or the server broke).
 */
export type TurnError = 'login' | 'billing' | 'model' | 'limit' | 'cut';

const ERRORS: Readonly<Record<string, TurnError>> = {
  authentication_failed: 'login',
  oauth_org_not_allowed: 'login',
  account_on_hold: 'login',
  verification_required: 'login',
  cloud_credential_error: 'login',
  billing_error: 'billing',
  model_not_found: 'model',
  usage_limit_reached: 'limit',
};
export interface TurnEnd {
  over: boolean;
  at: number | null;
  error: TurnError | null;
  /** The person stopped it. */
  interrupted: boolean;
}

/** How the transcript's last turn stands. */
export function endOfTurn(entries: readonly unknown[]): TurnEnd {
  const last = lastTurn(entries);
  const known = (value: unknown) =>
    typeof value === 'string' && Object.hasOwn(ERRORS, value) ? ERRORS[value] : undefined;
  const error =
    last?.isApiErrorMessage === true
      ? (known(last.apiError) ??
        known(last.error) ??
        (last.error === 'rate_limit' ? 'limit' : 'cut'))
      : null;
  return {
    over: turnOver(entries),
    at: last ? timeOf(last) : null,
    error,
    interrupted: last?.type === 'user' && INTERRUPTED.test(firstText(contentOf(last))),
  };
}
