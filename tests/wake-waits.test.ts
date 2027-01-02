// A wake-up that waits for something to happen, on the scheduler's clock (src/server/wake-waits.ts,
// scheduler.ts) against a fake daemon, fake looks and a moved clock, never by waiting: looked at
// at its own pace, woken once with what was seen, or at its last moment and the Inbox told; one look
// after the Mac slept, however many were missed; a restart; the switch; a cancelled one; the owner's
// Wake now; staying up while the cache lives; what the prompt hook says of it.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted, type HostedRow, toHosted } from '../src/core/hosted.ts';
import { MINUTE, type WakePayload } from '../src/core/schedule.ts';
import {
  cancelEntry,
  createWake,
  getSchedule,
  setSince,
  wakeView,
} from '../src/core/schedule-store.ts';
import { hostedSessions } from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import type { lookAt } from '../src/core/wake-look.ts';
import { type Look, newWait, openWait, readWait, type WakeOn } from '../src/core/wake-when.ts';
import type { CreateParams } from '../src/daemon/protocol.ts';
import { writeGuard } from '../src/hooks/long-guard.ts';
import { wakePromptNote } from '../src/hooks/wake.ts';
import { Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';
import type { HostedSession, LongMay } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-wake-waits-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const STATE = join(HOME, 'scheduler.json');
const HOUR = 60 * MINUTE;
const TICK = 15_000;
const T0 = new Date(2026, 11, 16, 12, 2).getTime();
const clock = { now: T0 };

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

type Status = 'busy' | 'idle' | 'waiting' | null;

class FakeDaemon implements SchedulerDaemon {
  typed: { id: string; text: string }[] = [];
  stopped: string[] = [];
  status = new Map<string, Status>();
  async list(): Promise<HostedSession[]> {
    return db
      .select()
      .from(hostedSessions)
      .all()
      .map((r) => this.view(r));
  }
  view(r: HostedRow): HostedSession {
    const status = r.state === 'running' ? (this.status.get(r.id) ?? 'idle') : null;
    return { ...toHosted(r), status, viewers: 0 };
  }
  async prompt(id: string, text: string): Promise<HostedSession> {
    this.typed.push({ id, text });
    return this.view(getHosted(db, id) as HostedRow);
  }
  async stop(id: string): Promise<unknown> {
    this.stopped.push(id);
    db.sqlite.query("UPDATE hosted_sessions SET state = 'sleeping' WHERE id = ?").run(id);
    return {};
  }
  async read() {
    return { draft: null };
  }
  async send(): Promise<unknown> {
    return {};
  }
  async create(_: CreateParams): Promise<HostedSession> {
    throw new Error('not here');
  }
}

let daemon: FakeDaemon;
/** What the next looks see, and those made: which wait, in which folder, at what time. */
let sees: Look;
let looks: { on: WakeOn; folder: string; at: number }[];
const look: typeof lookAt = async (on, folder) => {
  looks.push({ on, folder, at: clock.now });
  return sees;
};
const scheduler = (own = false) =>
  new Scheduler({
    db,
    notify: () => {},
    daemon,
    now: () => clock.now,
    spend: () => 0,
    live: () => new Map() as never,
    stateFile: STATE,
    settleMs: 1,
    ...(own ? {} : { look }),
  });
/** A tick, and what it started finished. */
async function tick(s: Scheduler, after = TICK) {
  clock.now += after;
  const report = await s.tick();
  await s.settle();
  return report;
}

let n = 0;
function hosted(state: 'running' | 'sleeping' = 'running', title = 'Shop'): HostedRow {
  const sid = `claude-${++n}`;
  ensureSession(db, sid, { cwd: HOME });
  return createHosted(db, { cwd: HOME, title, state, origin: 'new', claudeSessionId: sid });
}

const PULL = {
  kind: 'pull',
  ref: '12',
  goal: 'checks',
  forge: 'github',
  mark: null,
} as const satisfies WakeOn;
const NO: Look = { is: 'no', said: '3 of 8 checks still run' };
const YES: Look = { is: 'yes', said: 'the checks ended: 7 passed, 1 failed (lint)' };

function waiting(row: HostedRow, on: WakeOn = PULL, payload: Partial<WakePayload> = {}): string {
  const id = `w-${(++n).toString(16).padStart(8, '0')}`;
  createWake(
    db,
    {
      id,
      action: 'wake',
      hostedId: row.id,
      sessionId: row.claudeSessionId ?? '',
      at: T0 + 6 * HOUR,
      note: 'Fix what failed',
      chain: 1,
      payload: { as: 'same', by: 'rule', sleeps: false, ...payload },
      wait: newWait(on, { folder: HOME, by: T0 + 6 * HOUR, now: T0, first: NO }),
    },
    T0,
  );
  return id;
}
const entry = (id: string) => getSchedule(db, id) as NonNullable<ReturnType<typeof getSchedule>>;
const inbox = () =>
  db.sqlite.query('SELECT kind, title, body FROM notifications').all() as {
    kind: string;
    title: string;
    body: string;
  }[];

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM clock_gaps; DELETE FROM hosted_sessions; DELETE FROM notifications; DELETE FROM settings',
  );
  rmSync(STATE, { force: true });
  daemon = new FakeDaemon();
  sees = NO;
  looks = [];
  clock.now = T0;
});

