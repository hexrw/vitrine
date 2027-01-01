// Keep this Mac awake, without a server (docs/remote.md, "While the Mac sleeps"): each branch of the
// rule, the time it ends, the one line that says why, what is due soon, the keeper's minutes after
// the last work, and the Inbox's word when the Mac slept during work. Nothing is held for real.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { toLookAt } from '../src/core/doctor-verdict.ts';
import {
  AWAKE_AHEAD_MS,
  AWAKE_OFF,
  type AwakeFacts,
  awakeDoctorLine,
  decideAwake,
  needsPower,
} from '../src/core/keep-awake.ts';
import type { Ran } from '../src/core/run.ts';
import { LONG_KIND, startDueAt } from '../src/core/schedule-store.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import type { AwakeHold, HoldState } from '../src/server/awake/hold.ts';
import { MacAwake } from '../src/server/awake/keeper.ts';
import { PowerReader } from '../src/server/awake/power.ts';
import { MacSlept, SETTLED_MS, SHORTEST_MS, sleptNotice } from '../src/server/awake/slept.ts';
import {
  AWAKE_LINGER_MS,
  awakeSays,
  awakeUntil,
  nextClock,
  untilText,
} from '../src/shared/keep-awake.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import { momentText } from '../src/shared/time-format.ts';
import type { KeepAwakeState, PowerSource } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-awake-rule-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

let db: Db;
beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const MIN = 60_000;
const NOW = new Date(2027, 0, 1, 14, 0).getTime();
const when = (at: number) => momentText(at, NOW, {});

const facts = (f: Partial<AwakeFacts> = {}): AwakeFacts => ({
  choice: 'sessions',
  onBattery: false,
  power: 'mains',
  working: 0,
  remote: false,
  now: NOW,
  ...f,
});
const state = (s: Partial<KeepAwakeState>): KeepAwakeState => ({ ...AWAKE_OFF, ...s });

describe('the rule', () => {
  test('while sessions work: a turn, a routine, a wake-up due in minutes, a long-living session', () => {
    expect(decideAwake(facts())).toEqual({ hold: false, why: 'idle' });
    expect(decideAwake(facts({ working: 1 }))).toEqual({ hold: true, why: 'working' });
    expect(decideAwake(facts({ routines: 1 }))).toEqual({ hold: true, why: 'routine' });
    expect(decideAwake(facts({ dueAt: NOW + MIN }))).toEqual({ hold: true, why: 'wake-up' });
    expect(decideAwake(facts({ longWaiting: 1 }))).toEqual({ hold: true, why: 'long' });
    // A turn is said before the rest.
    expect(decideAwake(facts({ working: 1, routines: 1, longWaiting: 1 })).why).toBe('working');
    // None of it counts while only remote access decides.
    expect(decideAwake(facts({ choice: 'remote', working: 3, routines: 1 })).why).toBe('idle');
  });

  test('it lets go five minutes after the last work, not at once', () => {
    const rested = (ago: number) => decideAwake(facts({ workedAt: NOW - ago }));
    expect(rested(0)).toEqual({ hold: true, why: 'resting' });
    expect(rested(AWAKE_LINGER_MS - 1)).toEqual({ hold: true, why: 'resting' });
    expect(rested(AWAKE_LINGER_MS)).toEqual({ hold: false, why: 'idle' });
    // Remote access on is the better reason; with remote access alone nothing lingers.
    expect(decideAwake(facts({ choice: 'both', remote: true, workedAt: NOW })).why).toBe('remote');
    expect(decideAwake(facts({ choice: 'remote', workedAt: NOW })).why).toBe('idle');
  });

  test('off and the time it ends come before everything', () => {
    expect(decideAwake(facts({ choice: 'off', working: 2 }))).toEqual({ hold: false, why: 'off' });
    expect(decideAwake(facts({ choice: 'always', until: NOW + 1 })).hold).toBe(true);
    expect(decideAwake(facts({ choice: 'always', until: NOW }))).toEqual({
      hold: false,
      why: 'ended',
    });
    expect(decideAwake(facts({ working: 2, until: NOW - MIN })).why).toBe('ended');
  });

  test('on battery: only with the switch, and then not under the floor', () => {
    const on = (f: Partial<AwakeFacts>) => decideAwake(facts({ choice: 'always', ...f }));
    expect(on({ power: 'battery' })).toEqual({ hold: false, why: 'battery' });
    expect(on({ power: 'unknown' })).toEqual({ hold: false, why: 'battery' });
    const low = { power: 'battery', onBattery: true, floor: 20 } as const;
    expect(on({ ...low, battery: 20 })).toEqual({ hold: true, why: 'always' });
    expect(on({ ...low, battery: 19 })).toEqual({ hold: false, why: 'low-battery' });
    expect(on({ ...low, battery: null }).hold).toBe(true);
    expect(on({ ...low, floor: 0, battery: 3 }).hold).toBe(true);
    // Plugged in, the charge says nothing.
    expect(on({ ...low, power: 'mains', battery: 5 }).hold).toBe(true);
    // With nothing to hold for, that is what is said.
    expect(decideAwake(facts({ ...low, battery: 5 })).why).toBe('idle');
  });

  test('the power source is asked for only where it can decide', () => {
    expect(needsPower('off', false, 20)).toBe(false);
    expect(needsPower('always', false, 0)).toBe(true);
    expect(needsPower('always', true, 20)).toBe(true);
    expect(needsPower('always', true, 0)).toBe(false);
  });
});

