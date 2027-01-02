import { describe, expect, test } from 'bun:test';
import type { ChatItem } from '@shared/types';
import { agedFrom, barsOf, lettersFor, MOST_ASKED, type Shown, stillOf, stillsPath } from './still';

const chat = (...lines: [by: 'you' | 'claude' | 'did', text: string][]): Shown => ({
  t: 'chat',
  id: 'a',
  v: '1',
  lines: lines.map(([by, text]) => ({ by, text })),
});
const screen = (text: string, cols = 100): Shown => ({ t: 'screen', id: 'a', v: '1', text, cols });

describe('what is asked', () => {
  test('each in its pane, with what the page has of it, and no more than the server takes', () => {
    expect(
      stillsPath([
        { id: 'a', pane: 'chat', v: '1x' },
        { id: 'b', pane: 'terminal', v: null },
        { id: 'c', pane: 'chat', v: null },
      ]),
    ).toBe('/api/map/stills?chat=a~1x,c&screen=b');
    expect(stillsPath([])).toBeNull();
    const many = Array.from({ length: 130 }, (_, i) => ({
      id: `n${i}`,
      pane: 'chat' as const,
      v: null,
    }));
    expect(stillsPath(many)?.split(',')).toHaveLength(MOST_ASKED);
  });
});

test('what is live looks as a still does', () => {
  const said = { kind: 'text', id: 't', text: '**Done**' } as unknown as ChatItem;
  expect(stillOf({ t: 'chat', id: 'a', items: [said], writing: null })).toMatchObject({
    t: 'chat',
    lines: [{ by: 'claude', text: 'Done' }],
  });
  expect(stillOf({ t: 'chat', id: 'a', items: [], writing: null })).toBeNull();
  expect(stillOf({ t: 'screen', id: 'a', text: '$ ls', cols: 80 })).toMatchObject({ text: '$ ls' });
});

test('a still says its age from a minute on', () => {
  expect(agedFrom(1000, 61_000)).toBeNull();
  expect(agedFrom(1000, 61_001)).toBe(1000);
});

test('letters grow with the tile, up to 12 px, and a chat’s are larger than a terminal’s', () => {
  const sizes = (as: Shown['t']) => [160, 200, 320, 900].map((wide) => lettersFor(wide, as));
  expect(sizes('screen')).toEqual([6, 6, 8, 12]);
  expect(sizes('chat')).toEqual([6, 7, 11, 12]);
});

describe('the picture of lines', () => {
  test('a chat: a long line goes on in the next row, another voice begins after a gap', () => {
    expect(barsOf(chat(['you', 'x'.repeat(32)], ['claude', 'y'.repeat(96)]), 20)).toEqual([
      { row: 0, from: 0, to: 0.5, by: 'you' },
      { row: 2, from: 0, to: 1, by: 'claude' },
      { row: 3, from: 0, to: 0.5, by: 'claude' },
    ]);
  });

  test('a terminal: each row where it stands, what the person typed told apart', () => {
    expect(barsOf(screen(`> go on\n\n  ${'z'.repeat(48)}\n  ⎿ ok`), 20)).toEqual([
      { row: 0, from: 0, to: 0.07, by: 'you' },
      { row: 2, from: 0.02, to: 0.5, by: 'claude' },
      { row: 3, from: 0.02, to: 0.06, by: 'did' },
    ]);
  });

  test('only the last rows there is room for', () => {
    const rows = screen(Array.from({ length: 30 }, (_, i) => 'w'.repeat(i + 1)).join('\n'));
    const bars = barsOf(rows, 10);
    expect(bars.map((b) => b.row)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(bars.at(-1)?.to).toBe(0.3);
    expect(barsOf(rows, 10)).toBe(bars);
    expect(barsOf(rows, 0)).toEqual([]);
  });
});
