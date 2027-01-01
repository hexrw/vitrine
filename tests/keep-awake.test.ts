// Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): the rule as a table, the power
// source's words, the doctor's line, the platform's program, the hold over a fake runner (one child
// at most, restarted at most once a minute, given up after three failures), the keeper, the state
// route, the settings (Mac-only, never the helper's or the master's) and the server stopping the
// child. No real caffeinate, pmset or systemd-inhibit ever runs here: every runner is a fake.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  AWAKE_OFF,
  type AwakeDecision,
  awakeDoctorLine,
  decideAwake,
  keepAwakeChoice,
  linuxPower,
  needsPower,
  parsePmsetBatt,
} from '../src/core/keep-awake.ts';
import type { Ran } from '../src/core/run.ts';
import { DEFAULT_SETTINGS, resetSettings, setSettings } from '../src/core/settings.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import {
  type AwakeHold,
  CAFFEINATE,
  ChildHold,
  type HoldChild,
  type HoldRunner,
  holdProgram,
} from '../src/server/awake/hold.ts';
import { MacAwake } from '../src/server/awake/keeper.ts';
import { PowerReader } from '../src/server/awake/power.ts';
import { changeableSettings } from '../src/server/helper/tools.ts';
import { MAC_ONLY_SETTINGS, routeAnswer } from '../src/server/mac-only.ts';
import { type Running, serve } from '../src/server/serve.ts';
import { AWAKE_LINGER_MS } from '../src/shared/keep-awake.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import type {
  KeepAwakeResponse,
  KeepAwakeState,
  KeepMacAwake,
  PowerSource,
} from '../src/shared/types.ts';

setDefaultTimeout(30_000);

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-keep-awake-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
process.env.VITRINE_PROVIDER_SYNC = 'off';

let db: Db;
beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

// ----------------------------------------------------------------------------- fakes

interface FakeChild extends HoldChild {
  killed: boolean;
  dead: boolean;
  die(code: number | null): void;
}

/** A runner that starts nothing: each "child" ends when killed or told to die. */
function fakeRunner(fail?: () => Error | null) {
  const started: { argv: readonly string[]; child: FakeChild }[] = [];
  const run: HoldRunner = (argv) => {
    const error = fail?.();
    if (error) throw error;
    let end: (code: number | null) => void = () => {};
    const exited = new Promise<number | null>((resolve) => {
      end = resolve;
    });
    const child: FakeChild = {
      pid: 4100 + started.length,
      exited,
      killed: false,
      dead: false,
      kill() {
        child.killed = true;
        end(null);
      },
      die(code) {
        child.dead = true;
        end(code);
      },
    };
    started.push({ argv, child });
    return child;
  };
  const running = () => started.filter((s) => !s.child.killed && !s.child.dead);
  return { run, started, running };
}

const ARGV = ['/fake/caffeinate', '-i', '-w', '777'] as const;
/** Lets the exit's .then run. */
const settle = () => Bun.sleep(1);

// ----------------------------------------------------------------------------- the rule

