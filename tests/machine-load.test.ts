// How loaded this machine is (docs/machine.md, "Its load"): the rules over readings, what the
// system's own words and files say, the processes, the watch on fake readings, its file, the gate
// that holds what starts by itself, and what the owner is told. No server, no real load.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { lastLoad, writeLoad } from '../src/core/load-file.ts';
import {
  assess,
  type LoadReading,
  type LoadState,
  loadLines,
  loadSettings,
  loadView,
  SAMPLE_MS,
  UNKNOWN,
} from '../src/core/machine-load.ts';
import {
  linuxMemory,
  memInfo,
  parseCpuPs,
  pressureLevel,
  readLoad,
  stall,
  swapUsed,
  topProcesses,
} from '../src/core/machine-load-reads.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { mayStartByItself } from '../src/core/start-gate.ts';
import { heldNotice, tellHeld } from '../src/core/start-held.ts';
import { LoadWatch, loadRoutes } from '../src/server/load-watch.ts';
import { loadWords } from '../src/shared/load-words.ts';
import type { MachineLoad, MachineLoadResponse } from '../src/shared/types.ts';

const home = mkdtempSync(join(tmpdir(), 'vitrine-load-'));
process.env.VITRINE_HOME = home;
afterAll(() => rmSync(home, { recursive: true, force: true }));

const T0 = 1_800_000_000_000;
/** Four performance cores at the defaults: strained from 8, critical from 16. */
const LINES = loadLines(loadSettings({}), 4);

const reading = (n: number, load1: number, more: Partial<LoadReading> = {}): LoadReading => ({
  at: T0 + n * SAMPLE_MS,
  load1,
  load5: 1,
  cpuPressure: null,
  memory: 'ok',
  swapUsedMb: 0,
  ...more,
});

/** The states after each reading of a run of loads, one every 15 seconds. */
function run(loads: readonly (number | Partial<LoadReading>)[], from: LoadState = UNKNOWN) {
  const readings: LoadReading[] = [];
  const states: LoadState[] = [];
  let state = from;
  loads.forEach((l, i) => {
    readings.push(typeof l === 'number' ? reading(i, l) : reading(i, l.load1 ?? 1, l));
    state = assess(readings, state, LINES);
    states.push(state);
  });
  return { states, levels: states.map((s) => s.level), last: state };
}

const times = <T>(n: number, value: T): T[] => Array.from({ length: n }, () => value);