describe('the time it ends', () => {
  test('kept to the minute in this computer’s time, and read back', () => {
    const at = new Date(2027, 0, 2, 8, 0).getTime();
    expect(untilText(at)).toBe('2027-01-02 08:00');
    expect(awakeUntil('2027-01-02 08:00')).toBe(at);
    // Never earlier than asked.
    expect(untilText(at + 1)).toBe('2027-01-02 08:01');
    for (const none of ['', '  ', null, undefined, '08:00', '2h'])
      expect(awakeUntil(none)).toBeNull();
  });

  test('until a clock time: today, or tomorrow once it has passed', () => {
    expect(nextClock('18:30', NOW)).toBe(new Date(2027, 0, 1, 18, 30).getTime());
    expect(nextClock('08:00', NOW)).toBe(new Date(2027, 0, 2, 8, 0).getTime());
    expect(nextClock('14:00', NOW)).toBe(new Date(2027, 0, 2, 14, 0).getTime());
    expect(nextClock('25:00', NOW)).toBeNull();
  });

  test('the setting takes what the page writes and nothing else', () => {
    const def = settingOf('keepAwakeUntil');
    const takes = new RegExp(def?.type === 'text' ? (def.pattern ?? '^$') : '^$');
    expect(takes.test(untilText(NOW))).toBe(true);
    for (const bad of ['08:00', '2027-13-01 08:00', '2027-01-02 24:00', 'tomorrow'])
      expect(takes.test(bad)).toBe(false);
  });
});

