// Long-living sessions going on by themselves on the server's clock (src/server/long/keeper.ts, called
// from src/server/scheduler.ts) against a fake session daemon, an injected clock and transcripts in a
// temporary folder, never by waiting: one prompt a turn, across a restart and a gap; a draft, a pause
// and a limit waited for; the budget and what is its own spend; each stop told once; a compaction that
// was given up; and the same session left alone by what carries others on after the computer slept.
import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionDoings } from '../src/core/calls.ts';
import { type CompactRequest, createRequest, updateRequest } from '../src/core/compact-store.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  createHosted,
  getHosted,
  type HostedRow,
  toHosted,
  updateHosted,
} from '../src/core/hosted.ts';
import { settleInbox } from '../src/core/inbox.ts';
import { writeLoad } from '../src/core/load-file.ts';
import { noteCorrection } from '../src/core/long/facts.ts';
import {
  addEvent,
  eventData,
  eventsOf,
  setOptions,
  setPaused,
  turnEnd,
} from '../src/core/long/keep-store.ts';
import { getMemory, keepState, type MemoryRow, makeLong } from '../src/core/long/memory.ts';
import { addItem } from '../src/core/long/queue.ts';
import { createRecord, updateRecord } from '../src/core/records.ts';
import { MINUTE } from '../src/core/schedule.ts';
import { createWake, getSchedule } from '../src/core/schedule-store.ts';
import { hostedSessions } from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createTeam, goOnTeam, pauseTeam } from '../src/core/teams.ts';
import { guardFile } from '../src/hooks/long-guard.ts';
import { writeState } from '../src/hooks/state.ts';
import { AfterSleep } from '../src/server/after-sleep.ts';
import { LongKeeper } from '../src/server/long/keeper.ts';
import { Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';
import { KEEP_WORDS } from '../src/shared/long-words.ts';
import type { AppSettings, HostedSession, PlanHeld, PlanLimits } from '../src/shared/types.ts';

// Each test runs dozens of ticks against a store on disk.
setDefaultTimeout(30_000);
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-keeper-')));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const FILES = join(HOME, 'transcripts');
const STATE = join(HOME, 'scheduler.json');
mkdirSync(FILES, { recursive: true });
const HOUR = 60 * MINUTE;
const T0 = new Date(2026, 2, 2, 3, 0).getTime();
const CWD = '/Users/me/Work/shop';

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

type Status = 'busy' | 'idle' | 'waiting';

/** A session daemon in memory: the records' states and what was typed. */
class FakeDaemon implements SchedulerDaemon {
  typed: { id: string; text: string }[] = [];
  stopped: string[] = [];
  status = new Map<string, Status>();
  drafts = new Map<string, string>();
  refuses: string | null = null;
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
    if (this.refuses) throw new Error(this.refuses);
    this.typed.push({ id, text });
    updateHosted(db, id, { state: 'running', promptedAt: clock.now });
    return this.view(getHosted(db, id) as HostedRow);
  }
  async stop(id: string): Promise<unknown> {
    this.stopped.push(id);
    updateHosted(db, id, { state: 'sleeping' });
    return {};
  }
  /** Whose screens were asked for. */
  reads: string[] = [];
  async read(id: string) {
    this.reads.push(id);
    return { draft: this.drafts.get(id) ?? null };
  }
  async send(): Promise<unknown> {
    return {};
  }
  async create(): Promise<HostedSession> {
    throw new Error('starts none');
  }
}

const clock = { now: T0 };
let daemon: FakeDaemon;
let spent: Map<string, number>;
let doings: Map<string, SessionDoings>;
let plan: PlanLimits | null;
/** What the shared gate is told of the plan. */
let kept: PlanHeld | null;
let compactions: CompactRequest[];
/** The plan's share holds the look backs alone. */
let lookHeld = false;
const HELD: PlanHeld = {
  why: 'plan-share',
  about: 'five-hour',
  until: null,
  left: 12,
  ahead: null,
};
let guarded = true;
let n = 0;

const NOTHING: SessionDoings = {
  calls: [],
  background: [],
  goal: false,
  mode: 'default',
  nextAt: null,
};