describe('the level', () => {
  test('a burst of ten seconds is not strained: the 1-minute load falls again within readings', () => {
    expect(new Set(run([1, 15, 12, 9, 7, 5, 3, 2]).levels)).toEqual(new Set(['fine']));
  });

  test('strained at 2 per performance core for 2 minutes, not a reading sooner', () => {
    expect(run(times(8, 9)).levels).toEqual([...times(7, 'fine' as const), 'strained']);
  });

  test('critical at 4 per core for a minute', () => {
    expect(run(times(4, 17)).levels).toEqual(['fine', 'fine', 'fine', 'critical']);
  });

  test('two readings are enough when the 5-minute load is over the line too', () => {
    const long = { load1: 31, load5: 20 };
    expect(run([long, long]).levels).toEqual(['fine', 'critical']);
  });

  test('the system’s own word on memory counts at once', () => {
    expect(run([{ memory: 'warn' }]).last).toMatchObject({
      level: 'strained',
      reasons: ['memory'],
    });
    expect(run([{ memory: 'critical' }]).last).toMatchObject({ level: 'critical' });
  });

  test('a swap that grew by a gigabyte in five minutes is strained, one that is only full is not', () => {
    expect(run(times(6, { swapUsedMb: 4900 })).last.level).toBe('fine');
    const grows = [0, 300, 600, 900, 1200].map((swapUsedMb) => ({ swapUsedMb }));
    expect(run(grows).last).toMatchObject({ level: 'strained', reasons: ['swap'] });
  });

  test('around the line it stays strained; it is left after a minute well under it', () => {
    const up = times(8, 9);
    const around = [7.9, 8.2, 7, 8.4, 7.5, 6.6];
    expect(run([...up, ...around]).levels.slice(8)).toEqual(times(6, 'strained'));
    expect(run([...up, 5, 5, 5, 5]).levels.slice(8)).toEqual([
      'strained',
      'strained',
      'strained',
      'fine',
    ]);
  });

  test('critical is left for strained while the load is still over that line', () => {
    const { levels } = run([...times(8, 20), 10, 10, 10, 10]);
    expect(levels.slice(-2)).toEqual(['critical', 'strained']);
  });

  test('on Linux a load that waits for the disk does not count', () => {
    expect(run(times(8, { load1: 40, cpuPressure: 3 })).last.level).toBe('fine');
    expect(run(times(8, { load1: 40, cpuPressure: 90 })).last.level).toBe('critical');
  });

  test('what was said before the machine slept is over', () => {
    const { last } = run(times(4, 17));
    const woken = { ...reading(4, 17), at: T0 + 3600_000 };
    const before = times(4, 17).map((l, i) => reading(i, l));
    expect(assess([...before, woken], last, LINES)).toMatchObject({ level: 'fine', hold: null });
  });

  test('nothing readable is not known, and holds nothing', () => {
    expect(assess([reading(0, 1, { load1: null, memory: null })], UNKNOWN, LINES)).toEqual(UNKNOWN);
  });

  test('starts are held while critical and for a minute after, from the first moment on', () => {
    const { states } = run([...times(4, 17), ...times(4, 2), 2, 2, 2, 2]);
    expect(states[2]?.hold).toBeNull();
    const since = T0 + 3 * SAMPLE_MS;
    // Left at the 8th reading, held for 4 more.
    expect(states[7]).toMatchObject({ level: 'fine', hold: { since } });
    expect(states[10]?.hold?.since).toBe(since);
    expect(states[11]?.hold).toBeNull();
  });

  test('the settings: critical is never under strained', () => {
    expect(loadSettings({ loadStrainedPerCore: 6 })).toEqual({
      strainedPerCore: 6,
      criticalPerCore: 6,
      holds: true,
    });
  });
});

describe('what the system says', () => {
  test('macOS: the pressure level and the swap in use', () => {
    expect(['1\n', '2', '4', '', 'x'].map(pressureLevel)).toEqual([
      'ok',
      'warn',
      'critical',
      null,
      null,
    ]);
    expect(swapUsed('total = 5120.00M  used = 4273.00M  free = 847.00M  (encrypted)')).toBe(4273);
    expect(swapUsed('total = 5,00G  used = 1,50G  free = 3,50G')).toBe(1536);
    expect(swapUsed('')).toBeNull();
  });

  test('Linux: pressure where there is one, else what is left of the memory', () => {
    const psi = (some: number, full: number) =>
      `some avg10=0.00 avg60=${some} avg300=0.00 total=1\nfull avg10=0.00 avg60=${full} avg300=0.00 total=1\n`;
    expect(stall(psi(12.5, 3), 'full')).toBe(3);
    expect([psi(1, 0), psi(12, 3), psi(60, 25)].map((p) => linuxMemory(p, null))).toEqual([
      'ok',
      'warn',
      'critical',
    ]);
    const info = (available: number) =>
      `MemTotal:       1000 kB\nMemAvailable:   ${available} kB\nSwapTotal:      500 kB\nSwapFree:       200 kB\n`;
    expect([500, 80, 20].map((a) => linuxMemory(null, info(a)))).toEqual([
      'ok',
      'warn',
      'critical',
    ]);
    expect(memInfo(info(500))?.swapUsed).toBe(300);
    expect(linuxMemory(null, null)).toBeNull();
  });

  test('a test’s machine comes from its file, and is quiet without one', async () => {
    const path = join(home, 'fake-load.json');
    process.env.VITRINE_TEST_LOAD = path;
    try {
      expect(await readLoad(T0)).toMatchObject({ at: T0, load1: 0, memory: 'ok' });
      writeFileSync(path, JSON.stringify({ load1: 31, memory: 'critical' }));
      expect(await readLoad(T0)).toMatchObject({ at: T0, load1: 31, memory: 'critical' });
    } finally {
      delete process.env.VITRINE_TEST_LOAD;
    }
  });

  test('the busiest processes are those under a session, by their program alone', () => {
    const list = parseCpuPs(
      [
        '  1     0   0.0 /sbin/launchd',
        ' 10     1   5.0 claude',
        ' 11    10   0.1 /bin/zsh',
        ' 12    11 115.4 /opt/tools/bun/bin/bun',
        ' 13    11  13.2 node (vitest)',
        ' 20     1  80.0 /Applications/Some App.app/Contents/MacOS/Some App',
        ' 30     1   2.0 claude',
      ].join('\n'),
    );
    const names = (session: string) => ({ name: session.toUpperCase(), hosted: null });
    const sessions = [
      { pid: 10, session: 'a' },
      { pid: 30, session: 'b' },
    ];
    expect(topProcesses(list, sessions, names)).toEqual([
      { command: 'bun', cpu: 115.4, session: 'a', name: 'A', hosted: null },
      { command: 'node (vitest)', cpu: 13.2, session: 'a', name: 'A', hosted: null },
      { command: 'claude', cpu: 5, session: 'a', name: 'A', hosted: null },
    ]);
  });
});

