// The scheduler's clock (src/server/scheduler.ts) against a fake session daemon and an injected
// clock, never by waiting: a due wake-up typed into an idle or sleeping session, marked as its own;
// a working, waiting or drafting session waited for or queued; gone, archived, elsewhere; the switch,
// the caps (at once, per 10 minutes, the day's and the wake-up's spend), a gap after the Mac slept
// or the server was down, many due at once, a restart keeping its entries, the owner's touch ending a
// run and the chain, sleeping a session for its wake-up, fresh, the owner's Wake now and Cancel.
// The same for a session through the Agent SDK, on its fake daemon: never a call for a screen.
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { archive } from '../src/core/lifecycle.ts';
import { writeLoad } from '../src/core/load-file.ts';
import { MINUTE, type WakePayload } from '../src/core/schedule.ts';
import {
  addRun,
  chainFor,
  createWake,
  getSchedule,
  openRuns,
  type ScheduleRow,
  wakePayload,
} from '../src/core/schedule-store.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createTeam, goOnTeam, pauseTeam } from '../src/core/teams.ts';
import type { CreateParams } from '../src/daemon/protocol.ts';
import { daemonCalls, Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';
import { RESTART_FIRST } from '../src/shared/start-options.ts';
import type { HostedSession, SdkState } from '../src/shared/types.ts';
import { FAKE_WAITS, heldRequest, SdkDaemonFake } from './sdk-daemon-fake.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-scheduler-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const STATE = join(HOME, 'scheduler.json');
const HOUR = 60 * MINUTE;
const T0 = new Date(2026, 11, 16, 12, 2).getTime();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

type Status = 'busy' | 'idle' | 'waiting' | null;

/** A session daemon in memory: the records' states, what was typed, stopped and started. */
class FakeDaemon implements SchedulerDaemon {
  typed: { id: string; text: string }[] = [];
  stopped: string[] = [];
  created: CreateParams[] = [];
  status = new Map<string, Status>();
  drafts = new Map<string, string>();
  viewers = new Map<string, number>();
  failing = false;

  async list(): Promise<HostedSession[]> {
    return db
      .select()
      .from((await import('../src/core/schema.ts')).hostedSessions)
      .all()
      .map((r) => this.view(r));
  }
  view(r: HostedRow): HostedSession {
    return {
      ...toHosted(r),
      status: r.state === 'running' ? (this.status.get(r.id) ?? 'idle') : null,
      viewers: this.viewers.get(r.id) ?? 0,
    };
  }
  async prompt(id: string, text: string): Promise<HostedSession> {
    if (this.failing) throw new Error('the session is not running (wake it first)');
    this.typed.push({ id, text });
    if (this.unsent) this.drafts.set(id, text);
    db.sqlite
      .query("UPDATE hosted_sessions SET state = 'running', prompted_at = ? WHERE id = ?")
      .run(clock.now, id);
    return this.view(getHosted(db, id) as HostedRow);
  }
  async stop(id: string): Promise<unknown> {
    this.stopped.push(id);
    db.sqlite.query("UPDATE hosted_sessions SET state = 'sleeping' WHERE id = ?").run(id);
    return {};
  }
  async read(id: string) {
    return { draft: this.drafts.get(id) ?? null };
  }
  /** What a resumed Claude Code sometimes does: the prompt's Enter taken as typed text. */
  unsent = false;
  sent: { id: string; data: string }[] = [];
  async send(id: string, data: string): Promise<unknown> {
    this.sent.push({ id, data });
    if (data === '\r') this.drafts.delete(id);
    return { sent: data.length };
  }
  /** What hello says it does beyond protocol 1; null: no hello (unknown). */
  features: string[] | null = null;
  async hello() {
    return this.features === null ? null : { features: this.features };
  }
  async create(params: CreateParams): Promise<HostedSession> {
    this.created.push(params);
    const row = createHosted(db, {
      cwd: params.cwd,
      title: params.title ?? null,
      state: 'running',
      origin: 'new',
    });
    return this.view(row);
  }
}

const clock = { now: T0 };
let daemon: FakeDaemon;
let spend: Map<string, number>;
let live: Map<
  string,
  {
    sessionId: string;
    pid: number;
    name: null;
    cwd: string;
    status: string;
    waitingFor: null;
    startedAt: number;
    updatedAt: number;
    statusAt: number;
  }
>;
let notified = 0;

let indexed: string[] = [];
const scheduler = (on: SchedulerDaemon = daemon) =>
  new Scheduler({
    index: (sid) => {
      indexed.push(sid);
    },
    db,
    notify: () => {
      notified++;
    },
    daemon: on,
    now: () => clock.now,
    spend: (sid) => spend.get(sid) ?? 0,
    live: () => live as never,
    stateFile: STATE,
    settleMs: 1,
  });

/** A tick, and the notes it started typing finished. */
async function tick(s: Scheduler) {
  const report = await s.tick();
  await s.settle();
  return report;
}

let n = 0;
function hosted(state: 'running' | 'sleeping' = 'running', title = 'Shop'): HostedRow {
  n++;
  const sid = `claude-${n}`;
  ensureSession(db, sid, { cwd: '/Users/me/Work/shop' });
  return createHosted(db, {
    cwd: '/Users/me/Work/shop',
    title,
    state,
    origin: 'new',
    claudeSessionId: sid,
  });
}

function wake(
  row: HostedRow,
  at: number,
  over: Partial<WakePayload> = {},
  note = 'Check the deploy',
): ScheduleRow {
  return createWake(
    db,
    {
      id: `w-${(++n).toString(16).padStart(8, '0')}`,
      action: 'wake',
      hostedId: row.id,
      sessionId: row.claudeSessionId ?? '',
      at,
      note,
      chain: 1,
      payload: { as: 'same', by: 'rule', sleeps: false, model: 'claude-opus-5-5', ...over },
    },
    T0,
  );
}

const inbox = (kind: string) =>
  db.sqlite
    .query('SELECT title, body FROM notifications WHERE kind = ? ORDER BY created_at')
    .all(kind) as { title: string; body: string }[];

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM clock_gaps; DELETE FROM hosted_sessions; DELETE FROM notifications; DELETE FROM settings; DELETE FROM compact_requests',
  );
  rmSync(STATE, { force: true });
  daemon = new FakeDaemon();
  spend = new Map();
  live = new Map();
  clock.now = T0;
  notified = 0;
  indexed = [];
});

