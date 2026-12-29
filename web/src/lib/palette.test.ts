import { describe, expect, test } from 'bun:test';
import { PALETTE, paletteLine } from './palette';

describe('what Enter does on a line of the palette', () => {
  test('sessions, tickets and things found open; they have an address for a new tab', () => {
    for (const value of ['s:1f2e', 't:PRJ-1', 'hosted:h1', 'hit:0:session:s1:null:null']) {
      expect(paletteLine(value)).toBe('opens');
    }
  });

  test('pages and actions are done, a key leads to the list of keys, the last line searches', () => {
    expect(paletteLine('action:todo')).toBe('runs');
    expect(paletteLine('action:project:p1')).toBe('runs');
    expect(paletteLine('page:rename')).toBe('runs');
    expect(paletteLine('keys:board:board.hide')).toBe('key');
    expect(paletteLine('search:all')).toBe('search');
    expect(PALETTE.enter[paletteLine('search:all')]).toBe('opens the search');
  });
});
