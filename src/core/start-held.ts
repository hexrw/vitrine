// What the owner is told when this machine's load holds something that starts by itself
// (src/core/start-gate.ts): one notice for the whole spell, whatever is held in it and whoever holds it (the server's clock, a
// command), and one more when it has lasted half an hour. Nothing is lost by being held: each part
// tries again by itself. What the plan's kept share holds is told by its own notice, with the time it
// runs (`plan-held`: src/server/scheduler.ts, routine-runner.ts).
import type { Db } from './db.ts';
import { raiseNotification } from './inbox.ts';
import type { LoadHold } from './start-gate.ts';

/** Waited this long: told a second time. */
const AGAIN_MS = 30 * 60_000;

/** `what`: what waits, in words ("the routine Nightly import"). */
/** `refused`: it was not kept to run later, and the session that asked for it was told so. */
export function heldNotice(hold: LoadHold, what: string, now: number, refused = false) {
  const again = now - hold.since >= AGAIN_MS;
  return {
    kind: 'start-held',
    title: again ? `Still held after 30 min: ${hold.words}` : `Held: ${hold.words}`,
    body:
      `${refused ? `Not started: ${what}; the session was told, and may ask again` : `Waiting: ${what}`}. ` +
      'Nothing starts by itself until the machine has had room for a minute; then what waits runs, ' +
      'one after the other. What you start yourself is never held.\n\n' +
      'Storage and backup shows what is busy. Settings, This machine’s load, turns this off.',
    key: `start-held:${hold.why}:${hold.since}${again ? ':again' : ''}`,
    about: { type: 'page' as const, id: 'storage' },
  };
}

export function tellHeld(
  db: Db,
  hold: LoadHold,
  what: string,
  now = Date.now(),
  refused = false,
): void {
  try {
    raiseNotification(db, heldNotice(hold, what, now, refused), { once: true });
  } catch (error) {
    console.error('vitrine: a hold could not be told:', error);
  }
}
