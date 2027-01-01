// Carrying on after the Mac slept on the scheduler's tick (src/server/after-sleep.ts, called from
// src/server/scheduler.ts) against a fake session daemon, an injected clock and transcripts in a
// temporary folder, never by waiting: typed once per error entry across ticks and across a new
// scheduler on the same store; nothing on the tick that saw a gap; a draft waited for; a session
// Vitrine does not run or that sleeps left alone; each setting; the caps; the fourth in a day
// held; a plan limit; a held one's Carry on (and its route) typing once; the Inbox notice folding.
// The same for a session through the Agent SDK, on its fake daemon: never a call for a screen.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { carryOnId, createCarryOn } from '../src/core/after-sleep-store.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  createHosted,
  getHosted,
  type HostedRow,
  toHosted,
  updateHosted,
} from '../src/core/hosted.ts';
import { MINUTE } from '../src/core/schedule.ts';
import { addGap, addRun, getSchedule } from '../src/core/schedule-store.ts';
import { hostedSessions } from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createTeam, goOnTeam, pauseTeam } from '../src/core/teams.ts';
import type { CreateParams } from '../src/daemon/protocol.ts';
import { AfterSleep } from '../src/server/after-sleep.ts';
import { afterSleepRoutes } from '../src/server/after-sleep-routes.ts';
import { daemonCalls, Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';
import type { AppSettings, HostedSession } from '../src/shared/types.ts';
import { heldRequest, SdkDaemonFake } from './sdk-daemon-fake.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-after-sleep-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const STATE = join(HOME, 'scheduler.json');
const FILES = join(HOME, 'transcripts');
mkdirSync(FILES, { recursive: true });
const HOUR = 60 * MINUTE;
const T0 = new Date(2026, 2, 2, 9, 10).getTime();
const iso = (ms: number) => new Date(ms).toISOString();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

type Status = 'busy' | 'idle' | 'waiting' | null;

/** A session daemon in memory: the records' states, what was typed, how often it was listed. */
class FakeDaemon implements SchedulerDaemon {
  typed: { id: string; text: string }[] = [];
  status = new Map<string, Status>();
  drafts = new Map<string, string>();
  lists = 0;
  async list(): Promise<HostedSession[]> {
    this.lists++;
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
    db.sqlite
      .query("UPDATE hosted_sessions SET state = 'running', prompted_at = ? WHERE id = ?")
      .run(clock.now, id);
    return this.view(getHosted(db, id) as HostedRow);
  }
  async stop(id: string): Promise<unknown> {
    db.sqlite.query("UPDATE hosted_sessions SET state = 'sleeping' WHERE id = ?").run(id);
    return {};
  }
  async read(id: string) {
    return { draft: this.drafts.get(id) ?? null };
  }
  async send(): Promise<unknown> {
    return {};
  }
  async create(params: CreateParams): Promise<HostedSession> {
    return this.view(createHosted(db, { cwd: params.cwd, state: 'running', origin: 'new' }));
  }
}

const clock = { now: T0 };
let daemon: FakeDaemon;
let paths: Map<string, string>;
let limitHit = false;

function pair(on: SchedulerDaemon = daemon) {
  const after = new AfterSleep({
    db,
    notify: () => {},
    daemon: on,
    now: () => clock.now,
    spend: () => 1.25,
    live: () => new Map() as never,
    transcript: (sid) => paths.get(sid) ?? null,
    settleMs: 1,
    limitHit: () => limitHit,
  });
  const scheduler = new Scheduler({
    db,
    notify: () => {},
    daemon: on,
    now: () => clock.now,
    spend: () => 1.25,
    live: () => new Map() as never,
    stateFile: STATE,
    settleMs: 1,
    afterSleep: after,
  });
  return { after, scheduler };
}

/** A tick, and the prompts it started typing finished. */
async function tick(p: { after: AfterSleep; scheduler: Scheduler }) {
  const report = await p.scheduler.tick();
  await p.after.settle();
  return report;
}

let n = 0;
function hosted(state: 'running' | 'sleeping' = 'running'): HostedRow {
  n++;
  const sid = `claude-${n}`;
  ensureSession(db, sid, { cwd: '/Users/me/Work/shop' });
  return createHosted(db, {
    cwd: '/Users/me/Work/shop',
    title: `Shop ${n}`,
    state,
    origin: 'new',
    claudeSessionId: sid,
  });
}

/** A reply of the main conversation that read 400k from a one-hour cache, sent at `at`. */
const reply = (at: number) => ({
  type: 'assistant',
  uuid: `a-${at}`,
  isSidechain: false,
  timestamp: iso(at),
  message: {
    id: `msg_${at}`,
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text: 'Deploying' }],
    usage: {
      input_tokens: 10,
      cache_creation_input_tokens: 2000,
      cache_read_input_tokens: 400_000,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 2000 },
      output_tokens: 50,
    },
  },
});
const slept = (at: number, uuid: string, apiError = 'computer_slept') => ({
  type: 'assistant',
  uuid,
  isApiErrorMessage: true,
  apiError,
  streamCutCause: 'stream_suspended',
  error: 'server_error',
  isSidechain: false,
  timestamp: iso(at),
  message: {
    role: 'assistant',
    model: '<synthetic>',
    stop_reason: 'stop_sequence',
    content: [
      {
        type: 'text',
        text: 'API Error: Your computer went to sleep mid-response. The response above may be incomplete.',
      },
    ],
  },
});
const lines = (...entries: unknown[]) => `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`;