describe('the rule', () => {
  const CHOICES: KeepMacAwake[] = ['off', 'sessions', 'remote', 'both', 'always'];
  const POWERS: PowerSource[] = ['mains', 'battery', 'unknown'];

  /** The expected answer, written out from the brief's words, not from decideAwake. */
  const expected = (
    choice: KeepMacAwake,
    power: PowerSource,
    onBattery: boolean,
    working: boolean,
    remote: boolean,
  ): AwakeDecision => {
    if (choice === 'off') return { hold: false, why: 'off' };
    const why =
      choice === 'always'
        ? 'always'
        : (choice === 'sessions' || choice === 'both') && working
          ? 'working'
          : (choice === 'remote' || choice === 'both') && remote
            ? 'remote'
            : null;
    if (why === null) return { hold: false, why: 'idle' };
    if (power !== 'mains' && !onBattery) return { hold: false, why: 'battery' };
    return { hold: true, why };
  };

  test('every setting × power × battery switch × a session working × remote access', () => {
    let rows = 0;
    for (const choice of CHOICES)
      for (const power of POWERS)
        for (const onBattery of [false, true])
          for (const working of [false, true])
            for (const remote of [false, true]) {
              const got = decideAwake({
                choice,
                power,
                onBattery,
                working: working ? 2 : 0,
                remote,
              });
              expect({ choice, power, onBattery, working, remote, ...got }).toEqual({
                choice,
                power,
                onBattery,
                working,
                remote,
                ...expected(choice, power, onBattery, working, remote),
              });
              rows += 1;
            }
    expect(rows).toBe(5 * 3 * 2 * 2 * 2);
  });

  test('spot checks: off holds nothing, unknown power is battery, both prefers working', () => {
    const at = { power: 'mains', onBattery: false, working: 1, remote: true } as const;
    expect(decideAwake({ ...at, choice: 'off' })).toEqual({ hold: false, why: 'off' });
    expect(decideAwake({ ...at, choice: 'both' })).toEqual({ hold: true, why: 'working' });
    expect(decideAwake({ ...at, choice: 'remote', power: 'unknown' })).toEqual({
      hold: false,
      why: 'battery',
    });
    expect(decideAwake({ ...at, choice: 'remote', power: 'unknown', onBattery: true })).toEqual({
      hold: true,
      why: 'remote',
    });
    expect(decideAwake({ ...at, choice: 'sessions', working: 0 })).toEqual({
      hold: false,
      why: 'idle',
    });
  });

  test('the setting read from the store: anything else is off; power is read only when it decides', () => {
    expect(keepAwakeChoice({})).toBe('off');
    expect(keepAwakeChoice({ keepMacAwake: 'both' })).toBe('both');
    expect(keepAwakeChoice({ keepMacAwake: 'sometimes' as KeepMacAwake })).toBe('off');
    expect(needsPower('off', false)).toBe(false);
    expect(needsPower('always', true)).toBe(false);
    expect(needsPower('always', false)).toBe(true);
  });
});

describe('the power source', () => {
  test("pmset -g batt's first line", () => {
    expect(parsePmsetBatt("Now drawing from 'AC Power'\n")).toBe('mains');
    expect(
      parsePmsetBatt(
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234)\t81%; discharging; 5:02 remaining present: true\n",
      ),
    ).toBe('battery');
    expect(parsePmsetBatt("Now drawing from 'UPS Power'\n")).toBe('battery');
    expect(parsePmsetBatt('')).toBe('unknown');
    expect(parsePmsetBatt('something else')).toBe('unknown');
  });

  test("Linux's power supplies", () => {
    expect(linuxPower([{ type: 'Mains\n', online: '1\n' }])).toBe('mains');
    expect(
      linuxPower([
        { type: 'Mains', online: '0' },
        { type: 'Battery', status: 'Discharging' },
      ]),
    ).toBe('battery');
    expect(linuxPower([])).toBe('mains');
    expect(linuxPower([{ type: 'Battery', status: 'Discharging' }])).toBe('battery');
    expect(linuxPower([{ type: 'Battery', status: 'Full' }])).toBe('unknown');
    expect(linuxPower([{ type: 'USB' }])).toBe('unknown');
  });

  const ran = (out: string, code: number | null = 0): Ran => ({
    code,
    signal: null,
    out,
    err: '',
    stdout: Buffer.from(out),
    timedOut: false,
    failed: null,
  });

  test('macOS: one pmset -g batt through the runner, at most once a minute; a failure is unknown', async () => {
    let now = 1_000_000;
    const calls: string[][] = [];
    let answer = ran("Now drawing from 'Battery Power'\n");
    const reader = new PowerReader({
      platform: 'darwin',
      pmset: '/fake/pmset',
      now: () => now,
      run: async (argv) => {
        calls.push(argv);
        return answer;
      },
    });
    expect(await reader.read()).toBe('battery');
    expect(await reader.read()).toBe('battery');
    expect(calls).toEqual([['/fake/pmset', '-g', 'batt']]);
    now += 59_000;
    answer = ran("Now drawing from 'AC Power'\n");
    expect(await reader.read()).toBe('battery');
    now += 2_000;
    expect(await reader.read()).toBe('mains');
    expect(calls).toHaveLength(2);
    now += 61_000;
    answer = ran('', 1);
    expect(await reader.read()).toBe('unknown');
  });

  test('Linux reads its files and runs nothing; another system is unknown', async () => {
    let runs = 0;
    const run = async () => {
      runs += 1;
      return ran('');
    };
    const linux = new PowerReader({
      platform: 'linux',
      run,
      supplies: () => [{ type: 'Mains', online: '1' }],
    });
    expect(await linux.read()).toBe('mains');
    expect(await new PowerReader({ platform: 'win32', run }).read()).toBe('unknown');
    expect(runs).toBe(0);
  });
});