/** A load as the server writes it, read a moment ago. */
const said = (more: Partial<MachineLoad> = {}): MachineLoad => ({
  ...loadView(UNKNOWN, [reading(0, 31, { memory: 'critical' })], LINES, 4, true),
  level: 'critical',
  reasons: ['cpu', 'memory'],
  heldSince: Date.now() - 1000,
  at: Date.now(),
  ...more,
});

/** Whether a kind of start that uses no plan may begin: the load alone decides. */
const mayStart = () => mayStartByItself('script');

describe('the gate', () => {
  test('no file, an old one and one that holds nothing let everything start', () => {
    rmSync(join(home, 'machine-load.json'), { force: true });
    expect(mayStart()).toBeNull();
    writeLoad(said({ at: Date.now() - 61_000 }));
    expect(mayStart()).toBeNull();
    writeLoad(said({ level: 'strained', heldSince: null }));
    expect(mayStart()).toBeNull();
    writeFileSync(join(home, 'machine-load.json'), '{"at":');
    expect(mayStart()).toBeNull();
  });

  test('held while the server says so, with the numbers', () => {
    const load = said();
    writeLoad(load);
    expect(lastLoad()).toEqual(load);
    expect(mayStart()).toEqual({
      why: 'load',
      words: 'this machine is under load (load 31, memory critical)',
      since: load.heldSince ?? 0,
      until: null,
    });
  });

  test('the words name what is wrong, and only that', () => {
    const words = (more: Partial<MachineLoad>) => loadWords(said(more));
    expect(words({ load1: 9.44, memory: 'ok', reasons: ['cpu'] })).toBe('load 9.4');
    expect(words({ load1: 3, memory: 'warn', reasons: ['memory'] })).toBe('load 3, memory short');
    expect(words({ load1: 3, memory: 'ok', reasons: ['swap'], swapGrewMb: 1434 })).toBe(
      'load 3, swap up 1.4 GB in 5 min',
    );
  });
});