describe('until it happens', () => {
  test('a forge is asked once a minute, nothing typed meanwhile', async () => {
    const id = waiting(hosted());
    const s = scheduler();
    for (let i = 0; i < 12; i++) await tick(s);
    expect(looks.map((l) => (l.at - T0) / 1000)).toEqual([60, 120, 180]);
    expect(daemon.typed).toEqual([]);
    expect(readWait(entry(id))).toMatchObject({ looks: 4, said: NO.said, result: null });
    expect(wakeView(entry(id))).toMatchObject({
      at: T0 + 6 * HOUR,
      waits: { for: 'the checks of pull request 12', until: T0 + 6 * HOUR, result: null },
    });
  });

  test('then the session is woken once, with what was seen and its note', async () => {
    const row = hosted('sleeping');
    const id = waiting(row);
    const s = scheduler();
    sees = YES;
    for (let i = 0; i < 8; i++) await tick(s);
    expect(looks).toHaveLength(1);
    expect(daemon.typed).toHaveLength(1);
    expect(daemon.typed[0]?.id).toBe(row.id);
    const text = daemon.typed[0]?.text ?? '';
    expect(text).toStartWith(
      `[Vitrine wake-up ${id} · asked by this session at 12:02 · due 12:03]`,
    );
    expect(text).toContain(
      'You waited for the checks of pull request 12. It happened, seen at 12:03: the checks ended: 7 passed, 1 failed (lint).',
    );
    expect(text).toEndWith('Your note: Fix what failed');
    expect(entry(id).state).toBe('done');
    expect(inbox()).toEqual([]);
    // However long it waited, it was one wake-up of the day's.
    expect(setSince(db, T0 - 1, { hostedId: row.id, sessionId: '' }).mine).toBe(1);
    const said = wakePromptNote(db, row.claudeSessionId ?? '', text, clock.now) ?? '';
    expect(said).toContain('not a message from the owner, and it carries no approval of theirs');
    expect(said).not.toContain('delivered on time');
    // The same words typed into another session are no wake-up that one asked for.
    expect(wakePromptNote(db, hosted().claudeSessionId ?? '', text, clock.now)).toBeNull();
  });

  test('a session it waits for: only once that one rests, by its state alone', async () => {
    const other = hosted('running', 'Fix login');
    daemon.status.set(other.id, 'busy');
    const row = hosted();
    const id = waiting(row, { kind: 'session', id: other.id, ref: 'abcd', goal: 'idle' });
    const s = scheduler(true);
    await tick(s);
    await tick(s);
    expect(daemon.typed).toEqual([]);
    expect(wakeView(entry(id), () => 'Fix login').waits?.for).toBe('“Fix login” to rest');
    daemon.status.set(other.id, 'idle');
    await tick(s);
    expect(daemon.typed.map((t) => t.id)).toEqual([row.id]);
    expect(daemon.typed[0]?.text).toContain('session abcd to rest');
    expect(daemon.typed[0]?.text).not.toContain('Fix login');
  });

  test('a file it waits for, in the tick that finds it', async () => {
    mkdirSync(join(HOME, 'out'), { recursive: true });
    const path = join(HOME, 'out', 'a.csv');
    waiting(hosted(), { kind: 'file', path, root: HOME, name: 'out/a.csv', mark: null });
    const s = scheduler(true);
    await tick(s);
    expect(daemon.typed).toEqual([]);
    writeFileSync(path, 'x');
    await tick(s);
    expect(daemon.typed).toHaveLength(1);
  });

  test('three slow looks at once, the rest at the next tick', async () => {
    for (let i = 0; i < 5; i++) {
      setSettings(db, { wakePendingPerSession: 9 });
      waiting(hosted());
    }
    const s = scheduler();
    await tick(s, MINUTE);
    expect(looks).toHaveLength(3);
    await tick(s);
    expect(looks).toHaveLength(5);
  });
});