// ----------------------------------------------------------------------------- the program

describe("the platform's program", () => {
  test('macOS: caffeinate -i -w <the server pid>, never -s, -d or -u', () => {
    const program = holdProgram({ platform: 'darwin', pid: 4242, env: {}, exists: () => true });
    expect(program).toEqual({ argv: [CAFFEINATE, '-i', '-w', '4242'] });
    expect(CAFFEINATE).toBe('/usr/bin/caffeinate');
    if ('argv' in program) {
      for (const flag of ['-s', '-d', '-u', '-m']) expect(program.argv).not.toContain(flag);
    }
    expect(
      holdProgram({ platform: 'darwin', pid: 1, env: {}, exists: () => false }),
    ).toHaveProperty('unsupported');
  });

  test('Linux: systemd-inhibit for idle when installed, ending with the server, else unsupported', () => {
    expect(
      holdProgram({
        platform: 'linux',
        pid: 4242,
        env: {},
        which: (name) => (name === 'systemd-inhibit' ? '/usr/bin/systemd-inhibit' : null),
      }),
    ).toEqual({
      argv: [
        '/usr/bin/systemd-inhibit',
        '--what=idle',
        '--who=Vitrine',
        '--why=Keep this Mac awake is on in Vitrine',
        '/bin/sh',
        '-c',
        'while kill -0 "$1" 2>/dev/null && kill -0 "$PPID" 2>/dev/null; do sleep 5; done',
        'vitrine-awake',
        '4242',
      ],
    });
    // The inhibitor's command lives only while the server (its $1) and systemd-inhibit (its parent)
    // do: a crashed server, or a released inhibitor, ends it, and with it the inhibitor's lock.
    const none = holdProgram({ platform: 'linux', pid: 1, env: {}, which: () => null });
    expect('unsupported' in none && none.unsupported).toContain('systemd-inhibit');
  });

  test('anything else is unsupported, with words; under bun test nothing real starts', () => {
    const other = holdProgram({ platform: 'win32', pid: 1, env: {} });
    expect('unsupported' in other && other.unsupported).toContain('win32');
    const inTest = holdProgram({
      platform: 'darwin',
      pid: 1,
      env: { NODE_ENV: 'test' },
      exists: () => true,
    });
    expect(inTest).toHaveProperty('unsupported');
    // The process's own environment, as this test runs it: never the real caffeinate.
    const here = holdProgram();
    if ('argv' in here) expect(here.argv[0]).not.toBe(CAFFEINATE);
    expect(
      holdProgram({ platform: 'darwin', pid: 9, env: { VITRINE_AWAKE_BIN: '/fake/caffeinate' } }),
    ).toEqual({ argv: ['/fake/caffeinate', '-i', '-w', '9'] });
  });
});

// ----------------------------------------------------------------------------- the hold