describe('a due wake-up', () => {
  test('an idle session gets its note, marked as its own; the run records what it read and its spend so far', async () => {
    const row = hosted();
    spend.set(row.claudeSessionId ?? '', 2.5);
    const w = wake(row, T0 + 2 * HOUR);
    const s = scheduler();
    expect((await tick(s)).fired).toEqual([]);
    clock.now = T0 + 2 * HOUR + 5000;
    await tick(s); // the clock moved two hours in one step: a gap, nothing delivered
    clock.now += 15_000;
    const report = await tick(s);
    expect(report.fired).toEqual([w.id]);
    expect(daemon.typed).toEqual([
      {
        id: row.id,
        text: `[Vitrine wake-up ${w.id} · asked by this session at 12:02 · due 14:02] Check the deploy`,
      },
    ]);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'done', nextAt: null });
    const [run] = openRuns(db);
    expect(run).toMatchObject({
      scheduleId: w.id,
      outcome: 'fired',
      chain: 1,
      hostedId: row.id,
      sessionId: row.claudeSessionId,
      spendBase: 2.5,
      cache: 'unknown',
    });
    expect(run?.startedAt).toBe(clock.now);
    expect(notified).toBeGreaterThan(0);
  });

  test('what it reads again comes from the transcript when the board has not read it; the indexer is asked to', async () => {
    const row = hosted('sleeping');
    const dir = join(HOME, 'claude', 'projects', 'unread');
    (await import('node:fs')).mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${row.claudeSessionId}.jsonl`),
      `${JSON.stringify({ type: 'assistant', isSidechain: false, message: { model: 'claude-opus-5-5', id: 'm', role: 'assistant', content: [], usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 99_990, output_tokens: 1 } }, timestamp: new Date(T0).toISOString() })}\n`,
    );
    wake(row, T0 + 1000);
    clock.now = T0 + 15_000;
    const s = scheduler();
    await tick(s);
    expect(openRuns(db)[0]).toMatchObject({ tokens: 100_000, cache: 'gone' });
    expect(indexed).toContain(row.claudeSessionId ?? '');
  });

  test('a sleeping session is woken by the prompt', async () => {
    const row = hosted('sleeping');
    const w = wake(row, T0 + 10_000);
    clock.now = T0 + 20_000;
    const report = await tick(scheduler());
    expect(report.fired).toEqual([w.id]);
    expect(getHosted(db, row.id)?.state).toBe('running');
    expect(daemon.sent).toEqual([]);
  });

  test('the note left unsent in the box after a resume: Enter pressed once more', async () => {
    const row = hosted('sleeping');
    wake(row, T0 + 10_000);
    daemon.unsent = true;
    clock.now = T0 + 20_000;
    await tick(scheduler());
    expect(daemon.sent).toEqual([{ id: row.id, data: '\r' }]);
  });

  test('working: waited for 30 minutes, then queued for the next prompt; typed once it is idle', async () => {
    const row = hosted();
    daemon.status.set(row.id, 'busy');
    const w = wake(row, T0 + 10_000);
    const s = scheduler();
    clock.now = T0 + 15_000;
    await tick(s);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'active', why: 'working' });
    clock.now = T0 + 31 * MINUTE;
    await tick(s); // a gap: the clock jumped
    clock.now += 15_000;
    expect((await tick(s)).queued).toEqual([w.id]);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'queued', why: 'working' });
    daemon.status.set(row.id, 'idle');
    clock.now += 15_000;
    expect((await tick(s)).fired).toEqual([w.id]);
    expect(daemon.typed).toHaveLength(1);
  });

  test('waiting on the owner: queued at once, never typed over their question; a draft is waited for', async () => {
    const asking = hosted();
    daemon.status.set(asking.id, 'waiting');
    const a = wake(asking, T0 + 1000);
    const drafting = hosted();
    daemon.drafts.set(drafting.id, 'half a sentence');
    const d = wake(drafting, T0 + 1000);
    clock.now = T0 + 15_000;
    await tick(scheduler());
    expect(getSchedule(db, a.id)).toMatchObject({ state: 'queued', why: 'waits-on-you' });
    expect(getSchedule(db, d.id)).toMatchObject({ state: 'active', why: 'draft' });
    expect(daemon.typed).toEqual([]);
  });

  test('gone, archived, elsewhere', async () => {
    const gone = hosted();
    const g = wake(gone, T0 + HOUR);
    db.sqlite.query('DELETE FROM hosted_sessions WHERE id = ?').run(gone.id);
    const archived = hosted();
    const a = wake(archived, T0 + HOUR);
    archive(db, [archived.id], 'owner', T0);
    const elsewhere = hosted('sleeping', 'Elsewhere');
    const e = wake(elsewhere, T0 + 1000);
    live.set(elsewhere.claudeSessionId ?? '', {
      sessionId: elsewhere.claudeSessionId ?? '',
      pid: process.pid,
      name: null,
      cwd: elsewhere.cwd,
      status: 'idle',
      waitingFor: null,
      startedAt: T0,
      updatedAt: T0,
      statusAt: T0,
    });
    // Archiving cancelled its wake-up at once; a removed record's goes at the next tick, due or not.
    expect(getSchedule(db, a.id)).toMatchObject({
      state: 'cancelled',
      why: 'archived',
      cancelledBy: 'vitrine',
    });
    clock.now = T0 + 15_000;
    await tick(scheduler());
    expect(getSchedule(db, g.id)).toMatchObject({ state: 'cancelled', why: 'gone' });
    expect(getSchedule(db, e.id)).toMatchObject({ state: 'held', why: 'elsewhere' });
    expect(inbox('wake-held')).toEqual([
      expect.objectContaining({
        title: 'Wake-up held: Elsewhere',
        body: expect.stringContaining('Its note: Check the deploy'),
      }),
    ]);
  });
});

describe('the switch and the caps', () => {
  test('scheduling off: a due wake-up is held, its note in the Inbox; Wake now still works for the owner', async () => {
    setSettings(db, { schedulerRuns: false });
    const row = hosted();
    const w = wake(row, T0 + 1000);
    clock.now = T0 + 15_000;
    const s = scheduler();
    expect((await tick(s)).held).toEqual([w.id]);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'held', why: 'off' });
    expect(inbox('wake-held')[0]?.body).toContain('Scheduling is turned off');
    const done = await s.wakeNow(w.id);
    expect('session' in done).toBe(true);
    expect(daemon.typed).toHaveLength(1);
    expect(openRuns(db)[0]).toMatchObject({ why: 'owner' });
  });

  test('many due at once: oldest first, six per ten minutes, the rest wait their turn', async () => {
    const due = Array.from({ length: 8 }, (_, i) => wake(hosted('sleeping'), T0 + 1000 + i * 1000));
    clock.now = T0 + 15_000;
    const report = await tick(scheduler());
    expect(report.fired).toEqual(due.slice(0, 6).map((w) => w.id));
    expect(due.slice(6).map((w) => getSchedule(db, w.id)?.why)).toEqual(['starts', 'starts']);
  });

  test('three woken sessions working: the next waits', async () => {
    for (let i = 0; i < 3; i++) {
      const busy = hosted();
      daemon.status.set(busy.id, 'busy');
      const done = wake(busy, T0 - HOUR);
      db.sqlite.query("UPDATE schedules SET state = 'done' WHERE id = ?").run(done.id);
      addRun(db, {
        scheduleId: done.id,
        dueAt: T0 - HOUR,
        outcome: 'fired',
        hostedId: busy.id,
        startedAt: T0 - 2 * HOUR,
      });
    }
    const w = wake(hosted(), T0 + 1000);
    clock.now = T0 + 15_000;
    await tick(scheduler());
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'active', why: 'at-once' });
  });

  test('this machine under load: it waits, is told once, and is delivered when that is over', async () => {
    const load = {
      level: 'critical' as const,
      since: 1,
      reasons: ['cpu' as const],
      load1: 31,
      load5: 20,
      cores: 4,
      strainedAt: 8,
      criticalAt: 16,
      memory: 'ok' as const,
      swapUsedMb: 0,
      swapGrewMb: 0,
      heldSince: Date.now() - 1000,
      at: Date.now(),
    };
    const w = wake(hosted('sleeping'), T0 + 1000);
    const s = scheduler();
    try {
      writeLoad(load);
      clock.now = T0 + 15_000;
      expect((await tick(s)).fired).toEqual([]);
      clock.now = T0 + 30_000;
      await tick(s);
      expect(getSchedule(db, w.id)).toMatchObject({ state: 'active', why: 'load' });
      expect(inbox('start-held')).toHaveLength(1);
      writeLoad({ ...load, level: 'fine', heldSince: null });
      clock.now = T0 + 45_000;
      expect((await tick(s)).fired).toEqual([w.id]);
    } finally {
      rmSync(join(HOME, 'machine-load.json'), { force: true });
    }
  });

  test('its team is paused: it waits, nobody is told, and it is delivered once the team goes on', async () => {
    const [ours, theirs] = [hosted(), hosted()];
    const team = createTeam(
      db,
      { name: 'Checkout', lead: ours.id, members: [ours.id] },
      { by: 'owner', move: true, most: 12 },
      T0,
    );
    pauseTeam(db, team, 'owner', null, T0);
    const [w, other] = [wake(ours, T0 + 1000), wake(theirs, T0 + 1000)];
    const s = scheduler();
    clock.now = T0 + 15_000;
    expect((await tick(s)).fired).toEqual([other.id]);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'active', why: 'team-paused' });
    expect(db.sqlite.query('SELECT 1 FROM notifications').all()).toEqual([]);
    goOnTeam(db, team, clock.now);
    clock.now = T0 + 30_000;
    expect((await tick(s)).fired).toEqual([w.id]);
  });

  test('the day’s spend reached: held', async () => {
    const before = hosted();
    const done = wake(before, T0 - HOUR);
    db.sqlite.query("UPDATE schedules SET state = 'done' WHERE id = ?").run(done.id);
    addRun(db, {
      scheduleId: done.id,
      dueAt: T0 - HOUR,
      outcome: 'fired',
      hostedId: before.id,
      sessionId: before.claudeSessionId,
      startedAt: T0 - HOUR,
      spendBase: 10,
      endedAt: T0 - 30 * MINUTE,
      spendEnd: 36,
    });
    const w = wake(hosted(), T0 + 1000);
    clock.now = T0 + 15_000;
    await tick(scheduler());
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'held', why: 'day-spend' });
  });

  test('re-reading the context cold would cost more than a wake-up may: held', async () => {
    const row = hosted('sleeping');
    const dir = join(HOME, 'claude', 'projects', 'shop');
    (await import('node:fs')).mkdirSync(dir, { recursive: true });
    const tokens = 1_400_000;
    writeFileSync(
      join(dir, `${row.claudeSessionId}.jsonl`),
      `${JSON.stringify({ type: 'assistant', isSidechain: false, message: { model: 'claude-opus-5-5', id: 'm', role: 'assistant', content: [], usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: tokens - 10, output_tokens: 1 } }, timestamp: new Date(T0).toISOString() })}\n`,
    );
    db.sqlite
      .query('INSERT INTO transcripts (path, session_id, byte_offset) VALUES (?, ?, 0)')
      .run(join(dir, `${row.claudeSessionId}.jsonl`), row.claudeSessionId);
    const w = wake(row, T0 + 1000);
    clock.now = T0 + 15_000;
    await tick(scheduler());
    // 1.4M tokens on Opus 5.5 at a five-minute cache write: $7, over $5.
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'held', why: 'wake-spend' });
  });

  test('a woken session’s spend: noted at 80%, at the limit the Inbox hears and it sleeps once idle', async () => {
    const row = hosted();
    const sid = row.claudeSessionId ?? '';
    const w = wake(row, T0 + 1000);
    spend.set(sid, 10);
    clock.now = T0 + 15_000;
    const s = scheduler();
    await tick(s);
    expect(openRuns(db)[0]).toMatchObject({ spendBase: 10, warnedAt: null });
    daemon.status.set(row.id, 'busy');
    spend.set(sid, 14.1);
    clock.now += 15_000;
    await tick(s);
    expect(openRuns(db)[0]?.warnedAt).toBe(clock.now);
    spend.set(sid, 15.2);
    clock.now += 15_000;
    await tick(s);
    expect(openRuns(db)[0]?.limitedAt).toBe(clock.now);
    expect(inbox('wake-limit')[0]?.title).toBe('Wake-up limit reached: Shop');
    expect(daemon.stopped).toEqual([]);
    daemon.status.set(row.id, 'idle');
    clock.now += 15_000;
    await tick(s);
    expect(daemon.stopped).toEqual([row.id]);
    expect(getHosted(db, row.id)).toMatchObject({ state: 'sleeping', sleptWhy: 'wake-up' });
    expect(openRuns(db)).toEqual([]);
    expect(getSchedule(db, w.id)?.state).toBe('done');
  });
});

describe('the clock', () => {
  test('down for three hours: the gap is recorded, the first tick waits, the next delivers late, saying why', async () => {
    const row = hosted('sleeping');
    const w = wake(row, T0 + HOUR);
    writeFileSync(STATE, JSON.stringify({ lastTickAt: T0 + 30 * MINUTE }));
    clock.now = T0 + 4 * HOUR;
    const s = scheduler();
    const first = await tick(s);
    expect(first).toMatchObject({ gap: true, fired: [] });
    expect(db.sqlite.query('SELECT from_at, to_at, why FROM clock_gaps').all()).toEqual([
      { from_at: T0 + 30 * MINUTE, to_at: T0 + 4 * HOUR, why: 'down' },
    ]);
    clock.now += 15_000;
    expect((await tick(s)).fired).toEqual([w.id]);
    expect(openRuns(db)[0]).toMatchObject({ outcome: 'late', why: 'down' });
  });

  test('the Mac asleep while the server ran: asleep; a week past is held, not run', async () => {
    const row = hosted('sleeping');
    const w = wake(row, T0 + HOUR);
    const s = scheduler();
    await tick(s);
    clock.now = T0 + 8 * 24 * HOUR;
    await tick(s);
    expect(db.sqlite.query('SELECT why FROM clock_gaps').all()).toEqual([{ why: 'asleep' }]);
    clock.now += 15_000;
    await tick(s);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'held', why: 'missed' });
  });

  test('a restart keeps the entries: a new scheduler on the same store delivers them', async () => {
    const row = hosted();
    const w = wake(row, T0 + 30 * 1000);
    await tick(scheduler());
    clock.now = T0 + 45_000;
    expect((await tick(scheduler())).fired).toEqual([w.id]);
  });
});

describe('sleeping for a wake-up, the owner’s touch, fresh, notify', () => {
  test('past the cache’s life the session sleeps once the turn ends; not while the owner watches or its compaction runs', async () => {
    const row = hosted();
    const w = wake(row, T0 + 3 * HOUR, { sleeps: true });
    const watched = hosted();
    daemon.viewers.set(watched.id, 1);
    wake(watched, T0 + 3 * HOUR, { sleeps: true });
    const compacting = hosted();
    db.sqlite
      .query(
        "INSERT INTO compact_requests (id, session_id, created_at, focus, continue_after, host, target, state, updated_at) VALUES ('c1', ?, ?, 'f', 0, 'vitrine', ?, 'compacting', ?)",
      )
      .run(compacting.claudeSessionId, T0, compacting.id, T0);
    wake(compacting, T0 + 3 * HOUR, { sleeps: true, compactRequest: 'c1' });
    const s = scheduler();
    clock.now = T0 + 15_000;
    expect((await tick(s)).slept).toEqual([row.id]);
    expect(getHosted(db, row.id)).toMatchObject({ state: 'sleeping', sleptWhy: 'wake-up' });
    expect(wakePayload(getSchedule(db, w.id) as ScheduleRow).slept).toBe(clock.now);
    // The compaction ends: then it sleeps too.
    db.sqlite.query("UPDATE compact_requests SET state = 'compacted'").run();
    clock.now += 15_000;
    expect((await tick(s)).slept).toEqual([compacting.id]);
  });

  test('the owner’s prompt after a wake-up ends its run and starts the chain over', async () => {
    const row = hosted();
    wake(row, T0 + 1000);
    clock.now = T0 + 15_000;
    const s = scheduler();
    await tick(s);
    expect(chainFor(db, row.id)).toBe(2);
    db.sqlite
      .query('UPDATE hosted_sessions SET last_attached_at = ? WHERE id = ?')
      .run(clock.now + 5000, row.id);
    clock.now += 15_000;
    await tick(s);
    expect(openRuns(db)).toEqual([]);
    expect(db.sqlite.query('SELECT why FROM schedule_runs').get()).toEqual({ why: 'owner' });
    expect(chainFor(db, row.id)).toBe(1);
  });

  test('fresh: a new session in the same folder, given the note, the handoff and the card', async () => {
    const row = hosted('sleeping');
    const w = wake(row, T0 + 1000, {
      as: 'fresh',
      sleeps: true,
      handoff: '/Users/me/Work/shop/.claude/handoffs/h.md',
    });
    clock.now = T0 + 15_000;
    await tick(scheduler());
    expect(daemon.typed).toEqual([]);
    expect(daemon.created).toHaveLength(1);
    expect(daemon.created[0]).toMatchObject({ cwd: row.cwd, title: 'Shop (woken fresh)' });
    const prompt = daemon.created[0]?.prompt ?? '';
    expect(prompt).toStartWith(
      `[Vitrine wake-up ${w.id} · asked by the session this one continues at 12:02`,
    );
    expect(prompt).toContain(
      'Its handoff: /Users/me/Work/shop/.claude/handoffs/h.md: read it first.',
    );
    expect(prompt).toContain(`Its card: vitrine card --session ${row.claudeSessionId}`);
    expect(db.sqlite.query('SELECT outcome FROM schedule_runs').get()).toEqual({
      outcome: 'fresh',
    });
  });

  test('fresh with a start option as the default, through a daemon without them: held in the restart words, nothing started', async () => {
    setSettings(db, { startPermissionMode: 'plan' });
    daemon.features = ['wake-queue', 'model'];
    const row = hosted('sleeping');
    wake(row, T0 + 1000, { as: 'fresh', sleeps: true });
    clock.now = T0 + 15_000;
    await tick(scheduler());
    expect(daemon.created).toEqual([]);
    expect(db.sqlite.query('SELECT outcome, why FROM schedule_runs').get()).toEqual({
      outcome: 'failed',
      why: RESTART_FIRST,
    });
    // A daemon that applies them is asked.
    daemon.features = ['start-options'];
    const again = hosted('sleeping');
    wake(again, clock.now + 1000, { as: 'fresh', sleeps: true });
    clock.now += 15_000;
    await tick(scheduler());
    expect(daemon.created).toHaveLength(1);
  });

  test('notify: a session Vitrine does not run gets its note to the owner’s Inbox; the action is stored with the entry', async () => {
    ensureSession(db, 'plain-1', { cwd: '/Users/me/Work/shop' });
    const w = createWake(db, {
      id: 'w-0000cccc',
      action: 'notify',
      hostedId: null,
      sessionId: 'plain-1',
      at: T0 + 1000,
      note: 'Pass this on',
      chain: 1,
      payload: null,
    });
    expect(getSchedule(db, w.id)).toMatchObject({ action: 'notify', targetKind: 'owner' });
    clock.now = T0 + 15_000;
    await tick(scheduler());
    expect(getSchedule(db, w.id)?.state).toBe('done');
    expect(inbox('wake-owner')[0]?.body).toContain('Its note: Pass this on');
  });

  test('the daemon refuses: held as failed, the Inbox told; the owner’s Wake now refuses a working session, Cancel takes it back', async () => {
    const row = hosted();
    const w = wake(row, T0 + 1000);
    daemon.failing = true;
    clock.now = T0 + 15_000;
    const s = scheduler();
    await tick(s);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'held', why: 'failed' });
    expect(inbox('wake-held')[0]?.body).toContain('The session daemon could not type the note.');
    daemon.failing = false;
    daemon.status.set(row.id, 'busy');
    expect(await s.wakeNow(w.id)).toEqual({ refused: 'it is working: wake it once it is idle' });
    expect(s.cancel(w.id)).toMatchObject({
      state: 'cancelled',
      why: 'owner',
      cancelledBy: 'owner',
    });
    expect(await s.wakeNow(w.id)).toEqual({ refused: 'no such wake-up pending' });
  });
});

describe('a session through the Agent SDK, on its fake daemon', () => {
  let sdk: SdkDaemonFake;
  let made = 0;
  beforeEach(() => {
    sdk = new SdkDaemonFake(join(HOME, `sdk-${++made}.sock`));
  });
  afterEach(() => {
    sdk.stop();
    expect(sdk.screenCalls()).toEqual([]);
  });
  const onSdk = () => scheduler(daemonCalls(sdk.socket));

  function sdkHosted(
    state: 'running' | 'sleeping' = 'running',
    now: Partial<SdkState> = {},
  ): HostedRow {
    const row = updateHosted(db, hosted(state).id, { backing: 'chat' }) as HostedRow;
    sdk.add(row, now);
    return row;
  }

  test('idle: its note as one message, marked, its run recorded', async () => {
    const row = sdkHosted();
    const w = wake(row, T0 + 1000);
    clock.now = T0 + 15_000;
    const s = onSdk();
    expect((await tick(s)).fired).toEqual([w.id]);
    clock.now += 15_000;
    await tick(s);
    expect(sdk.prompts(row.id)).toHaveLength(1);
    expect(sdk.prompts(row.id)[0]).toStartWith(`[Vitrine wake-up ${w.id} · asked by this session`);
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'done' });
    expect(openRuns(db)).toHaveLength(1);
  });

  test('asleep: woken by the prompt itself', async () => {
    const row = sdkHosted('sleeping');
    const w = wake(row, T0 + 1000);
    clock.now = T0 + 15_000;
    expect((await tick(onSdk())).fired).toEqual([w.id]);
    expect(sdk.prompts(row.id)).toHaveLength(1);
    expect(sdk.sessions.get(row.id)?.session.state).toBe('running');
  });

  test('a turn runs: waited for; a request held: queued at once, never prompted, no notice', async () => {
    const working = sdkHosted('running', { turn: true });
    const asking = sdkHosted('running', { turn: true });
    sdk.hold(asking.id, heldRequest({ requestId: 'req-1' }));
    const a = wake(working, T0 + 1000);
    const b = wake(asking, T0 + 1000);
    clock.now = T0 + 15_000;
    const s = onSdk();
    await tick(s);
    expect(getSchedule(db, a.id)).toMatchObject({ state: 'active', why: 'working' });
    expect(getSchedule(db, b.id)).toMatchObject({ state: 'queued', why: 'waits-on-you' });
    expect(await s.wakeNow(b.id)).toEqual({ refused: 'it waits on you: answer it first' });
    expect(sdk.calls('prompt')).toEqual([]);
    expect(inbox('wake-held')).toEqual([]);
    // Answered, and both turns over.
    sdk.settle(asking.id, 'req-1', 'answered');
    sdk.say(asking.id, { turn: false });
    sdk.say(working.id, { turn: false });
    clock.now += 15_000;
    expect(new Set((await tick(s)).fired)).toEqual(new Set([a.id, b.id]));
    expect(sdk.calls('prompt')).toHaveLength(2);
  });

  test('a request that comes as it is prompted: held in the daemon’s words, the Inbox told', async () => {
    const row = sdkHosted();
    const w = wake(row, T0 + 1000);
    sdk.refuses.set('prompt', FAKE_WAITS);
    clock.now = T0 + 15_000;
    await tick(onSdk());
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'held', why: 'failed' });
    expect(inbox('wake-held')).toHaveLength(1);
    expect(inbox('wake-held')[0]?.body).toContain('Claude is waiting on a question');
  });

  test('past the cache’s life: put to sleep once its turn ends, not before', async () => {
    const row = sdkHosted('running', { turn: true });
    wake(row, T0 + 3 * HOUR, { sleeps: true });
    const s = onSdk();
    clock.now = T0 + 15_000;
    expect((await tick(s)).slept).toEqual([]);
    sdk.say(row.id, { turn: false });
    clock.now += 15_000;
    expect((await tick(s)).slept).toEqual([row.id]);
    expect(sdk.calls('stop')).toHaveLength(1);
  });

  test('fresh: in the kind the setting names, a terminal when the Agent SDK is off', async () => {
    setSettings(db, { sdkSessions: true, startBacking: 'chat' });
    const row = sdkHosted('sleeping');
    wake(row, T0 + 1000, { as: 'fresh' });
    clock.now = T0 + 15_000;
    const s = onSdk();
    await tick(s);
    expect(sdk.calls('create')[0]?.params).toMatchObject({ cwd: row.cwd, backing: 'chat' });
    setSettings(db, { sdkSessions: false });
    wake(row, clock.now + 1000, { as: 'fresh' });
    clock.now += 15_000;
    await tick(s);
    expect(sdk.calls('create')).toHaveLength(2);
    expect(sdk.calls('create')[1]?.params).not.toHaveProperty('backing');
    expect(sdk.calls('prompt')).toEqual([]);
  });
});

describe('the routes, on the terminals bridge with its checks', () => {
  test('Cancel and Wake now: the terminal token required; refusals in words', async () => {
    const { TerminalBridge } = await import('../src/server/terminals.ts');
    const { terminalToken } = await import('../src/daemon/paths.ts');
    const s = scheduler();
    const bridge = new TerminalBridge({
      db,
      host: '127.0.0.1',
      scheduler: s,
      vaultFindSession: async () => null,
    });
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      websocket: bridge.websocket,
      fetch: (req, srv) => bridge.fetch(req, srv),
    });
    const token = terminalToken();
    const post = (path: string, withToken = true) =>
      fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions/wake-ups/${path}`, {
        method: 'POST',
        headers: withToken ? { 'X-Vitrine-Token': token } : {},
      });
    try {
      const row = hosted();
      const w = wake(row, T0 + HOUR);
      expect((await post(`${w.id}/cancel`, false)).status).toBe(403);
      daemon.status.set(row.id, 'busy');
      const busy = await post(`${w.id}/now`);
      expect(busy.status).toBe(409);
      expect(await busy.json()).toEqual({ error: 'it is working: wake it once it is idle' });
      daemon.status.set(row.id, 'idle');
      const now = await post(`${w.id}/now`);
      expect(now.status).toBe(200);
      const body = (await now.json()) as { wakeUp: unknown; session: HostedSession };
      expect(body.wakeUp).toBeNull();
      expect(body.session.id).toBe(row.id);
      expect(daemon.typed[0]?.text).toContain(w.id);
      const other = wake(row, T0 + 2 * HOUR);
      expect((await post(`${other.id}/cancel`)).status).toBe(200);
      expect(getSchedule(db, other.id)?.state).toBe('cancelled');
      expect((await post(`${other.id}/cancel`)).status).toBe(404);
    } finally {
      server.stop(true);
      bridge.close();
    }
  });
});
