import { describe, expect, test } from 'bun:test';
import type { DraftFile } from './chat-draft';
import {
  asideRefusal,
  firstLine,
  folds,
  move,
  PREPARED_CHARS,
  PREPARED_MAX,
  type PreparedPrompt,
  preparedMenu,
  putBack,
  remove,
  setAside,
  swapIntoBox,
  takeOut,
} from './prepared-prompts';

const NOW = Date.UTC(2026, 11, 21, 9);
const file: DraftFile = {
  path: '/Users/me/.vitrine/attachments/h1/20261221-090000-abcdefgh.png',
  name: '20261221-090000-abcdefgh.png',
  original: 'kiln.png',
  bytes: 90,
};
const item = (id: string, text: string, files: DraftFile[] = []): PreparedPrompt => ({
  id,
  text,
  files,
  at: NOW,
});
const ids = (list: readonly PreparedPrompt[]) => list.map((p) => p.id);
const three = [item('a', 'Alpha'), item('b', 'Bravo'), item('c', 'Charlie')];

describe('setting a prompt aside', () => {
  test('the box’s text and files go to the end of the list', () => {
    const out = setAside(three, { text: 'Delta', files: [file] }, 'd', NOW);
    expect(out.refused).toBeNull();
    expect(ids(out.list)).toEqual(['a', 'b', 'c', 'd']);
    expect(out.list[3]).toEqual(item('d', 'Delta', [file]));
  });

  test('refused with why: an empty box, a file still attaching, a full list, a text too long', () => {
    expect(asideRefusal([], { text: '  \n', files: [] })).toBe('empty');
    expect(asideRefusal([], { text: 'Hi', files: [] }, true)).toBe('adding');
    const full = Array.from({ length: PREPARED_MAX }, (_, n) => item(`p${n}`, 't'));
    expect(asideRefusal(full, { text: 'Hi', files: [] })).toBe('full');
    expect(asideRefusal([], { text: 'x'.repeat(PREPARED_CHARS + 1), files: [] })).toBe('long');
    expect(asideRefusal([], { text: 'x'.repeat(PREPARED_CHARS), files: [] })).toBeNull();
    expect(asideRefusal([], { text: '', files: [file] })).toBeNull();
    const refused = setAside(full, { text: 'Hi', files: [] }, 'x', NOW);
    expect(refused.refused).toBe('full');
    expect(refused.list).toEqual(full);
  });
});

describe('Send now', () => {
  test('a sent prompt leaves the list; the others stay in their order', () => {
    expect(ids(takeOut(three, 'b'))).toEqual(['a', 'c']);
    expect(ids(takeOut(three, 'missing'))).toEqual(['a', 'b', 'c']);
  });
});

describe('Edit: back into the box, what the box held set aside in its place', () => {
  test('an empty box: the prompt just leaves the list', () => {
    const out = swapIntoBox(three, 'b', { text: '', files: [] }, 'n', NOW);
    expect(out.box).toEqual(three[1] ?? null);
    expect(ids(out.list)).toEqual(['a', 'c']);
  });

  test('a box with text: it takes the prompt’s place, never lost', () => {
    const out = swapIntoBox(three, 'b', { text: 'Half written', files: [file] }, 'n', NOW + 5);
    expect(out.box?.text).toBe('Bravo');
    expect(ids(out.list)).toEqual(['a', 'n', 'c']);
    expect(out.list[1]).toEqual({ id: 'n', text: 'Half written', files: [file], at: NOW + 5 });
  });

  test('works with a full list (one out, one in) and refuses a box too long to keep', () => {
    const full = Array.from({ length: PREPARED_MAX }, (_, n) => item(`p${n}`, 't'));
    expect(swapIntoBox(full, 'p3', { text: 'Mine', files: [] }, 'n', NOW).list).toHaveLength(
      PREPARED_MAX,
    );
    const long = swapIntoBox(
      three,
      'a',
      { text: 'x'.repeat(PREPARED_CHARS + 1), files: [] },
      'n',
      NOW,
    );
    expect(long.refused).toBe('long');
    expect(long.box).toBeNull();
    expect(long.list).toEqual(three);
    expect(swapIntoBox(three, 'a', { text: 'Mine', files: [] }, 'n', NOW, true).refused).toBe(
      'adding',
    );
  });
});

