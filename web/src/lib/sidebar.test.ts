import { describe, expect, test } from 'bun:test';
import { SIDEBAR_ITEMS } from '@shared/sidebar-items';
import type { SidebarItem } from '@shared/types';
import {
  moveBy,
  moveOnto,
  ownOrder,
  sidebarLayout,
  sidebarOrder,
  sidebarSections,
} from './sidebar';

const MAIN: SidebarItem[] = [
  'board',
  'inbox',
  'todo',
  'calendar',
  'routines',
  'improvements',
  'vault',
  'sessions',
  'map',
  'skills',
  'days',
  'projects',
  'usage',
];
const SYSTEM: SidebarItem[] = ['blocked', 'data', 'storage', 'trash', 'guide'];
const FOOT: SidebarItem[] = ['settings'];

describe('the sidebar order', () => {
  test('nothing stored: every page in its usual place', () => {
    expect(sidebarOrder(undefined)).toEqual([...SIDEBAR_ITEMS]);
    expect(sidebarLayout(undefined, undefined)).toEqual({ main: MAIN, system: SYSTEM, foot: FOOT });
  });

  test('an order from a newer build: its unknown page is dropped', () => {
    const stored = ['todo', 'atlas', 'board', ...SIDEBAR_ITEMS];
    expect(sidebarOrder(stored).slice(0, 3)).toEqual(['todo', 'board', 'inbox']);
    expect(sidebarOrder(stored)).not.toContain('atlas');
    expect(sidebarOrder(stored)).toHaveLength(SIDEBAR_ITEMS.length);
  });

  test('an order from an older build: a page it lacks takes its usual place', () => {
    // Saved before Skills, the Calendar, Routines, Improvements and the Vault existed, with To do moved first.
    const stored = [
      'todo',
      'board',
      'inbox',
      'sessions',
      'map',
      'days',
      'projects',
      'usage',
      ...SYSTEM,
      ...FOOT,
    ];
    expect(sidebarOrder(stored)).toEqual([
      'todo',
      'calendar',
      'routines',
      'improvements',
      'vault',
      'board',
      'inbox',
      'sessions',
      'map',
      'skills',
      'days',
      'projects',
      'usage',
      ...SYSTEM,
      ...FOOT,
    ]);
    // Nothing that usually comes before it: it goes first.
    expect(sidebarOrder(['inbox'])[0]).toBe('board');
  });

  test('hidden pages are left out, but never Settings; junk is ignored', () => {
    const layout = sidebarLayout(['usage', 'board'], ['days', 'settings', 'trash', 'nope', 3]);
    expect(layout.main).toEqual([
      'usage',
      'board',
      'inbox',
      'todo',
      'calendar',
      'routines',
      'improvements',
      'vault',
      'sessions',
      'map',
      'skills',
      'projects',
    ]);
    expect(layout.system).toEqual(['blocked', 'data', 'storage', 'guide']);
    expect(layout.foot).toEqual(['settings']);
    expect(sidebarLayout(null, MAIN).main).toEqual([]);
  });

  test('a system page stays in the system list; Settings stays at the foot wherever it is stored', () => {
    const layout = sidebarLayout(['settings', 'board', 'data'], []);
    expect(layout.main[0]).toBe('board');
    expect(layout.system).toEqual(SYSTEM);
    expect(layout.foot).toEqual(['settings']);
  });
});

describe('moving a page', () => {
  const order = sidebarOrder(undefined);

  test('by keyboard: one place up or down within its list, held at the ends', () => {
    expect(moveBy(order, 'todo', -1).slice(0, 3)).toEqual(['board', 'todo', 'inbox']);
    expect(moveBy(order, 'board', -1)).toEqual(order);
    expect(sidebarSections(moveBy(order, 'usage', 1)).main.at(-1)).toBe('usage');
    expect(sidebarSections(moveBy(order, 'data', 1)).system).toEqual([
      'blocked',
      'storage',
      'data',
      'trash',
      'guide',
    ]);
    // Settings does not move; a move keeps it in the stored order, at its end.
    expect(moveBy(order, 'guide', 1)).toEqual(order);
    expect(moveBy(order, 'settings', -1)).toEqual(order);
    expect(moveBy(order, 'data', 1).at(-1)).toBe('settings');
  });

  test('by dragging: onto another page of the same list; across lists nothing moves', () => {
    expect(sidebarSections(moveOnto(order, 'usage', 'board')).main.slice(0, 2)).toEqual([
      'usage',
      'board',
    ]);
    expect(sidebarSections(moveOnto(order, 'board', 'usage')).main.at(-1)).toBe('board');
    expect(moveOnto(order, 'board', 'trash')).toEqual(order);
  });
});

test('an order of the owner’s own: not the usual one, which the settings give where none is set', () => {
  for (const usual of [undefined, null, [], [...SIDEBAR_ITEMS]])
    expect(ownOrder(usual)).toBe(false);
  expect(ownOrder(['todo', 'board'])).toBe(true);
});
