// Whether the session daemon can be restarted without anybody losing work (docs/sessions.md,
// "Restarting the daemon when nothing works"). A restart ends each running session's process: its
// conversation is kept, and what is lost is a turn under way, a permission prompt or question that
// waits, text typed and not sent, and what runs in its background. One plain function over what the
// server read, used by the wait itself and by the words that say what it waits for.
import type { DaemonWait, DaemonWaitWhy, SessionStatus } from '../shared/types.ts';

const MINUTE = 60_000;
/** A key or a prompt this recent: the person is in the middle of something. */
export const TYPED_MS = 2 * MINUTE;
/** A wake-up or a routine due this soon goes first. */
export const DUE_MS = 3 * MINUTE;
/** Claude has no status yet so soon after its start: it is starting. */
export const STARTING_MS = 2 * MINUTE;
/** Nothing may work for this long before the restart goes. */
export const SETTLE_MS = MINUTE;

/** What is looked at for one running session. */
export interface QuietSession {
  name: string;
  /** Claude's own status; null before it has one (starting, a dialog, a shell). */
  status: SessionStatus | null;
  startedAt: number | null;
  /** The last key typed into it or prompt sent to it; null when never, or not known. */
  typedAt: number | null;
  /** It is on its way to another computer. */
  moving?: boolean;
  /** Text typed in its box and not sent; null for none, or when it cannot be read. */
  draft?: string | null;
  /** What it runs in the background, in a few words; null for nothing. */
  background?: string | null;
}

export interface QuietFacts {
  /** The running sessions; null while the daemon does not answer. */
  sessions: readonly QuietSession[] | null;
  /** Routines' runs under way. */
  routines: number;
  /** When the next wake-up or routine is due; null for none soon. */
  dueAt: number | null;
  /** This machine is critically loaded (src/core/machine-load.ts). */
  critical: boolean;
}

/** Why one session is in the way; the first that holds, the plainest first. */
function sessionWhy(s: QuietSession, now: number): DaemonWaitWhy | null {
  if (s.status === 'busy') return 'working';
  if (s.status === 'waiting') return 'waits';
  if (s.status !== 'idle') {
    // No status: a folder to trust or a shell's question waits on the person, unless it only began.
    return s.startedAt !== null && now - s.startedAt < STARTING_MS ? 'starting' : 'waits';
  }
  if (s.moving) return 'moving';
  if (s.typedAt !== null && now - s.typedAt < TYPED_MS) return 'typed';
  if (s.draft) return 'draft';
  if (s.background) return 'background';
  return null;
}

/** In the order they are said. */
const ORDER: readonly DaemonWaitWhy[] = [
  'working',
  'waits',
  'starting',
  'moving',
  'typed',
  'draft',
  'background',
];

/** Everything a restart waits for now; empty when nothing works. */
export function waitsFor(facts: QuietFacts, now: number): DaemonWait[] {
  if (facts.sessions === null) return [{ why: 'daemon', count: 1, names: [] }];
  const by = new Map<DaemonWaitWhy, string[]>();
  for (const s of facts.sessions) {
    const why = sessionWhy(s, now);
    if (why) by.set(why, [...(by.get(why) ?? []), s.name]);
  }
  const waits: DaemonWait[] = ORDER.flatMap((why) => {
    const names = by.get(why);
    return names ? [{ why, count: names.length, names }] : [];
  });
  if (facts.routines > 0) waits.push({ why: 'routine', count: facts.routines, names: [] });
  if (facts.dueAt !== null && Math.abs(facts.dueAt - now) <= DUE_MS) {
    waits.push({ why: 'due', count: 1, names: [] });
  }
  if (facts.critical) waits.push({ why: 'load', count: 1, names: [] });
  return waits;
}

/** Since when nothing works, given that of the look before; null while something does. */
export const quietSince = (
  before: number | null,
  waits: readonly DaemonWait[],
  now: number,
): number | null => (waits.length > 0 ? null : (before ?? now));