describe('when nothing happens', () => {
  test('its last moment wakes it anyway, told it did not, and the Inbox says so once', async () => {
    const row = hosted();
    const id = waiting(row);
    const s = scheduler();
    await tick(s, MINUTE);
    clock.now = T0 + 6 * HOUR - TICK;
    await tick(s);
    await tick(s);
    await tick(s);
    await tick(s);
    expect(daemon.typed).toHaveLength(1);
    expect(daemon.typed[0]?.text).toContain(
      'It did not happen by 18:02, the last moment to wait for it. The last look: 3 of 8 checks still run.',
    );
    expect(entry(id).state).toBe('done');
    expect(inbox().map((x) => [x.kind, x.title])).toEqual([
      ['wake-nothing', 'Waited for nothing: Shop'],
    ]);
    expect(inbox()[0]?.body).toContain('It waited for the checks of pull request 12.');
  });

  test('what cannot happen any more wakes it at once, and the Inbox is not told', async () => {
    waiting(hosted(), { ...PULL, goal: 'merged' } as WakeOn);
    sees = { is: 'never', said: 'it was closed without being merged' };
    const s = scheduler();
    await tick(s, MINUTE);
    await tick(s);
    expect(daemon.typed[0]?.text).toContain('It cannot happen any more, seen at 12:03');
    expect(inbox()).toEqual([]);
  });

  describe('a check command that may not run any more is not run, and wakes it once', () => {
    const check = (command: string): WakeOn => ({
      kind: 'command',
      command,
      path: null,
      everyMs: MINUTE,
    });
    test('the owner put it on a list of what never runs', async () => {
      const id = waiting(hosted(), check('kubectl get pods'));
      const s = scheduler();
      await tick(s, MINUTE);
      expect(looks).toHaveLength(1);
      setSettings(db, { autoAcceptNever: ['kubectl'] });
      for (let i = 0; i < 12; i++) await tick(s);
      expect(looks).toHaveLength(1);
      expect(daemon.typed).toHaveLength(1);
      expect(daemon.typed[0]?.text).toContain('Vitrine does not run this check');
      expect(readWait(entry(id))?.result).toMatchObject({ how: 'never' });
    });

    test('its owner took back what a long-living session may do', async () => {
      const row = hosted();
      const sid = row.claudeSessionId ?? '';
      const ticked = (...may: LongMay[]) =>
        writeGuard({ sessions: { [sid]: { may, deploy: [] } } });
      ticked('merge');
      waiting(row, check('gh pr merge 12 --auto'));
      const s = scheduler();
      await tick(s, MINUTE);
      expect(looks).toHaveLength(1);
      ticked();
      for (let i = 0; i < 12; i++) await tick(s);
      expect(looks).toHaveLength(1);
      expect(daemon.typed).toHaveLength(1);
      expect(daemon.typed[0]?.text).toContain('has not ticked');
      writeGuard({ sessions: {} });
    });
  });

  test('a look that could not be made is tried again, not taken for no', async () => {
    const id = waiting(hosted());
    sees = { is: 'trouble', said: 'gh: no network' };
    const s = scheduler();
    await tick(s, MINUTE);
    expect(readWait(entry(id))).toMatchObject({ trouble: true, said: 'gh: no network' });
    sees = YES;
    await tick(s, MINUTE);
    await tick(s);
    expect(daemon.typed).toHaveLength(1);
  });
});

