import { describe, expect, test } from 'bun:test';
import type { Review, ReviewComment, ReviewResponse } from '@shared/types';
import { sinceWords, togetherWords, whereWords } from './glossary-review';
import {
  againOf,
  belowChange,
  linesBetween,
  linesField,
  type Piece,
  readLines,
  sectionOf,
  shownComments,
  shownLines,
  spotOf,
  takenNow,
  takenOf,
  wordsOf,
} from './review';

const DIFF = `diff --git a/src/cart.ts b/src/cart.ts
index 1111111..2222222 100644
--- a/src/cart.ts
+++ b/src/cart.ts
@@ -1,5 +1,6 @@ export
 one
-two
-three
+TWO
+THREE
+AND
 four
 five
@@ -20,3 +21,2 @@ function total() {
 twenty
-gone
 last
\\ No newline at end of file`;

const lines = shownLines(DIFF);

const comment = (over: Partial<ReviewComment> = {}): ReviewComment => ({
  id: 'c1',
  repository: '~/work/shop',
  path: 'src/cart.ts',
  place: 'committed',
  sha: null,
  side: 'new',
  from: 2,
  to: 3,
  lines: 'TWO\nTHREE',
  text: 'Say why',
  createdAt: 1,
  since: 'same',
  lineNow: 2,
  ...over,
});

const review = (over: Partial<Review>): Review => ({
  id: 'r1',
  state: 'draft',
  why: null,
  createdAt: 1,
  sentAt: null,
  compares: true,
  comments: [],
  ...over,
});

describe('the lines of a diff', () => {
  test('each has its number on both sides, and its hunk', () => {
    expect(lines.map((l) => [l.old, l.new, l.hunk])).toEqual([
      [1, 1, 0],
      [2, null, 0],
      [3, null, 0],
      [null, 2, 0],
      [null, 3, 0],
      [null, 4, 0],
      [4, 5, 0],
      [5, 6, 0],
      [20, 21, 1],
      [21, null, 1],
      [22, 22, 1],
    ]);
    expect(lines[9]?.text).toBe('gone');
  });

  test('what they say, when all of them are shown', () => {
    expect(wordsOf(lines, { side: 'new', from: 2, to: 4 })).toBe('TWO\nTHREE\nAND');
    expect(wordsOf(lines, { side: 'old', from: 1, to: 3 })).toBe('one\ntwo\nthree');
    expect(wordsOf(lines, { side: 'new', from: 5, to: 8 })).toBeNull();
  });
});

describe('the lines a pointer takes', () => {
  const pick = (a: ['new' | 'old', number], b: ['new' | 'old', number], apart = false) =>
    linesBetween(lines, { side: a[0], line: a[1] }, { side: b[0], line: b[1] }, apart);

  test('one line, downwards, upwards', () => {
    expect(pick(['new', 3], ['new', 3])).toEqual({ side: 'new', from: 3, to: 3 });
    expect(pick(['new', 2], ['new', 5])).toEqual({ side: 'new', from: 2, to: 5 });
    expect(pick(['new', 5], ['new', 2])).toEqual({ side: 'new', from: 2, to: 5 });
  });

  test('removed lines are of the version before; with new ones among them, of the new one', () => {
    expect(pick(['old', 2], ['old', 3])).toEqual({ side: 'old', from: 2, to: 3 });
    expect(pick(['new', 1], ['old', 3])).toEqual({ side: 'old', from: 1, to: 3 });
    expect(pick(['old', 2], ['new', 3])).toEqual({ side: 'new', from: 2, to: 3 });
  });

  test('side by side, the column that was pressed says which', () => {
    expect(pick(['old', 1], ['old', 4], true)).toEqual({ side: 'old', from: 1, to: 4 });
    expect(pick(['new', 1], ['new', 5], true)).toEqual({ side: 'new', from: 1, to: 5 });
  });

  test('side by side, lines that stand in both are those of the new version, in either column', () => {
    expect(pick(['old', 1], ['old', 1], true)).toEqual({ side: 'new', from: 1, to: 1 });
    expect(pick(['old', 4], ['old', 5], true)).toEqual({ side: 'new', from: 5, to: 6 });
    expect(pick(['old', 2], ['old', 3], true)).toEqual({ side: 'old', from: 2, to: 3 });
  });

  test('never past the hunk it began in: the lines between two are not shown', () => {
    expect(pick(['new', 5], ['new', 22])).toEqual({ side: 'new', from: 5, to: 6 });
    expect(pick(['new', 22], ['new', 5])).toEqual({ side: 'old', from: 20, to: 22 });
    expect(pick(['new', 5], ['new', 400])).toEqual({ side: 'new', from: 5, to: 5 });
  });

  test('the field says them, and is read back', () => {
    expect(linesField({ side: 'new', from: 12, to: 18 })).toBe('12-18');
    expect(linesField({ side: 'new', from: 12, to: 12 })).toBe('12');
    expect(readLines('12-18')).toEqual({ from: 12, to: 18 });
    expect(readLines(' 18 to 12 ')).toEqual({ from: 12, to: 18 });
    expect(readLines('12–18')).toEqual({ from: 12, to: 18 });
    expect(readLines('7')).toEqual({ from: 7, to: 7 });
    expect(readLines('')).toBe('whole');
    for (const bad of ['a', '0', '12-', '-3', '1,2']) expect(readLines(bad)).toBeNull();
  });
});