describe('the hold over a fake runner', () => {
  test('one child at most: started on hold, stopped on release, started again at once', () => {
    const fake = fakeRunner();
    const hold = new ChildHold({ program: { argv: ARGV }, run: fake.run, now: () => 0 });
    hold.hold();
    hold.hold();
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]?.argv).toEqual(ARGV);
    expect(hold.state()).toMatchObject({ holding: true, pid: 4100, since: 0, problem: null });
    hold.release();
    expect(fake.started[0]?.child.killed).toBe(true);
    expect(hold.state()).toMatchObject({ holding: false, pid: null });
    hold.release();
    hold.hold();
    expect(fake.started).toHaveLength(2);
    expect(fake.running()).toHaveLength(1);
  });

  test('a child that dies is noticed, started again at most once a minute', async () => {
    let now = 0;
    let changed = 0;
    const fake = fakeRunner();
    const hold = new ChildHold({
      program: { argv: ARGV },
      run: fake.run,
      now: () => now,
      changed: () => {
        changed += 1;
      },
    });
    hold.hold();
    now = 5_000;
    fake.started[0]?.child.die(1);
    await settle();
    expect(changed).toBe(1);
    expect(hold.state()).toMatchObject({ holding: false, gaveUp: false });
    expect(hold.state().problem).toContain('exit 1');
    now = 59_000;
    hold.hold();
    expect(fake.started).toHaveLength(1);
    now = 60_000;
    hold.hold();
    expect(fake.started).toHaveLength(2);
    expect(hold.state()).toMatchObject({ holding: true, problem: null });
  });

  test('three failures in ten minutes give up with the reason, until reset', async () => {
    let now = 0;
    const fake = fakeRunner();
    const hold = new ChildHold({ program: { argv: ARGV }, run: fake.run, now: () => now });
    for (let i = 0; i < 3; i++) {
      hold.hold();
      fake.started[i]?.child.die(2);
      await settle();
      now += 61_000;
    }
    expect(fake.started).toHaveLength(3);
    const state = hold.state();
    expect(state).toMatchObject({ holding: false, gaveUp: true });
    expect(state.problem).toContain('3 times in 10 minutes');
    expect(state.problem).toContain('exit 2');
    now += 3_600_000;
    hold.hold();
    expect(fake.started).toHaveLength(3);
    hold.reset();
    hold.hold();
    expect(fake.started).toHaveLength(4);
  });

  test('failures spread over more than ten minutes do not give up; a start that throws counts', async () => {
    let now = 0;
    let refuse = false;
    const fake = fakeRunner(() => (refuse ? new Error('no such program') : null));
    const hold = new ChildHold({ program: { argv: ARGV }, run: fake.run, now: () => now });
    hold.hold();
    fake.started[0]?.child.die(1);
    await settle();
    now = 61_000;
    refuse = true;
    hold.hold();
    expect(hold.state().problem).toContain('did not start: no such program');
    now = 700_000;
    refuse = false;
    hold.hold();
    fake.started[1]?.child.die(1);
    await settle();
    expect(hold.state().gaveUp).toBe(false);
  });

  test('a child killed by release is no failure', async () => {
    const fake = fakeRunner();
    let changed = 0;
    const hold = new ChildHold({
      program: { argv: ARGV },
      run: fake.run,
      now: () => 0,
      changed: () => {
        changed += 1;
      },
    });
    hold.hold();
    hold.release();
    await settle();
    expect(changed).toBe(0);
    expect(hold.state().problem).toBeNull();
  });

  test('unsupported: nothing starts, the words are the problem', () => {
    const fake = fakeRunner();
    const hold = new ChildHold({ program: { unsupported: 'not on this one' }, run: fake.run });
    hold.hold();
    expect(fake.started).toHaveLength(0);
    expect(hold.state()).toMatchObject({
      holding: false,
      unsupported: true,
      problem: 'not on this one',
    });
  });
});

// ----------------------------------------------------------------------------- the keeper

