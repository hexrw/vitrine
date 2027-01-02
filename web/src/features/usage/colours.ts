// The colours things have on the Usage pages, as a component asks for them: lib/usage-colour.ts
// decides, over the one book this browser keeps. Asking again for what has a colour changes
// nothing, so a component may ask as it draws.
import { readStored, writeStored } from '@/hooks/use-stored';
import {
  type ColourBook,
  coloured,
  inkOfSlot,
  parseBook,
  type SeriesSort,
} from '@/lib/usage-colour';

const KEY = 'vitrine.usageColours';
let book: ColourBook | null = null;

/** The ink of each of `keys`, the most important first; of any other, that of all others. */
export function inksOf(sort: SeriesSort, keys: readonly string[]): (key: string) => string {
  const before = book ?? parseBook(readStored(KEY));
  const given = coloured(before, sort, keys);
  const kept = JSON.stringify(given.book);
  if (kept !== JSON.stringify(before)) writeStored(KEY, kept);
  book = given.book;
  return (key) => inkOfSlot(given.slots.get(key));
}
