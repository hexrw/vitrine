// The plan's limits on the scheduler's tick (src/core/start-gate.ts, src/server/plan-gate.ts, limit-carry-on.ts,
// scheduler.ts, routine-runner.ts; docs/scheduling.md) against a fake session daemon, an injected
// clock and transcripts in a temporary folder: work that starts by itself held back, told once and
// run at the reset, what the person starts never held; a session a limit stopped carried on once,
// by its switch or the setting, its Cancel, a prompt typed first, a second stop within the hour.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  createHosted,
  getHosted,
  type HostedRow,
  toHosted,
  updateHosted,
} from '../src/core/hosted.ts';
import { LIMIT_NOTE, type LimitStop } from '../src/core/limit-stop.ts';
import { limitSwitches, limitWakeId, setLimitSwitch } from '../src/core/limit-wake.ts';
import { writeLoad } from '../src/core/load-file.ts';
import {
  createRoutine,
  type NewRoutine,
  queueRunNow,
  routineEntries,
  runsOf,
} from '../src/core/routines.ts';
import { MINUTE, newWakeId, type WakePayload } from '../src/core/schedule.ts';
import { createWake, getSchedule, openWakes, wakeView } from '../src/core/schedule-store.ts';
import { hostedSessions } from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import type { CreateParams } from '../src/daemon/protocol.ts';
import { LimitCarryOn } from '../src/server/limit-carry-on.ts';
import { KEPT_KEY } from '../src/server/limits.ts';
import { sessionRefusal } from '../src/server/owner-table.ts';
import { Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';
import type { HostedSession, PlanLimitWindow } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-plan-hold-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const STATE = join(HOME, 'scheduler.json');
const FILES = join(HOME, 'transcripts');
mkdirSync(FILES, { recursive: true });
const HOUR = 60 * MINUTE;
const TICK = 15_000;
const T0 = new Date(2026, 2, 2, 12, 0).getTime();
const RESET = T0 + 3 * HOUR;

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

class FakeDaemon implements SchedulerDaemon {
  typed: { id: string; text: string }[] = [];
  created: CreateParams[] = [];
  status = new Map<string, 'busy' | 'idle' | 'waiting'>();
  async list(): Promise<HostedSession[]> {
    return db
      .select()
      .from(hostedSessions)
      .all()
      .map((r) => this.view(r));
  }
  view(r: HostedRow): HostedSession {
    return {
      ...toHosted(r),
      status: r.state === 'running' ? (this.status.get(r.id) ?? 'idle') : null,
    };
  }
  async prompt(id: string, text: string): Promise<HostedSession> {
    this.typed.push({ id, text });
    return this.view(getHosted(db, id) as HostedRow);
  }
  async stop(): Promise<unknown> {
    return {};
  }
  reads = 0;
  async read() {
    this.reads++;
    return { draft: null };
  }
  async send(): Promise<unknown> {
    return {};
  }
  async create(params: CreateParams): Promise<HostedSession> {
    this.created.push(params);
    return this.view(
      createHosted(db, { cwd: params.cwd, title: params.title, state: 'running', origin: 'new' }),
    );
  }
}

const clock = { now: T0 };
let daemon: FakeDaemon;
let scheduler: Scheduler;
let told: string[];
/** What the streams of sessions through the Agent SDK say of a stop. */
let said: Map<string, LimitStop | null>;

function start(): Scheduler {
  return new Scheduler({
    db,
    notify: () => {},
    daemon,
    now: () => clock.now,
    spend: () => 0,
    live: () => new Map() as never,
    stateFile: STATE,
    settleMs: 1,
    limitCarryOn: new LimitCarryOn({
      db,
      transcript: (sid) => join(FILES, `${sid}.jsonl`),
      stopped: (stop) => told.push(stop.key),
      said: (id) => said.get(id),
    }),
  });
}

/** Ticks a normal interval on, or, with `at`, with the clock run steadily up to a time. */
async function tick(at?: number) {
  clock.now = at === undefined ? clock.now + TICK : at - TICK;
  if (at !== undefined) {
    // The tick before it: a gap here would hold everything for one more.
    writeFileSync(STATE, JSON.stringify({ lastTickAt: at - TICK }));
    clock.now = at;
  }
  const report = await scheduler.tick();
  await scheduler.settle();
  return report;
}

let n = 0;
function hosted(title = 'Shop'): HostedRow {
  n++;
  const sid = `claude-${n}`;
  ensureSession(db, sid, { cwd: '/Users/me/Work/shop' });
  const made = createHosted(db, {
    cwd: '/Users/me/Work/shop',
    title,
    state: 'running',
    origin: 'new',
    claudeSessionId: sid,
  });
  return made;
}

/** The last reading the store keeps: the active account's 5-hour window. */
function reading(usedPercent: number, resetsAt = RESET) {
  const five: PlanLimitWindow = {
    key: 'five_hour',
    kind: 'five-hour',
    label: '5-hour',
    usedPercent,
    resetsAt,
  };
  const limits = { readAt: clock.now, windows: [five] };
  const kept = {
    limits,
    accounts: [{ key: 'ada@example.com', label: null, limits }],
    active: 'ada@example.com',
  };
  db.sqlite
    .query('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
    .run(KEPT_KEY, JSON.stringify(kept), clock.now);
}

const inbox = () =>
  db.sqlite
    .query(
      "SELECT title, body, count FROM notifications WHERE kind = 'plan-held' ORDER BY created_at",
    )
    .all() as { title: string; body: string; count: number }[];

function wake(row: HostedRow, at: number, payload: Partial<WakePayload> = {}) {
  return createWake(
    db,
    {
      id: newWakeId(),
      action: 'wake',
      hostedId: row.id,
      sessionId: row.claudeSessionId ?? '',
      at,
      note: 'look at the build',
      chain: 1,
      payload: { as: 'same', by: 'rule', sleeps: false, ...payload },
    },
    clock.now,
  );
}

const line = (entry: unknown) => `${JSON.stringify(entry)}\n`;
const typedBy = (at: number, text = 'go on') =>
  line({
    type: 'user',
    uuid: `u-${at}`,
    timestamp: new Date(at).toISOString(),
    message: { role: 'user', content: text },
  });
/** The session's transcript ends with a request the 5-hour limit refused at `at`. */
function limited(row: HostedRow, at: number, resetsAt = RESET, key = `e-${at}`) {
  const refused = line({
    type: 'assistant',
    uuid: key,
    timestamp: new Date(at).toISOString(),
    error: 'rate_limit',
    isApiErrorMessage: true,
    quotaLimits: {
      status: 'rejected',
      resetsAt: Math.round(resetsAt / 1000),
      rateLimitType: 'five_hour',
    },
    message: { role: 'assistant', model: '<synthetic>', content: [] },
  });
  const path = join(FILES, `${row.claudeSessionId}.jsonl`);
  appendFileSync(path, typedBy(at - MINUTE) + refused);
  return path;
}

beforeEach(async () => {
  db.sqlite.exec(
    'DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM clock_gaps; DELETE FROM routine_runs; DELETE FROM routines; DELETE FROM session_sends; DELETE FROM hosted_sessions; DELETE FROM notifications; DELETE FROM settings',
  );
  rmSync(STATE, { force: true });
  daemon = new FakeDaemon();
  told = [];
  said = new Map();
  clock.now = T0;
  scheduler = start();
  await tick();
});

describe('work that starts by itself', () => {
  test('a wake-up past the share: told once with its time, typed at the reset', async () => {
    const row = hosted();
    reading(88);
    const w = wake(row, T0 + MINUTE);
    await tick(T0 + MINUTE);
    await tick();
    await tick();
    expect(daemon.typed).toEqual([]);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'active', why: 'plan-share' });
    expect(wakeView(getSchedule(db, w.id) ?? w)).toMatchObject({
      why: 'plan-share',
      heldUntil: RESET,
    });
    expect(inbox()).toEqual([
      {
        title: 'Wake-up waits for your plan’s limits: Shop',
        body: expect.stringContaining(
          'waits: 12% of the 5-hour window is left, kept for you. It runs by itself at 15:00.',
        ),
        count: 1,
      },
    ]);
    await tick(RESET);
    expect(daemon.typed).toHaveLength(1);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'done' });
  });

  test('under the share, with the setting off, or with no reading, nothing waits', async () => {
    const row = hosted();
    reading(80);
    wake(row, T0 + MINUTE);
    await tick(T0 + MINUTE);
    expect(daemon.typed).toHaveLength(1);
    reading(99);
    setSettings(db, { planKeepFrom: 0 });
    wake(row, clock.now + TICK);
    await tick();
    expect(daemon.typed).toHaveLength(2);
    setSettings(db, { planKeepFrom: 85 });
    db.sqlite.query('DELETE FROM settings WHERE key = ?').run(KEPT_KEY);
    wake(row, clock.now + TICK);
    await tick();
    expect(daemon.typed).toHaveLength(3);
    expect(inbox()).toEqual([]);
  });

  test('the owner’s Wake now never waits', async () => {
    const row = hosted();
    reading(95);
    const w = wake(row, T0 + MINUTE);
    await tick(T0 + MINUTE);
    expect(await scheduler.wakeNow(w.id)).toMatchObject({ entry: { state: 'done' } });
    expect(daemon.typed).toHaveLength(1);
  });

  test('a session another one wanted: started at the reset, whatever that one does then', async () => {
    const asker = hosted('Planner');
    daemon.status.set(asker.id, 'busy');
    reading(90);
    const w = wake(asker, T0 + MINUTE, {
      as: 'start',
      start: {
        cwd: '/Users/me/Work/shop',
        title: 'Coupon form',
        prompt: 'Build the coupon form',
        resume: null,
        model: 'opus',
        backing: 'terminal',
        ticket: { key: '#12', title: 'Coupons', url: 'https://github.com/example/shop/issues/12' },
      },
    });
    const kept = () => db.sqlite.query('SELECT key, title, url FROM start_tickets').all();
    await tick(T0 + MINUTE);
    expect(daemon.created).toEqual([]);
    expect(kept()).toEqual([]);
    expect(inbox().map((i) => i.title)).toEqual([
      'Not started yet, for your plan’s limits: Coupon form',
    ]);
    await tick(RESET);
    expect(daemon.created).toEqual([
      expect.objectContaining({
        title: 'Coupon form',
        prompt: 'Build the coupon form',
        model: 'opus',
      }),
    ]);
    expect(daemon.typed).toEqual([]);
    const sent = db.sqlite.query('SELECT sender, from_hosted_id FROM session_sends').all();
    expect(sent).toEqual([{ sender: 'session', from_hosted_id: asker.id }]);
    // The ticket it was asked for waited with it, and is the started session's.
    expect(kept()).toEqual([
      { key: '#12', title: 'Coupons', url: 'https://github.com/example/shop/issues/12' },
    ]);
    expect(getSchedule(db, w.id)?.state).toBe('done');
  });
});

