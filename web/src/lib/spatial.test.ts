import { describe, expect, test } from 'bun:test';
import {
  type Box,
  firstInView,
  firstStop,
  type GridPlace,
  type GridSection,
  gridLocate,
  gridStep,
  HEADER,
  type Lane,
  locate,
  move,
  revealDelta,
  sectionStep,
} from './spatial';

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

/** A lane of cards 100 px tall, 12 px apart, all on screen unless `only` says which are. */
function lane(left: number, top: number, n: number, only?: number[]): Lane {
  const keys = Array.from({ length: n }, (_, i) => `${left}:${top}:${i}`);
  const boxes = new Map<string, Box>();
  keys.forEach((key, i) => {
    if (!only || only.includes(i)) boxes.set(key, box(left, top + i * 112, 300, 100));
  });
  return { box: box(left, top - 36, 300, Math.max(1, n) * 112 + 36), keys, boxes };
}

// Four columns side by side, as on a wide screen.
const row = [lane(0, 100, 3), lane(320, 100, 6), lane(640, 100, 0), lane(960, 100, 2)];

describe('move, columns side by side', () => {
  test('down and up stay in the column', () => {
    expect(move(row, { lane: 1, index: 2 }, 'down', null)).toEqual({ lane: 1, index: 3 });
    expect(move(row, { lane: 1, index: 2 }, 'up', null)).toEqual({ lane: 1, index: 1 });
  });

  test('stop at the ends of a column with nothing above or below', () => {
    expect(move(row, { lane: 0, index: 2 }, 'down', null)).toBeNull();
    expect(move(row, { lane: 0, index: 0 }, 'up', null)).toBeNull();
  });

  test('left and right go to the card at the same height in the next column', () => {
    const from = row[1]?.boxes.get('320:100:2') ?? null;
    expect(move(row, { lane: 1, index: 2 }, 'left', from)).toEqual({ lane: 0, index: 2 });
  });

  test('skip an empty column', () => {
    const from = row[1]?.boxes.get('320:100:1') ?? null;
    expect(move(row, { lane: 1, index: 1 }, 'right', from)).toEqual({ lane: 3, index: 1 });
  });

  test('land on the last card of a shorter column', () => {
    const from = row[1]?.boxes.get('320:100:5') ?? null;
    expect(move(row, { lane: 1, index: 5 }, 'left', from)).toEqual({ lane: 0, index: 2 });
  });

  test('find the card by position when only some cards are rendered', () => {
    const long = [lane(0, 100, 40, [18, 19, 20, 21]), lane(320, 100, 40, [19, 20, 21])];
    const from = long[1]?.boxes.get('320:100:20') ?? null;
    expect(move(long, { lane: 1, index: 20 }, 'left', from)).toEqual({ lane: 0, index: 20 });
  });

  test('stop at the outer columns', () => {
    const from = row[0]?.boxes.get('0:100:0') ?? null;
    expect(move(row, { lane: 0, index: 0 }, 'left', from)).toBeNull();
  });
});

describe('move, two rows of columns', () => {
  // Waiting and Working on top, Idle and Ended below.
  const grid = [lane(0, 100, 2), lane(320, 100, 4), lane(0, 600, 3), lane(320, 600, 1)];

  test('down from the end of a column continues in the column below', () => {
    expect(move(grid, { lane: 0, index: 1 }, 'down', null)).toEqual({ lane: 2, index: 0 });
  });

  test('up from the top of a column continues at the end of the column above', () => {
    expect(move(grid, { lane: 2, index: 0 }, 'up', null)).toEqual({ lane: 0, index: 1 });
  });

  test('left and right stay in their row', () => {
    const from = grid[2]?.boxes.get('0:600:0') ?? null;
    expect(move(grid, { lane: 2, index: 0 }, 'right', from)).toEqual({ lane: 3, index: 0 });
  });
});

describe('move, list', () => {
  const list = [lane(0, 100, 5)];

  test('down and up move along the rows; left and right do nothing', () => {
    expect(move(list, { lane: 0, index: 0 }, 'down', null)).toEqual({ lane: 0, index: 1 });
    expect(move(list, { lane: 0, index: 0 }, 'right', null)).toBeNull();
  });
});

describe('locate and firstInView', () => {
  test('locate finds a key', () => {
    expect(locate(row, '960:100:1')).toEqual({ lane: 3, index: 1 });
    expect(locate(row, 'nope')).toBeNull();
  });

  test('firstInView is the topmost card fully in view, leftmost first', () => {
    expect(firstInView(row, 150, 900)).toEqual({ lane: 0, index: 1 });
    expect(firstInView(row, 0, 900)).toEqual({ lane: 0, index: 0 });
  });

  test('firstInView settles for a card partly in view', () => {
    const tall = [{ ...lane(0, 100, 1), boxes: new Map([['0:100:0', box(0, 100, 300, 2000)]]) }];
    expect(firstInView(tall, 400, 900)).toEqual({ lane: 0, index: 0 });
    expect(firstInView([], 0, 900)).toBeNull();
  });
});