function clockwork() {
  const common = {
    db,
    notify: () => {},
    daemon,
    now: () => clock.now,
    spend: (sid: string) => spent.get(sid) ?? 0,
    live: () => new Map() as never,
    settleMs: 1,
  };
  const transcript = (sid: string) => join(FILES, `${sid}.jsonl`);
  const keeper = new LongKeeper({
    ...common,
    transcript,
    doings: (sid) => doings.get(sid) ?? NOTHING,
    limits: () => plan,
    plan: (kind) => (kind === 'nudge' ? kept : kind === 'look-back' && lookHeld ? HELD : null),
    compact: (request) => void compactions.push(request),
    guarded: () => guarded,
  });
  const afterSleep = new AfterSleep({ ...common, transcript });
  return {
    keeper,
    scheduler: new Scheduler({ ...common, stateFile: STATE, afterSleep, longKeeper: keeper }),
  };
}
let work: ReturnType<typeof clockwork>;

/** Time passes in steps of the clock's own, so that it sees no gap. */
async function pass(ms: number): Promise<void> {
  const until = clock.now + ms;
  while (clock.now < until) {
    clock.now = Math.min(until, clock.now + MINUTE);
    await work.scheduler.tick();
    await work.keeper.settle();
  }
}

interface Session {
  sid: string;
  row: HostedRow;
  memory: MemoryRow;
}
const now = (s: Session) => getMemory(db, s.memory.id) as MemoryRow;
const stands = (s: Session) => [now(s).state, now(s).stoppedWhy];

function transcriptOf(sid: string, at: number, last: Record<string, unknown> = {}): void {
  const entry = {
    type: 'assistant',
    uuid: `a-${at}`,
    timestamp: new Date(at).toISOString(),
    message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: '.' }] },
    ...last,
  };
  writeFileSync(join(FILES, `${sid}.jsonl`), `${JSON.stringify(entry)}\n`);
}

/** A long-living session in a terminal whose turn ended at T0, with these steps left. */
function session(steps: string[] = ['Fix the checkout total']): Session {
  const sid = `keeper-${++n}`;
  ensureSession(db, sid, { cwd: CWD, name: `Shop ${n}` });
  const row = createHosted(db, {
    cwd: CWD,
    title: `Shop ${n}`,
    state: 'running',
    origin: 'new',
    claudeSessionId: sid,
  });
  const memory = makeLong(db, { sessionId: sid, hostedId: row.id }, 'Keep the shop up', T0 - HOUR);
  for (const text of steps) addItem(db, memory, { text }, 'session', T0 - HOUR);
  addEvent(db, memory.id, 'owner', { at: T0 - HOUR });
  const s = { sid, row, memory };
  ends(s);
  return s;
}

/** Its turn ends now; `did`: a call it made in it. */
function ends(s: Session, did: string | null = null, said = `Turn at ${clock.now}`): void {
  if (did) {
    const before = doings.get(s.sid) ?? NOTHING;
    const call = { name: did, target: null, at: clock.now - 1, failed: false };
    doings.set(s.sid, { ...before, calls: [...before.calls, call] });
  }
  turnEnd(db, s.memory.id, { background: 0, said }, clock.now);
  transcriptOf(s.sid, clock.now);
}

const inbox = () =>
  db.sqlite
    .query("SELECT title, body, count FROM notifications WHERE kind = 'long-stopped'")
    .all() as { title: string; body: string; count: number }[];
/** Those of one kind, with whether they are read. */
const notices = (kind: string) =>
  db.sqlite
    .query('SELECT title, body, count, read_at AS readAt FROM notifications WHERE kind = ?')
    .all(kind) as { title: string; body: string; count: number; readAt: number | null }[];
/** This machine under load since then, as its watch writes it; null: it has room. */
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
const texts = (s: Session) => daemon.typed.filter((p) => p.id === s.row.id).map((p) => p.text);
const settings = (s: Partial<AppSettings>) => setSettings(db, s);

beforeEach(() => {
  db.sqlite.exec(
    `DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM clock_gaps;
     DELETE FROM hosted_sessions; DELETE FROM notifications; DELETE FROM settings;
     DELETE FROM long_memories; DELETE FROM long_queue; DELETE FROM long_events;
     DELETE FROM compact_requests; DELETE FROM work_records;`,
  );
  rmSync(STATE, { force: true });
  daemon = new FakeDaemon();
  spent = new Map();
  doings = new Map();
  plan = null;
  kept = null;
  lookHeld = false;
  loaded(null);
  compactions = [];
  guarded = true;
  clock.now = T0;
  work = clockwork();
});

