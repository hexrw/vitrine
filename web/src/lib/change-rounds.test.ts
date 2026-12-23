import { describe, expect, test } from 'bun:test';
import {
  ChangeRounds,
  isWrite,
  listsChange,
  OWN_MS,
  OwnWrites,
  ROUND_MS,
  STATUS_ROUND_MS,
} from './change-rounds';

/** Rounds on a fake clock; `asked` holds the time of each. */
function make(every = ROUND_MS) {
  let now = 1_000_000;
  const start = now;
  const timers = new Set<{ at: number; run: () => void }>();
  const asked: number[] = [];
  const writes = new OwnWrites(() => now);
  const rounds = new ChangeRounds({
    ask: () => asked.push(now - start),
    every,
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
  });
  /** Lets `ms` pass, each timer run at its time. */
  const pass = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.delete(next);
      now = next.at;
      next.run();
    }
    now = end;
  };
  return { rounds, writes, asked, pass, timers };
}

describe('ChangeRounds', () => {
  test('one change is asked for at once, and only once', () => {
    const { rounds, asked, pass } = make();
    rounds.changed();
    expect(asked).toEqual([0]);
    pass(60_000);
    expect(asked).toEqual([0]);
  });

  test('a change every second for a minute: at most 7 rounds, the last one after the last change', () => {
    const { rounds, asked, pass } = make();
    for (let i = 0; i < 60; i++) {
      rounds.changed();
      pass(1000);
    }
    pass(ROUND_MS);
    expect(asked.length).toBeLessThanOrEqual(7);
    expect(asked).toEqual([0, 10_000, 20_000, 30_000, 40_000, 50_000, 60_000]);
  });

  test('the statuses: at most one round every 2 s, the first at once, the last after the last change', () => {
    const { rounds, asked, pass } = make(STATUS_ROUND_MS);
    for (let i = 0; i < 60; i++) {
      rounds.changed();
      pass(1000);
    }
    pass(ROUND_MS);
    expect(asked).toEqual(Array.from({ length: 31 }, (_, i) => i * STATUS_ROUND_MS));
    // A status that changes right after a round waits 2 s at most, not the 10 s of the rest.
    const before = asked.length;
    rounds.changed();
    pass(100);
    rounds.changed();
    pass(STATUS_ROUND_MS - 100);
    expect(asked.length).toBe(before + 2);
  });

  test('a change right after a round is asked for at the end of the window, never dropped', () => {
    const { rounds, asked, pass } = make();
    rounds.changed();
    pass(200);
    rounds.changed();
    expect(asked).toEqual([0]);
    pass(ROUND_MS);
    expect(asked).toEqual([0, ROUND_MS]);
  });

  test('a change after a quiet window is at once again', () => {
    const { rounds, asked, pass } = make();
    rounds.changed();
    pass(ROUND_MS + 500);
    rounds.changed();
    expect(asked).toEqual([0, ROUND_MS + 500]);
  });

  test('the page’s own change is not delayed, and takes what waited with it', () => {
    const { rounds, writes, asked, pass, timers } = make();
    rounds.changed();
    pass(2000);
    rounds.changed();
    pass(1000);
    const answered = writes.begin();
    rounds.changed(writes.recent());
    expect(asked).toEqual([0, 3000]);
    expect(timers.size).toBe(0);
    answered();
    // What the daemon wrote for it comes a second later: still its own.
    pass(1000);
    rounds.changed(writes.recent());
    expect(asked).toEqual([0, 3000, 4000]);
    // Later changes are others' again.
    pass(OWN_MS);
    rounds.changed(writes.recent());
    expect(asked).toEqual([0, 3000, 4000]);
    pass(ROUND_MS);
    expect(asked).toEqual([0, 3000, 4000, 14_000]);
  });

  test('askNow (after a gap) starts a window of its own; stop drops the round to come', () => {
    const { rounds, asked, pass } = make();
    rounds.askNow();
    pass(1000);
    rounds.changed();
    expect(asked).toEqual([0]);
    rounds.stop();
    pass(60_000);
    expect(asked).toEqual([0]);
  });
});

describe('OwnWrites', () => {
  test('recent while a write runs, however long, and a while after its answer', () => {
    const { writes, pass } = make();
    expect(writes.recent()).toBe(false);
    const first = writes.begin();
    const second = writes.begin();
    pass(60_000);
    expect(writes.recent()).toBe(true);
    first();
    first();
    pass(OWN_MS);
    expect(writes.recent()).toBe(true);
    second();
    pass(OWN_MS - 1);
    expect(writes.recent()).toBe(true);
    pass(1);
    expect(writes.recent()).toBe(false);
  });

  test('reads are not writes', () => {
    expect(['GET', 'head', 'POST', 'PATCH', 'put', 'DELETE'].map(isWrite)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  test('a read mark and a draft are no change of what the pages list', () => {
    expect(listsChange('/api/hosted-sessions/read-marks')).toBe(false);
    expect(listsChange('/api/hosted-sessions/h1/chat/kept-draft')).toBe(false);
    expect(listsChange('/api/hosted-sessions/h1/chat/prompt')).toBe(true);
    expect(listsChange('/api/hosted-sessions')).toBe(true);
  });
});
