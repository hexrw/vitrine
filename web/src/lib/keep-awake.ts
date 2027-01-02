// Keep this Mac awake's words on the Settings page (docs/remote.md, "While the Mac sleeps"): the
// line beside it, its explanation, the time it ends, and whether Remote access shows its quiet line.
// Plain functions, no DOM.
import { awakeSays, awakeUntil } from '@shared/keep-awake';
import { SETTINGS } from '@shared/settings-registry';
import { momentText } from '@shared/time-format';
import type { KeepAwakeState } from '@shared/types';
import { clockTime, formatDateTime, language, timePrefsNow } from './format';
import { KEEP_MAC_AWAKE as W } from './glossary-settings';

/** What it does now, in one line: "Awake: 3 sessions working; lets go 5 min after they rest." */
export function keepAwakeLine(s: KeepAwakeState, now = Date.now(), locale = language()): string {
  const when = (at: number) => momentText(at, now, timePrefsNow(), locale);
  const { word, why } = awakeSays(s, when);
  if (word === 'off') return W.off;
  if (word === 'awake' && s.why === 'always') return W.always(s.until ? when(s.until) : null);
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}: ${why}.`;
}

/** Its explanation: what it does and does not, what it costs, and what it does right now. */
export const keepAwakeExplained = (
  s: KeepAwakeState | undefined,
  now = Date.now(),
): readonly (readonly [string, string])[] => [
  W.explain.does,
  W.explain.not,
  W.explain.costs,
  [W.explain.now, s ? keepAwakeLine(s, now) : W.reading],
];

/** The hours its end can be chosen in. */
export const UNTIL_HOURS = [1, 2, 4, 8] as const;

/** What the chooser of its end shows: no end, or the moment that is set. */
export const untilChoice = (text: string): string => (awakeUntil(text) === null ? 'none' : 'set');

/** The moment it ends, or ended: "Until 20:00", with the day when it is not today. */
export function untilWords(text: string, now: number, locale = language()): string {
  const at = awakeUntil(text);
  if (at === null) return W.until.none;
  const today = new Date(at).toDateString() === new Date(now).toDateString();
  const when = today ? clockTime(at, locale) : formatDateTime(at, { weekday: true, now, locale });
  return at <= now ? W.until.ended(when) : W.until.set(when);
}

/**
 * Remote access's quiet line: shown while remote access is on and nothing keeps this Mac awake
 * (not while the state is not read yet).
 */
export const remoteMacSleeps = (remoteOn: boolean, s: KeepAwakeState | undefined): boolean =>
  remoteOn && s !== undefined && !s.holding;

/** Where Keep this Mac awake's rows are on the Settings page: Remote access's line links there. */
export const KEEP_MAC_AWAKE_ANCHOR = 'keep-mac-awake';

/** The setting's own name, from the registry: the link's words. */
export const KEEP_MAC_AWAKE_LABEL =
  SETTINGS.find((def) => def.key === 'keepMacAwake')?.label ?? 'Keep this Mac awake';
