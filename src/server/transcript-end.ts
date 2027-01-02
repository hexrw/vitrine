// A transcript's end as entries, from the last turn of its main chain on: the last 64 KB, and up to
// 1 MB when that holds no turn. Empty when it cannot be read.
import { endEntries } from '../core/after-sleep.ts';
import { tail } from '../core/compact.ts';

const FIRST_READ = 64 * 1024;
const LAST_READ = 1024 * 1024;

export function transcriptEnd(path: string): unknown[] {
  let read = tail(path, FIRST_READ);
  let entries = read ? endEntries(read.text.toString('utf8'), read.whole) : [];
  if (entries.length === 0 && read && !read.whole) {
    read = tail(path, LAST_READ);
    entries = read ? endEntries(read.text.toString('utf8'), read.whole) : [];
  }
  return entries;
}
