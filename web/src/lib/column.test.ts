import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { SidebarItem } from '@shared/types';
import {
  COLUMN_DEFAULT,
  COLUMN_MAX,
  COLUMN_MIN,
  clampColumn,
  columnWidth,
  listView,
  nextTheme,
  RAIL_WIDTH,
  railFit,
  railPages,
} from './column';
import { sidebarLayout } from './sidebar';

describe('the list’s width', () => {
  test('320 px, grown with the text size, whatever the window', () => {
    expect(COLUMN_DEFAULT).toBe(320);
    for (const window of [1024, 1440, 2560]) expect(columnWidth(null, window)).toBe(320);
    expect(columnWidth(null, 1440, 1.25)).toBe(400);
  });

  test('what the owner dragged it to, kept in bounds: a width from before them still counts', () => {
    expect(columnWidth('400', 1440)).toBe(400);
    expect(columnWidth('250', 1440)).toBe(250);
    expect(columnWidth('700', 1440)).toBe(COLUMN_MAX);
    for (const none of ['100', '', null, 'nonsense']) expect(columnWidth(none, 1440)).toBe(320);
  });

  test('a drag stops at 240 and 416 px, and at half a narrow window', () => {
    expect(clampColumn(100, 1440)).toBe(COLUMN_MIN);
    expect(clampColumn(1000, 1440)).toBe(COLUMN_MAX);
    expect(clampColumn(400, 780)).toBe(390);
    // A window too narrow for half to hold the minimum keeps the minimum.
    expect(clampColumn(400, 460)).toBe(COLUMN_MIN);
  });

  test('the rail is as wide as its token', () => {
    const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
    const rem = Number(css.match(/--rail-w: ([\d.]+)rem/)?.[1]);
    expect(rem * 16).toBe(RAIL_WIDTH);
  });
});

describe('the rail’s pages', () => {
  const usual = sidebarLayout(undefined, undefined).main;
  const size = { main: 44, other: 32, gap: 4 };

  test('the five main pages first, then the others in the owner’s order', () => {
    const rail = railPages(usual);
    expect(rail.main).toEqual(['sessions', 'map', 'todo', 'inbox', 'search']);
    expect(rail.others[0]).toBe('board');
    expect(rail.others).not.toContain('todo');
    expect(rail.main.length + rail.others.length).toBe(usual.length + 1);
  });

  test('an order the owner set holds for the main ones too, Search last; a hidden one goes', () => {
    const order: SidebarItem[] = ['usage', 'inbox', 'sessions', 'board'];
    expect(railPages(order, true)).toEqual({
      main: ['inbox', 'sessions', 'search'],
      others: ['usage', 'board'],
    });
  });

  test('what does not fit the height goes in More from the bottom up, and none is lost', () => {
    const { main, others } = railPages(usual);
    for (const height of [0, 100, 240, 276, 312, 400, 2000]) {
      const { shown, more } = railFit(others, main.length, height, size);
      expect([...shown, ...more]).toEqual(others);
    }
    // Five main pages and their gaps take 240 px; each other one 32 and a gap.
    expect(railFit(others, 5, 271, size).shown).toHaveLength(0);
    expect(railFit(others, 5, 272, size).shown).toHaveLength(1);
    expect(railFit(others, 5, 308, size).shown).toHaveLength(2);
    // Before it is measured every page shows.
    expect(railFit(others, 5, 0, size).more).toEqual([]);
  });
});

describe('the merged toggle', () => {
  test('the open session menu says Hide or Show by the column, nothing on a phone', () => {
    expect(listView(false, true)).toBe('shown');
    expect(listView(false, false)).toBe('hidden');
    expect(listView(true, true)).toBeNull();
  });

  test('the theme button goes light, the system, dark, and round again', () => {
    expect(nextTheme('light')).toBe('system');
    expect(nextTheme('system')).toBe('dark');
    expect(nextTheme('dark')).toBe('light');
  });
});
