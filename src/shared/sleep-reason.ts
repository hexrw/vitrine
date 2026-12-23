// Why a hosted session that does not run here sleeps (docs/sessions.md, "States"): `exited` and
// `sleeping` are one state for a person, Sleeping, and this says how it came to be. One rule for
// the pages (web/src/lib/lifecycle.ts) and `vitrine session list`; each has its own words for it.
import type { HostedSession } from './types.ts';

/**
 * idle, archived, wake-up: a rule or archiving put it to sleep; stopped: Stop was asked for;
 * untrusted, crashed, exited: how Claude Code ended; restart: the session daemon stopped; never:
 * brought over and not run here yet.
 */
export type SleepReason =
  | 'idle'
  | 'archived'
  | 'wake-up'
  | 'stopped'
  | 'untrusted'
  | 'crashed'
  | 'exited'
  | 'restart'
  | 'never';

/** Null while it runs. */
export function sleepReason(
  s: Pick<HostedSession, 'state' | 'sleptWhy' | 'exitReason' | 'startedAt'>,
): SleepReason | null {
  if (s.state === 'running') return null;
  // A rule's stop and archiving's are recorded as stops too: why they stopped it comes first.
  if (s.sleptWhy === 'idle' || s.sleptWhy === 'archived' || s.sleptWhy === 'wake-up') {
    return s.sleptWhy;
  }
  if (s.state === 'exited') {
    if (s.exitReason === 'stopped') return 'stopped';
    if (s.exitReason === 'untrusted') return 'untrusted';
    if (s.exitReason === 'crashed') return 'crashed';
    return 'exited';
  }
  // The daemon's own stop is recorded as one asked for as well; nobody stopped the session.
  return s.startedAt === null ? 'never' : 'restart';
}
