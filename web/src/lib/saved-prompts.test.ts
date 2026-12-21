import { describe, expect, test } from 'bun:test';
import type { SavedPrompt } from '@shared/types';
import { insertAtCaret, nameFor, pickerGroups, SAVED_EVERYWHERE, savedMenu } from './saved-prompts';

const saved = (over: Partial<SavedPrompt> & Pick<SavedPrompt, 'id'>): SavedPrompt => ({
  name: over.id,
  text: '',
  scope: SAVED_EVERYWHERE,
  createdAt: 1,
  updatedAt: 1,
  uses: 0,
  ...over,
});

const ALL = [
  saved({ id: 'review', name: 'Review the diff', text: 'Read the diff and list risks.', uses: 2 }),
  saved({ id: 'tests', name: 'Write tests', text: 'Cover the kiln timer.', uses: 9 }),
  saved({
    id: 'shop',
    name: 'Shop checklist',
    text: 'Check the cart.',
    scope: 'prj-shop',
    uses: 1,
  }),
  saved({
    id: 'shop2',
    name: 'Another',
    text: 'Review the cart page.',
    scope: 'prj-shop',
    uses: 4,
  }),
  saved({ id: 'mill', name: 'Mill notes', text: 'Review the mill.', scope: 'prj-mill' }),
];
const ids = (list: readonly SavedPrompt[]) => list.map((p) => p.id);

describe('the picker', () => {
  test('this project’s first, then Everywhere’s; another project’s never', () => {
    const g = pickerGroups(ALL, 'prj-shop', '');
    expect(ids(g.project)).toEqual(['shop2', 'shop']);
    expect(ids(g.everywhere)).toEqual(['tests', 'review']);
  });

  test('a session with no project sees Everywhere’s only', () => {
    const g = pickerGroups(ALL, null, '');
    expect(g.project).toEqual([]);
    expect(ids(g.everywhere)).toEqual(['tests', 'review']);
  });

  test('searched by name and text, every word; names holding it first, then the most used', () => {
    const g = pickerGroups(ALL, 'prj-shop', 'review');
    expect(ids(g.everywhere)).toEqual(['review']);
    expect(ids(g.project)).toEqual(['shop2']);
    expect(ids(pickerGroups(ALL, 'prj-shop', 'CART check').project)).toEqual(['shop']);
    const both = [
      saved({ id: 'in-text', name: 'Zed', text: 'mentions cart', uses: 50 }),
      saved({ id: 'in-name', name: 'Cart audit', text: 'x', uses: 0 }),
    ];
    expect(ids(pickerGroups(both, null, 'cart').everywhere)).toEqual(['in-name', 'in-text']);
  });
});

describe('putting one into the box', () => {
  test('at the caret, the caret after it; a selection replaced', () => {
    expect(insertAtCaret('Hello world', 'big ', 6)).toEqual({ text: 'Hello big world', caret: 10 });
    expect(insertAtCaret('Hello world', 'there', 6, 11)).toEqual({
      text: 'Hello there',
      caret: 11,
    });
    expect(insertAtCaret('', 'All of it', 0)).toEqual({ text: 'All of it', caret: 9 });
    expect(insertAtCaret('abc', 'Z', 99)).toEqual({ text: 'abcZ', caret: 4 });
  });

  test('a new one is offered its first line as its name', () => {
    expect(nameFor('\n  Review   the diff\nthen more')).toBe('Review the diff');
    expect(nameFor('x'.repeat(100))).toHaveLength(60);
  });
});

describe('a saved prompt’s menu', () => {
  test('Edit, Move to this project or Everywhere (where it is, disabled), Delete last', () => {
    const menu = savedMenu({ scope: 'prj-shop' }, { project: 'prj-shop' });
    expect(menu.map((e) => e.id)).toEqual(['edit', 'moveProject', 'moveEverywhere', 'delete']);
    expect(menu.find((e) => e.id === 'moveProject')?.disabled).toBeTruthy();
    expect(menu.find((e) => e.id === 'moveEverywhere')?.disabled).toBeNull();
    expect(menu.at(-1)?.group).toBe('danger');
  });

  test('no project: no Move to this project', () => {
    const menu = savedMenu({ scope: SAVED_EVERYWHERE }, { project: null });
    expect(menu.map((e) => e.id)).toEqual(['edit', 'moveEverywhere', 'delete']);
    expect(menu.find((e) => e.id === 'moveEverywhere')?.disabled).toBeTruthy();
  });
});
