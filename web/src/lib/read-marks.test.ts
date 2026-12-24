import { describe, expect, test } from 'bun:test';
import {
  MarkOutbox,
  type Marks,
  mergeMarks,
  NO_MARKS,
  OLD_KEYS,
  oldMarks,
  parseMarks,
  parseMoment,
  parseReadEvent,
  SEND_EVERY_MS,
  settleMarks,
} from './read-marks';

const seen = (sessions: Record<string, number>, home: number | null = null): Marks => ({
  sessions,
  home,
});

describe('marks together', () => {
  test('the later look wins; nothing new keeps the same object', () => {
    const kept = { ...seen({ kiln: 10, glaze: 20 }, 5), since: 1 };
    expect(mergeMarks(kept, seen({ kiln: 15, glaze: 19, mill: 3 }, 4))).toEqual({
      sessions: { kiln: 15, glaze: 20, mill: 3 },
      home: 5,
      since: 1,
    });
    expect(mergeMarks(kept, seen({ kiln: 10 }))).toBe(kept);
    expect(mergeMarks(seen({}), seen({}, 7)).home).toBe(7);
  });

  test('an event is read; one that cannot be is no mark', () => {
    expect(parseReadEvent('{"sessions":{"kiln":9,"x":"y"},"home":null}')).toEqual(
      seen({ kiln: 9 }),
    );
    expect(parseReadEvent('{"home":12}')).toEqual(seen({}, 12));
    expect(parseReadEvent('{nope')).toEqual(NO_MARKS);
    expect(parseReadEvent('null')).toEqual(NO_MARKS);
  });

  test('the server’s moment replaces this device’s own, unless it looked again since', () => {
    const sent = seen({ kiln: 100, glaze: 100 }, 100);
    const mine = seen({ kiln: 100, glaze: 130, mill: 90 }, 100);
    expect(settleMarks(mine, sent, seen({ kiln: 60, glaze: 60 }, 60))).toEqual(
      seen({ kiln: 60, glaze: 130, mill: 90 }, 60),
    );
  });
});

describe('what a browser kept by itself', () => {
  test('read back: moments alone, the home pane’s never later than now', () => {
    expect(parseMarks('{"a":3,"b":"x"}')).toEqual({ a: 3 });
    expect(parseMarks('nonsense')).toEqual({});
    expect(parseMarks(null)).toEqual({});
    expect(parseMoment('900', 1000)).toBe(900);
    expect(parseMoment('1500', 1000)).toBe(1000);
    for (const raw of [null, '', 'soon', '-3']) expect(parseMoment(raw, 1000)).toBeNull();
  });

  test('its marks, its beginning and the home pane’s go up; none kept is nothing to send', () => {
    const store: Record<string, string> = {
      [OLD_KEYS.sessions]: '{"kiln":40}',
      [OLD_KEYS.since]: '30',
      [OLD_KEYS.home]: '50',
    };
    expect(oldMarks((key) => store[key] ?? null, 1000)).toEqual({
      sessions: { kiln: 40 },
      since: 30,
      home: 50,
    });
    expect(oldMarks((key) => (key === OLD_KEYS.since ? '30' : null), 1000)).toEqual({
      sessions: {},
      since: 30,
    });
    expect(oldMarks(() => null, 1000)).toBeNull();
  });
});

describe('sending', () => {
  function bench(fails = 0) {
    let now = 0;
    let left = fails;
    const timers: { at: number; then: () => void }[] = [];
    const sent: Marks[] = [];
    const box = new MarkOutbox({
      send: (marks) => {
        sent.push(marks);
        left -= 1;
        return left >= 0 ? Promise.reject(new Error('away')) : Promise.resolve();
      },
      now: () => now,
      after: (ms, then) => {
        const timer = { at: now + ms, then };
        timers.push(timer);
        return () => {
          const at = timers.indexOf(timer);
          if (at >= 0) timers.splice(at, 1);
        };
      },
    });
    const pass = (ms: number) => {
      now += ms;
      for (const timer of timers.filter((t) => t.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.then();
      }
    };
    return { box, sent, pass };
  }

  test('the first goes soon, with what was marked beside it; the next ones together, later', () => {
    const { box, sent, pass } = bench();
    box.add(seen({ kiln: 1 }));
    box.add(seen({ glaze: 1 }));
    pass(100);
    expect(sent).toEqual([seen({ kiln: 1, glaze: 1 })]);
    for (let n = 2; n < 40; n++) {
      box.add(seen({ glaze: n }));
      pass(100);
    }
    expect(sent).toHaveLength(1);
    pass(SEND_EVERY_MS);
    expect(sent).toEqual([seen({ kiln: 1, glaze: 1 }), seen({ glaze: 39 })]);
  });

  test('a page going away sends what waits at once, and nothing when nothing does', () => {
    const { box, sent, pass } = bench();
    box.flush();
    expect(sent).toEqual([]);
    box.add(seen({}, 5));
    box.flush();
    expect(sent).toEqual([seen({}, 5)]);
    pass(SEND_EVERY_MS);
    expect(sent).toHaveLength(1);
  });

  test('marks the server did not take go with the next one', async () => {
    const { box, sent, pass } = bench(1);
    box.add(seen({ kiln: 1 }));
    pass(100);
    await Promise.resolve();
    await Promise.resolve();
    pass(SEND_EVERY_MS);
    expect(sent).toHaveLength(1);
    box.add(seen({ glaze: 2 }));
    pass(100);
    expect(sent[1]).toEqual(seen({ kiln: 1, glaze: 2 }));
  });
});
