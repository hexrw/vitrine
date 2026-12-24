// How full a session's context is, in words and a colour step, the same on every surface: the
// Sessions list's rows, the terminal's and the chat's bar, the State section and the send confirm.
// The figure comes from the server (HostedSession.context, sessionContext in src/core/compact.ts);
// the share is counted in the window the compaction reminders count in. Plain data, no DOM.
import type { ColdSend } from '@shared/cold-send';
import { tokensWords } from './format';
import { COLD, CONTEXT } from './glossary-context';
import { BUILT_IN_COMMANDS } from './slash-commands';

/**
 * calm: below half the window. half: from half, below the first compaction reminder (the setting
 * compactRemindAt). warn: from the reminder. full: near where Claude Code compacts by itself
 * (FULL_AT, or ten points past the reminder when that is set higher).
 */
export type ContextStep = 'calm' | 'half' | 'warn' | 'full';

/**
 * Each step's ink: text and meter. Class names, so the rows' contrast test (session-row.test.ts)
 * reads what is drawn: each holds 4.5:1 on every row look and on the bars.
 */
export const CONTEXT_INK: Record<ContextStep, string> = {
  calm: 'text-muted-foreground',
  half: 'text-foreground',
  warn: 'text-waiting-ink',
  full: 'text-destructive',
};

/** The share from which the meter says the context is nearly full. */
export const FULL_AT = 85;

export interface ContextFigure {
  /** "571k". */
  short: string;
  /** "571,204". */
  exact: string;
  /** Of the window, rounded, at most 100; null when the window is unknown. */
  percent: number | null;
  step: ContextStep;
  /** "Context 571,204 of 1,000,000 tokens, 57%": the tooltip and the accessible name. */
  long: string;
}

/** The share of the window, as the State section and the reminders round it. */
export const contextPercent = (tokens: number, window: number | null | undefined): number | null =>
  window && window > 0 ? Math.min(100, Math.round((tokens / window) * 100)) : null;

/** Which colour step a share is at, with the reminder's threshold (a percentage). */
export function contextStep(percent: number | null, remindAt = 60): ContextStep {
  if (percent === null) return 'calm';
  const full = Math.min(95, Math.max(FULL_AT, remindAt + 10));
  if (percent >= full) return 'full';
  if (percent >= remindAt) return 'warn';
  return percent >= 50 ? 'half' : 'calm';
}

/** What the warning colours mean, in words for the tooltip; null below the first reminder. */
export const contextMeaning = (step: ContextStep): string | null =>
  step === 'full' ? CONTEXT.nearlyFull : step === 'warn' ? CONTEXT.pastReminder : null;

/** The figure; null when nothing is known (never a zero). */
export function contextFigure(
  context: { tokens: number; window: number | null } | null | undefined,
  remindAt = 60,
  locale = 'en-US',
): ContextFigure | null {
  if (!context || !(context.tokens > 0)) return null;
  const { tokens, window } = context;
  const exact = tokens.toLocaleString(locale);
  const percent = contextPercent(tokens, window);
  return {
    short: tokensWords(tokens),
    exact,
    percent,
    step: contextStep(percent, remindAt),
    long:
      percent !== null && window
        ? CONTEXT.long(exact, window.toLocaleString(locale), percent)
        : CONTEXT.longNoWindow(exact),
  };
}

/**
 * What sending now costs, in words someone who never heard of a prompt cache follows: the same in
 * the chat's confirm, the terminal's notice and To do's answer box. Null while the cache is warm.
 */
export function coldWords(cold: Pick<ColdSend, 'cache' | 'asleep' | 'tokens'>): string | null {
  if (cold.cache === 'warm') return null;
  if (cold.cache === 'unknown') return COLD.unknown;
  if (cold.tokens === null) return cold.asleep ? COLD.asleepNoSize : COLD.expiredNoSize;
  const n = tokensWords(cold.tokens);
  return cold.asleep ? COLD.asleep(n) : COLD.expired(n);
}

/** Claude Code's own commands that reach no model, or are what the send confirm offers instead. */
const NEVER_ASKS = new Set([
  'clear',
  'compact',
  ...BUILT_IN_COMMANDS.filter((c) => c.screen).map((c) => c.name),
]);

/**
 * Whether sending `text` has Claude read the conversation, so that a cache gone makes it costly
 * (the chat's send confirm asks only then). A command Claude Code runs itself does not: one that
 * opens a screen of its own (with its arguments it sets a value, still no model), /clear; nor
 * /compact, which is what the confirm offers in its place. A skill's command does.
 */
export function sendReadsContext(text: string): boolean {
  const name = /^\/([\w:-]+)(?:\s|$)/.exec(text.trim())?.[1];
  return !(name && NEVER_ASKS.has(name));
}
