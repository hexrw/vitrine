// Writes of the settings answered while others are under way. An answer holds every setting as the
// server had it then, so the old value of one another write is changing: what the page shows takes
// from it the settings that write changed, and only while no later write has changed them again.
// Pure: api/mutations.ts and api/settings.ts run their writes through it.
import type { AppSettings } from '@shared/types';

export class SettingWrites {
  private count = 0;
  private readonly last = new Map<string, number>();

  /** A write of these settings starts; its number is asked for by `own`. */
  start(keys: readonly string[]): number {
    this.count += 1;
    for (const key of keys) this.last.set(key, this.count);
    return this.count;
  }

  /** Of a write's settings, those no later write has changed. */
  own(write: number, keys: readonly string[]): string[] {
    return keys.filter((key) => this.last.get(key) === write);
  }
}

/** The settings with some of them taken from others (an answer, or what stood before). */
export function withKeys(
  shown: AppSettings,
  from: AppSettings,
  keys: readonly string[],
): AppSettings {
  const next: Record<string, unknown> = { ...shown };
  const values = from as unknown as Record<string, unknown>;
  for (const key of keys) next[key] = values[key];
  return next as unknown as AppSettings;
}
