// The migrations that have shipped, each pinned by a sum of its text (docs/dev/migration.md, "At a
// release"): stores out there ran them and never run them again, so an old entry that changed,
// moved or went would leave those stores behind without a word. tests/shipped-migrations.test.ts
// compares them; an entry past the last pinned one is free to change until it ships.
//
//   scripts/pinned-bun tests/shipped-migrations.ts --write   pin the entries added since
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS } from '../src/core/db.ts';

export const PINS = 'tests/fixtures/shipped-migrations.txt';
const FILE = join(import.meta.dir, 'fixtures/shipped-migrations.txt');

/**
 * An entry's sum: its layout does not count. Of a code step only the step itself does, as Bun
 * prints it, and not the functions it calls: some of those grow on purpose (LATER_COLUMNS).
 */
export function sumOf(entry: unknown): string {
  const text =
    typeof entry === 'string'
      ? entry.replace(/\s+/g, ' ').trim()
      : String(entry).replace(/[\s;]+/g, '');
  return new Bun.CryptoHasher('sha256').update(text).digest('hex').slice(0, 16);
}

export const pinned = (): string[] =>
  readFileSync(FILE, 'utf8')
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(' ')[1] ?? '');

/** What is wrong with `entries` against the pins: a line for each number that is not as shipped. */
export function changed(entries: readonly unknown[], pins: readonly string[]): string[] {
  const sums = entries.map(sumOf);
  return pins.flatMap((pin, i) => {
    if (sums[i] === pin) return [];
    if (i >= sums.length) return [`${i + 1}: gone`];
    const now = sums.indexOf(pin);
    return [`${i + 1}: ${now < 0 ? 'edited or removed' : `now stands at ${now + 1}`}`];
  });
}

if (import.meta.main) {
  const wrong = changed(MIGRATIONS, pinned());
  if (wrong.length > 0) {
    console.error(`Nothing written: shipped migrations differ. ${wrong.join('; ')}`);
    process.exit(1);
  }
  const lines = MIGRATIONS.map((entry, i) => `${i + 1} ${sumOf(entry)}`);
  if (process.argv.includes('--write')) {
    const head = readFileSync(FILE, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('#'));
    writeFileSync(FILE, `${[...head, ...lines].join('\n')}\n`);
  } else console.log(lines.join('\n'));
}
