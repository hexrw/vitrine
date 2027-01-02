import { expect, test } from 'bun:test';
import { regionSize } from '@shared/map-layout';
import { HEAD_DOT, HEAD_SIGN, HEAD_WAITS, type Head, type HeadWords, headOf } from './head';

/** Letters all as wide as each other, a little narrower in the facts. */
const words: HeadWords = {
  wide: (text, as) => text.length * (as === 'facts' ? 7 : 9),
  cut: (name, width) => {
    if (name.length * 9 <= width) return name;
    const letters = Math.floor(width / 9) - 1;
    return letters > 0 ? `${name.slice(0, letters)}…` : '';
  },
};
const LONG = 'The workstation under the desk in the back office (studio.example.com)';
const region = (over: Partial<Parameters<typeof headOf>[0]> = {}) => ({
  kind: 'computer' as const,
  name: 'Studio',
  count: 1,
  waits: 0,
  paused: false,
  ...over,
});
const at = (width: number, zoom: number) => ({ left: 0, right: width, zoom, paused: 'Paused' });

/** What is drawn, each with its left and right edge. */
const drawn = (h: Head): [string, number, number][] => [
  ...(h.dot ? [['dot', h.dot.x, h.dot.end] as [string, number, number]] : []),
  ...(h.name.text ? [['name', h.name.x, h.name.end] as [string, number, number]] : []),
  ...(h.facts ? [['facts', h.facts.x, h.facts.end] as [string, number, number]] : []),
  ...(h.waits
    ? [['waits', h.waits.mark - HEAD_WAITS / 2, h.waits.end] as [string, number, number]]
    : []),
];

test('nothing in a head lies on another, or outside its region', () => {
  const wrong: string[] = [];
  for (const kind of ['computer', 'team', 'project'] as const) {
    for (const name of ['', 'Studio', LONG]) {
      for (const [count, waits] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [140, 12],
      ] as const) {
        for (const zoom of [0.05, 0.2, 0.28, 0.6, 1, 2]) {
          // From the narrowest that has a name (a corner in the window) to the whole of it.
          for (let width = 56; width <= regionSize(2, 1).w * zoom + 56; width += 7) {
            const parts = drawn(
              headOf(region({ kind, name, count, waits }), at(width, zoom), words),
            );
            parts.forEach(([part, from, to], i) => {
              const before = parts[i - 1];
              if (from < 0 || to > width || (before && from < before[2])) {
                wrong.push(
                  `${part} ${kind} "${name.slice(0, 6)}" ${count}/${waits} ${zoom} ${width}`,
                );
              }
            });
          }
        }
      }
    }
  }
  expect(wrong).toEqual([]);
});

test('a region with one session and a long name: the name is cut, its number stays', () => {
  const head = headOf(region({ name: LONG }), at(regionSize(2, 1).w * 0.5, 0.5), words);
  expect(head.name.text).toStartWith('The workstation');
  expect(head.name.text).toEndWith('…');
  expect(head.facts?.text).toBe('1');
});

test('a name cut to a few letters gets the room of its number', () => {
  const head = headOf(region({ kind: 'project', name: 'docs-site-new' }), at(103, 0.4), words);
  expect(head.facts).toBeNull();
  const wide = headOf(region({ kind: 'project', name: 'docs-site-new' }), at(220, 0.4), words);
  expect([wide.name.text, wide.facts?.text]).toEqual(['docs-site-new', '1']);
});

test('a team has its sign where there is room, and its dot from far', () => {
  const wide = (zoom: number, kind: 'team' | 'project') => {
    const { dot } = headOf(region({ kind }), at(300, zoom), words);
    return dot && dot.end - dot.x;
  };
  expect([wide(0.5, 'team'), wide(0.5, 'project')]).toEqual([HEAD_SIGN, HEAD_DOT]);
  // All of a map of fifty shows at about 20 %.
  expect([wide(0.2, 'team'), wide(0.2, 'project')]).toEqual([HEAD_SIGN, null]);
  expect([wide(0.12, 'team'), wide(0.12, 'project')]).toEqual([HEAD_DOT, null]);
});

test('a region nobody is in says so', () => {
  const head = headOf(region({ count: 0 }), at(regionSize(2, 1).w, 1), words);
  expect([head.name.text, head.facts?.text, head.waits]).toEqual(['Studio', '0', null]);
});

test('with a corner of it in the window, what waits goes before its dot and its name', () => {
  const head = headOf(region({ waits: 2 }), at(56, 1), words);
  expect(head.waits?.text).toBe('2');
  expect([head.dot, head.name.text, head.facts]).toEqual([null, '', null]);
});
