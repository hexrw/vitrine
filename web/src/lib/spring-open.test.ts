import { describe, expect, test } from 'bun:test';
import {
  AT_REST,
  SPRING_MS,
  type Spring,
  type SpringTarget,
  springOf,
  springStep,
  springs,
  takesDrop,
} from './spring-open';

const card = (id: string, open = false): SpringTarget => ({ kind: 'session', id, open });

/** A drag carried on: each step's place and moment, and all that opened on the way. */
function carry(start: Spring = AT_REST) {
  let now = start;
  const opened: string[] = [];
  const take = (step: ReturnType<typeof springStep>) => {
    now = step.now;
    if (step.opens) opened.push(`${step.opens.kind} ${step.opens.id}`.trim());
  };
  return {
    over: (on: SpringTarget | null, at: number, x = at, files = true) =>
      take(springStep(now, { type: 'over', files, on, at, point: { x, y: 0 } })),
    time: (at: number) => take(springStep(now, { type: 'time', at })),
    end: () => take(springStep(now, { type: 'end' })),
    opened,
    state: () => now,
  };
}

describe('a file that rests on something', () => {
  test('opens it after the wait, and once', () => {
    const drag = carry();
    drag.over(card('a'), 0);
    expect(drag.state().due).toBe(SPRING_MS);
    drag.time(SPRING_MS - 1);
    expect(drag.opened).toEqual([]);
    drag.time(SPRING_MS);
    expect(drag.opened).toEqual(['session a']);
    drag.over(card('a'), 900);
    drag.over(card('a', true), 2000);
    drag.time(5000);
    expect(drag.opened).toEqual(['session a']);
  });

  test('moving on the same one does not start the wait again', () => {
    const drag = carry();
    drag.over(card('a'), 0);
    drag.over(card('a'), 300);
    drag.over(card('a'), 600);
    expect(drag.state().due).toBe(SPRING_MS);
  });

  test('leaving it before the wait is over opens nothing', () => {
    const drag = carry();
    drag.over(card('a'), 0);
    drag.over(null, 300);
    expect(drag.state()).toMatchObject({ files: true, on: null, due: null });
    drag.time(SPRING_MS);
    expect(drag.opened).toEqual([]);
  });

  test('another one starts a wait of its own', () => {
    const drag = carry();
    drag.over(card('a'), 0);
    drag.over(card('b'), 500);
    expect(drag.state().due).toBe(500 + SPRING_MS);
    drag.time(SPRING_MS);
    expect(drag.opened).toEqual([]);
    drag.time(500 + SPRING_MS);
    expect(drag.opened).toEqual(['session b']);
  });

  test('back on the first one, it waits its whole time again', () => {
    const drag = carry();
    drag.over(card('a'), 0);
    drag.over(null, 400);
    drag.over(card('a'), 500);
    expect(drag.state().due).toBe(500 + SPRING_MS);
  });

  test('let go or called off, nothing opens any more', () => {
    const drag = carry();
    drag.over(card('a'), 0);
    drag.end();
    expect(drag.state()).toEqual(AT_REST);
    drag.time(SPRING_MS);
    expect(drag.opened).toEqual([]);
  });

  test('one that shows already does nothing', () => {
    const drag = carry();
    drag.over(card('a', true), 0);
    drag.time(5000);
    expect(drag.opened).toEqual([]);
    // Another session was opened from elsewhere meanwhile: this one can be opened again.
    drag.over(card('a'), 6000);
    expect(drag.state().due).toBe(6000 + SPRING_MS);
  });

  test('the folded list opens, then an entry of it', () => {
    const drag = carry();
    drag.over({ kind: 'list', id: '', open: false }, 0);
    drag.time(SPRING_MS);
    drag.over(null, 800);
    drag.over(card('b'), 900);
    drag.time(900 + SPRING_MS);
    expect(drag.opened).toEqual(['list', 'session b']);
  });
});

describe('a list that moves as one opens', () => {
  test('what slides under a pointer that rests does not open; moved on, it does', () => {
    const drag = carry();
    drag.over(card('a'), 0, 100);
    drag.time(SPRING_MS);
    drag.over(card('b'), 750, 100);
    drag.over(card('b'), 1500, 103);
    expect(drag.state().due).toBeNull();
    drag.over(card('b'), 1600, 120);
    expect(drag.state().due).toBe(1600 + SPRING_MS);
    drag.time(1600 + SPRING_MS);
    expect(drag.opened).toEqual(['session a', 'session b']);
  });
});

test('a drag without files does nothing, on whatever it rests', () => {
  const drag = carry();
  drag.over(card('a'), 0, 0, false);
  expect(drag.state()).toEqual(AT_REST);
  drag.time(5000);
  expect(drag.opened).toEqual([]);
});

test('an element says what it opens by its attributes', () => {
  const set = springs('session', 'h1');
  expect(springOf(set['data-spring'], set['data-spring-id'], false)).toEqual(card('h1'));
  expect(springOf('chat', undefined, false)).toEqual({ kind: 'chat', id: '', open: false });
  expect(springOf('elsewhere', 'h1', false)).toBeNull();
  expect(springOf(undefined, undefined, false)).toBeNull();
});

test('only a session’s card takes a file let go on it', () => {
  expect(takesDrop(card('a'))).toBe(true);
  expect(takesDrop(card('a', true))).toBe(true);
  for (const kind of ['row', 'list', 'chat'] as const) {
    expect(takesDrop({ kind, id: '', open: false })).toBe(false);
  }
  expect(takesDrop(null)).toBe(false);
});
