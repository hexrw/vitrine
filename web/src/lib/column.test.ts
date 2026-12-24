import { describe, expect, test } from 'bun:test';
import type { SidebarItem } from '@shared/types';
import {
  COLUMN_MIN,
  clampColumn,
  columnDefault,
  columnIcons,
  columnWidth,
  footRow,
  iconRow,
  iconsAcross,
  listView,
  nextTheme,
  topRow,
  wordRow,
} from './column';
import { sidebarLayout } from './sidebar';

const MAIN: SidebarItem[] = [
  'board',
  'inbox',
  'todo',
  'sessions',
  'skills',
  'days',
  'projects',
  'usage',
];
const SYSTEM: SidebarItem[] = ['data', 'storage', 'trash'];

describe('the column width', () => {
  test('a quarter of the window, from 288 to 416 px, grown with the text size', () => {
    expect(columnDefault(1440)).toBe(360);
    expect(columnDefault(800)).toBe(288);
    expect(columnDefault(2560)).toBe(416);
    expect(columnDefault(1440, 1.25)).toBe(450);
  });

  test('what the owner dragged it to, kept between the minimum and half the window', () => {
    expect(columnWidth('400', 1440)).toBe(400);
    expect(columnWidth('900', 1440)).toBe(720);
    expect(columnWidth('100', 1440)).toBe(360);
    expect(columnWidth('', 1440)).toBe(360);
    expect(columnWidth(null, 1440)).toBe(360);
    expect(columnWidth('nonsense', 1440)).toBe(360);
  });

  test('a drag never goes under the minimum or past half the window', () => {
    expect(clampColumn(100, 1440)).toBe(COLUMN_MIN);
    expect(clampColumn(1000, 1440)).toBe(720);
    // A window too narrow for half to hold the minimum keeps the minimum.
    expect(clampColumn(400, 500)).toBe(COLUMN_MIN);
  });
});