/** The session's transcript: its last reply at `replyAt`, then the error entry at `at`. */
function stopped(row: HostedRow, at: number, replyAt = at - MINUTE, uuid = `e-${row.id}`) {
  const path = join(FILES, `${row.claudeSessionId}.jsonl`);
  paths.set(row.claudeSessionId ?? '', path);
  writeFileSync(
    path,
    lines(
      {
        type: 'user',
        uuid: 'u-1',
        isSidechain: false,
        timestamp: iso(replyAt - 5000),
        message: { role: 'user', content: 'deploy' },
      },
      reply(replyAt),
      slept(at, uuid),
      { type: 'last-prompt', lastPrompt: 'deploy' },
    ),
  );
  return path;
}

const settings = (s: Partial<AppSettings>) => setSettings(db, s);
const inbox = () =>
  db.sqlite
    .query("SELECT title, body, count, read_at FROM notifications WHERE kind = 'after-sleep'")
    .all() as { title: string; body: string; count: number; read_at: number | null }[];
const runs = () =>
  db.sqlite
    .query(
      "SELECT r.* FROM schedule_runs r JOIN schedules s ON s.id = r.schedule_id WHERE s.kind = 'after-sleep' ORDER BY r.fired_at",
    )
    .all() as Record<string, unknown>[];
const MARKER = /^\[Vitrine · the Mac slept mid-response at \d{2}:\d{2} · carrying on\] Carry on/;

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM clock_gaps; DELETE FROM hosted_sessions; DELETE FROM notifications; DELETE FROM settings',
  );
  rmSync(STATE, { force: true });
  daemon = new FakeDaemon();
  paths = new Map();
  limitHit = false;
  clock.now = T0;
});

