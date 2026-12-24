// What keeps the server busy, in its log (src/server/load-log.ts): a slow request's line with its
// method, path and time, fast ones left out, the caps per path, for the loop's lag and per task,
// with the lines held back named on the next; the last hour's counts and the doctor's line; what
// each route and task took in all, for the doctor and as a line every ten minutes, routes named by
// their pattern (src/server/route-names.ts); and the periodic tasks' timing (src/core/timed.ts)
// with and without a sink.
import { afterEach, describe, expect, test } from 'bun:test';
import { inParts, part, setPartSink, setTaskSink, timed } from '../src/core/timed.ts';
import {
  BUSY_EVERY_MS,
  BUSY_FLOOR_MS,
  busiestLines,
  LoadLog,
  loadSummary,
  partsLines,
} from '../src/server/load-log.ts';
import { RouteNames } from '../src/server/route-names.ts';

const T0 = Date.UTC(2026, 11, 1, 9, 0);

function logged() {
  const clock = { now: T0 };
  const lines: string[] = [];
  const log = new LoadLog({ write: (line) => lines.push(line), now: () => clock.now });
  return { clock, lines, log };
}

afterEach(() => {
  setTaskSink(null);
  setPartSink(null);
});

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

const ROUTES = [
  '/*',
  '/api/*',
  '/api/sessions',
  '/api/sessions/titles',
  '/api/sessions/:id',
  '/api/sessions/:id/records/:key',
  '/api/projects/:id',
  '/files/*',
].map((path) => ({ path }));

describe('a route by its pattern', () => {
  const names = new RouteNames(ROUTES);

  test('a fixed route is itself, one with parts to fill in is its pattern', () => {
    expect(names.nameOf('GET', '/api/sessions')).toBe('GET /api/sessions');
    expect(names.nameOf('GET', '/api/sessions/titles')).toBe('GET /api/sessions/titles');
    expect(names.nameOf('PATCH', '/api/sessions/4f1c')).toBe('PATCH /api/sessions/:id');
    expect(names.nameOf('PUT', '/api/sessions/4f1c/records/a%2Fb')).toBe(
      'PUT /api/sessions/:id/records/:key',
    );
  });

  test('what a catch-all answers goes by what it is, never by its own path', () => {
    expect(names.nameOf('GET', '/files/shop/cart plan.pdf')).toBe('GET attachment');
    expect(names.nameOf('GET', '/api/sessions/4f1c/secret-title')).toBe('GET unmatched /api');
    expect(names.nameOf('GET', '/api/sessions/')).toBe('GET unmatched /api');
    for (const file of ['/assets/index-D0s2.js', '/assets/old/x.css', '/icon-192.png'])
      expect(names.nameOf('GET', file)).toBe('GET static asset');
    for (const page of ['/', '/s/4f1c', '/s/4f1c.png', '/todo', '/shop-title'])
      expect(names.nameOf('GET', page)).toBe('GET page');
    expect(names.nameOf('HEAD', '/')).toBe('HEAD page');
    expect(names.nameOf('BREW', '/api/sessions')).toBe('other /api/sessions');
    expect(new RouteNames([]).nameOf('GET', '/api/sessions/4f1c')).toBe('GET other');
  });

  test('a star of one area keeps its pattern, the longest first', () => {
    const areas = new RouteNames([...ROUTES, { path: '/api/vault/*' }]);
    expect(areas.nameOf('GET', '/api/vault/entries/x')).toBe('GET /api/vault/*');
  });

  test('one request counts once', () => {
    const { log } = logged();
    log.nameRoutes(ROUTES);
    log.request('GET', '/assets/index-D0s2.js', () => null);
    expect(log.summary().busiest?.map((b) => [b.name, b.runs])).toEqual([['GET static asset', 1]]);
  });
});