describe('the icon row', () => {
  test('how many icons fit across', () => {
    expect(iconsAcross(0, 28, 2)).toBe(0);
    expect(iconsAcross(28, 28, 2)).toBe(1);
    expect(iconsAcross(58, 28, 2)).toBe(2);
    expect(iconsAcross(57, 28, 2)).toBe(1);
  });

  test('every icon when they all fit, none in More', () => {
    expect(iconRow(['a', 'b', 'c'], 88, 28, 2)).toEqual({ shown: ['a', 'b', 'c'], more: [] });
  });

  test('otherwise the first ones, and More in the last place holding the rest', () => {
    expect(iconRow(['a', 'b', 'c', 'd'], 88, 28, 2)).toEqual({
      shown: ['a', 'b'],
      more: ['c', 'd'],
    });
    expect(iconRow(['a', 'b'], 20, 28, 2)).toEqual({ shown: [], more: ['a', 'b'] });
  });

  test('the pages in the owner order, then Search', () => {
    expect(columnIcons(MAIN)).toEqual([...MAIN, 'search']);
  });

  test('the usual pages: the Calendar, Routines, Improvements and the Vault after the Inbox and To do, then the rest, then Search', () => {
    expect(columnIcons(sidebarLayout(undefined, undefined).main)).toEqual([
      'board',
      'inbox',
      'todo',
      'calendar',
      'routines',
      'improvements',
      'vault',
      'sessions',
      'skills',
      'days',
      'projects',
      'usage',
      'search',
    ]);
  });

  test('the Calendar, Routines and Improvements fold into More by the same rule as the others', () => {
    const icons = columnIcons(sidebarLayout(undefined, undefined).main);
    // Thirteen across: every icon, no More.
    expect(topRow(icons, 388, 28, 2)).toEqual({ shown: icons, more: [] });
    // Five across: three pages, Search, then More with the Calendar, Routines and Improvements first.
    expect(topRow(icons, 148, 28, 2)).toEqual({
      shown: ['board', 'inbox', 'todo', 'search'],
      more: icons.slice(3, -1),
    });
    expect(topRow(icons, 148, 28, 2).more.slice(0, 3)).toEqual([
      'calendar',
      'routines',
      'improvements',
    ]);
  });

  test('Search never folds: it keeps the place before More, the pages before it fold from the end', () => {
    expect(topRow(['inbox', 'todo', 'calendar', 'search'], 118, 28, 2)).toEqual({
      shown: ['inbox', 'todo', 'calendar', 'search'],
      more: [],
    });
    expect(topRow(['inbox', 'todo', 'calendar', 'routines', 'search'], 118, 28, 2)).toEqual({
      shown: ['inbox', 'todo', 'search'],
      more: ['calendar', 'routines'],
    });
    // Without Search it is the plain row.
    expect(topRow(['inbox', 'todo', 'calendar', 'routines'], 88, 28, 2)).toEqual(
      iconRow(['inbox', 'todo', 'calendar', 'routines'], 88, 28, 2),
    );
  });

  test('at the narrowest column the last five pages go in More, Search stays, the foot needs none', () => {
    // A list of 280 px: each row inside the column's frame is 276 px; 28 px icons, 2 px apart.
    const icons = columnIcons(sidebarLayout(undefined, undefined).main);
    expect(topRow(icons, 276, 28, 2)).toEqual({
      shown: [...icons.slice(0, 7), 'search'],
      more: ['sessions', 'skills', 'days', 'projects', 'usage'],
    });
    expect(footRow(SYSTEM, 5, 276, 28, 2)).toEqual({ shown: SYSTEM, more: [] });
  });

  // What a word adds to its icon at 12 px, with the gap before it.
  const WORDS = { sessions: 54, todo: 36, inbox: 36, search: 43 };
  const usual = () => columnIcons(sidebarLayout(undefined, undefined).main);

  test('at 1440 px the four main pages have their word, in the owner’s order, one more icon, then More', () => {
    const icons = usual();
    const row = wordRow(icons, WORDS, 356, 28, 2);
    expect(row.shown).toEqual(['board', 'inbox', 'todo', 'sessions', 'search']);
    expect(row.worded).toEqual(['sessions', 'todo', 'inbox', 'search']);
    expect(row.more).toEqual(icons.filter((page) => !row.shown.includes(page)));
  });

  test('a wider column gives what is left to the next icons, each in its place', () => {
    const row = wordRow(usual(), WORDS, 412, 28, 2);
    expect(row.worded).toHaveLength(4);
    expect(row.shown).toEqual([
      'board',
      'inbox',
      'todo',
      'calendar',
      'routines',
      'sessions',
      'search',
    ]);
  });

  test('narrower, the words go one by one, Search’s first; the main pages stay', () => {
    const at = (width: number) => wordRow(usual(), WORDS, width, 28, 2);
    expect(at(276).worded).toEqual(['sessions', 'todo', 'inbox']);
    expect(at(230).worded).toEqual(['sessions']);
    for (const width of [276, 230]) {
      expect(at(width).shown).toEqual(['inbox', 'todo', 'sessions', 'search']);
    }
    // No word fits: the row of icons, as before.
    expect(at(148)).toEqual({ ...topRow(usual(), 148, 28, 2), worded: [] });
  });

  test('what it shows never takes more than the row', () => {
    for (let width = 180; width <= 700; width++) {
      const row = wordRow(usual(), WORDS, width, 28, 2);
      const items = row.shown.length + (row.more.length > 0 ? 1 : 0);
      const words = row.worded.reduce((sum, page) => sum + (WORDS[page as 'todo'] ?? 0), 0);
      expect(items * 30 - 2 + words, String(width)).toBeLessThanOrEqual(width);
      expect([...row.shown, ...row.more].sort()).toEqual([...usual()].sort());
    }
  });

  test('the simple mode’s few pages need no More; a hidden main page has no word', () => {
    const few = columnIcons(['inbox', 'todo', 'sessions', 'usage']);
    expect(wordRow(few, WORDS, 356, 28, 2)).toMatchObject({ shown: few, more: [] });
    expect(wordRow(columnIcons(['todo', 'days']), WORDS, 356, 28, 2).worded).toEqual([
      'todo',
      'search',
    ]);
    // Not measured yet: icons alone.
    expect(wordRow(few, null, 356, 28, 2)).toEqual({ shown: few, more: [], worded: [] });
  });

  test('the foot keeps its buttons and gives the system pages what is left', () => {
    expect(footRow(SYSTEM, 5, 230, 28, 2)).toEqual({ shown: ['data'], more: ['storage', 'trash'] });
    expect(footRow(SYSTEM, 5, 140, 28, 2)).toEqual({ shown: [], more: SYSTEM });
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