describe('why, in one line', () => {
  const line = (s: Partial<KeepAwakeState>) => {
    const { word, why } = awakeSays(state(s), when);
    return why ? `${word}: ${why}` : word;
  };
  test('held', () => {
    const on = (s: Partial<KeepAwakeState>) => line({ choice: 'sessions', holding: true, ...s });
    expect(on({ why: 'working', working: 3 })).toBe(
      'awake: 3 sessions working; lets go 5 min after they rest',
    );
    expect(on({ why: 'working', working: 1 })).toBe(
      'awake: 1 session working; lets go 5 min after it rests',
    );
    expect(on({ why: 'routine', routines: 1 })).toBe(
      'awake: a routine is running; lets go 5 min after it ends',
    );
    expect(on({ why: 'wake-up', dueAt: NOW + 2 * MIN })).toBe('awake: a wake-up is due at 14:02');
    expect(on({ why: 'long', longWaiting: 1 })).toBe(
      'awake: a long-living session is about to go on',
    );
    expect(on({ why: 'long', longWaiting: 2 })).toBe(
      'awake: 2 long-living sessions are about to go on',
    );
    expect(on({ why: 'resting', restsUntil: NOW + 5 * MIN })).toBe(
      'awake: the last work has ended; lets go at 14:05',
    );
    expect(on({ why: 'remote' })).toBe('awake: remote access is on');
    expect(on({ why: 'always', until: NOW + 18 * 60 * MIN })).toBe(
      'awake: always; ends on Sat 2 Jan 08:00',
    );
  });

  test('not held', () => {
    expect(line({})).toBe('off');
    expect(line({ choice: 'sessions', why: 'idle' })).toBe('not holding: nothing is working');
    expect(line({ choice: 'always', why: 'battery', power: 'battery' })).toBe(
      'not holding: on battery',
    );
    expect(line({ choice: 'always', why: 'low-battery', battery: 18, floor: 20 })).toBe(
      'not holding: the battery is at 18 %, under 20 %',
    );
    expect(line({ choice: 'always', why: 'ended', until: NOW - 60 * MIN })).toBe(
      'not holding: its time ended at 13:00',
    );
    expect(line({ choice: 'always', why: 'failed', problem: 'it stopped.' })).toBe(
      'could not hold: it stopped',
    );
  });

  test('a reason this build does not know is still a line', () => {
    const later = 'solar' as KeepAwakeState['why'];
    expect(line({ choice: 'always', why: later, holding: true })).toBe('awake: it is needed');
    expect(line({ choice: 'always', why: later })).toBe('not holding: it is not needed');
  });

  test('the doctor says the same with what it is set to, and looks at a failure', () => {
    const working = state({
      choice: 'sessions',
      holding: true,
      why: 'working',
      working: 1,
      pid: 7,
    });
    expect(awakeDoctorLine(working, when)).toBe(
      'awake: 1 session working; lets go 5 min after it rests (set to sessions; child pid 7)',
    );
    expect(awakeDoctorLine(state({}), when)).toBe('off: nothing is held');
    const failed = state({ choice: 'always', onBattery: true, why: 'failed', problem: 'gone' });
    const value = awakeDoctorLine(failed, when);
    expect(value).toBe('could not hold: gone (set to always, on battery too)');
    expect(toLookAt([{ label: 'awake', value }])).toEqual(['awake']);
  });
});

// --------------------------------------------------------------------------- what is due

const schedule = (id: string, kind: string, nextAt: number, as = 'active') =>
  db.sqlite
    .query(
      `INSERT INTO schedules (id, kind, action, target_kind, rule_kind, rule, next_at, state, missed, late_ms, created_by, created_via, created_at, updated_at)
       VALUES (?, ?, 'wake', 'hosted', 'once', '', ?, ?, 'late-once', 0, 'session', 'command', 0, 0)`,
    )
    .run(id, kind, nextAt, as);

describe('a wake-up due soon', () => {
  beforeEach(() => db.sqlite.exec('DELETE FROM schedules'));
  const due = () => startDueAt(db, NOW, AWAKE_AHEAD_MS);

  test('a wake-up or a routine within five minutes counts, the nearest first', () => {
    expect(due()).toBeNull();
    schedule('w-1', 'wake', NOW + 6 * MIN);
    expect(due()).toBeNull();
    schedule('w-2', 'routine', NOW + 4 * MIN);
    schedule('w-3', 'wake', NOW + 2 * MIN);
    expect(due()).toBe(NOW + 2 * MIN);
  });

  test('a reminder, a nudge, a cancelled one and one long overdue do not', () => {
    schedule('w-1', 'reminder', NOW + MIN);
    schedule('w-2', LONG_KIND, NOW + MIN);
    schedule('w-3', 'wake', NOW + MIN, 'cancelled');
    schedule('w-4', 'wake', NOW - 30 * MIN);
    expect(due()).toBeNull();
  });
});

// --------------------------------------------------------------------------- the keeper

class FakeHold implements AwakeHold {
  holding = false;
  resets = 0;
  hold() {
    this.holding = true;
  }
  release() {
    this.holding = false;
  }
  reset() {
    this.resets += 1;
  }
  state(): HoldState {
    const pid = this.holding ? 4100 : null;
    return {
      holding: this.holding,
      pid,
      since: null,
      problem: null,
      unsupported: false,
      gaveUp: false,
    };
  }
}