describe('what each route and task took in all', () => {
  test('time and runs add up by pattern and by task, the ten largest first', () => {
    const { clock, log } = logged();
    log.nameRoutes(ROUTES);
    for (const id of ['one', 'two', 'three']) {
      log.request('GET', `/api/sessions/${id}`, () => {
        clock.now += 40;
      });
    }
    log.task('indexer step', 100);
    log.task('indexer step', 60);
    log.requestDone('GET', '/api/sessions', 0.5);
    expect(log.summary().busiest).toEqual([
      { name: 'indexer step', ms: 160, runs: 2 },
      { name: 'GET /api/sessions/:id', ms: 120, runs: 3 },
      { name: 'GET /api/sessions', ms: 0.5, runs: 1 },
    ]);
    for (let i = 0; i < 12; i++) log.task(`task ${i}`, 200 + i);
    const busiest = log.summary().busiest ?? [];
    expect(busiest).toHaveLength(10);
    expect(busiest[0]).toEqual({ name: 'task 11', ms: 211, runs: 1 });
  });

  test('a line for the time since the last one, and none when little happened', () => {
    const { clock, lines, log } = logged();
    log.nameRoutes(ROUTES);
    for (let i = 0; i < 50; i++) log.task('indexer step', 100);
    for (let i = 0; i < 20; i++) log.requestDone('GET', '/api/sessions/4f1c', 100.2);
    clock.now += BUSY_EVERY_MS;
    log.tellBusiest();
    expect(lines).toEqual([
      'vitrine: busiest in 10 min, 7004 ms in all: indexer step 5000 ms (50), ' +
        'GET /api/sessions/:id 2004 ms (20)',
    ]);
    // Quiet since: the totals from before do not count again.
    log.task('indexer step', 100);
    clock.now += BUSY_EVERY_MS;
    log.tellBusiest();
    expect(lines).toHaveLength(1);
    for (let i = 0; i <= BUSY_FLOOR_MS / 100; i++) log.task('sessions sweep', 100);
    clock.now += BUSY_EVERY_MS;
    log.tellBusiest();
    expect(lines[1]).toBe(
      'vitrine: busiest in 10 min, 6100 ms in all: sessions sweep 6100 ms (61)',
    );
    // The doctor's table counts from the start.
    expect(log.summary().busiest?.map((b) => [b.name, b.runs])).toEqual([
      ['sessions sweep', 61],
      ['indexer step', 51],
      ['GET /api/sessions/:id', 20],
    ]);
  });

  test("a part's time adds up apart: it is in its route's already", () => {
    const { clock, lines, log } = logged();
    for (let i = 0; i < 12; i++) log.part(`sessions: part ${i}`, 700 + i);
    log.part('sessions: part 3', 40);
    log.requestDone('GET', '/api/sessions', 9000);
    const { busiest, parts } = log.summary();
    expect(busiest?.map((b) => b.name)).toEqual(['GET other']);
    expect(parts).toHaveLength(10);
    expect(parts?.[0]).toEqual({ name: 'sessions: part 3', ms: 743, runs: 2 });
    expect(parts?.[1]).toEqual({ name: 'sessions: part 11', ms: 711, runs: 1 });
    // Nor is it in the log's line.
    clock.now += BUSY_EVERY_MS;
    log.tellBusiest();
    expect(lines.at(-1)).toBe('vitrine: busiest in 10 min, 9000 ms in all: GET other 9000 ms (1)');
  });

  test("the doctor's table has a line each, and none from an older server", () => {
    const gate = { since: T0, refused: 0, names: [], others: 0, now: T0 };
    const load = { slowRequests: 0, loopLags: 0, slowTasks: 0, since: T0 };
    expect(busiestLines(gate)).toEqual([]);
    expect(busiestLines({ ...gate, load })).toEqual([]);
    expect(
      busiestLines({
        ...gate,
        load: {
          ...load,
          busiest: [
            { name: 'GET /api/sessions', ms: 12_300, runs: 300 },
            { name: 'indexer step', ms: 45, runs: 1 },
          ],
        },
      }),
    ).toEqual([
      'GET /api/sessions     12 s in 300 runs, 41.0 ms each',
      'indexer step         45 ms in 1 run, 45.0 ms each',
    ]);
    expect(partsLines({ ...gate, load })).toEqual([]);
    const parts = [{ name: 'sessions: checks', ms: 900, runs: 300 }];
    expect(partsLines({ ...gate, load: { ...load, parts } })).toEqual([
      'sessions: checks   900 ms in 300 runs, 3.0 ms each',
    ]);
  });
});

describe("the parts of a route's answer", () => {
  /** What the sink was told: names and times. */
  const listen = () => {
    const told: [string, number][] = [];
    setPartSink((name, ms) => told.push([name, ms]));
    return told;
  };

  test('count under the route being answered, and only while one is', () => {
    const work = () => part('rows', () => 7);
    expect(inParts('sessions', work)).toBe(7);
    const told = listen();
    expect(work()).toBe(7);
    expect(told).toEqual([]);
    inParts('sessions', () => {
      work();
      // Another answer made inside it has its own; then this one goes on.
      inParts('calls/now', work);
      part('encode', () => null);
    });
    expect(work()).toBe(7);
    expect(told.map(([name]) => name)).toEqual([
      'sessions: rows',
      'calls/now: rows',
      'sessions: encode',
    ]);
  });

  test('one that fails counts, fails as before and leaves no route behind', () => {
    const told = listen();
    const fails = () =>
      part('rows', () => {
        throw new Error('no');
      });
    expect(() => inParts('sessions', fails)).toThrow('no');
    part('rows', () => 1);
    expect(told.map(([name]) => name)).toEqual(['sessions: rows']);
  });

  test('one that answers later is timed until it does, and failing later still fails', async () => {
    const told = listen();
    const list = inParts('hosted-sessions', () =>
      part('list', async () => {
        await Bun.sleep(30);
        return 7;
      }),
    );
    expect(told).toEqual([]);
    expect(await list).toBe(7);
    expect(told[0]?.[0]).toBe('hosted-sessions: list');
    expect(told[0]?.[1]).toBeGreaterThan(20);
    const lost = inParts('hosted-sessions', () =>
      part('list', () => Promise.reject(Error('gone'))),
    );
    await expect(lost).rejects.toThrow('gone');
    await Bun.sleep(1);
    expect(told).toHaveLength(2);
  });

  test("are no longer together than their route's request", () => {
    const log = new LoadLog({ write: () => {} });
    log.nameRoutes([{ path: '/api/sessions' }]);
    setPartSink((name, ms) => log.part(name, ms));
    log.request('GET', '/api/sessions', () =>
      inParts('sessions', () => {
        part('rows', () => Bun.sleepSync(6));
        part('encode', () => Bun.sleepSync(3));
      }),
    );
    const { busiest = [], parts = [] } = log.summary();
    expect(parts.map((p) => p.name)).toEqual(['sessions: rows', 'sessions: encode']);
    expect(parts[0]?.ms).toBeGreaterThan(5);
    expect(parts.reduce((sum, p) => sum + p.ms, 0)).toBeLessThanOrEqual(busiest[0]?.ms ?? 0);
  });
});
