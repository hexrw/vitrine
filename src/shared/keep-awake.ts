// Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): what the page and `vitrine doctor`
// both say of it, in one line, and the time it ends, as the setting `keepAwakeUntil` keeps it.
// What holds and when is decided in src/core/keep-awake.ts.
import type { KeepAwakeState, KeepMacAwake } from './types.ts';

/** After the last session rests it holds this long, so a pause between two turns changes nothing. */
export const AWAKE_LINGER_MS = 5 * 60_000;

const LINGER = `${AWAKE_LINGER_MS / 60_000} min`;

// ------------------------------------------------------------------ the time it ends

const UNTIL = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

const two = (n: number) => String(n).padStart(2, '0');

/** The setting's text as an instant, in this computer's own time; null: no end. */
export function awakeUntil(text: string | null | undefined): number | null {
  const m = UNTIL.exec(text?.trim() ?? '');
  if (!m) return null;
  const [y, mon, d, h, min] = m.slice(1).map(Number) as [number, number, number, number, number];
  const at = new Date(y, mon - 1, d, h, min).getTime();
  return Number.isNaN(at) ? null : at;
}

/** An instant as the setting keeps it, to the minute: one within a minute counts as the next. */
export function untilText(at: number): string {
  const d = new Date(Math.ceil(at / 60_000) * 60_000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The next time the clock says `HH:MM`: today, or tomorrow once that has passed. */
export function nextClock(clock: string, now: number): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clock.trim());
  if (!m) return null;
  const d = new Date(now);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

// ------------------------------------------------------------------ what it says

export interface AwakeSays {
  word: 'off' | 'awake' | 'not holding' | 'could not hold';
  /** Why, as the rest of the line; empty for off. */
  why: string;
}

const sessions = (n: number) => (n === 1 ? '1 session' : `${n} sessions`);

/** What the setting waits for, said when it is not so. */
export function idleWords(choice: KeepMacAwake): string {
  if (choice === 'sessions') return 'nothing is working';
  if (choice === 'remote') return 'remote access is off';
  return 'nothing is working and remote access is off';
}

/**
 * What it does now and why: "awake: 3 sessions working; lets go 5 min after they rest". `when` says
 * an instant the reader's way, and knows whether the day has to be named.
 */
export function awakeSays(s: KeepAwakeState, when: (at: number) => string): AwakeSays {
  const ends = s.until ? `; ends ${when(s.until)}` : '';
  const held = (why: string): AwakeSays => ({ word: 'awake', why: `${why}${ends}` });
  const not = (why: string): AwakeSays => ({ word: 'not holding', why });
  switch (s.why) {
    case 'off':
      return { word: 'off', why: '' };
    case 'always':
      return held('always');
    case 'working':
      return held(
        `${sessions(s.working)} working; lets go ${LINGER} after ${s.working === 1 ? 'it rests' : 'they rest'}`,
      );
    case 'routine':
      return held(`a routine is running; lets go ${LINGER} after it ends`);
    case 'wake-up':
      return held(s.dueAt ? `a wake-up is due ${when(s.dueAt)}` : 'a wake-up is due');
    case 'long':
      return held(
        s.longWaiting === 1
          ? 'a long-living session is about to go on'
          : `${s.longWaiting ?? 0} long-living sessions are about to go on`,
      );
    case 'resting':
      return held(
        `the last work has ended; lets go ${s.restsUntil ? when(s.restsUntil) : 'in a few minutes'}`,
      );
    case 'remote':
      return held('remote access is on');
    case 'idle':
      return not(idleWords(s.choice));
    case 'ended':
      return not(s.until ? `its time ended ${when(s.until)}` : 'its time ended');
    case 'battery':
      return not(
        s.power === 'unknown'
          ? 'the power source is not known, so it counts as battery'
          : 'on battery',
      );
    case 'low-battery':
      return not(`the battery is at ${s.battery ?? 0} %, under ${s.floor ?? 0} %`);
    case 'unsupported':
    case 'failed':
      return { word: 'could not hold', why: s.problem?.replace(/\.$/, '') || 'no reason given' };
    default:
      // A reason of a newer server than this page.
      return s.holding ? held('it is needed') : not('it is not needed');
  }
}