describe('lines that were taken, in a diff that was drawn anew', () => {
  const taken = takenOf(lines, { side: 'new', from: 3, to: 4 });
  const piece = (diff: string, sha: string | null = null): Piece => ({
    sha,
    lines: shownLines(diff),
  });

  test('they stand where they were while they say the same', () => {
    expect(taken.seen).toBe('THREE\nAND');
    expect(takenNow([piece(DIFF)], null, taken)).toEqual({
      piece: 0,
      lines: { side: 'new', from: 3, to: 4 },
    });
  });

  test('moved by lines that came before them, they are found by what they say', () => {
    const more = DIFF.replace(
      '@@ -1,5 +1,6 @@ export\n one',
      '@@ -1,5 +1,8 @@ export\n+a\n+b\n one',
    );
    expect(takenNow([piece(more)], null, taken)).toEqual({
      piece: 0,
      lines: { side: 'new', from: 5, to: 6 },
    });
  });

  test('changed, or in two places, they stand nowhere', () => {
    expect(takenNow([piece(DIFF.replace('+AND', '+OR'))], null, taken)).toBeNull();
    const twice = '@@ -1,1 +1,5 @@\n+x\n+THREE\n+AND\n+THREE\n+AND';
    expect(takenNow([piece(twice)], null, taken)).toBeNull();
  });

  test('lines with others between them now are not the ones that were taken', () => {
    const apart = '@@ -1,1 +11,3 @@\n+THREE\n+more\n+AND\n@@ -30,1 +40,2 @@\n+THREE\n+AND';
    expect(takenNow([piece(apart)], null, taken)?.lines).toEqual({ side: 'new', from: 40, to: 41 });
    const hunks = '@@ -1,1 +11,1 @@\n+THREE\n@@ -30,1 +40,1 @@\n+AND';
    expect(takenNow([piece(hunks)], null, taken)).toBeNull();
  });

  test('of a commit, only in the piece of that commit', () => {
    const pieces = [piece(DIFF, 'a1'), piece(DIFF, 'b2')];
    expect(takenNow(pieces, 'b2', taken)?.piece).toBe(1);
    expect(takenNow(pieces, null, taken)).toBeNull();
  });

  test('lines the diff did not show are taken as they were typed', () => {
    const typed = takenOf(lines, { side: 'new', from: 12, to: 13 });
    expect(typed.seen).toBeNull();
    expect(takenNow([piece(DIFF)], null, typed)?.lines).toEqual({ side: 'new', from: 12, to: 13 });
  });
});

