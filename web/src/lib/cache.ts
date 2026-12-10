// A session's prompt cache as the pages show it (CacheStatus, src/core/cache.ts): its state at a
// moment, the time left as a share of its lifetime, its words, and the order "soonest to expire".
// The server sends absolute times, so all of this is worked out from the page's own clock.
import type { CacheStatus } from '@shared/types';
import { ago, tokens } from './format';
import { CACHE } from './glossary';

/**
 * alive: more than ten minutes left; ending: its last ten minutes; urgent: its last three;
 * expired: the next prompt pays for the whole context again.
 */
export type CacheState = 'alive' | 'ending' | 'urgent' | 'expired';

export const ENDING_MS = 10 * 60_000;
export const URGENT_MS = 3 * 60_000;

type Cache = CacheStatus | null | undefined;

/** Its state at `now`; null when nothing is known (nothing to show). */
export function cacheState(cache: Cache, now: number): CacheState | null {
  if (!cache) return null;
  const left = cache.expiresAt - now;
  if (left <= 0) return 'expired';
  if (left <= URGENT_MS) return 'urgent';
  if (left <= ENDING_MS) return 'ending';
  return 'alive';
}

/** Whether it still lives at `now`. */
export const cacheAlive = (cache: Cache, now: number): boolean => !!cache && cache.expiresAt > now;

/** The share of its lifetime still left, 0 to 1. */
export function cacheShare(cache: CacheStatus, now: number): number {
  if (cache.lifetimeMs <= 0) return 0;
  return Math.min(1, Math.max(0, (cache.expiresAt - now) / cache.lifetimeMs));
}

/** Time left in words: "34 min", "under a minute". */
function leftWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes < 1 ? CACHE.underMinute : `${minutes} min`;
}

/** Time left, as short as a row allows: "34m", "<1m". */
export function cacheShort(cache: CacheStatus, now: number): string {
  const minutes = Math.floor((cache.expiresAt - now) / 60_000);
  return minutes < 1 ? '<1m' : `${minutes}m`;
}

/**
 * What it is, in words: "Cache alive for 34 min · 412 k tokens cached", "Cache expired 2 h ago ·
 * next prompt re-reads 412 k tokens". Empty when nothing is known.
 */
export function cacheWords(cache: Cache, now: number): string {
  const state = cacheState(cache, now);
  if (!cache || !state) return '';
  const size = tokens(cache.tokens);
  if (state === 'expired') {
    const when = ago(cache.expiresAt, now) || 'just now';
    const what = cache.lifetimeFrom === 'compacted' ? CACHE.compacted(when) : CACHE.expired(when);
    return `${what} · ${CACHE.reread(size)}`;
  }
  const left = leftWords(cache.expiresAt - now);
  const what = state === 'alive' ? CACHE.alive(left) : CACHE.ending(left);
  return `${what} · ${CACHE.cached(size)}`;
}

/**
 * "Cache: soonest to expire": live caches first, the least time left first; then expired ones,
 * the most recently expired first; then sessions with nothing known.
 */
export function compareCache(a: Cache, b: Cache, now: number): number {
  const rank = (c: Cache) => (!c ? 2 : c.expiresAt > now ? 0 : 1);
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (!a || !b) return 0;
  return ra === 0 ? a.expiresAt - b.expiresAt : b.expiresAt - a.expiresAt;
}

/** Of several sessions' caches (a ticket's), the one to show: the first in that order. */
export function firstCache(caches: readonly Cache[], now: number): CacheStatus | null {
  let best: Cache = null;
  for (const c of caches) if (c && (!best || compareCache(c, best, now) < 0)) best = c;
  return best ?? null;
}