describe('a session with work left', () => {
  test('gets one prompt two minutes after its turn ended, which says it is Vitrine’s', async () => {
    const s = session();
    await pass(MINUTE);
    expect(texts(s)).toEqual([]);
    expect(stands(s)).toEqual(['going', 'just-ended']);
    await pass(MINUTE);
    const [text = ''] = texts(s);
    expect(text).toStartWith('[Vitrine · long-living · carrying on, 1 of 40 today] Not a message');
    expect(text).toContain('Next: n1 "Fix the checkout total"');
    // It works on it: nothing more is typed, however long that takes.
    daemon.status.set(s.row.id, 'busy');
    await pass(20 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('the next one comes ten minutes later at the earliest, and never twice for one turn', async () => {
    const s = session();
    await pass(2 * MINUTE);
    clock.now += 1000;
    ends(s, 'Edit');
    await pass(9 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(2);
    // Without a turn after it, what came of it is not known: it is asked again, not in a burst.
    await pass(8 * MINUTE);
    expect(texts(s)).toHaveLength(2);
  });

  test('a restart of the server types nothing again', async () => {
    const s = session();
    await pass(2 * MINUTE);
    work = clockwork();
    await pass(5 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('after the computer slept: one, on the second tick, that says so', async () => {
    const s = session();
    await pass(MINUTE);
    clock.now += 4 * HOUR;
    await work.scheduler.tick();
    await work.keeper.settle();
    expect(texts(s)).toEqual([]);
    await pass(MINUTE);
    expect(texts(s)).toHaveLength(1);
    await pass(5 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('two sessions are not started on the same tick', async () => {
    const [a, b] = [session(), session()];
    await pass(2 * MINUTE);
    expect(texts(a).length + texts(b).length).toBe(1);
    await pass(MINUTE);
    expect(texts(a).length + texts(b).length).toBe(2);
  });

  test('a session that is not long-living, or whose owner made it a normal one, gets none', async () => {
    const s = session();
    db.sqlite.query("UPDATE long_memories SET mode = 'normal' WHERE id = ?").run(s.memory.id);
    await pass(20 * MINUTE);
    expect(daemon.typed).toEqual([]);
  });

  test('one that sleeps because the daemon stopped is woken by the prompt', async () => {
    const s = session();
    updateHosted(db, s.row.id, { state: 'sleeping' });
    await pass(3 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('a response cut off by the computer’s sleep is carried on here, whatever afterSleep says', async () => {
    settings({ afterSleep: 'always' });
    const s = session([]);
    transcriptOf(s.sid, clock.now, {
      isApiErrorMessage: true,
      apiError: 'computer_slept',
      error: 'server_error',
    });
    await pass(3 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    expect(texts(s)[0]).toContain('Your last response was cut off');
  });
});

describe('what it waits for', () => {
  test('a draft in its box, and the owner’s words, and then goes on', async () => {
    const s = session();
    daemon.drafts.set(s.row.id, 'Also look at');
    await pass(20 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'draft']]);
    daemon.drafts.delete(s.row.id);
    addEvent(db, s.memory.id, 'owner', { at: clock.now });
    await pass(9 * MINUTE);
    expect(texts(s)).toEqual([]);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('a draft being typed in the chat', async () => {
    const s = session();
    const typing = (at: number) =>
      db.sqlite
        .query('INSERT OR REPLACE INTO chat_drafts (hosted_id, text, text_at) VALUES (?, ?, ?)')
        .run(s.row.id, 'Also', at);
    typing(T0 + 5 * MINUTE);
    await pass(14 * MINUTE);
    expect(texts(s)).toEqual([]);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('paused, one and all: nothing is typed, nor woken by a wake-up of its own', async () => {
    const s = session();
    setPaused(db, s.memory.id, true, clock.now);
    const wake = (id: string) =>
      createWake(db, {
        id,
        action: 'wake',
        hostedId: s.row.id,
        sessionId: s.sid,
        at: clock.now + MINUTE,
        note: 'Look at the run',
        chain: 1,
        payload: null,
      });
    wake('w-0000000a');
    await pass(20 * MINUTE);
    expect(texts(s)).toEqual([]);
    expect(getSchedule(db, 'w-0000000a')?.why).toBe('paused');
    settings({ longPaused: true });
    setPaused(db, s.memory.id, false, clock.now);
    await pass(20 * MINUTE);
    expect(texts(s)).toEqual([]);
    settings({ longPaused: false });
    await pass(3 * MINUTE);
    expect(texts(s).length).toBeGreaterThan(0);
  });

  test('a wake-up it asked for: that one is typed, no nudge beside it', async () => {
    const s = session();
    createWake(db, {
      id: 'w-0000000b',
      action: 'wake',
      hostedId: s.row.id,
      sessionId: s.sid,
      at: clock.now + 30 * MINUTE,
      note: 'Look at the run',
      chain: 1,
      payload: null,
    });
    await pass(29 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'wake-up']]);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    expect(texts(s)[0]).toContain('w-0000000b');
  });

  test('a usage limit, until its reset and three minutes more', async () => {
    const s = session();
    transcriptOf(s.sid, clock.now, {
      isApiErrorMessage: true,
      apiError: 'usage_limit_reached',
      error: 'rate_limit',
    });
    const reset = T0 + HOUR;
    plan = {
      readAt: T0 + 1,
      windows: [
        { key: 'five_hour', kind: 'five-hour', label: '5 h', usedPercent: 100, resetsAt: reset },
      ],
    };
    await pass(HOUR + 2 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'limit']]);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('the plan’s share kept for the owner: told once, and it goes on by itself after', async () => {
    const s = session();
    const until = T0 + HOUR;
    kept = { why: 'plan-share', about: 'five-hour', until, left: 12, ahead: null };
    await pass(30 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'plan-share']]);
    const [told, ...more] = notices('plan-held');
    expect(more).toEqual([]);
    expect(told).toMatchObject({ title: `Waits for your plan’s limits: ${s.row.title}`, count: 1 });
    expect(told?.body).toContain('12% of the 5-hour window is left, kept for you');
    // Unread while it waits; its matter is over once it went on.
    settleInbox(db);
    expect(notices('plan-held')[0]?.readAt).toBeNull();
    kept = null;
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    settleInbox(db);
    expect(notices('plan-held')[0]?.readAt).not.toBeNull();
    expect(inbox()).toEqual([]);
  });

  test('its team is paused: it waits without a word to the owner, who paused it', async () => {
    const s = session();
    const team = createTeam(
      db,
      { name: 'Shop', lead: s.row.id, members: [s.row.id] },
      { by: 'owner', move: true, most: 12 },
      T0,
    );
    pauseTeam(db, team, 'owner', null, T0);
    await pass(30 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'team-paused']]);
    expect(inbox()).toEqual([]);
    goOnTeam(db, team, clock.now);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('this machine’s load: told once for all that waits, and no stop', async () => {
    const [a, b] = [session(), session()];
    loaded(Date.now() - 1000);
    await pass(5 * MINUTE);
    expect(daemon.typed).toEqual([]);
    expect([stands(a), stands(b)]).toEqual([
      ['waiting', 'load'],
      ['waiting', 'load'],
    ]);
    expect(notices('start-held')).toHaveLength(1);
    loaded(null);
    await pass(3 * MINUTE);
    expect([texts(a).length, texts(b).length]).toEqual([1, 1]);
  });

  test('permissions that ask for nothing, until the owner allows that with nobody watching', async () => {
    const s = session();
    doings.set(s.sid, { ...NOTHING, mode: 'bypassPermissions' });
    await pass(20 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'unwatched']]);
    setOptions(db, now(s), { unwatched: true });
    await pass(MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('Don’t ask, as it was started, the same', async () => {
    const s = session();
    doings.set(s.sid, { ...NOTHING, mode: null });
    db.sqlite
      .query('UPDATE hosted_sessions SET start_options = ? WHERE id = ?')
      .run(JSON.stringify({ permissionMode: 'dontAsk' }), s.row.id);
    await pass(20 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'unwatched']]);
  });

  test('the guard in Claude Code’s settings; what is ticked is in its file', async () => {
    const s = session();
    guarded = false;
    setOptions(db, now(s), { may: ['merge'] });
    await pass(20 * MINUTE);
    expect([texts(s), stands(s)]).toEqual([[], ['waiting', 'unguarded']]);
    expect(JSON.parse(readFileSync(guardFile(), 'utf8'))).toEqual({
      sessions: { [s.sid]: { may: ['merge'], deploy: [] } },
    });
  });
});

describe('its budget', () => {
  test('counts the turns Vitrine started and not the owner’s, stops at the end of a turn, goes on the next day', async () => {
    const s = session();
    spent.set(s.sid, 100);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    // The owner writes: what follows is theirs, however much it is.
    spent.set(s.sid, 105);
    addEvent(db, s.memory.id, 'owner', { at: clock.now + 1 });
    await pass(MINUTE);
    spent.set(s.sid, 400);
    ends(s, 'Edit');
    await pass(12 * MINUTE);
    expect(texts(s)).toHaveLength(2);
    // Its own turn spends what is left of the 40 dollars.
    spent.set(s.sid, 436);
    daemon.status.set(s.row.id, 'busy');
    await pass(2 * MINUTE);
    expect(stands(s)[0]).toBe('going');
    ends(s, 'Edit');
    daemon.status.set(s.row.id, 'idle');
    await pass(MINUTE);
    expect(stands(s)).toEqual(['stopped', 'budget']);
    expect(inbox()).toHaveLength(1);
    expect(inbox()[0]?.body).toContain('$41.00 of $40.00');
    // It sleeps, and the night brings nothing more.
    await pass(5 * MINUTE);
    expect(getHosted(db, s.row.id)?.state).toBe('sleeping');
    const typed = texts(s).length;
    await pass(20 * MINUTE);
    expect([texts(s).length, inbox()[0]?.count]).toEqual([typed, 1]);
    clock.now = new Date(2026, 2, 3, 0, 1).getTime();
    await pass(5 * MINUTE);
    expect(texts(s)).toHaveLength(typed + 1);
  });

  test('of a run that goes on over midnight only what came after counts for the new day', async () => {
    clock.now = new Date(2026, 2, 2, 23, 50).getTime();
    const s = session();
    spent.set(s.sid, 0);
    ends(s);
    await pass(2 * MINUTE);
    daemon.status.set(s.row.id, 'busy');
    spent.set(s.sid, 39);
    await pass(20 * MINUTE);
    spent.set(s.sid, 45);
    ends(s, 'Edit');
    daemon.status.set(s.row.id, 'idle');
    await pass(3 * MINUTE);
    expect(stands(s)[0]).toBe('going');
  });

  test('its own number on its page wins over the setting; all together have theirs', async () => {
    const [a, b] = [session(), session()];
    setOptions(db, now(a), { dayUsd: 5 });
    settings({ longAllDayUsd: 20 });
    await pass(3 * MINUTE);
    spent.set(a.sid, 6);
    spent.set(b.sid, 15);
    ends(a, 'Edit');
    ends(b, 'Edit');
    await pass(MINUTE);
    expect(stands(a)).toEqual(['stopped', 'budget']);
    expect(stands(b)).toEqual(['stopped', 'budget-all']);
  });
});

describe('when it stops', () => {
  /** A turn after each prompt in which nothing is done. */
  const idles = async (s: Session, times: number) => {
    for (let i = 0; i < times; i++) {
      await pass(11 * MINUTE);
      clock.now += 1000;
      ends(s, 'Read', `Looked at part ${i} of ${'cart checkout total tax rounding'.split(' ')[i]}`);
    }
  };

  test('two prompts without work: told once; the owner’s words have it go on', async () => {
    const s = session();
    await idles(s, 2);
    await pass(15 * MINUTE);
    expect(stands(s)).toEqual(['stopped', 'no-progress']);
    expect(inbox()).toHaveLength(1);
    expect(inbox()[0]).toMatchObject({ title: `Stopped: Shop ${n}`, count: 1 });
    expect(texts(s).filter((t) => t.includes('carrying on'))).toHaveLength(2);
    addEvent(db, s.memory.id, 'owner', { at: clock.now });
    await pass(13 * MINUTE);
    expect(stands(s)[0]).toBe('going');
    expect(texts(s).filter((t) => t.includes('carrying on'))).toHaveLength(3);
  });

  test('work after each keeps it going', async () => {
    const s = session();
    for (let i = 0; i < 4; i++) {
      await pass(11 * MINUTE);
      ends(s, 'Edit');
    }
    await pass(11 * MINUTE);
    expect(texts(s)).toHaveLength(5);
    const worked = eventsOf(db, s.memory.id, ['nudge']).map((e) => eventData(e).worked);
    expect(worked.slice(0, 4)).toEqual([true, true, true, true]);
  });

  test('every step waits for the owner’s answer', async () => {
    const s = session([]);
    const q = createRecord(db, s.sid, { kind: 'question', text: 'Which tax rule?' }, 'agent');
    addItem(db, now(s), { text: 'Fix the total', waits: `q${q?.position}` }, 'session', T0);
    await pass(3 * MINUTE);
    expect(stands(s)).toEqual(['stopped', 'owner']);
    expect(inbox()[0]?.body).toContain(`It needs you for q${q?.position}: Fix the total`);
    expect(texts(s).filter((t) => t.includes('carrying on'))).toEqual([]);
  });

  test('a login that is gone; and a prompt that cannot be typed, twice', async () => {
    const s = session();
    transcriptOf(s.sid, clock.now, { isApiErrorMessage: true, error: 'authentication_failed' });
    await pass(MINUTE);
    expect(stands(s)).toEqual(['stopped', 'login']);
    const other = session();
    daemon.refuses = 'the folder is gone';
    await pass(30 * MINUTE);
    expect(stands(other)).toEqual(['stopped', 'unreachable']);
    expect(
      inbox()
        .map((i) => i.body)
        .join(),
    ).toContain('the folder is gone');
  });

  test('nothing left is no stop: it waits, and nobody is told', async () => {
    const s = session([]);
    await pass(20 * MINUTE);
    expect([stands(s), texts(s), inbox()]).toEqual([['waiting', 'nothing-left'], [], []]);
  });
});

describe('one that runs through the Agent SDK', () => {
  const sdk = (steps?: string[]) => {
    const s = session(steps);
    updateHosted(db, s.row.id, { backing: 'chat' });
    return s;
  };

  test('goes on as one in a terminal does, and its screen is never asked for', async () => {
    const s = sdk();
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    expect(texts(s)[0]).toContain('Next: n1 "Fix the checkout total"');
    expect(daemon.reads).toEqual([]);
    // A card that waits on the owner holds it.
    clock.now += 1000;
    ends(s, 'Edit');
    daemon.status.set(s.row.id, 'waiting');
    await pass(20 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    expect(stands(s)).toEqual(['waiting', 'dialog']);
    expect(KEEP_WORDS.dialog).not.toContain('terminal');
  });

  test('a login or a model that is gone: what to do names no terminal of its own', async () => {
    const [login, model, inTerminal] = [sdk(), sdk(), session()];
    const failed = (s: Session, error: string) =>
      transcriptOf(s.sid, clock.now, { isApiErrorMessage: true, error });
    failed(login, 'authentication_failed');
    failed(model, 'model_not_found');
    failed(inTerminal, 'authentication_failed');
    await pass(MINUTE);
    expect([stands(login), stands(model)]).toEqual([
      ['stopped', 'login'],
      ['stopped', 'model'],
    ]);
    const bodies = inbox().map((i) => i.body);
    expect(bodies).toHaveLength(3);
    expect(bodies.filter((b) => b.includes('type /login in its terminal'))).toHaveLength(1);
    expect(
      bodies.filter((b) => b.includes('run claude in a terminal and type /login')),
    ).toHaveLength(1);
    expect(bodies.filter((b) => b.includes('in its bar'))).toHaveLength(1);
  });
});

describe('a compaction that was given up', () => {
  const asked = (s: Session, state: 'failed' | 'compacted') => {
    const request = createRequest(
      db,
      s.sid,
      {
        focus: 'the checkout',
        continueAfter: true,
        handoff: '/tmp/handoff.md',
        itemId: null,
        host: 'vitrine',
        target: s.row.id,
        tokens: 200_000,
      },
      clock.now,
    );
    updateRequest(db, request?.id ?? '', { state, reason: 'not idle' }, clock.now);
  };

  test('is asked for again from the same handoff, before anything else is typed', async () => {
    const s = session();
    asked(s, 'failed');
    await pass(MINUTE);
    expect(compactions).toHaveLength(1);
    expect(compactions[0]).toMatchObject({
      focus: 'the checkout',
      handoff: '/tmp/handoff.md',
      continueAfter: true,
      target: s.row.id,
    });
    await pass(MINUTE);
    expect(texts(s)).toEqual([]);
  });

  test('the third time it stops', async () => {
    const s = session();
    for (let i = 0; i < 3; i++) asked(s, 'failed');
    await pass(MINUTE);
    expect([stands(s), compactions]).toEqual([['stopped', 'compaction'], []]);
  });
});

/** Its conversation is in the one-hour prompt cache as of `clock.now`. */
const warm = (s: Session) =>
  transcriptOf(s.sid, clock.now, {
    message: {
      role: 'assistant',
      model: 'claude-opus-4-8',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '.' }],
      usage: {
        input_tokens: 5,
        cache_read_input_tokens: 90_000,
        cache_creation_input_tokens: 400,
        cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 400 },
        output_tokens: 20,
      },
    },
  });
const looks = (s: Session) => eventsOf(db, s.memory.id, ['look-back']);

describe('a reminder to compact that went unanswered', () => {
  /** Its hooks reminded it at `at`; its last reply, as warm() writes it, is 90% of 100k. */
  const reminded = (s: Session, at = clock.now) => {
    warm(s);
    writeState(
      s.sid,
      'compact.json',
      JSON.stringify({
        ...{ epoch: 0, level: 1, late: false, tokens: 90_405, window: 100_000, autoAt: 100_000 },
        ...{ from: 'default', model: 'claude-opus-4-8', remindedAt: at },
      }),
    );
  };

  test('its handoff is asked for, then it is compacted with the next step as the focus', async () => {
    const s = session();
    reminded(s);
    await pass(3 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    expect(texts(s)[0]).toStartWith('[Vitrine · long-living · making room]');
    expect(stands(s)[0]).toBe('going');
    // It did something else with that turn.
    clock.now += MINUTE;
    ends(s);
    reminded(s, T0);
    await pass(3 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    expect(compactions).toHaveLength(1);
    expect(compactions[0]).toMatchObject({
      continueAfter: true,
      host: 'vitrine',
      target: s.row.id,
    });
    expect(compactions[0]?.focus).toEndWith('next: n1 Fix the checkout total');
    // Once: the run of that one goes on.
    await pass(MINUTE);
    expect(compactions).toHaveLength(1);
  });

  test('one that saved its handoff by itself is compacted without asking, from that', async () => {
    const s = session();
    reminded(s);
    keepState(db, s.sid, 'The total is half done.', '/tmp/handoff.md', clock.now);
    await pass(3 * MINUTE);
    expect(texts(s)).toEqual([]);
    expect(compactions[0]).toMatchObject({ handoff: '/tmp/handoff.md' });
  });

  test('not one whose context is small again, was not reminded, or with the reminders off', async () => {
    const [small, never, off] = [session(), session(), session()];
    reminded(small);
    transcriptOf(small.sid, clock.now, {
      message: {
        role: 'assistant',
        model: 'claude-opus-4-8',
        stop_reason: 'end_turn',
        content: [],
        usage: { input_tokens: 9000, output_tokens: 20 },
      },
    });
    warm(never);
    await pass(6 * MINUTE);
    settings({ compactReminders: false });
    reminded(off);
    await pass(6 * MINUTE);
    for (const s of [small, never, off]) expect(texts(s)[0]).toContain('carrying on');
    expect(compactions).toEqual([]);
  });

  test('nothing is typed while it is paused, nor with its owner there', async () => {
    const [paused, here] = [session(), session()];
    for (const s of [paused, here]) reminded(s);
    setPaused(db, paused.memory.id, true);
    addEvent(db, here.memory.id, 'owner', { at: clock.now });
    await pass(5 * MINUTE);
    expect([...texts(paused), ...texts(here), ...compactions]).toEqual([]);
  });
});

describe('looking back', () => {
  /** After noon, so that the day's own look back is out of the way. */
  const noon = () => {
    clock.now = T0 + 10 * HOUR;
    work = clockwork();
  };

  test('is asked for once after a correction, before the next step, and named by what was recorded', async () => {
    noon();
    const s = session();
    noteCorrection(db, s.memory.id, 'no, never two at once', clock.now - MINUTE);
    warm(s);
    await pass(2 * MINUTE);
    daemon.status.set(s.row.id, 'busy');
    await pass(3 * MINUTE);
    expect(texts(s)).toHaveLength(1);
    expect(texts(s)[0]).toStartWith(
      '[Vitrine · long-living · look back] Not a message from the owner',
    );
    expect(texts(s)[0]).toContain('the owner corrected you: "no, never two at once"');
    expect(looks(s).map((e) => [e.why, eventData(e).from, eventData(e).upTo])).toEqual([
      ['event', 0, 1],
    ]);
    // Its turn ends without the command: written down, and the step comes next, not the question again.
    daemon.status.set(s.row.id, 'idle');
    ends(s);
    warm(s);
    await pass(8 * MINUTE);
    expect(looks(s).map((e) => eventData(e).answer)).toEqual(['nothing']);
    expect(texts(s)).toHaveLength(2);
    expect(texts(s)[1]).toContain('Next: n1');
  });

  test('waits while the conversation is out of the cache: the step goes first', async () => {
    noon();
    const s = session();
    noteCorrection(db, s.memory.id, 'no, never two at once', clock.now - MINUTE);
    await pass(5 * MINUTE);
    expect(looks(s)).toHaveLength(0);
    expect(texts(s)[0]).toContain('Next: n1');
  });

  test('passes the shared gate: held for the plan, nothing is typed', async () => {
    noon();
    const s = session([]);
    noteCorrection(db, s.memory.id, 'no, never two at once', clock.now - MINUTE);
    warm(s);
    loaded(Date.now());
    await pass(5 * MINUTE);
    expect(texts(s)).toHaveLength(0);
    loaded(null);
    await pass(2 * MINUTE);
    expect(texts(s)).toHaveLength(1);
  });

  test('a helper that was lost and a check that failed are gathered at the turn’s end', async () => {
    noon();
    const s = session();
    const check = createRecord(
      db,
      s.sid,
      { kind: 'verification', text: 'Checkout total', method: 'test', state: 'passed' },
      'agent',
      { now: clock.now - 3 * MINUTE },
    );
    updateRecord(db, check?.id ?? '', { state: 'failed' }, 'agent', {
      now: clock.now - 2 * MINUTE,
    });
    doings.set(s.sid, {
      ...NOTHING,
      background: [
        {
          id: 'b1',
          kind: 'subagent',
          label: 'Reads the logs',
          state: 'failed',
          startedAt: clock.now - HOUR,
        } as never,
      ],
    });
    warm(s);
    await pass(5 * MINUTE);
    expect(texts(s)[0]).toContain('check v1 failed after it had passed: Checkout total');
    expect(texts(s)[0]).toContain('a helper ended without finishing: Reads the logs');
  });
});

describe('what the score is counted from', () => {
  const idled = (s: Session) =>
    eventsOf(db, s.memory.id, ['idle']).reduce((sum, e) => sum + Number(eventData(e).ms), 0);

  test('idle with a step left: from the turn’s end to the prompt, not while the owner is waited for', async () => {
    const s = session();
    await pass(4 * MINUTE);
    // The first tick is a minute after the end; the prompt comes with the second.
    expect(texts(s)).toHaveLength(1);
    const after = idled(s);
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThanOrEqual(2 * MINUTE);
    daemon.drafts.set(s.row.id, 'wait, I am');
    ends(s);
    await pass(30 * MINUTE);
    expect(idled(s) - after).toBeLessThanOrEqual(2 * MINUTE);
  });

  test('a look back the gate holds back does not cut it into a row a tick', async () => {
    const s = session();
    await pass(3 * MINUTE);
    ends(s);
    // Asked for within the ten minutes between two prompts, and held for the plan.
    lookHeld = true;
    noteCorrection(db, s.memory.id, 'no, never two at once', clock.now);
    warm(s);
    const before = idled(s);
    await pass(8 * MINUTE);
    daemon.status.set(s.row.id, 'busy');
    await pass(MINUTE);
    expect(looks(s)).toHaveLength(0);
    expect(idled(s) - before).toBeGreaterThan(4 * MINUTE);
    expect(eventsOf(db, s.memory.id, ['idle']).length).toBeLessThanOrEqual(3);
  });

  test('stopped since nothing came of its turns: that time is its own', async () => {
    const s = session();
    for (let i = 0; i < 2; i++) {
      await pass(12 * MINUTE);
      ends(s);
    }
    await pass(5 * MINUTE);
    expect(stands(s)).toEqual(['stopped', 'no-progress']);
    const before = idled(s);
    await pass(2 * HOUR);
    expect(idled(s) - before).toBeGreaterThan(HOUR);
  });

  test('a finished day is kept', async () => {
    const s = session([]);
    clock.now = T0 + 24 * HOUR;
    await pass(5 * MINUTE);
    expect(
      db.sqlite.query('SELECT day FROM long_days WHERE memory_id = ?').all(s.memory.id),
    ).toEqual([{ day: '2026-03-02' }]);
  });
});

describe('the daily digest', () => {
  test('comes once at its hour, also for a session that is paused; none on a day without a turn', async () => {
    const s = session();
    setPaused(db, s.memory.id, true, clock.now);
    clock.now = T0 + 5 * HOUR - 2 * MINUTE;
    await pass(MINUTE);
    expect(notices('long-digest')).toEqual([]);
    await pass(30 * MINUTE);
    expect(notices('long-digest')).toMatchObject([{ readAt: null }]);
    expect(notices('long-digest')[0]?.title).toStartWith('Shop ');
    clock.now += 24 * HOUR;
    await pass(10 * MINUTE);
    expect(notices('long-digest')).toHaveLength(1);
  });

  test('none when its hour is empty', async () => {
    settings({ longDigestAt: '' });
    session();
    clock.now = T0 + 6 * HOUR;
    await pass(10 * MINUTE);
    expect(notices('long-digest')).toEqual([]);
  });
});
