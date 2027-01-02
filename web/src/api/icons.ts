// The drawings of the icons on screen: every mark that renders asks for its name, and the names
// asked in the same moment go to the server in one request (`GET /api/icons?names=`, sorted, so
// the same rows ask the same address and the browser's cache answers it). Kept in memory for the
// page's life; a name whose set is still being fetched is asked again a few times.
import type { IconsResponse } from '@shared/types';
import { useEffect, useSyncExternalStore } from 'react';
import { type Glyph, nextBatch } from '@/lib/icons';
import { api } from './client';

/** A drawing; null: it cannot be had (the mark draws its default); undefined: being asked. */
const known = new Map<string, Glyph | null | undefined>();
const wanted = new Set<string>();
const tries = new Map<string, number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function want(name: string): void {
  if (known.has(name)) return;
  wanted.add(name);
  if (timer === undefined) timer = setTimeout(flush);
}

async function flush(): Promise<void> {
  timer = undefined;
  const batch = nextBatch(wanted, known);
  for (const name of batch) {
    wanted.delete(name);
    known.set(name, undefined);
  }
  if (wanted.size > 0) timer = setTimeout(flush);
  if (batch.length === 0) return;
  let answer: IconsResponse | null = null;
  try {
    answer = await api<IconsResponse>(`/api/icons?names=${batch.join(',')}`);
  } catch {
    // The server away: each name is asked again below.
  }
  for (const name of batch) {
    const n = (tries.get(name) ?? 0) + 1;
    const glyph = answer?.pending.includes(name) ? undefined : answer?.icons[name];
    known.set(name, glyph ?? null);
    // On its way (or the server away): asked again in a while, a few times; its default meanwhile.
    if (glyph === undefined && n < 4) {
      tries.set(name, n);
      setTimeout(() => {
        known.delete(name);
        want(name);
      }, 2500 * n);
    }
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The drawing as it is known now, for what is no component: the map's canvas. Asked for by that. */
export function glyphNow(name: string): Glyph | null | undefined {
  want(name);
  return known.get(name);
}

/** Calls `fn` when drawings came; returns how to stop that. */
export const onGlyphs = subscribe;

/** The drawing of an icon: undefined while it is being fetched, null when it cannot be had. */
export function useGlyph(name: string | null): Glyph | null | undefined {
  const glyph = useSyncExternalStore(subscribe, () => (name ? known.get(name) : null));
  useEffect(() => {
    if (name) want(name);
  }, [name]);
  return glyph;
}
