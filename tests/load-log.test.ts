// What keeps the server busy, in its log (src/server/load-log.ts): a slow request's line with its
// method, path and time, fast ones left out, the caps per path, for the loop's lag and per task,
// with the lines held back named on the next; the last hour's counts and the doctor's line; and
// the periodic tasks' timing (src/core/timed.ts) with and without a sink.
import { afterEach, describe, expect, test } from 'bun:test';
import { setTaskSink, timed } from '../src/core/timed.ts';
import { LoadLog, loadSummary } from '../src/server/load-log.ts';

const T0 = Date.UTC(2026, 11, 1, 9, 0);

function logged() {
  const clock = { now: T0 };
  const lines: string[] = [];
  const log = new LoadLog({ write: (line) => lines.push(line), now: () => clock.now });
  return { clock, lines, log };
}

afterEach(() => setTaskSink(null));

describe('slow requests', () => {
  test('one over a second is a line with its method, path and time; a faster one is not', () => {
    const { clock, lines, log } = logged();
    const answer = log.request('GET', '/api/calls/now', () => {
      clock.now += 1500;
      return 'answer';
    });
    expect(answer).toBe('answer');
    log.request('GET', '/api/sessions', () => {
      clock.now += 900;
      return null;
    });
    expect(lines).toEqual(['vitrine: slow request GET /api/calls/now 1500 ms']);
  });

  test('an answer that comes later is timed when it comes', async () => {
    const { clock, lines, log } = logged();
    const answer = log.request('POST', '/api/todo', async () => {
      await Bun.sleep(1);
      clock.now += 2000;
      return 'later';
    });
    expect(lines).toEqual([]);
    expect(await answer).toBe('later');
    expect(lines).toEqual(['vitrine: slow request POST /api/todo 2000 ms']);
  });

  test('a path at most once per 10 s, the ones held back named on its next line', () => {
    const { clock, lines, log } = logged();
    log.requestDone('GET', '/api/calls/now', 3000);
    clock.now += 4000;
    log.requestDone('GET', '/api/calls/now', 3200);
    log.requestDone('GET', '/api/todo', 1100);
    clock.now += 6000;
    log.requestDone('GET', '/api/calls/now', 3100);
    expect(lines).toEqual([
      'vitrine: slow request GET /api/calls/now 3000 ms',
      'vitrine: slow request GET /api/todo 1100 ms',
      'vitrine: slow request GET /api/calls/now 3100 ms (1 more like it not logged)',
    ]);
    expect(log.summary().slowRequests).toBe(4);
  });
});

describe('the loop and the tasks', () => {
  test('a lag over 500 ms is a line at most once per 10 s', () => {
    const { clock, lines, log } = logged();
    log.lag(400);
    log.lag(700);
    clock.now += 5000;
    log.lag(900);
    clock.now += 5000;
    log.lag(600);
    expect(lines).toEqual([
      'vitrine: loop lag 700 ms',
      'vitrine: loop lag 600 ms (1 more like it not logged)',
    ]);
    expect(log.summary().loopLags).toBe(3);
  });

  test('a task over 250 ms is a line at most once per minute for that task', () => {
    const { clock, lines, log } = logged();
    log.task('indexer step', 200);
    log.task('indexer step', 300);
    log.task('sessions sweep', 400);
    clock.now += 30_000;
    log.task('indexer step', 500);
    clock.now += 30_000;
    log.task('indexer step', 260);
    expect(lines).toEqual([
      'vitrine: slow task indexer step 300 ms',
      'vitrine: slow task sessions sweep 400 ms',
      'vitrine: slow task indexer step 260 ms (1 more like it not logged)',
    ]);
    expect(log.summary().slowTasks).toBe(4);
  });

  test('timed tells the sink how long a run took, and only runs it without one', () => {
    expect(timed('alone', () => 7)).toBe(7);
    const told: [string, number][] = [];
    setTaskSink((name, ms) => told.push([name, ms]));
    expect(timed('sum', () => 1 + 1)).toBe(2);
    expect(() =>
      timed('fails', () => {
        throw new Error('no');
      }),
    ).toThrow('no');
    expect(told.map(([name]) => name)).toEqual(['sum', 'fails']);
    expect(told.every(([, ms]) => ms >= 0)).toBe(true);
  });
});

describe('the last hour', () => {
  test('counts older than an hour go; the doctor says the rest', () => {
    const { clock, log } = logged();
    log.requestDone('GET', '/api/calls/now', 3000);
    log.lag(800);
    clock.now += 30 * 60_000;
    log.task('purge', 300);
    const now = clock.now;
    expect(
      loadSummary({ since: T0, refused: 0, names: [], others: 0, now, load: log.summary() }),
    ).toBe(
      '1 slow request (over 1000 ms), 1 loop lag (over 500 ms), 1 slow task (over 250 ms) ' +
        "since the server started; each in the server's log",
    );
    clock.now += 45 * 60_000;
    expect(log.summary()).toMatchObject({ slowRequests: 0, loopLags: 0, slowTasks: 1 });
    expect(
      loadSummary({
        since: T0,
        refused: 0,
        names: [],
        others: 0,
        now: clock.now,
        load: log.summary(),
      }),
    ).toContain('in the last hour');
    expect(loadSummary({ since: T0, refused: 0, names: [], others: 0, now: clock.now })).toBe(
      'the server does not count them (an older build)',
    );
  });
});
