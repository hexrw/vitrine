// The files a saved action names by their whole path (src/core/saved-actions.ts). What runs is not
// its text alone: a program or a script it starts is a file, which a session that works there can
// change. So what a session was allowed holds for those files as they are too. What such a file
// starts or loads itself is not looked at, nor what lies in a folder it names.
import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { SavedDraft } from '../shared/types.ts';

/** A larger file is told by its size and times, not by what is in it. */
const READ_MAX = 32 * 1024 * 1024;
const KEPT_MAX = 200;

/** A text in quotes, with what is escaped in it, and a path without them. */
const QUOTED = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g;
const BARE = /(?<![\w./~-])~?\/[^\s"'`\\;|&()<>{}$,:]+/g;

/** The whole paths in a text, each once, in one order; `~/` is the home folder. */
export function pathsIn({ kind, text }: Pick<SavedDraft, 'kind' | 'text'>): string[] {
  if (kind === 'dbus' || kind === 'shortcut') return [];
  const found = kind === 'command' ? text.split('\n') : [];
  if (kind !== 'command') {
    for (const [, double, single] of text.matchAll(QUOTED)) {
      found.push((double ?? single ?? '').replace(/\\(.)/g, '$1'));
    }
  }
  for (const [path] of text.matchAll(BARE)) found.push(path);
  const whole = found
    .map((path) => (path.startsWith('~/') ? join(homedir(), path.slice(2)) : path))
    .filter((path) => isAbsolute(path) && !path.includes('\0'));
  return [...new Set(whole)].sort();
}

/** What was read of a file, by which file it was and when it last changed. */
const kept = new Map<string, string>();

/** What tells a file from itself after a change; null where there is none. */
function markOf(path: string): string | null {
  let mark: string;
  let size: number;
  try {
    const about = statSync(path, { bigint: true });
    if (!about.isFile()) return null;
    // Nobody sets the time of a file's last change but the system, with each change.
    mark = `${about.dev}:${about.ino}:${about.size}:${about.mtimeNs}:${about.ctimeNs}`;
    size = Number(about.size);
  } catch {
    return null;
  }
  if (size > READ_MAX) return mark;
  const known = kept.get(mark);
  if (known) return known;
  const hash = createHash('sha256');
  try {
    const file = openSync(path, 'r');
    try {
      const part = Buffer.alloc(Math.min(size + 1, 1024 * 1024));
      for (let n = readSync(file, part); n > 0; n = readSync(file, part)) {
        hash.update(part.subarray(0, n));
      }
    } finally {
      closeSync(file);
    }
  } catch {
    // One that may be run and not read.
    return mark;
  }
  const answer = hash.digest('hex');
  if (kept.size >= KEPT_MAX) kept.clear();
  kept.set(mark, answer);
  return answer;
}

/** One value for all of them as they are now; null for a text that names none. */
export function filesNamed(action: Pick<SavedDraft, 'kind' | 'text'>): string | null {
  const paths = pathsIn(action);
  if (paths.length === 0) return null;
  // One that is not there counts too: made later, it is a change.
  const marks = paths.map((path) => [path, markOf(path)]);
  return createHash('sha256').update(JSON.stringify(marks)).digest('hex');
}
