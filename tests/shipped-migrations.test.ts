// Shipped migrations never change (tests/shipped-migrations.ts says how they are pinned).
import { expect, test } from 'bun:test';
import { MIGRATIONS } from '../src/core/db.ts';
import { changed, PINS, pinned, sumOf } from './shipped-migrations.ts';

test('every migration that has shipped is as it was, in its place', () => {
  expect(pinned().length).toBeGreaterThanOrEqual(62);
  const wrong = changed(MIGRATIONS, pinned());
  if (wrong.length > 0) {
    throw new Error(
      `MIGRATIONS in src/core/db.ts has shipped entries that differ: ${wrong.join('; ')}. Put them back and add a new entry at the end: stores that ran the old one will not run it again (docs/dev/migration.md). If only code steps differ right after Bun moved, it prints them another way: check with git that src/core/db.ts is unchanged, then correct their lines in ${PINS}.`,
    );
  }
});

test('an edit, a swap, an insertion and a removal are each found by number', () => {
  const step = () => 'code';
  const shipped = ['CREATE TABLE a (id)', 'CREATE TABLE b (id)', step];
  const pins = shipped.map(sumOf);
  const [a, b] = shipped;
  expect(changed(shipped, pins)).toEqual([]);
  expect(changed([a, 'CREATE TABLE b (id, name)', step], pins)).toEqual(['2: edited or removed']);
  expect(changed([a, b, () => 'other'], pins)).toEqual(['3: edited or removed']);
  expect(changed([b, a, step], pins)).toEqual(['1: now stands at 2', '2: now stands at 1']);
  expect(changed(['CREATE TABLE new (id)', ...shipped], pins)).toHaveLength(3);
  expect(changed([a, b], pins)).toEqual(['3: gone']);
});

test('a new entry at the end and another layout are free', () => {
  const pins = ['CREATE TABLE a (id)'].map(sumOf);
  expect(changed(['CREATE TABLE a\n     (id)', 'CREATE TABLE b (id)'], pins)).toEqual([]);
});