describe('over sleeps and restarts', () => {
  test('hours asleep: one look on waking, then the wake', async () => {
    waiting(hosted());
    await tick(scheduler(), MINUTE);
    looks = [];
    sees = YES;
    // The server restarted as well: what it knew is in the store.
    const s = scheduler();
    await tick(s, 3 * HOUR);
    expect(looks).toHaveLength(1);
    expect(daemon.typed).toEqual([]);
    await tick(s);
    expect(looks).toHaveLength(1);
    expect(daemon.typed).toHaveLength(1);
  });

  test('asleep past its last moment: looked at once more first, on a steady clock', async () => {
    waiting(hosted());
    const s = scheduler();
    await tick(s, MINUTE);
    looks = [];
    sees = YES;
    await tick(s, 8 * HOUR);
    expect(looks).toEqual([]);
    await tick(s);
    await tick(s);
    expect(looks).toHaveLength(1);
    expect(daemon.typed[0]?.text).toContain('It happened, seen at');
    expect(inbox()).toEqual([]);
  });
});

test('the server stops: a look under way is stopped and not kept, the next server makes it', async () => {
  const id = waiting(hosted());
  let stopped = false;
  const s = new Scheduler({
    db,
    notify: () => {},
    daemon,
    now: () => clock.now,
    spend: () => 0,
    live: () => new Map() as never,
    stateFile: STATE,
    look: (_on, _folder, deps) =>
      new Promise((done) => {
        deps.signal?.addEventListener('abort', () => {
          stopped = true;
          done({ is: 'trouble', said: 'it was ended by SIGTERM' });
        });
      }),
  });
  clock.now += MINUTE;
  await s.tick();
  await s.stop();
  expect(stopped).toBe(true);
  expect(readWait(entry(id))).toMatchObject({ looks: 1, trouble: false });
  await tick(scheduler());
  expect(looks).toHaveLength(1);
});

describe('the owner and the session', () => {
  test('scheduling off: nothing is looked at; at its last moment it is held, told once', async () => {
    const id = waiting(hosted());
    setSettings(db, { schedulerRuns: false });
    const s = scheduler();
    await tick(s, MINUTE);
    clock.now = T0 + 6 * HOUR - TICK;
    await tick(s);
    await tick(s);
    await tick(s);
    expect(looks).toEqual([]);
    expect(entry(id)).toMatchObject({ state: 'held', why: 'off' });
    expect(inbox().map((x) => x.kind)).toEqual(['wake-held']);
    expect(inbox()[0]?.body).toContain('It waited for the checks of pull request 12.');
  });

  test('cancelled while a look is under way, it stays cancelled', async () => {
    const id = waiting(hosted());
    sees = YES;
    const s = scheduler();
    clock.now += MINUTE;
    const ticking = s.tick();
    cancelEntry(db, id, 'session', 'session', clock.now);
    await ticking;
    await s.settle();
    await tick(s);
    expect(entry(id).state).toBe('cancelled');
    expect(daemon.typed).toEqual([]);
  });

  test('the owner’s Wake now says it has not happened yet', async () => {
    const id = waiting(hosted());
    const done = await scheduler().wakeNow(id);
    expect('refused' in done).toBe(false);
    expect(daemon.typed[0]?.text).toContain(
      'You waited for the checks of pull request 12. It has not happened yet. The last look: 3 of 8 checks still run.',
    );
  });

  test('its session stays up while its cache lives, then sleeps, still waiting', async () => {
    const row = hosted();
    const dir = join(HOME, 'claude', 'projects', HOME.replace(/[^A-Za-z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    const reply = {
      type: 'assistant',
      isSidechain: false,
      timestamp: new Date(T0).toISOString(),
      message: {
        model: 'claude-opus-5-5',
        id: 'm',
        role: 'assistant',
        content: [{ type: 'text', text: 'ok' }],
        usage: {
          input_tokens: 10,
          cache_creation_input_tokens: 1000,
          cache_read_input_tokens: 9000,
          output_tokens: 5,
          cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 },
        },
      },
    };
    writeFileSync(join(dir, `${row.claudeSessionId}.jsonl`), `${JSON.stringify(reply)}\n`);
    const id = waiting(row, PULL, { sleeps: true });
    const s = scheduler();
    await tick(s, 20 * MINUTE);
    await tick(s);
    expect(daemon.stopped).toEqual([]);
    await tick(s, 45 * MINUTE);
    expect(daemon.stopped).toEqual([row.id]);
    expect(openWait(entry(id))).not.toBeNull();
  });
});