describe('carried on once', () => {
  test('one prompt per error entry, across two ticks and across a new scheduler on the same store', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE);
    const p = pair();
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
    expect(daemon.typed[0]?.id).toBe(row.id);
    expect(daemon.typed[0]?.text).toMatch(MARKER);
    const id = carryOnId(row.id, `e-${row.id}`);
    expect(getSchedule(db, id)).toMatchObject({ kind: 'after-sleep', state: 'done' });
    expect(runs()).toEqual([
      expect.objectContaining({
        outcome: 'fired',
        hosted_id: row.id,
        session_id: row.claudeSessionId,
        tokens: 402_010,
        cache: 'warm',
        spend_base: 1.25,
        why: null,
      }),
    ]);
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
    // The server restarted: the stored entry keeps it from being typed again.
    clock.now += 15_000;
    await tick(pair());
    expect(daemon.typed).toHaveLength(1);
  });

  test('the tick that saw a gap types nothing; the next one, a normal interval on, does', async () => {
    const row = hosted();
    const p = pair();
    await tick(p);
    clock.now = T0 + 6 * HOUR;
    stopped(row, clock.now - 30_000, clock.now - 2 * MINUTE);
    const report = await tick(p);
    expect(report.gap).toBe(true);
    expect(daemon.typed).toHaveLength(0);
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
  });

  test('a draft in its box: not typed, tried again at the next tick', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE);
    daemon.drafts.set(row.id, 'half a thought');
    const p = pair();
    await tick(p);
    expect(daemon.typed).toHaveLength(0);
    expect(getSchedule(db, carryOnId(row.id, `e-${row.id}`))).toBeNull();
    daemon.drafts.delete(row.id);
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
  });

  test('its team is paused: carried on once the team goes on', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE);
    const team = createTeam(
      db,
      { name: 'Shop', lead: row.id, members: [row.id] },
      { by: 'owner', move: true, most: 12 },
      T0,
    );
    pauseTeam(db, team, 'owner', null, T0);
    const p = pair();
    await tick(p);
    expect(daemon.typed).toHaveLength(0);
    goOnTeam(db, team, T0);
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
  });

  test('working or waiting on the owner: waited for', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE);
    const p = pair();
    daemon.status.set(row.id, 'waiting');
    await tick(p);
    daemon.status.set(row.id, 'busy');
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(0);
    daemon.status.set(row.id, 'idle');
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
  });

  test('through the Agent SDK: once, when no turn runs and no request is held; no screen asked for', async () => {
    const sdk = new SdkDaemonFake(join(HOME, 'sdk.sock'));
    try {
      const row = updateHosted(db, hosted().id, { backing: 'chat' }) as HostedRow;
      sdk.add(row, { turn: true });
      sdk.hold(row.id, heldRequest({ requestId: 'req-1' }));
      // Another error than the known one, during a recorded sleep.
      addGap(db, { from: T0 - HOUR, to: T0 - 2 * MINUTE, why: 'asleep' });
      const path = stopped(row, T0 - MINUTE);
      writeFileSync(
        path,
        lines(reply(T0 - 2 * MINUTE), {
          ...slept(T0 - MINUTE, 'e-sdk', 'stream_error'),
          message: { role: 'assistant', content: [{ type: 'text', text: 'API Error: aborted' }] },
        }),
      );
      const p = pair(daemonCalls(sdk.socket));
      await tick(p);
      sdk.settle(row.id, 'req-1', 'answered');
      clock.now += 15_000;
      await tick(p);
      expect(sdk.calls('prompt')).toEqual([]);
      sdk.say(row.id, { turn: false });
      for (let i = 0; i < 2; i++) {
        clock.now += 15_000;
        await tick(p);
      }
      expect(sdk.prompts(row.id)).toHaveLength(1);
      expect(sdk.prompts(row.id)[0]).toMatch(MARKER);
      expect(sdk.screenCalls()).toEqual([]);
    } finally {
      sdk.stop();
    }
  });

  test('a session Vitrine does not run, or one asleep: nothing, and the daemon is not asked', async () => {
    ensureSession(db, 'claude-outside', { cwd: '/Users/me/Work/shop' });
    paths.set('claude-outside', join(FILES, 'claude-outside.jsonl'));
    writeFileSync(
      join(FILES, 'claude-outside.jsonl'),
      lines(reply(T0 - 2 * MINUTE), slept(T0 - MINUTE, 'e-out')),
    );
    stopped(hosted('sleeping'), T0 - MINUTE);
    await tick(pair());
    expect(daemon.typed).toHaveLength(0);
    expect(daemon.lists).toBe(0);
    expect(runs()).toHaveLength(0);
  });

  test('the owner typed after the error, or another API error: nothing', async () => {
    const typed = hosted();
    const path = stopped(typed, T0 - MINUTE);
    appendFileSync(
      path,
      lines({
        type: 'user',
        uuid: 'u-9',
        isSidechain: false,
        timestamp: iso(T0),
        message: { role: 'user', content: 'go on' },
      }),
    );
    const limit = hosted();
    paths.set(limit.claudeSessionId ?? '', join(FILES, 'limit.jsonl'));
    writeFileSync(
      join(FILES, 'limit.jsonl'),
      lines(reply(T0 - 2 * MINUTE), slept(T0 - MINUTE, 'e-lim', 'usage_limit_reached')),
    );
    await tick(pair());
    expect(daemon.typed).toHaveLength(0);
  });
});

describe('the setting', () => {
  test('off: nothing at all, no row, no notice', async () => {
    settings({ afterSleep: 'off' });
    stopped(hosted(), T0 - MINUTE, T0 - 3 * HOUR);
    await tick(pair());
    expect(daemon.typed).toHaveLength(0);
    expect(db.sqlite.query('SELECT count(*) AS n FROM schedules').get()).toEqual({ n: 0 });
    expect(inbox()).toHaveLength(0);
  });

  test('cache, the cache expired: held with its words and one notice, nothing typed', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE, T0 - 2 * HOUR);
    await tick(pair());
    expect(daemon.typed).toHaveLength(0);
    expect(getSchedule(db, carryOnId(row.id, `e-${row.id}`))).toMatchObject({
      state: 'held',
      why: 'cache-gone',
    });
    const [notice] = inbox();
    expect(notice?.title).toBe(`Not carried on after the Mac slept: ${row.title}`);
    expect(notice?.body).toMatch(
      /^Stopped when the Mac slept at \d{2}:\d{2}\. Its cache has expired: carrying on reads about 402k tokens again, about \$\d+\.\d{2} at list price\./,
    );
  });

  test('always: typed with the cache expired; held when reading it again costs more than a wake-up may spend', async () => {
    settings({ afterSleep: 'always' });
    const cold = hosted();
    stopped(cold, T0 - MINUTE, T0 - 2 * HOUR);
    const p = pair();
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ cache: 'gone' });
    settings({ wakeSpendUsd: 0.5 });
    const costly = hosted();
    stopped(costly, T0 - MINUTE, T0 - 2 * HOUR);
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
    expect(getSchedule(db, carryOnId(costly.id, `e-${costly.id}`))).toMatchObject({
      state: 'held',
      why: 'wake-spend',
    });
  });
});