describe('ordering and deleting', () => {
  test('move up and down; at an end it stays', () => {
    expect(ids(move(three, 'b', -1))).toEqual(['b', 'a', 'c']);
    expect(ids(move(three, 'b', 1))).toEqual(['a', 'c', 'b']);
    expect(ids(move(three, 'a', -1))).toEqual(['a', 'b', 'c']);
    expect(ids(move(three, 'c', 1))).toEqual(['a', 'b', 'c']);
  });

  test('Delete, then Undo puts it back where it was, once', () => {
    const { list, removed } = remove(three, 'b');
    expect(ids(list)).toEqual(['a', 'c']);
    if (!removed) throw new Error('nothing removed');
    const back = putBack(list, removed);
    expect(back.back).toBe(true);
    expect(ids(back.list)).toEqual(['a', 'b', 'c']);
    expect(putBack(back.list, removed).back).toBe(false);
    expect(remove(three, 'missing').removed).toBeNull();
  });

  test('Undo after the list shrank goes to its end; a list full meanwhile refuses it', () => {
    const { removed } = remove(three, 'c');
    if (!removed) throw new Error('nothing removed');
    expect(ids(putBack([item('a', 'Alpha')], removed).list)).toEqual(['a', 'c']);
    const full = Array.from({ length: PREPARED_MAX }, (_, n) => item(`p${n}`, 't'));
    expect(putBack(full, removed)).toEqual({ list: full, back: false });
  });
});

describe('how the list shows', () => {
  test('each row its first line with text, folded white space, cut', () => {
    expect(firstLine(item('a', '\n\n  Fix   the\tcart\nand more'))).toBe('Fix the cart');
    expect(firstLine(item('a', 'x'.repeat(100)), 10)).toBe(`${'x'.repeat(9)}…`);
    expect(firstLine(item('a', '', [file]))).toBe('kiln.png');
  });

  test('more than three fold into a count', () => {
    expect(folds(3)).toBe(false);
    expect(folds(4)).toBe(true);
  });

  test('the menu: Send now refused with the box’s words, moves disabled at the ends, Delete last', () => {
    const menu = preparedMenu({ index: 0, count: 2 }, { sendRefusal: 'Not now.', saved: true });
    expect(menu.map((e) => e.id)).toEqual([
      'sendNow',
      'edit',
      'save',
      'moveUp',
      'moveDown',
      'delete',
    ]);
    expect(menu.find((e) => e.id === 'sendNow')?.disabled).toBe('Not now.');
    expect(menu.find((e) => e.id === 'moveUp')?.disabled).toBeTruthy();
    expect(menu.find((e) => e.id === 'moveDown')?.disabled).toBeNull();
    expect(menu.at(-1)?.group).toBe('danger');
    const plain = preparedMenu({ index: 1, count: 2 }, { sendRefusal: null, saved: false });
    expect(plain.map((e) => e.id)).not.toContain('save');
    expect(plain.find((e) => e.id === 'moveDown')?.disabled).toBeTruthy();
  });
});

describe('set aside only when this browser keeps it', () => {
  test('a store that cannot keep the list refuses, and the list stays as it was', () => {
    const list = [{ id: 'p1', text: 'First', files: [], at: NOW }];
    const tried: string[][] = [];
    const keep = (next: readonly PreparedPrompt[]) => {
      tried.push(next.map((p) => p.id));
      return false;
    };
    const out = setAside(list, { text: 'Second', files: [] }, 'p2', NOW, false, keep);
    expect(out.refused).toBe('store');
    expect(out.list).toEqual(list);
    expect(tried).toEqual([['p1', 'p2']]);
    expect(
      setAside(list, { text: 'Second', files: [] }, 'p2', NOW, false, () => true).refused,
    ).toBe(null);
  });
});
