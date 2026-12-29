// What the server and the desktop app each hold about saved actions, against each other: the kinds,
// what an input can be, and the words of a text that no session has run (src/core/saved-actions.ts,
// desktop/src-tauri/src/system/saved.rs).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HANDS, HANDS_BESIDE } from '../src/core/saved-actions.ts';
import { OUTPUT_MAX } from '../src/server/saved-runs.ts';
import { SAVED_ARG_TYPES, SAVED_KINDS } from '../src/shared/saved-actions.ts';

const rust = readFileSync(
  join(import.meta.dir, '../desktop/src-tauri/src/system/saved.rs'),
  'utf8',
);
const listOf = (name: string) =>
  [
    ...(rust.match(new RegExp(`const ${name}: [^=]+=\\s*\\[([^;]*)\\];`))?.[1] ?? '').matchAll(
      /"([^"]+)"/g,
    ),
  ].map((found) => found[1]);
/** The words serde reads for an enum's variants. */
const variantsOf = (name: string) =>
  [
    ...(rust.match(new RegExp(`enum ${name} \\{([^}]*)\\}`))?.[1] ?? '').matchAll(/^\s*(\w+),/gm),
  ].map((found) =>
    String(found[1])
      .replace(/(?<=.)[A-Z]/g, '-$&')
      .toLowerCase(),
  );

test('both know the same kinds and types', () => {
  expect(variantsOf('Kind').toSorted()).toEqual(Object.keys(SAVED_KINDS).toSorted());
  expect(variantsOf('Type').toSorted()).toEqual(Object.keys(SAVED_ARG_TYPES).toSorted());
});

test('both refuse a session the same words, and cut an answer at the same length', () => {
  expect(listOf('HANDS')).toEqual([...HANDS]);
  expect(listOf('HANDS_BESIDE')).toEqual([...HANDS_BESIDE]);
  expect(rust).toContain(`const OUTPUT: usize = ${OUTPUT_MAX / 1024} * 1024;`);
});
