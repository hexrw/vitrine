// What was read from small files that are asked for again and again, kept while a file stays as it
// was: Claude Code's live session files and the window each session's hooks found, a file per session
// each, which the lists of sessions and the Activity panel would otherwise open and parse at every
// ask. A file is known by its inode, size and time, looked at before it is read, so one that changes
// in between is read again at the next ask.
//
// A file written in the last moments is read every time (FRESH_MS): two writes of the same length
// within the file system's own step of time (some milliseconds on Linux) would look like one.
import { statSync } from 'node:fs';

/** A file written less than this long before it is read is not kept. */
export const FRESH_MS = 1000;

export class KeptFiles<T> {
  readonly #kept = new Map<string, { stamp: string; value: T }>();
  readonly #read: (path: string) => T;
  readonly #most: number;

  /** `read` makes a file's value, which its callers share and do not change; `most` are kept. */
  constructor(read: (path: string) => T, most = 1000) {
    this.#read = read;
    this.#most = most;
  }

  /** The file's value: kept while the file is unchanged. One that is not there is read, not kept. */
  get(path: string): T {
    let stamp: string;
    let settled: boolean;
    try {
      const { ino, size, mtimeMs } = statSync(path);
      stamp = `${ino}:${size}:${mtimeMs}`;
      // A time in the future (a clock set back) is never settled.
      settled = Date.now() - mtimeMs >= FRESH_MS;
    } catch {
      this.#kept.delete(path);
      return this.#read(path);
    }
    const known = this.#kept.get(path);
    if (known?.stamp === stamp) return known.value;
    const value = this.#read(path);
    this.#kept.delete(path);
    if (settled) {
      this.#kept.set(path, { stamp, value });
      if (this.#kept.size > this.#most) {
        const oldest = this.#kept.keys().next().value;
        if (oldest !== undefined) this.#kept.delete(oldest);
      }
    }
    return value;
  }

  /** Forgets the files of a folder that are gone: `present` are the paths still in it. */
  keepOnly(present: ReadonlySet<string>): void {
    if (this.#kept.size <= present.size) return;
    for (const path of this.#kept.keys()) if (!present.has(path)) this.#kept.delete(path);
  }

  get size(): number {
    return this.#kept.size;
  }

  clear(): void {
    this.#kept.clear();
  }
}
