import { describe, expect, test } from 'bun:test';
import type { Run } from './code';
import { DIFF_FOLD, diffLines, foldDiff, runsPerLine, sidesOf } from './diff-lines';

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -40,3 +40,3 @@',
  ' const a = 1;',
  '-const b = 2;',
  '-const c = 3;',
  '+const b = 4;',
  '\\ No newline at end of file',
  '@@ -90,2 +89,3 @@',
  ' }',
  '+done();',
].join('\n');

describe('a diff as lines', () => {
  test('one number each: a removed line’s in the old file, the others’ in the new', () => {
    expect(diffLines(DIFF).map((l) => [l.kind, l.n, l.text])).toEqual([
      ['same', 40, 'const a = 1;'],
      ['del', 41, 'const b = 2;'],
      ['del', 42, 'const c = 3;'],
      ['add', 41, 'const b = 4;'],
      ['gap', null, ''],
      ['same', 89, '}'],
      ['add', 90, 'done();'],
    ]);
    expect(diffLines('no diff at all')).toEqual([]);
    expect(diffLines('')).toEqual([]);
  });

  test('a line that starts with the header’s own signs is a line of the file', () => {
    expect(diffLines('@@ -1,1 +1,1 @@\n--- a\n+++ b').map((l) => [l.kind, l.text])).toEqual([
      ['del', '-- a'],
      ['add', '++ b'],
    ]);
  });

  test('up to the twelfth changed line, the rest behind a count', () => {
    const of = (n: number) =>
      diffLines(
        `@@ -1,1 +1,${n} @@\n first\n${Array.from({ length: n }, (_, i) => `+${i}`).join('\n')}`,
      );
    const long = foldDiff(of(60));
    expect(long.shown).toHaveLength(1 + DIFF_FOLD);
    expect(long.more).toBe(48);
    // Whole when it fits, and when hardly more would stay behind.
    expect(foldDiff(of(12))).toMatchObject({ more: 0 });
    expect(foldDiff(of(15)).shown).toHaveLength(16);
    expect(foldDiff(of(16)).more).toBe(4);
    expect(foldDiff([])).toEqual({ shown: [], more: 0 });
  });

  test('each side is coloured by itself, and a line that does not match stays plain', () => {
    const lines = diffLines(DIFF);
    const { was, now } = sidesOf(lines);
    expect(was).toBe('const a = 1;\nconst b = 2;\nconst c = 3;\n}');
    expect(now).toBe('const a = 1;\nconst b = 4;\n}\ndone();');
    const plain = (text: string): Run[][] => text.split('\n').map((line) => [[line, 'keyword']]);
    const all = runsPerLine(lines, plain(was), plain(now));
    expect(all.map((runs) => runs?.[0]?.[0] ?? null)).toEqual([
      'const a = 1;',
      'const b = 2;',
      'const c = 3;',
      'const b = 4;',
      null,
      '}',
      'done();',
    ]);
    expect(runsPerLine(lines, null, null).every((runs) => runs === null)).toBe(true);
    expect(runsPerLine(lines, plain('x'), plain(now))[1]).toBeNull();
  });
});