describe('the caps', () => {
  test('the fourth carried on by the clock in 24 hours is held', async () => {
    const row = hosted();
    for (let i = 1; i <= 3; i++) {
      const entry = createCarryOn(
        db,
        {
          hostedId: row.id,
          sessionId: row.claudeSessionId,
          state: 'active',
          why: null,
          payload: {
            stopKey: `old-${i}`,
            stopAt: T0 - i * HOUR,
            apiError: 'computer_slept',
            tokens: null,
            coldUsd: null,
            model: null,
          },
        },
        T0 - i * HOUR,
      );
      addRun(db, {
        scheduleId: entry?.id ?? '',
        dueAt: T0 - i * HOUR,
        outcome: 'fired',
        firedAt: T0 - i * HOUR,
        startedAt: T0 - i * HOUR,
        endedAt: T0 - i * HOUR + MINUTE,
        hostedId: row.id,
      });
    }
    stopped(row, T0 - MINUTE);
    await tick(pair());
    expect(daemon.typed).toHaveLength(0);
    expect(getSchedule(db, carryOnId(row.id, `e-${row.id}`))).toMatchObject({
      state: 'held',
      why: 'carry-ons',
    });
    expect(inbox()).toHaveLength(1);
  });

  test('deliveries per ten minutes: the second waits for the next window', async () => {
    settings({ scheduledStartsPer10Min: 1 });
    const one = hosted();
    const two = hosted();
    stopped(one, T0 - MINUTE);
    stopped(two, T0 - MINUTE);
    const p = pair();
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
    // Steady ticks, so no gap holds it, until the first one's ten minutes have passed.
    for (clock.now += 15_000; clock.now < T0 + 10 * MINUTE; clock.now += 15_000) await tick(p);
    expect(daemon.typed).toHaveLength(1);
    clock.now = T0 + 10 * MINUTE + 15_000;
    await tick(p);
    expect(daemon.typed.map((x) => x.id).sort()).toEqual([one.id, two.id].sort());
  });

  test('woken sessions working at once: waits while one works', async () => {
    settings({ scheduledAtOnce: 1 });
    const busy = hosted();
    daemon.status.set(busy.id, 'busy');
    const entry = createCarryOn(
      db,
      {
        hostedId: busy.id,
        sessionId: busy.claudeSessionId,
        state: 'active',
        why: null,
        payload: {
          stopKey: 'earlier',
          stopAt: T0 - HOUR,
          apiError: 'computer_slept',
          tokens: null,
          coldUsd: null,
          model: null,
        },
      },
      T0 - HOUR,
    );
    addRun(db, {
      scheduleId: entry?.id ?? '',
      dueAt: T0 - HOUR,
      outcome: 'fired',
      firedAt: T0 - HOUR,
      startedAt: T0 - HOUR,
      hostedId: busy.id,
    });
    const row = hosted();
    stopped(row, T0 - MINUTE);
    const p = pair();
    await tick(p);
    expect(daemon.typed).toHaveLength(0);
    daemon.status.set(busy.id, 'idle');
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed.map((x) => x.id)).toEqual([row.id]);
  });

  test('a plan limit hit: waits, then carries on once it clears', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE);
    limitHit = true;
    const p = pair();
    await tick(p);
    expect(daemon.typed).toHaveLength(0);
    limitHit = false;
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed.map((x) => x.id)).toEqual([row.id]);
  });
});