describe('the keeper', () => {
  const make = (
    o: { power?: PowerSource; working?: number; remote?: boolean; program?: ChildHold } = {},
  ) => {
    const fake = fakeRunner();
    const facts = {
      power: o.power ?? 'mains',
      working: o.working ?? 0,
      remote: o.remote ?? false,
      now: Date.now(),
    };
    let powerReads = 0;
    let notified = 0;
    const hold = o.program ?? new ChildHold({ program: { argv: ARGV }, run: fake.run });
    const keeper = new MacAwake({
      db,
      hold,
      remoteOn: () => facts.remote,
      working: () => facts.working,
      power: async () => {
        powerReads += 1;
        return facts.power;
      },
      now: () => facts.now,
      notify: () => {
        notified += 1;
      },
    });
    return {
      keeper,
      fake,
      facts,
      powerReads: () => powerReads,
      notified: () => notified,
    };
  };

  test('off (the default) never starts anything and reads no power', async () => {
    resetSettings(db, null);
    expect(DEFAULT_SETTINGS.keepMacAwake).toBe('off');
    expect(DEFAULT_SETTINGS.keepAwakeOnBattery).toBe(false);
    const k = make({ working: 3, remote: true });
    await k.keeper.evaluate();
    expect(k.fake.started).toHaveLength(0);
    expect(k.powerReads()).toBe(0);
    expect(k.keeper.state()).toMatchObject({ choice: 'off', holding: false, why: 'off' });
  });

  test('sessions: held while one works and five minutes after; the pages hear each change', async () => {
    setSettings(db, { keepMacAwake: 'sessions' });
    const k = make({ working: 2 });
    await k.keeper.evaluate();
    expect(k.keeper.state()).toMatchObject({
      holding: true,
      why: 'working',
      working: 2,
      pid: 4100,
      power: 'mains',
    });
    expect(k.fake.running()).toHaveLength(1);
    await k.keeper.evaluate();
    expect(k.fake.started).toHaveLength(1);
    const heard = k.notified();
    k.facts.working = 0;
    await k.keeper.evaluate();
    expect(k.keeper.state()).toMatchObject({ holding: true, why: 'resting', pid: 4100 });
    expect(k.notified()).toBe(heard + 1);
    k.facts.now += AWAKE_LINGER_MS;
    await k.keeper.evaluate();
    expect(k.fake.started[0]?.child.killed).toBe(true);
    expect(k.keeper.state()).toMatchObject({ holding: false, why: 'idle', pid: null });
    expect(k.notified()).toBe(heard + 2);
    resetSettings(db, null);
  });

  test('on battery: not held without the switch, held with it (and with no floor power is not read)', async () => {
    setSettings(db, { keepMacAwake: 'remote' });
    const k = make({ remote: true, power: 'battery' });
    await k.keeper.evaluate();
    expect(k.keeper.state()).toMatchObject({ holding: false, why: 'battery', power: 'battery' });
    expect(k.fake.started).toHaveLength(0);
    setSettings(db, { keepAwakeOnBattery: true, keepAwakeBatteryFloor: 0 });
    const reads = k.powerReads();
    await k.keeper.evaluate();
    expect(k.powerReads()).toBe(reads);
    expect(k.keeper.state()).toMatchObject({ holding: true, why: 'remote' });
    resetSettings(db, null);
  });

  test('could not hold: unsupported says why; a setting changed forgets the failures', async () => {
    setSettings(db, { keepMacAwake: 'always' });
    const none = make({ program: new ChildHold({ program: { unsupported: 'no way here' } }) });
    await none.keeper.evaluate();
    expect(none.keeper.state()).toMatchObject({
      holding: false,
      why: 'unsupported',
      problem: 'no way here',
    });

    let now = 0;
    const fake = fakeRunner();
    const hold = new ChildHold({ program: { argv: ARGV }, run: fake.run, now: () => now });
    const k = make({ program: hold });
    for (let i = 0; i < 3; i++) {
      await k.keeper.evaluate();
      fake.started[i]?.child.die(1);
      await settle();
      now += 61_000;
    }
    await k.keeper.evaluate();
    expect(k.keeper.state().why).toBe('failed');
    expect(k.keeper.state().problem).toContain('gave up');
    setSettings(db, { keepAwakeOnBattery: true });
    await k.keeper.evaluate();
    expect(k.keeper.state()).toMatchObject({ holding: true, why: 'always' });
    resetSettings(db, null);
  });

  test('stop kills the child, and nothing is held after', async () => {
    setSettings(db, { keepMacAwake: 'always' });
    const k = make();
    await k.keeper.evaluate();
    expect(k.fake.running()).toHaveLength(1);
    k.keeper.stop();
    expect(k.fake.started[0]?.child.killed).toBe(true);
    await k.keeper.evaluate();
    expect(k.fake.started).toHaveLength(1);
    expect(k.keeper.state().holding).toBe(false);
    resetSettings(db, null);
  });
});

// ----------------------------------------------------------------------------- words

// The line in each of its states: tests/awake-rule.test.ts.
describe("the doctor's line", () => {
  const line = (s: Partial<KeepAwakeState>): string =>
    awakeDoctorLine({ ...AWAKE_OFF, ...s }, (at) => `at ${at}`);
  test('what it does, why, and what it is set to', () => {
    expect(line({})).toBe('off: nothing is held');
    expect(line({ choice: 'sessions', holding: true, why: 'working', working: 2, pid: 321 })).toBe(
      'awake: 2 sessions working; lets go 5 min after they rest (set to sessions; child pid 321)',
    );
    expect(line({ choice: 'remote', onBattery: true, holding: true, why: 'remote' })).toBe(
      'awake: remote access is on (set to remote, on battery too)',
    );
    expect(line({ choice: 'both', why: 'idle' })).toBe(
      'not holding: nothing is working and remote access is off (set to both)',
    );
    expect(line({ choice: 'always', why: 'failed', problem: 'it broke' })).toBe(
      'could not hold: it broke (set to always)',
    );
  });
});

// ----------------------------------------------------------------------------- settings, route

