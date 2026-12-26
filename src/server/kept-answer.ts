// An answer kept in memory with everything it was built from, for a list the pages ask for again
// at every change event though most events change nothing it holds (`GET /api/sessions`, `GET
// /api/hosted-sessions`). While all of that is the same, the answer comes from memory: 304 to a
// page that holds this version, its bytes to any other. What it is built from is:
//
//   the key      the store's version (storeVersion, src/core/db.ts) and whatever else the caller
//                reads: the session daemon's list, Claude Code's live files. Never a list of the
//                answer's fields, so a field added to the answer is covered.
//   the files    transcripts and small state files read beside the store, by size and time.
//   the clock    `until`, when a part of the answer goes with time; and KEPT_MS at most, for what
//                is itself remembered for longer than that (where a folder's checkout is, 60 s, and
//                its settings files, 30 s).
//
// All of it is read before the answer is built: a change in between makes the next ask differ.
import { statSync } from 'node:fs';
import type { Context } from 'hono';
import { part } from '../core/timed.ts';

/** An answer is built again after this long, whatever its key says. */
export const KEPT_MS = 10_000;

export interface AnswerParts {
  /** What the answer is built from, but the files and the clock. */
  key: string;
  /** The files it reads; asked only when the answer is built, as the same key names the same ones. */
  files?: () => readonly string[];
  build: () => {
    /** The answer, without `now`. */
    answer: object;
    /** When a part of it goes with time. */
    until?: number;
  };
  /** Puts the server's clock in front, as `now`; it does not count for the version. */
  clock?: boolean;
}

interface Held {
  key: string;
  files: readonly string[];
  marks: string;
  from: number;
  until: number;
  text: string;
  etag: string;
}

/** Each file's size and time; '-' for one that is not there. */
function marksOf(files: readonly string[]): string {
  return files
    .map((path) => {
      try {
        const { size, mtimeMs } = statSync(path);
        return `${size}:${mtimeMs}`;
      } catch {
        return '-';
      }
    })
    .join('\n');
}

export class KeptAnswer {
  #held: Held | null = null;
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The answer's text and version, from memory when nothing it was built from changed. */
  read({ key, files, build }: Omit<AnswerParts, 'clock'>): { text: string; etag: string } {
    const now = this.#now();
    const held = this.#held;
    if (
      held &&
      held.key === key &&
      now >= held.from &&
      now < held.until &&
      part('files looked at', () => marksOf(held.files)) === held.marks
    ) {
      return held;
    }
    const read = part('files named', () => files?.() ?? []);
    const marks = part('files looked at', () => marksOf(read));
    const { answer, until = Number.POSITIVE_INFINITY } = build();
    const { text, etag } = part('encode', () => {
      const text = JSON.stringify(answer);
      return { text, etag: `"${Bun.hash(text).toString(36)}"` };
    });
    const kept = Math.min(until, now + KEPT_MS);
    this.#held = { key, files: read, marks, from: now, until: kept, text, etag };
    return { text, etag };
  }

  /** The response to a GET: 304 when the caller holds this version, else the whole answer. */
  respond(c: Context, { clock = false, ...parts }: AnswerParts): Response {
    const { text, etag } = this.read(parts);
    const headers = { 'Content-Type': 'application/json', ETag: etag };
    // Compressed on its way, an answer's version comes back marked weak (compress.ts).
    if (c.req.header('If-None-Match')?.replace(/^W\//, '') === etag) {
      return new Response(null, { status: 304, headers });
    }
    const body = clock ? `{"now":${this.#now()}${text === '{}' ? '' : ','}${text.slice(1)}` : text;
    return new Response(body, { status: 200, headers });
  }
}