describe('the keeper', () => {
  beforeEach(() => {
    db.sqlite.exec('DELETE FROM schedules');
    resetSettings(db, null);
  });

  function keeper(power: PowerSource = 'mains', battery: number | null = null) {
    const world = { now: NOW, working: 0, power, battery, reads: 0, told: 0 };
    const hold = new FakeHold();
    const awake = new MacAwake({
      db,
      hold,
      remoteOn: () => false,
      working: () => world.working,
      power: async () => {
        world.reads += 1;
        return world.power;
      },
      battery: async () => world.battery,
      now: () => world.now,
      notify: () => {
        world.told += 1;
      },
    });
    return { world, hold, awake };
  }

  test('off is the default: nothing is held, whatever works', async () => {
    const { world, hold, awake } = keeper();
    world.working = 2;
    await awake.evaluate();
    expect(hold.holding).toBe(false);
    expect(awake.state().why).toBe('off');
  });

  test('a short pause between two turns does not let go; five minutes of rest do', async () => {
    setSettings(db, { keepMacAwake: 'sessions' });
    const { world, hold, awake } = keeper();
    world.working = 1;
    await awake.evaluate();
    expect(awake.state()).toMatchObject({ holding: true, why: 'working', restsUntil: null });
    world.working = 0;
    world.now += MIN;
    await awake.evaluate();
    expect(awake.state()).toMatchObject({
      holding: true,
      why: 'resting',
      restsUntil: NOW + AWAKE_LINGER_MS,
    });
    world.working = 1;
    world.now += MIN;
    await awake.evaluate();
    expect(awake.state().why).toBe('working');
    world.working = 0;
    world.now += AWAKE_LINGER_MS;
    await awake.evaluate();
    expect(hold.holding).toBe(false);
    expect(awake.state().why).toBe('idle');
  });

  test('a wake-up due in minutes holds it before anything works', async () => {
    setSettings(db, { keepMacAwake: 'sessions' });
    schedule('w-1', 'wake', NOW + 3 * MIN);
    const { awake } = keeper();
    await awake.evaluate();
    expect(awake.state()).toMatchObject({ holding: true, why: 'wake-up', dueAt: NOW + 3 * MIN });
  });

  test('the time it ends lets go, and nothing holds again until it is changed', async () => {
    setSettings(db, { keepMacAwake: 'always', keepAwakeUntil: untilText(NOW + 10 * MIN) });
    const { world, hold, awake } = keeper();
    await awake.evaluate();
    expect(awake.state()).toMatchObject({ holding: true, until: NOW + 10 * MIN });
    world.now += 10 * MIN;
    await awake.evaluate();
    expect(hold.holding).toBe(false);
    expect(awake.state().why).toBe('ended');
    setSettings(db, { keepAwakeUntil: '' });
    await awake.evaluate();
    expect(hold.holding).toBe(true);
    expect(hold.resets).toBe(1);
  });

  test('on battery: not without the switch; with it down to 20 %, and each percent is no news', async () => {
    setSettings(db, { keepMacAwake: 'always' });
    const { world, hold, awake } = keeper('battery', 60);
    await awake.evaluate();
    expect(awake.state().why).toBe('battery');
    setSettings(db, { keepAwakeOnBattery: true });
    await awake.evaluate();
    expect(hold.holding).toBe(true);
    const told = world.told;
    world.battery = 21;
    await awake.evaluate();
    expect(world.told).toBe(told);
    world.battery = 19;
    await awake.evaluate();
    expect(hold.holding).toBe(false);
    expect(awake.state()).toMatchObject({ why: 'low-battery', battery: 19, floor: 20 });
  });
});

test('the battery’s share comes with the power source, from one read', async () => {
  const text =
    "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t64%; discharging; 3:10 remaining present: true\n";
  let runs = 0;
  const reader = new PowerReader({
    platform: 'darwin',
    now: () => NOW,
    run: async () => {
      runs += 1;
      return { code: 0, out: text, err: '' } as Ran;
    },
  });
  expect(await reader.read()).toBe('battery');
  expect(await reader.percent()).toBe(64);
  expect(runs).toBe(1);
  const linux = new PowerReader({
    platform: 'linux',
    supplies: () => [
      { type: 'Battery', scope: 'Device', capacity: '9' },
      { type: 'Battery', status: 'Discharging', capacity: '41' },
    ],
  });
  expect(await linux.percent()).toBe(41);
});

