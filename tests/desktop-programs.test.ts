// What the server and the desktop app each hold of the same thing, read out of the app's sources:
// the programs a session's folder can be opened in (src/shared/desktop-programs.ts and
// desktop/src-tauri/src/system/programs.rs), and the proof of an answer the app acts on
// (src/server/desktop-key.ts and proof.rs, whose own test has the same words).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { proofOf } from '../src/server/desktop-key.ts';
import { EDITORS, FIRST_FOUND, TERMINALS } from '../src/shared/desktop-programs.ts';

const source = (file: string) =>
  readFileSync(join(import.meta.dir, '../desktop/src-tauri/src', file), 'utf8');

/** The ids and names between two marks of programs.rs, in their order. */
const listed = (from: string, to: string, one: RegExp) => {
  const text = source('system/programs.rs');
  const part = text.slice(text.indexOf(from), text.indexOf(to));
  return [...part.matchAll(one)].map(([, id, name]) => ({ id, name }));
};

test('the app knows the programs the settings offer, in the same order', () => {
  expect(
    listed('static EDITORS', 'static TERMINALS', /editor\(\s*"([^"]+)",\s*"([^"]+)"/g),
  ).toEqual([...EDITORS]);
  expect(listed('static TERMINALS', '#[cfg(test)]', /id: "([^"]+)",\s*name: "([^"]+)"/g)).toEqual([
    ...TERMINALS,
  ]);
  expect([...EDITORS, ...TERMINALS].map((p) => p.id)).not.toContain(FIRST_FOUND);
});

test('the app reads the proof the server writes', () => {
  const made = proofOf(
    '07'.repeat(32),
    'a1'.repeat(16),
    '/api/desktop/sessions/s1/folder',
    '{"folder":"/Users/me/shop"}',
  );
  expect(source('proof.rs')).toContain(made);
});