describe('the settings and the route', () => {
  test('its settings are in Sessions, off by default, Mac-only, never the helper’s or the master’s', () => {
    expect(settingOf('keepMacAwake')).toMatchObject({
      group: 'sessions',
      type: 'choice',
      default: 'off',
      helper: 'never',
      label: 'Keep this Mac awake',
    });
    expect(settingOf('keepAwakeOnBattery')).toMatchObject({
      group: 'sessions',
      type: 'boolean',
      default: false,
      helper: 'never',
    });
    expect(DEFAULT_SETTINGS).toMatchObject({
      keepAwakeBatteryFloor: 20,
      keepAwakeUntil: '',
      keepAwakeLong: false,
    });
    for (const key of ['keepAwakeBatteryFloor', 'keepAwakeUntil', 'keepAwakeLong'] as const) {
      expect(settingOf(key)).toMatchObject({ group: 'sessions', helper: 'never' });
      expect(MAC_ONLY_SETTINGS.has(key)).toBe(true);
      expect(changeableSettings()).not.toContain(key);
    }
    // One word per concept: a session's Keep awake is another thing.
    expect(settingOf('keepMacAwake')?.label).not.toBe('Keep awake');
    expect(MAC_ONLY_SETTINGS.has('keepMacAwake')).toBe(true);
    expect(MAC_ONLY_SETTINGS.has('keepAwakeOnBattery')).toBe(true);
    expect(changeableSettings()).not.toContain('keepMacAwake');
    expect(changeableSettings()).not.toContain('keepAwakeOnBattery');
    const master = readFileSync(new URL('../src/server/master/tools.ts', import.meta.url), 'utf8');
    expect(master).not.toMatch(/setSettings/);
    expect(routeAnswer('GET', '/api/settings/keep-awake')).toBe('device');
  });

  test('GET /api/settings/keep-awake answers the state; a change of settings tells the keeper', async () => {
    const LOCAL = { requestIP: () => ({ address: '127.0.0.1' }) };
    const hub = new ChangeHub(1);
    let told = 0;
    const said = { ...AWAKE_OFF, choice: 'always', holding: true, why: 'always', pid: 55 } as const;
    const app = createApp({
      db,
      hub,
      webRoot: join(HOME, 'web'),
      findSession: async () => null,
      awake: {
        state: () => said,
        changed: () => {
          told += 1;
        },
      },
    });
    const res = await app.request('/api/settings/keep-awake', {}, LOCAL);
    expect(res.status).toBe(200);
    expect(((await res.json()) as KeepAwakeResponse).keepAwake).toEqual(said);
    const patched = await app.request(
      '/api/settings',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepMacAwake: 'remote' }),
      },
      LOCAL,
    );
    expect(patched.status).toBe(200);
    expect(told).toBe(1);
    // With no keeper (an app of its own), off.
    const bare = createApp({ db, hub, webRoot: join(HOME, 'web'), findSession: async () => null });
    const off = await bare.request('/api/settings/keep-awake', {}, LOCAL);
    expect(((await off.json()) as KeepAwakeResponse).keepAwake).toEqual(AWAKE_OFF);
    hub.close();
    resetSettings(db, null);
  });
});

// ----------------------------------------------------------------------------- the server

describe('the server', () => {
  let running: Running | null = null;
  afterAll(async () => {
    await running?.stop();
  });

  test('holds through its keeper once the setting is on, and its stop kills the child', async () => {
    const fake = fakeRunner();
    const hold: AwakeHold = new ChildHold({ program: { argv: ARGV }, run: fake.run });
    running = serve({
      host: '127.0.0.1',
      port: 0,
      awake: { hold, power: async () => 'mains', working: () => 0 },
      helper: {
        sdk: async () => {
          throw new Error('no helper runs in this test');
        },
        claude: async () => ({ ok: false, why: 'no claude in this test' }),
      },
      master: {
        sdk: async () => {
          throw new Error('no master runs in this test');
        },
        claude: async () => ({ ok: false, why: 'no claude in this test' }),
      },
    });
    const base = `http://127.0.0.1:${running.server.port}`;
    const read = async () =>
      ((await (await fetch(`${base}/api/settings/keep-awake`)).json()) as KeepAwakeResponse)
        .keepAwake;
    await Bun.sleep(50);
    expect(fake.started).toHaveLength(0);
    expect((await read()).why).toBe('off');
    const patched = await fetch(`${base}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepMacAwake: 'always' }),
    });
    expect(patched.status).toBe(200);
    for (let i = 0; i < 100 && fake.running().length === 0; i++) await Bun.sleep(20);
    expect(fake.running()).toHaveLength(1);
    expect(await read()).toMatchObject({ holding: true, why: 'always', pid: 4100 });
    await running.stop();
    running = null;
    expect(fake.started[0]?.child.killed).toBe(true);
    expect(fake.started).toHaveLength(1);
  });
});
