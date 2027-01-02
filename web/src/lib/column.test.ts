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
  modePlaces,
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
    for (const height of [null, 0, 100, 240, 276, 312, 400, 2000]) {
      const { shown, more } = railFit(others, main.length, height, size);
      expect([...shown, ...more]).toEqual(others);
    }
    // Five main pages and their gaps take 240 px; each other one 32 and a gap.
    expect(railFit(others, 5, 271, size).shown).toHaveLength(0);
    expect(railFit(others, 5, 272, size).shown).toHaveLength(1);
    expect(railFit(others, 5, 308, size).shown).toHaveLength(2);
    // Before it is measured every page shows.
    expect(railFit(others, 5, null, size).more).toEqual([]);
    // A rail squeezed to nothing is measured, and has room for none.
    expect(railFit(others, 5, 0, size).shown).toEqual([]);
  });
});

describe('the switch between the modes', () => {
  const { main, others } = railPages(sidebarLayout(undefined, undefined).main);
  const size = { main: 44, other: 32, gap: 4 };
  const at = (height: number | null) => railFit(others, main.length, height, size, true);

  test('on a short rail the other pages give way first, the switch last', () => {
    // Six places of 44 px and the gaps between them: the five main pages and the switch.
    expect(at(284)).toMatchObject({ shown: [], mode: true });
    expect(at(319)).toMatchObject({ shown: [], mode: true });
    // The first other page comes only where the switch keeps its place beside it.
    expect(at(320)).toMatchObject({ shown: others.slice(0, 1), mode: true });
    // Too short for both: the switch goes in More, and no other page takes its room.
    expect(at(283)).toEqual({ mains: 5, shown: [], more: others, mode: false });
    expect(at(0)).toEqual({ mains: 0, shown: [], more: others, mode: false });
  });

  test('lower still the main pages go in More too, the last one first', () => {
    // Five places of 44 px and the gaps between them.
    expect(at(236).mains).toBe(5);
    expect(at(235).mains).toBe(4);
    expect(at(44).mains).toBe(1);
    expect(at(43).mains).toBe(0);
    expect(railFit(others, 5, 235, size).mains).toBe(4);
    expect(railFit(others, 5, 2000, size).mains).toBe(5);
  });

  test('at no height does another page stand on the rail while the switch does not', () => {
    for (let height = 0; height <= 1200; height += 1) {
      const fit = at(height);
      expect([...fit.shown, ...fit.more]).toEqual(others);
      if (fit.shown.length > 0) expect(fit.mode).toBe(true);
    }
  });

  test('before the rail is measured it shows; where there is none it takes no room', () => {
    expect(at(null)).toEqual({ mains: 5, shown: others, more: [], mode: true });
    expect(railFit(others, 5, 272, size)).toMatchObject({ shown: others.slice(0, 1), mode: false });
  });

  test('More holds it only while the rail does not', () => {
    expect(modePlaces({ phone: false, narrow: false, fits: true })).toEqual({
      rail: true,
      more: false,
      switcher: false,
      bar: false,
    });
    expect(modePlaces({ phone: false, narrow: false, fits: false })).toEqual({
      rail: false,
      more: true,
      switcher: false,
      bar: false,
    });
  });

  test('in a narrow window, where the rail is a drawer, the Sessions dropdown and the bar have it too', () => {
    for (const fits of [true, false])
      expect(modePlaces({ phone: false, narrow: true, fits })).toMatchObject({
        switcher: true,
        bar: true,
      });
  });

  test('a phone has it nowhere', () => {
    for (const narrow of [true, false])
      for (const fits of [true, false])
        expect(modePlaces({ phone: true, narrow, fits })).toEqual({
          rail: false,
          more: false,
          switcher: false,
          bar: false,
        });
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