describe('a held one', () => {
  test('its Carry on types the prompt once, whatever the cache; its route answers 404 after', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE, T0 - 2 * HOUR);
    const p = pair();
    await tick(p);
    const id = carryOnId(row.id, `e-${row.id}`);
    expect(getSchedule(db, id)?.state).toBe('held');
    const app = new Hono();
    afterSleepRoutes(app, p.after, (s) => s);
    const res = await app.request(`/api/hosted-sessions/after-sleep/${id}/carry-on`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { carryOn: { state: string; by: string; cache: string } };
    expect(body.carryOn).toMatchObject({ state: 'done', by: 'owner', cache: 'gone' });
    expect(daemon.typed).toHaveLength(1);
    expect(daemon.typed[0]?.text).toMatch(MARKER);
    expect(runs()[0]).toMatchObject({ why: 'owner' });
    const again = await app.request(`/api/hosted-sessions/after-sleep/${id}/carry-on`, {
      method: 'POST',
    });
    expect(again.status).toBe(404);
    expect(daemon.typed).toHaveLength(1);
    // The owner's press is not counted among the clock's three a day.
    clock.now += 15_000;
    await tick(p);
    expect(daemon.typed).toHaveLength(1);
  });

  test('refused while the session works', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE, T0 - 2 * HOUR);
    const p = pair();
    await tick(p);
    daemon.status.set(row.id, 'busy');
    expect(await p.after.carryOn(carryOnId(row.id, `e-${row.id}`))).toEqual({
      refused: 'it is working: carry it on once it is idle',
    });
    expect(daemon.typed).toHaveLength(0);
  });

  test('the Inbox notice folds per session; the owner typing cancels the older held one', async () => {
    const row = hosted();
    const path = stopped(row, T0 - MINUTE, T0 - 2 * HOUR, 'e-first');
    const p = pair();
    await tick(p);
    expect(inbox()).toHaveLength(1);
    db.sqlite.exec("UPDATE notifications SET read_at = 1 WHERE kind = 'after-sleep'");
    appendFileSync(
      path,
      lines(
        {
          type: 'user',
          uuid: 'u-7',
          isSidechain: false,
          timestamp: iso(T0 + 1000),
          message: { role: 'user', content: 'go on' },
        },
        slept(T0 + 2000, 'e-second'),
      ),
    );
    clock.now += 15_000;
    await tick(p);
    expect(getSchedule(db, carryOnId(row.id, 'e-first'))).toMatchObject({
      state: 'cancelled',
      why: 'owner',
    });
    expect(getSchedule(db, carryOnId(row.id, 'e-second'))?.state).toBe('held');
    const notices = inbox();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ count: 2, read_at: null });
  });

  test('refused while its box holds a draft; refused and cancelled once the session went on since the stop', async () => {
    const row = hosted();
    const path = stopped(row, T0 - MINUTE, T0 - 2 * HOUR);
    const p = pair();
    await tick(p);
    const id = carryOnId(row.id, `e-${row.id}`);
    daemon.drafts.set(row.id, 'half a sentence');
    expect(await p.after.carryOn(id)).toEqual({
      refused: 'its box holds unsent text: send or clear it first',
    });
    daemon.drafts.delete(row.id);
    // Off: the clock no longer looks, so only the press can see that the owner typed since.
    settings({ afterSleep: 'off' });
    appendFileSync(
      path,
      lines({
        type: 'user',
        uuid: 'u-8',
        isSidechain: false,
        timestamp: iso(T0 + 1000),
        message: { role: 'user', content: 'go on' },
      }),
    );
    clock.now += 15_000;
    await tick(p);
    expect(getSchedule(db, id)?.state).toBe('held');
    expect(await p.after.carryOn(id)).toEqual({
      refused: 'the session went on since it stopped',
    });
    expect(getSchedule(db, id)).toMatchObject({ state: 'cancelled', why: 'owner' });
    expect(daemon.typed).toHaveLength(0);
  });

  test('archiving the session cancels a held one', async () => {
    const row = hosted();
    stopped(row, T0 - MINUTE, T0 - 2 * HOUR);
    const p = pair();
    await tick(p);
    db.sqlite.query('UPDATE hosted_sessions SET archived_at = ? WHERE id = ?').run(T0, row.id);
    clock.now += 15_000;
    await tick(p);
    expect(getSchedule(db, carryOnId(row.id, `e-${row.id}`))).toMatchObject({
      state: 'cancelled',
      why: 'archived',
    });
  });
});

describe('memory', () => {
  test('the ends of sessions that no longer run are not kept', async () => {
    hosted();
    const b = hosted();
    const p = pair();
    await tick(p);
    expect(p.after.looked).toBe(2);
    db.sqlite.query("UPDATE hosted_sessions SET state = 'sleeping' WHERE id = ?").run(b.id);
    clock.now += 15_000;
    await tick(p);
    expect(p.after.looked).toBe(1);
  });
});
