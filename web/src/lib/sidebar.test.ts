import { describe, expect, test } from 'bun:test';
import { SIDEBAR_ITEMS } from '@shared/sidebar-items';
import type { SidebarItem } from '@shared/types';
import { moveBy, moveOnto, sidebarLayout, sidebarOrder, sidebarSections } from './sidebar';

const MAIN: SidebarItem[] = [
  'board',
  'unread',
  'todo',
  'sessions',
  'skills',
  'days',
  'projects',
  'usage',
];
const SYSTEM: SidebarItem[] = ['data', 'storage', 'trash', 'settings'];

describe('the sidebar order', () => {
  test('nothing stored: every page in its usual place', () => {
    expect(sidebarOrder(undefined)).toEqual([...SIDEBAR_ITEMS]);
    expect(sidebarLayout(undefined, undefined)).toEqual({ main: MAIN, system: SYSTEM });
  });

  test('an order from a newer build: its unknown page is dropped', () => {
    const stored = ['todo', 'inbox', 'board', ...SIDEBAR_ITEMS];
    expect(sidebarOrder(stored).slice(0, 3)).toEqual(['todo', 'board', 'unread']);
    expect(sidebarOrder(stored)).not.toContain('inbox');
    expect(sidebarOrder(stored)).toHaveLength(SIDEBAR_ITEMS.length);
  });

  test('an order from an older build: a page it lacks takes its usual place', () => {
    // Saved before Skills existed, with To do moved first.
    const stored = ['todo', 'board', 'unread', 'sessions', 'days', 'projects', 'usage', ...SYSTEM];
    expect(sidebarOrder(stored)).toEqual([
      'todo',
      'board',
      'unread',
      'sessions',
      'skills',
      'days',
      'projects',
      'usage',
      ...SYSTEM,
    ]);
    // Nothing that usually comes before it: it goes first.
    expect(sidebarOrder(['unread'])[0]).toBe('board');
  });

  test('hidden pages are left out, but never Settings; junk is ignored', () => {
    const layout = sidebarLayout(['usage', 'board'], ['days', 'settings', 'trash', 'nope', 3]);
    expect(layout.main).toEqual([
      'usage',
      'board',
      'unread',
      'todo',
      'sessions',
      'skills',
      'projects',
    ]);
    expect(layout.system).toEqual(['data', 'storage', 'settings']);
    expect(sidebarLayout(null, MAIN).main).toEqual([]);
  });

  test('a system page in the stored order stays in the system list', () => {
    const layout = sidebarLayout(['settings', 'board', 'data'], []);
    expect(layout.main[0]).toBe('board');
    expect(layout.system).toEqual(['settings', 'data', 'storage', 'trash']);
  });
});

describe('moving a page', () => {
  const order = sidebarOrder(undefined);

  test('by keyboard: one place up or down within its list, held at the ends', () => {
    expect(moveBy(order, 'todo', -1).slice(0, 3)).toEqual(['board', 'todo', 'unread']);
    expect(moveBy(order, 'board', -1)).toEqual(order);
    expect(sidebarSections(moveBy(order, 'usage', 1)).main.at(-1)).toBe('usage');
    expect(sidebarSections(moveBy(order, 'data', 1)).system).toEqual([
      'storage',
      'data',
      'trash',
      'settings',
    ]);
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