// ------------------------------------------------------------------- it slept during work

describe('the Mac slept while sessions were working', () => {
  beforeEach(() => {
    db.sqlite.exec('DELETE FROM notifications');
    resetSettings(db, null);
  });
  const notices = () =>
    db.sqlite
      .query('SELECT kind, title, body, about_type, about_id, count FROM notifications')
      .all();

  function clock(working = 2, now = new Date(2027, 0, 1, 15, 56).getTime()) {
    const world = { now, working, state: AWAKE_OFF };
    const slept = new MacSlept({ db, working: () => world.working, state: () => world.state });
    const awake = (ms: number) => {
      for (const end = world.now + ms; world.now < end; world.now += 15_000)
        slept.tick(world.now, null);
      slept.tick(world.now, null);
    };
    const asleep = (ms: number, why: 'asleep' | 'down' = 'asleep') => {
      const from = world.now;
      world.now += ms;
      slept.tick(world.now, { from, to: world.now, why });
    };
    slept.tick(world.now, null);
    return { world, awake, asleep };
  }

  test('one sleep is told once, with its times and the way to the setting', () => {
    const { world, awake, asleep } = clock();
    asleep((5 * 60 + 38) * MIN);
    // What worked is counted before it slept: after, nothing may be working.
    world.working = 0;
    awake(MIN);
    expect(notices()).toHaveLength(0);
    awake(10 * MIN);
    expect(notices()).toEqual([
      {
        kind: 'mac-slept',
        title: 'The Mac slept 15:56 to 21:34 while 2 sessions were working',
        body: expect.stringContaining('Keep this Mac awake is off.'),
        about_type: 'setting',
        about_id: 'keepMacAwake',
        count: 1,
      },
    ]);
  });

  test('a Mac that wakes for a moment and sleeps on slept once', () => {
    const { awake, asleep } = clock(1);
    asleep(60 * MIN);
    awake(MIN);
    asleep(60 * MIN);
    awake(MIN);
    asleep(MIN * 10);
    awake(SETTLED_MS);
    expect(notices()).toMatchObject([
      { title: 'The Mac slept 15:56 to 18:08 while 1 session was working', count: 1 },
    ]);
  });

  test('two sleeps with work between them are two', () => {
    const { awake, asleep } = clock();
    asleep(60 * MIN);
    awake(20 * MIN);
    asleep(60 * MIN);
    awake(20 * MIN);
    expect(notices()).toHaveLength(2);
  });

  test('nothing is told when nothing worked, for a short sleep, or when Vitrine was down', () => {
    const idle = clock(0);
    idle.asleep(60 * MIN);
    idle.awake(20 * MIN);
    const short = clock(2);
    short.asleep(SHORTEST_MS - MIN);
    short.awake(20 * MIN);
    const down = clock(2);
    down.asleep(60 * MIN, 'down');
    down.awake(20 * MIN);
    expect(notices()).toHaveLength(0);
  });

  test('muted, it says nothing', () => {
    setSettings(db, { inboxMuted: ['mac-slept'] });
    const { awake, asleep } = clock();
    asleep(60 * MIN);
    awake(20 * MIN);
    expect(notices()).toHaveLength(0);
  });

  test('it says why the Mac could sleep: off, held all the same, or not holding', () => {
    const to = new Date(2027, 0, 2, 7, 10).getTime();
    const from = new Date(2027, 0, 1, 23, 50).getTime();
    const said = (s: Partial<KeepAwakeState>) =>
      sleptNotice({ from, to, working: 1, state: state(s) }, {});
    expect(said({}).title).toBe(
      'The Mac slept Fri 1 Jan 23:50 to Sat 2 Jan 07:10 while 1 session was working',
    );
    expect(said({ choice: 'always', holding: true, why: 'always' }).body).toContain('closed lid');
    expect(said({ choice: 'always', why: 'battery', power: 'battery' }).body).toContain(
      'was not holding it: on battery.',
    );
  });
});