describe('routines', () => {
  const daily = (over: Partial<NewRoutine> = {}): NewRoutine => ({
    name: 'Daily review',
    action: 'start',
    prompt: 'Review what changed',
    // One that is there: a routine whose folder is gone starts nothing.
    cwd: HOME,
    when: { kind: 'once', at: T0 + MINUTE },
    missed: 'skip',
    createdBy: 'owner',
    createdVia: 'command',
    ...over,
  });

  test('held, told once, and run at the reset: waiting is no missed time', async () => {
    reading(88);
    const r = createRoutine(db, daily(), T0);
    await tick(T0 + MINUTE);
    await tick();
    expect(daemon.created).toEqual([]);
    expect(routineEntries(db, r.id)[0]).toMatchObject({ state: 'active', why: 'plan-share' });
    expect(inbox().map((i) => [i.title, i.count])).toEqual([
      ['Daily review waits for your plan’s limits', 1],
    ]);
    await tick(RESET);
    expect(daemon.created).toHaveLength(1);
    expect(runsOf(db, r.id, 5)).toEqual([
      expect.objectContaining({
        outcome: 'running',
        late: 0,
        why: 'waited for the plan’s limits',
      }),
    ]);
  });

  test('this machine’s load is told first, then the plan’s share, each once; neither is a missed time', async () => {
    reading(88);
    const r = createRoutine(db, daily(), T0);
    const loaded = (heldSince: number | null) =>
      writeLoad({
        level: heldSince === null ? 'fine' : 'critical',
        since: heldSince,
        reasons: [],
        load1: 31,
        load5: 20,
        cores: 4,
        strainedAt: 8,
        criticalAt: 16,
        memory: 'ok',
        swapUsedMb: 0,
        swapGrewMb: 0,
        heldSince,
        at: Date.now(),
      });
    const why = () => routineEntries(db, r.id)[0]?.why;
    try {
      loaded(Date.now() - 1000);
      await tick(T0 + MINUTE);
      await tick();
      expect(why()).toBe('load');
      loaded(null);
      await tick();
      expect(why()).toBe('plan-share');
      loaded(Date.now() - 1000);
      await tick(RESET);
      expect(why()).toBe('load');
      expect(daemon.created).toEqual([]);
      loaded(null);
      await tick();
      expect(daemon.created).toHaveLength(1);
      expect(
        db.sqlite
          .query(
            "SELECT kind, count FROM notifications WHERE kind IN ('start-held', 'plan-held') ORDER BY kind",
          )
          .all(),
      ).toEqual([
        { kind: 'plan-held', count: 1 },
        // One for each spell of the load.
        { kind: 'start-held', count: 1 },
        { kind: 'start-held', count: 1 },
      ]);
      expect(runsOf(db, r.id, 5)[0]).toMatchObject({ outcome: 'running', late: 0 });
    } finally {
      rmSync(join(HOME, 'machine-load.json'), { force: true });
    }
  });

  test('Run now does not wait, nor does one that runs a command', async () => {
    reading(99);
    const r = createRoutine(db, daily({ when: { kind: 'once', at: T0 + HOUR } }), T0);
    queueRunNow(db, r, clock.now);
    createRoutine(
      db,
      daily({ name: 'Backup', action: 'run', command: 'true', prompt: null, cwd: HOME }),
      T0,
    );
    await tick(T0 + MINUTE);
    expect(daemon.created).toHaveLength(1);
    expect(inbox()).toEqual([]);
  });
});