describe('the board: sections of grids, top to bottom', () => {
  const keys = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  // Needs you: one row of 3 in a 4-column grid; Working: 6 cards in two rows; Idle closed;
  // Ended open with 2.
  const board: GridSection[] = [
    { id: 'waiting', cols: 4, open: true, keys: keys('w', 3) },
    { id: 'busy', cols: 4, open: true, keys: keys('b', 6) },
    { id: 'idle', cols: 4, open: false, keys: keys('i', 30) },
    { id: 'ended', cols: 4, open: true, keys: keys('e', 2) },
  ];
  const at = (section: number, index: number): GridPlace => ({ section, index });
  const head = (section: number): GridPlace => ({ section, index: HEADER });

  test('j and k read in order, row by row, and stop on a closed section', () => {
    expect(gridStep(board, at(0, 1), 'next')).toEqual(at(0, 2));
    expect(gridStep(board, at(0, 2), 'next')).toEqual(at(1, 0));
    expect(gridStep(board, at(1, 5), 'next')).toEqual(head(2));
    expect(gridStep(board, head(2), 'next')).toEqual(at(3, 0));
    expect(gridStep(board, at(3, 1), 'next')).toBeNull();
    expect(gridStep(board, at(3, 0), 'prev')).toEqual(head(2));
    expect(gridStep(board, head(2), 'prev')).toEqual(at(1, 5));
    expect(gridStep(board, at(1, 0), 'prev')).toEqual(at(0, 2));
    expect(gridStep(board, at(0, 0), 'prev')).toBeNull();
  });

  test('down and up keep the column, and carry it into the next section', () => {
    expect(gridStep(board, at(1, 1), 'down')).toEqual(at(1, 5));
    expect(gridStep(board, at(1, 5), 'up')).toEqual(at(1, 1));
    // From the fourth column, past a short last row: the last card of that row.
    expect(gridStep(board, at(1, 3), 'down')).toEqual(at(1, 5));
    // Out of a section: the same column in the next one, or its last card when shorter.
    expect(gridStep(board, at(0, 2), 'down')).toEqual(at(1, 2));
    expect(gridStep(board, at(1, 0), 'up')).toEqual(at(0, 0));
    expect(gridStep(board, at(1, 3), 'up')).toEqual(at(0, 2));
    expect(gridStep(board, at(1, 4), 'down')).toEqual(head(2));
    expect(gridStep(board, head(2), 'down')).toEqual(at(3, 0));
    expect(gridStep(board, at(3, 1), 'up')).toEqual(head(2));
    expect(gridStep(board, head(2), 'up')).toEqual(at(1, 4));
  });

  test('left and right move along the row and stop at its ends', () => {
    expect(gridStep(board, at(1, 1), 'right')).toEqual(at(1, 2));
    expect(gridStep(board, at(1, 3), 'right')).toBeNull();
    expect(gridStep(board, at(1, 4), 'left')).toBeNull();
    expect(gridStep(board, at(1, 5), 'right')).toBeNull();
    expect(gridStep(board, head(2), 'left')).toBeNull();
  });

  test('from the header of an open section, j and down enter it', () => {
    expect(gridStep(board, head(1), 'next')).toEqual(at(1, 0));
    expect(gridStep(board, head(1), 'down')).toEqual(at(1, 0));
    expect(gridStep(board, head(1), 'prev')).toEqual(at(0, 2));
  });

  test('[ and ] go to the previous or next section: its first card, or its header when closed', () => {
    expect(sectionStep(board, at(0, 2), 'next')).toEqual(at(1, 0));
    expect(sectionStep(board, at(1, 4), 'next')).toEqual(head(2));
    expect(sectionStep(board, head(2), 'next')).toEqual(at(3, 0));
    expect(sectionStep(board, at(3, 1), 'next')).toBeNull();
    expect(sectionStep(board, at(3, 1), 'prev')).toEqual(head(2));
    expect(sectionStep(board, at(1, 3), 'prev')).toEqual(at(0, 0));
    expect(sectionStep(board, at(0, 1), 'prev')).toBeNull();
  });

  test('gridLocate finds a card, and starts from nowhere at the first stop', () => {
    expect(gridLocate(board, 'b4')).toEqual(at(1, 4));
    expect(gridLocate(board, 'i3')).toBeNull();
    expect(gridLocate(board, 'nope')).toBeNull();
    expect(firstStop(board)).toEqual(at(0, 0));
    expect(firstStop([{ id: 'idle', cols: 4, open: false, keys: ['x'] }])).toEqual(head(0));
    expect(firstStop([])).toBeNull();
  });

  test('a section with a single column moves like a list', () => {
    const narrow: GridSection[] = [{ id: 'busy', cols: 1, open: true, keys: keys('b', 3) }];
    expect(gridStep(narrow, at(0, 0), 'down')).toEqual(at(0, 1));
    expect(gridStep(narrow, at(0, 0), 'right')).toBeNull();
  });
});

describe('revealDelta', () => {
  const view = { top: 60, bottom: 900 };

  test('does not scroll for something already in view', () => {
    expect(revealDelta({ top: 100, bottom: 400 }, view)).toBe(0);
  });

  test('scrolls just enough to bring it in, above or below', () => {
    expect(revealDelta({ top: 20, bottom: 300 }, view)).toBe(-40);
    expect(revealDelta({ top: 800, bottom: 1000 }, view)).toBe(100);
  });

  test('shows the top of something taller than the view', () => {
    expect(revealDelta({ top: 500, bottom: 2500 }, view)).toBe(440);
  });
});