describe('what the owner is told', () => {
  const db = open(':memory:');
  const notices = () =>
    db.sqlite.query("SELECT title, count FROM notifications WHERE kind = 'start-held'").all();

  test('once for a spell, whatever is held in it, and again after half an hour', () => {
    const since = Date.now();
    const hold = {
      why: 'load' as const,
      words: 'this machine is under load (load 31)',
      since,
      until: null,
    };
    tellHeld(db, hold, 'the routine Nightly import', since + 1000);
    tellHeld(db, hold, 'a wake-up of Checkout', since + 16_000);
    expect(notices()).toEqual([{ title: 'Held: this machine is under load (load 31)', count: 1 }]);
    tellHeld(db, hold, 'a wake-up of Checkout', since + 31 * 60_000);
    tellHeld(db, hold, 'a wake-up of Checkout', since + 50 * 60_000);
    expect(notices()).toEqual([
      { title: 'Held: this machine is under load (load 31)', count: 1 },
      { title: 'Still held after 30 min: this machine is under load (load 31)', count: 1 },
    ]);
  });

  test('its text names what waits, and says what is never held', () => {
    const { body } = heldNotice(
      { why: 'load', words: 'this machine is under load', since: 0, until: null },
      'the routine Nightly import',
      0,
    );
    expect(body).toContain('the routine Nightly import');
    expect(body).toContain('What you start yourself is never held');
  });

  test('one that is not kept for later is not said to wait', () => {
    const hold = {
      why: 'load',
      words: 'this machine is under load',
      since: 0,
      until: null,
    } as const;
    const what = 'a new session a session asked for (Pictures)';
    expect(heldNotice(hold, what, 0).body).toContain(`Waiting: ${what}.`);
    const { body } = heldNotice(hold, what, 0, true);
    expect(body).toContain(`Not started: ${what}; the session was told`);
    expect(body).not.toContain('Waiting');
  });
});

describe('the watch', () => {
  const db = open(':memory:');
  const file = join(home, 'watch.json');
  let now = Date.now();
  let load: Partial<LoadReading> = {};
  let told = 0;
  const watch = () =>
    new LoadWatch({
      db,
      file,
      now: () => now,
      cores: async () => 4,
      notify: () => told++,
      read: async (at) => ({ ...reading(0, 1), ...load, at }),
      processes: async () => [{ pid: 7, ppid: 1, cpu: 90, command: 'bun' }],
      sessions: () => [{ pid: 7, session: '0f0e0d0c-1111' }],
    });
  const sample = async (w: LoadWatch, n: number) => {
    for (let i = 0; i < n; i++) {
      now += SAMPLE_MS;
      await w.sample();
    }
  };
  beforeEach(() => {
    rmSync(file, { force: true });
    load = {};
    told = 0;
  });

  test('says its verdict in the file and tells the pages only of a change', async () => {
    const w = watch();
    await sample(w, 3);
    expect(told).toBe(1);
    load = { load1: 31 };
    await sample(w, 4);
    expect(told).toBe(2);
    expect(lastLoad(now, file)).toMatchObject({ level: 'critical', load1: 31, heldSince: now });
    expect(w.history().map((p) => p.level)).toEqual([...times(6, 'fine' as const), 'critical']);
  });

  test('a server started again goes on from what the last one said', async () => {
    const w = watch();
    load = { load1: 31 };
    await sample(w, 4);
    const next = watch();
    expect(next.view()).toMatchObject({ level: 'critical' });
    load = {};
    await sample(next, 1);
    expect(next.view()).toMatchObject({ level: 'critical' });
    now += 120_000;
    expect(watch().view().level).toBeNull();
  });

  test('with the switch off nothing is held, whatever the level', async () => {
    setSettings(db, { loadHoldsStarts: false });
    try {
      const w = watch();
      load = { load1: 31 };
      await sample(w, 4);
      expect(w.view()).toMatchObject({ level: 'critical', heldSince: null });
    } finally {
      resetSettings(db, ['loadHoldsStarts']);
    }
  });

  test('GET /api/machine/load: the level alone, or with the hour and the busiest processes', async () => {
    const w = watch();
    await sample(w, 1);
    const app = new Hono();
    loadRoutes(app, w);
    const get = async (path: string) =>
      (await (await app.request(path)).json()) as MachineLoadResponse;
    const plain = await get('/api/machine/load');
    expect(Object.keys(plain)).toEqual(['load']);
    expect(plain.load).toMatchObject({ level: 'fine', strainedAt: 8, criticalAt: 16 });
    const detail = await get('/api/machine/load?detail=1');
    expect(detail.history).toHaveLength(1);
    expect(detail.top).toEqual([
      { command: 'bun', cpu: 90, session: '0f0e0d0c-1111', name: '0f0e0d0c', hosted: null },
    ]);
  });
});
