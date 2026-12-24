// A clock time a prompt's marker carries ("due 14:00") was written on the Mac, in its zone, and the
// page may be read in another. The prompt's own time says which day it was, so it becomes an
// instant again, which the page writes in its own zone as every other time (lib/format.ts).
import { instantOf, localZone, wallOf } from '@shared/repeat';

/**
 * The last time before `near` at which the Mac's clock showed `clock` (HH:MM). `zone`: the Mac's,
 * this page's own when not given (the page is on the Mac, or the server is older).
 */
export function macInstant(clock: string, near: number, zone: string = localZone()): number {
  const [h = 0, min = 0] = clock.split(':').map(Number);
  const { y, m, d } = wallOf(near, zone);
  const today = instantOf({ y, m, d, h, min }, zone);
  if (today <= near) return today;
  const before = wallOf(instantOf({ y, m, d, h: 12, min: 0 }, zone) - 24 * 3_600_000, zone);
  return instantOf({ y: before.y, m: before.m, d: before.d, h, min }, zone);
}