describe('where a comment stands', () => {
  const whole: Piece[] = [{ sha: null, lines }];

  test('under its last line, where the lines are now', () => {
    expect(spotOf(comment(), 'committed', whole)).toEqual({ piece: 0, side: 'new', line: 3 });
    // Written when they stood nine lines lower.
    expect(spotOf(comment({ from: 11, to: 12 }), 'committed', whole)).toEqual({
      piece: 0,
      side: 'new',
      line: 3,
    });
  });

  test('on removed lines, on their side', () => {
    const old = comment({ side: 'old', from: 2, to: 3, lines: 'two\nthree', lineNow: null });
    expect(spotOf(old, 'committed', whole)).toEqual({ piece: 0, side: 'old', line: 3 });
  });

  test('since the review, one whose lines changed stands at the version it was written on', () => {
    const changed = comment({ lines: 'two\nthree', since: 'changed', lineNow: null });
    expect(spotOf(changed, 'since', whole)).toEqual({ piece: 0, side: 'old', line: 3 });
    expect(spotOf(changed, 'committed', whole)).toBeNull();
  });

  test('nowhere when the diff says something else there, or does not show its last line', () => {
    expect(spotOf(comment({ lines: 'TWO\nother' }), 'committed', whole)).toBeNull();
    expect(
      spotOf(comment({ from: 9, to: 10, lines: 'x\ny', lineNow: 9 }), 'committed', whole),
    ).toBeNull();
    expect(
      spotOf(comment({ from: null, to: null, lines: '', lineNow: null }), 'committed', whole),
    ).toBeNull();
  });

  test('lines that begin above what is shown count by those that are', () => {
    const above = comment({ from: 20, to: 21, lines: 'hidden\ntwenty', lineNow: 20 });
    expect(spotOf(above, 'committed', whole)).toEqual({ piece: 0, side: 'new', line: 21 });
  });

  test('in one column, below the whole change its removed lines are part of', () => {
    expect(belowChange(lines, { side: 'old', line: 2 })).toEqual({ side: 'new', line: 4 });
    expect(belowChange(lines, { side: 'old', line: 21 })).toEqual({ side: 'old', line: 21 });
    expect(belowChange(lines, { side: 'old', line: 4 })).toEqual({ side: 'old', line: 4 });
    expect(belowChange(lines, { side: 'new', line: 2 })).toEqual({ side: 'new', line: 2 });
    expect(belowChange(lines, { side: 'new', line: 99 })).toEqual({ side: 'new', line: 99 });
  });

  test('of a commit, in the piece of that commit', () => {
    const pieces: Piece[] = [
      { sha: 'aaaaaaaaaa', lines },
      { sha: 'bbbbbbbbbb', lines },
    ];
    const at = (sha: string) => spotOf(comment({ place: 'commit', sha }), 'committed', pieces);
    expect(at('bbbbbbb')?.piece).toBe(1);
    expect(at('ccccccc')).toBeNull();
  });

  test('in the list it was written in, else where its file is', () => {
    const both = { committed: true, uncommitted: true };
    expect(sectionOf('committed', both)).toBe('committed');
    expect(sectionOf('commit', both)).toBe('committed');
    expect(sectionOf('uncommitted', both)).toBe('uncommitted');
    // Committed since it was written.
    expect(sectionOf('uncommitted', { committed: true, uncommitted: false })).toBe('committed');
    expect(sectionOf('since', { committed: true, uncommitted: false })).toBe('committed');
    expect(sectionOf('committed', { committed: false, uncommitted: false })).toBeNull();
  });
});

describe('the comments that are shown', () => {
  const answer = (over: Partial<ReviewResponse>): ReviewResponse => ({
    sessionId: 's1',
    hostedId: 'h1',
    draft: null,
    last: null,
    earlier: 0,
    cannotSend: null,
    now: 1,
    ...over,
  });

  test('those not sent, which can be changed, then the last review’s', () => {
    const shown = shownComments(
      answer({
        draft: review({ comments: [comment({ id: 'c2' })] }),
        last: review({ id: 'r0', state: 'sent', comments: [comment({ id: 'c0' })] }),
      }),
    );
    expect(shown.map((s) => [s.comment.id, s.draft])).toEqual([
      ['c2', true],
      ['c0', false],
    ]);
    const going = answer({ draft: review({ state: 'sending', comments: [comment()] }) });
    expect(shownComments(going)[0]?.draft).toBe(false);
    expect(shownComments(undefined)).toEqual([]);
  });

  test('an Undo writes the same one again', () => {
    expect(againOf(comment(), 'r0')).toEqual({
      repository: '~/work/shop',
      path: 'src/cart.ts',
      place: 'committed',
      sha: null,
      since: null,
      side: 'new',
      from: 2,
      to: 3,
      seen: 'TWO\nTHREE',
      text: 'Say why',
    });
    expect(againOf(comment({ place: 'since' }), 'r0').since).toBe('r0');
    expect('seen' in againOf(comment({ from: null, to: null, lines: '' }), null)).toBe(false);
  });
});

describe('the words', () => {
  test('which lines', () => {
    expect(whereWords({ from: 12, to: 12, side: 'new' })).toBe('Line 12');
    expect(whereWords({ from: 12, to: 18, side: 'new' })).toBe('Lines 12 to 18');
    expect(whereWords({ from: 12, to: 18, side: 'old' })).toBe('Old lines 12 to 18');
    expect(whereWords({ from: null, to: null, side: 'new' })).toBe('The whole file');
  });

  test('what became of them', () => {
    expect(sinceWords(comment({ since: 'changed' }))).toBe('These lines changed since');
    expect(sinceWords(comment({ side: 'old', since: 'changed' }))).toBe('These lines are back');
    expect(sinceWords(comment({ from: null, to: null, since: 'same' }))).toBe(
      'The file has not changed yet',
    );
    const of = (...all: ReviewComment['since'][]) =>
      togetherWords(all.map((since) => comment({ since })));
    expect(of('changed', 'gone')).toBe('the code changed at all of them since');
    expect(of('changed')).toBe('the code changed there since');
    expect(of('changed', 'same', 'beside')).toBe('the code at one of them has not changed yet');
    expect(of('changed', 'beside')).toBe('the code changed at one of them since');
    expect(of('same')).toBe('the code has not changed there yet');
    expect(of('unknown', 'unknown')).toBe('');
  });
});