describe('after a plan limit', () => {
  test('off by default: nothing is made, but the readings hear of the stop once', async () => {
    const row = hosted();
    limited(row, T0 + TICK, RESET, 'e-1');
    await tick(T0 + MINUTE);
    await tick();
    expect(openWakes(db, null)).toEqual([]);
    expect(told).toEqual(['e-1']);
  });

  test('marked: one wake-up a minute after the reset, typed once as Vitrine’s', async () => {
    const row = hosted();
    setLimitSwitch(db, row.id, true);
    limited(row, T0 + TICK, RESET, 'e-1');
    await tick(T0 + MINUTE);
    scheduler = start(); // a restart makes no second
    await tick();
    const [w] = openWakes(db, null);
    expect(openWakes(db, null)).toHaveLength(1);
    expect(w).toMatchObject({
      id: limitWakeId(row.id, 'e-1'),
      nextAt: RESET + MINUTE,
      createdBy: 'vitrine',
      state: 'active',
    });
    expect(w && wakeView(w).limit).toEqual({ stoppedAt: T0 + TICK, window: 'five_hour' });
    await tick(RESET + MINUTE);
    await tick();
    expect(daemon.typed).toHaveLength(1);
    expect(daemon.typed[0]?.text).toBe(
      `[Vitrine wake-up ${w?.id} · made by Vitrine, a plan limit stopped this session at 12:00 · due 15:01] ${LIMIT_NOTE}`,
    );
  });

  test('through the Agent SDK: read from the same transcript, told once after the reset, no screen asked for', async () => {
    const row = updateHosted(db, hosted().id, { backing: 'chat' }) as HostedRow;
    setLimitSwitch(db, row.id, true);
    limited(row, T0 + TICK, RESET, 'e-sdk');
    await tick(T0 + MINUTE);
    expect(told).toEqual(['e-sdk']);
    expect(openWakes(db, null)).toMatchObject([{ targetId: row.id, nextAt: RESET + MINUTE }]);
    await tick(RESET + MINUTE);
    await tick();
    expect(daemon.typed).toHaveLength(1);
    expect(daemon.typed[0]?.text).toEndWith(LIMIT_NOTE);
    expect(daemon.reads).toBe(0);
  });

  describe('through the Agent SDK, a transcript that shows no stop', () => {
    const STOP: LimitStop = { key: 'e-1', at: T0 + TICK, window: 'five_hour', resetsAt: RESET };
    /** Its stream told of the stop; the transcript ends with the prompt. */
    async function stopped() {
      const row = updateHosted(db, hosted().id, { backing: 'chat' }) as HostedRow;
      setLimitSwitch(db, row.id, true);
      const path = join(FILES, `${row.claudeSessionId}.jsonl`);
      appendFileSync(path, typedBy(T0));
      said.set(row.id, STOP);
      await tick(T0 + MINUTE);
      return { row, path };
    }
    const waking = () => openWakes(db, null).map((w) => w.nextAt);

    test('its stream’s word counts: the readings hear of it, and it goes on after the reset', async () => {
      const { row } = await stopped();
      expect(told).toEqual(['e-1']);
      expect(openWakes(db, null)).toMatchObject([
        { id: limitWakeId(row.id, 'e-1'), nextAt: RESET + MINUTE },
      ]);
      await tick(RESET + MINUTE);
      await tick();
      expect(daemon.typed.map((t) => t.id)).toEqual([row.id]);
    });

    test('the transcript shows it later: still one wake-up', async () => {
      const { row } = await stopped();
      limited(row, T0 + TICK, RESET, 'e-1');
      await tick();
      expect(waking()).toEqual([RESET + MINUTE]);
      expect(told).toEqual(['e-1']);
    });

    test('kept while nothing is heard of it, asleep or after a restart of the server', async () => {
      const { row } = await stopped();
      said.delete(row.id);
      scheduler = start();
      await tick();
      updateHosted(db, row.id, { state: 'sleeping' });
      await tick();
      expect(waking()).toEqual([RESET + MINUTE]);
    });

    test('dropped once its stream says that it went on, or its transcript has a later turn', async () => {
      const first = await stopped();
      said.set(first.row.id, null);
      await tick();
      expect(waking()).toEqual([]);
      const { row, path } = await stopped();
      expect(waking()).toEqual([RESET + MINUTE]);
      said.delete(row.id);
      appendFileSync(path, typedBy(clock.now));
      await tick();
      expect(waking()).toEqual([]);
    });
  });

  test('a session in a terminal is known by its transcript alone', async () => {
    const row = hosted();
    setLimitSwitch(db, row.id, true);
    said.set(row.id, { key: 'e-1', at: T0 + TICK, window: 'five_hour', resetsAt: RESET });
    await tick(T0 + MINUTE);
    expect(openWakes(db, null)).toEqual([]);
  });

  test('the setting covers every session, and a session’s own switch wins over it', async () => {
    setSettings(db, { limitCarryOn: true });
    const [on, off] = [hosted('On'), hosted('Off')];
    setLimitSwitch(db, off.id, false);
    limited(on, T0 + TICK);
    limited(off, T0 + TICK);
    await tick(T0 + MINUTE);
    expect(openWakes(db, null).map((w) => w.targetId)).toEqual([on.id]);
  });

  test('the owner typed first: dropped, nothing is typed at the reset', async () => {
    const row = hosted();
    setLimitSwitch(db, row.id, true);
    const path = limited(row, T0 + TICK);
    await tick(T0 + MINUTE);
    appendFileSync(path, typedBy(T0 + 2 * MINUTE));
    await tick(T0 + 3 * MINUTE);
    expect(openWakes(db, null)).toEqual([]);
    await tick(RESET + MINUTE);
    expect(daemon.typed).toEqual([]);
  });

  test('cancelled stays cancelled; the switch off drops it, on again puts it back', async () => {
    const row = hosted();
    setLimitSwitch(db, row.id, true);
    limited(row, T0 + TICK, RESET, 'e-1');
    await tick(T0 + MINUTE);
    const id = limitWakeId(row.id, 'e-1');
    setLimitSwitch(db, row.id, false);
    await tick();
    expect(getSchedule(db, id)?.state).toBe('cancelled');
    setLimitSwitch(db, row.id, true);
    await tick();
    expect(getSchedule(db, id)).toMatchObject({ state: 'active', nextAt: RESET + MINUTE });
    scheduler.cancel(id);
    await tick();
    expect(getSchedule(db, id)?.state).toBe('cancelled');
  });

  test('stopped again within the hour: told, held, never tried by itself', async () => {
    const row = hosted();
    setLimitSwitch(db, row.id, true);
    limited(row, T0 + TICK, RESET, 'e-1');
    await tick(T0 + MINUTE);
    await tick(RESET + MINUTE);
    limited(row, RESET + 20 * MINUTE, RESET + 5 * HOUR, 'e-2');
    await tick(RESET + 21 * MINUTE);
    await tick();
    expect(getSchedule(db, limitWakeId(row.id, 'e-2'))).toMatchObject({
      state: 'held',
      why: 'limit-again',
    });
    expect(inbox()).toEqual([
      {
        title: 'Not carried on after the plan limit: Shop',
        body: expect.stringContaining('stopped it again within an hour'),
        count: 1,
      },
    ]);
    await tick(RESET + 5 * HOUR + 2 * MINUTE);
    expect(daemon.typed).toHaveLength(1);
  });

  test('a switch of a session that is gone goes with the next one set', () => {
    const [a, b] = [hosted(), hosted()];
    setLimitSwitch(db, a.id, true);
    db.sqlite.query('DELETE FROM hosted_sessions WHERE id = ?').run(a.id);
    setLimitSwitch(db, b.id, false);
    expect(limitSwitches(db)).toEqual({ [b.id]: false });
  });
});

test('whether a session carries on after a limit is the owner’s to say: a session is refused', () => {
  const path = '/api/hosted-sessions/:id/carry-on-after-limit';
  expect(sessionRefusal('POST', path)).toEqual(expect.any(String));
});
