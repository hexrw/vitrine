// When the improvements' reviewer runs by itself (docs/improvements.md, "When the reviewer runs"):
// the decision over plain facts (each trigger, each hold, the optional hour, the boundaries), the
// facts read from the store, the hourly sweep with the Agent SDK faked (one run, never a second
// while one goes, the rest left to a later sweep, a rate-limit first event), the status route and
// the caps' settings, which a session cannot change. A temporary store and folders; no model.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AgentSdk } from '../src/core/agent/driver.ts';
import { open } from '../src/core/db.ts';
import {
  gatherFacts,
  LIMIT_HOLD_MS,
  type ReviewCaps,
  type ReviewFacts,
  runAtHour,
  SWEEP_MS,
  shouldReview,
  weekStart,
} from '../src/core/review-schedule.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import {
  getRun,
  newRunId,
  RUN_USD,
  type RunRow,
  runningRun,
} from '../src/core/suggestion-review.ts';
import { createSuggestion, getSuggestion } from '../src/core/suggestions.ts';
import { IMPROVE_PREFIX, improveRoutes } from '../src/server/improve/routes.ts';
import { Reviewer, type ReviewerOptions } from '../src/server/improve/service.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import type { ImproveStatus } from '../src/shared/types.ts';
import { makeCli } from './run-cli.ts';

const SID = 'review-schedule-session-0001';
const cli = makeCli('vitrine-review-schedule-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const FOLDER = join(cli.home, 'vitrine-improve');
mkdirSync(FOLDER, { recursive: true });
const db = open();

afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** Wednesday 16 December 2026, 06:30 local time. */
const NOW = new Date(2026, 11, 16, 6, 30).getTime();
/** The reviewer's clock in the sweep's tests. */
let clock = NOW;

beforeEach(() => {
  db.delete(t.suggestions).run();
  db.delete(t.improveRuns).run();
  db.delete(t.improveNotes).run();
  resetSettings(db, null);
  clock = NOW;
});

// ------------------------------------------------------------------ the decision

const CAPS: ReviewCaps = {
  batchMin: 12,
  maxWaitDays: 4,
  minHours: 12,
  runsPerWeek: 4,
  runUsd: 1.5,
  budgetWeekUsd: 5,
  runAt: null,
};

const facts = (extra: Partial<ReviewFacts> = {}, caps: Partial<ReviewCaps> = {}): ReviewFacts => ({
  on: true,
  waiting: 12,
  oldestWaitingAt: NOW - DAY,
  running: false,
  lastRunAt: null,
  weekRuns: 0,
  weekUsd: 0,
  limitSeenAt: null,
  spendToday: 0,
  spendUsualDay: null,
  ...extra,
  caps: { ...CAPS, ...caps },
});

/** What shouldReview says: 'run' or the hold. */
const said = (f: ReviewFacts, now: number) => {
  const d = shouldReview(now, f);
  return d.run ? 'run' : d.hold;
};

describe('shouldReview', () => {
  const at = (hour: number, minute: number) => new Date(2026, 11, 16, hour, minute).getTime();
  const cases: [string, ReviewFacts, string, number?][] = [
    // The trigger.
    ['12 waiting start a batch', facts(), 'run'],
    ['11 waiting, the oldest a day old: too few', facts({ waiting: 11 }), 'few'],
    ['nothing waiting', facts({ waiting: 0, oldestWaitingAt: null }), 'few'],
    [
      '3 waiting, the oldest exactly 4 days',
      facts({ waiting: 3, oldestWaitingAt: NOW - 4 * DAY }),
      'run',
    ],
    [
      '3 waiting, the oldest a moment short of 4 days',
      facts({ waiting: 3, oldestWaitingAt: NOW - 4 * DAY + 1 }),
      'few',
    ],
    [
      '2 waiting, the oldest 10 days: below the minimum',
      facts({ waiting: 2, oldestWaitingAt: NOW - 10 * DAY }),
      'few',
    ],
    ['a lower batch size', facts({ waiting: 5 }, { batchMin: 5 }), 'run'],
    // The holds.
    ['the reviewer off', facts({ on: false }), 'off'],
    ['off comes before everything', facts({ on: false, running: true, waiting: 0 }), 'off'],
    ['a run going', facts({ running: true }), 'running'],
    ['a run going comes before too few', facts({ running: true, waiting: 0 }), 'running'],
    [
      'the last run a moment under 12 hours ago',
      facts({ lastRunAt: NOW - 12 * HOUR + 1 }),
      'recent',
    ],
    ['the last run exactly 12 hours ago', facts({ lastRunAt: NOW - 12 * HOUR }), 'run'],
    ['4 runs this week', facts({ weekRuns: 4 }), 'runs'],
    ['3 runs this week', facts({ weekRuns: 3 }), 'run'],
    ['the week’s $5 spent', facts({ weekUsd: 5 }), 'budget'],
    ['less than a quarter left of the week', facts({ weekUsd: 4.8 }), 'budget'],
    ['a quarter left', facts({ weekUsd: 4.75 }), 'run'],
    [
      'a limit warning a moment under 2 hours ago',
      facts({ limitSeenAt: NOW - LIMIT_HOLD_MS + 1 }),
      'limit',
    ],
    ['a limit warning exactly 2 hours ago', facts({ limitSeenAt: NOW - LIMIT_HOLD_MS }), 'run'],
    ['today over twice a usual day', facts({ spendToday: 10.01, spendUsualDay: 5 }), 'spend'],
    ['today exactly twice a usual day', facts({ spendToday: 10, spendUsualDay: 5 }), 'run'],
    ['no usual day known yet', facts({ spendToday: 100, spendUsualDay: null }), 'run'],
    ['a usual day of nothing', facts({ spendToday: 100, spendUsualDay: 0 }), 'run'],
    // The optional hour.
    ['inside the hour', facts({}, { runAt: 6 }), 'run'],
    ['the hour after', facts({}, { runAt: 6 }), 'hour', at(7, 0)],
    ['a minute before the hour', facts({}, { runAt: 6 }), 'hour', at(5, 59)],
    ['the hour is the last hold asked', facts({ weekRuns: 4 }, { runAt: 9 }), 'runs'],
  ];
  for (const [name, f, expected, now] of cases) {
    test(name, () => {
      expect(said(f, now ?? NOW)).toBe(expected);
    });
  }

  test('a batch gets the run’s dollars, or what is left of the week when less', () => {
    expect(shouldReview(NOW, facts())).toMatchObject({ run: true, usd: 1.5 });
    expect(shouldReview(NOW, facts({ weekUsd: 4 }))).toMatchObject({ run: true, usd: 1 });
  });

  test('each hold says why in words', () => {
    const d = shouldReview(NOW, facts({ waiting: 2 }));
    expect(d.run).toBe(false);
    if (!d.run) expect(d.why).toContain('2 suggestions waiting');
  });

  test('the week starts on Monday at midnight, local time; the hour is read from 06:00', () => {
    const monday = new Date(2026, 11, 14).getTime();
    expect(weekStart(NOW)).toBe(monday);
    expect(weekStart(monday)).toBe(monday);
    expect(weekStart(new Date(2026, 11, 20, 23, 59).getTime())).toBe(monday);
    expect(weekStart(new Date(2026, 11, 21).getTime())).toBe(new Date(2026, 11, 21).getTime());
    expect(runAtHour('06:00')).toBe(6);
    expect(runAtHour('23:00')).toBe(23);
    expect(runAtHour('')).toBeNull();
    expect(runAtHour('6:00')).toBeNull();
    expect(runAtHour('24:00')).toBeNull();
    expect(runAtHour(undefined)).toBeNull();
  });
});

// ------------------------------------------------------------------ facts from the store

let n = 0;
const file = (createdAt: number) =>
  createSuggestion(
    db,
    {
      source: 'session',
      sessionId: `s-${++n}`,
      target: 'global',
      text: `Give the exact URL of each test plan step (${n})`,
      what: 'The owner asked twice where a step is done',
      from: ['owner'],
    },
    createdAt,
  );

/** `count` waiting suggestions, filed an hour ago. */
const fileMany = (count: number) =>
  Array.from({ length: count }, (_, i) => file(NOW - HOUR + i).id);

const addRun = (extra: Partial<RunRow>) => {
  const run: RunRow = {
    id: newRunId(),
    mode: 'review',
    trigger: 'schedule',
    startedAt: NOW - DAY,
    endedAt: NOW - DAY + 60_000,
    suggestions: 10,
    verdicts: 10,
    model: 'claude-opus-5-5',
    claudeSessionId: null,
    turns: 4,
    toolCalls: 8,
    costUsd: 0.4,
    inputTokens: null,
    outputTokens: null,
    outcome: 'done',
    error: null,
    ...extra,
  };
  db.insert(t.improveRuns).values(run).run();
  return run;
};

const on = () => setSettings(db, { improvements: true, improveReviewer: true });

describe('gatherFacts', () => {
  test('reads what waits, this week’s runs, the newest limit and the caps as set', () => {
    on();
    file(NOW - 5 * DAY);
    file(NOW - DAY);
    const reviewed = file(NOW - 6 * DAY);
    db.update(t.suggestions)
      .set({ state: 'proposed' })
      .where(eq(t.suggestions.id, reviewed.id))
      .run();
    addRun({ startedAt: NOW - 9 * DAY, costUsd: 3 });
    addRun({ startedAt: NOW - DAY, costUsd: 0.5 });
    addRun({
      startedAt: NOW - 3 * HOUR,
      endedAt: NOW - 3 * HOUR + 1000,
      outcome: 'limited',
      costUsd: 0.02,
    });
    setSettings(db, { improveBatchMin: 8, improveRunAt: '06:00', improveRunUsd: 0.75 });
    const f = gatherFacts(db, NOW, { limitSeenAt: NOW - 5 * HOUR });
    expect(f).toMatchObject({
      on: true,
      waiting: 2,
      oldestWaitingAt: NOW - 5 * DAY,
      running: false,
      lastRunAt: NOW - 3 * HOUR,
      weekRuns: 2,
      limitSeenAt: NOW - 3 * HOUR + 1000,
      spendToday: 0,
      spendUsualDay: null,
    });
    expect(f.weekUsd).toBeCloseTo(0.52, 5);
    expect(f.caps).toMatchObject({ batchMin: 8, runAt: 6, runUsd: 0.75, budgetWeekUsd: 5 });
    expect(gatherFacts(db, NOW, { limitSeenAt: NOW - HOUR }).limitSeenAt).toBe(NOW - HOUR);
  });
});

// ------------------------------------------------------------------ the sweep, SDK faked

interface FakeRun {
  options: Record<string, unknown>;
  interrupted: boolean;
  closed: boolean;
}

type Script = (run: FakeRun) => AsyncGenerator<unknown, void, unknown>;

const result = (fields: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: '',
  total_cost_usd: 0.31,
  num_turns: 4,
  usage: { input_tokens: 30_000, output_tokens: 900 },
  errors: [],
  ...fields,
});

const runs: FakeRun[] = [];
let script: Script = async function* () {
  yield result();
};

const fakeSdk = {
  tool: (name: string, description: string, inputSchema: unknown, handler: unknown) => ({
    name,
    description,
    inputSchema,
    handler,
  }),
  createSdkMcpServer: (o: { name: string; tools: unknown[] }) => ({
    type: 'sdk',
    name: o.name,
    instance: { tools: o.tools },
  }),
  query({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) {
    const run: FakeRun = { options, interrupted: false, closed: false };
    runs.push(run);
    const steps = script;
    async function* go() {
      await prompt[Symbol.asyncIterator]().next();
      yield { type: 'system', subtype: 'init', session_id: 'claude-session-1' };
      yield* steps(run);
    }
    return Object.assign(go(), {
      interrupt: async () => {
        run.interrupted = true;
      },
      close: () => {
        run.closed = true;
      },
    });
  },
} as unknown as AgentSdk;

const options = (extra: Partial<ReviewerOptions> = {}): ReviewerOptions => ({
  db,
  sdk: async () => fakeSdk,
  claude: async () => ({ ok: true, path: '/usr/bin/false', version: '2.1.400' }),
  folder: FOLDER,
  claudeDir: cli.claude,
  now: () => clock,
  ...extra,
});

/** The run's record once it has ended (3 s at most). */
async function settled(id: string) {
  const end = Date.now() + 3000;
  while (getRun(db, id)?.outcome === 'running' && Date.now() < end) await Bun.sleep(5);
  return getRun(db, id);
}

const allRuns = () => db.select().from(t.improveRuns).all();

describe('the sweep', () => {
  test('starts one batch and no second while it goes; past 20, the rest waits for a later sweep', async () => {
    on();
    fileMany(25);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    script = async function* () {
      await gate;
      yield result();
    };
    const reviewer = new Reviewer(options());
    expect(reviewer.sweep()).toMatchObject({ run: true, usd: RUN_USD });
    const started = allRuns();
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ trigger: 'schedule', suggestions: 20, outcome: 'running' });
    expect(reviewer.sweep()).toMatchObject({ run: false, hold: 'running' });
    expect(allRuns()).toHaveLength(1);
    expect(reviewer.status().hold?.reason).toBe('running');
    release();
    expect((await settled(started[0]?.id ?? ''))?.outcome).toBe('done');
    clock = NOW + HOUR;
    expect(reviewer.sweep()).toMatchObject({ run: false, hold: 'recent' });
    expect(allRuns()).toHaveLength(1);
  });

  test('a scheduled batch spends at most what is left of the week, on the model as set', async () => {
    on();
    setSettings(db, { improveModel: 'claude-sonnet-5-5' });
    fileMany(12);
    addRun({ startedAt: NOW - DAY, costUsd: 4 });
    script = async function* () {
      yield result();
    };
    const reviewer = new Reviewer(options());
    expect(reviewer.sweep()).toMatchObject({ run: true, usd: 1 });
    const going = runningRun(db);
    expect(going).toMatchObject({ trigger: 'schedule', model: 'claude-sonnet-5-5' });
    await settled(going?.id ?? '');
    expect(runs.at(-1)?.options).toMatchObject({ maxBudgetUsd: 1, model: 'claude-sonnet-5-5' });

    // The owner's batch takes the setting's dollars, whatever the week has left.
    setSettings(db, { improveRunUsd: 0.75 });
    const owner = reviewer.start('owner');
    if ('error' in owner) throw new Error(owner.error);
    await owner.done;
    expect(runs.at(-1)?.options).toMatchObject({ maxBudgetUsd: 0.75 });
  });

  test('a rate-limit warning as the first event ends the run before any work; sweeps hold two hours', async () => {
    on();
    setSettings(db, { improveMinHours: 1 });
    const ids = fileMany(12);
    script = async function* (run) {
      yield {
        type: 'rate_limit_event',
        rate_limit_info: { status: 'allowed_warning', resetsAt: 1 },
      };
      yield result({
        subtype: run.interrupted ? 'error_during_execution' : 'success',
        total_cost_usd: 0.01,
      });
    };
    const reviewer = new Reviewer(options());
    expect(reviewer.sweep().run).toBe(true);
    const ended = await settled(runningRun(db)?.id ?? '');
    expect(ended).toMatchObject({ outcome: 'limited', toolCalls: 0, verdicts: 0 });
    expect(runs.at(-1)?.interrupted).toBe(true);
    for (const id of ids) expect(getSuggestion(db, id)?.state).toBe('new');

    clock = NOW + 90 * 60_000;
    expect(reviewer.sweep()).toMatchObject({ run: false, hold: 'limit' });
    clock = NOW + 2 * HOUR + 1000;
    expect(reviewer.sweep().run).toBe(true);
    await settled(runningRun(db)?.id ?? '');
  });

  test('a warning the helper or the master saw holds the sweep', () => {
    on();
    fileMany(12);
    const reviewer = new Reviewer(options({ limitSeen: () => NOW - 30 * 60_000 }));
    expect(reviewer.sweep()).toMatchObject({ run: false, hold: 'limit' });
    expect(allRuns()).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ the status route

describe('the status route', () => {
  test('the switches, what waits, the runs, the week against its caps, the last hold, the next sweep', async () => {
    const reviewer = new Reviewer(options());
    const app = new Hono();
    improveRoutes(app, reviewer);
    const get = async () => {
      const res = await app.request(`${IMPROVE_PREFIX}/status`);
      expect(res.status).toBe(200);
      return (await res.json()) as ImproveStatus;
    };
    file(NOW - 2 * DAY);
    addRun({ startedAt: NOW - DAY, costUsd: 0.4 });
    addRun({ startedAt: NOW - 9 * DAY, costUsd: 1 });

    const before = await get();
    expect(before).toMatchObject({
      improvements: true,
      reviewer: false,
      waiting: 1,
      oldestWaitingAt: NOW - 2 * DAY,
      running: null,
      week: { from: weekStart(NOW), runs: 1, runsCap: 4, usd: 0.4, usdCap: 5 },
      caps: {
        model: 'claude-opus-5-5',
        batchMin: 12,
        maxWaitDays: 4,
        waitMin: 3,
        minHours: 12,
        runsPerWeek: 4,
        runUsd: 1.5,
        budgetWeekUsd: 5,
        runAt: null,
        turns: 12,
        toolCalls: 20,
        batchMax: 20,
      },
      hold: null,
      lastSweepAt: null,
      nextSweepAt: null,
      now: NOW,
    });
    expect(before.runs.map((r) => r.startedAt)).toEqual([NOW - DAY, NOW - 9 * DAY]);
    expect(before.runs[0]).toMatchObject({ outcome: 'done', costUsd: 0.4, trigger: 'schedule' });

    reviewer.sweep();
    const off = await get();
    expect(off.hold).toMatchObject({ reason: 'off', at: NOW });
    expect(off).toMatchObject({ lastSweepAt: NOW, nextSweepAt: NOW + SWEEP_MS });

    on();
    setSettings(db, { improveRunAt: '05:00' });
    fileMany(12);
    reviewer.sweep();
    const outside = await get();
    expect(outside.hold?.reason).toBe('hour');
    expect(outside.caps?.runAt).toBe('05:00');
    expect(allRuns()).toHaveLength(2);
  });
});

// ------------------------------------------------------------------ the settings

const DEFAULTS: Record<string, unknown> = {
  improveModel: 'claude-opus-5-5',
  improveBatchMin: 12,
  improveMaxWaitDays: 4,
  improveMinHours: 12,
  improveRunsPerWeek: 4,
  improveRunUsd: RUN_USD,
  improveBudgetWeekUsd: 5,
  improveRunAt: '',
};

describe('the caps’ settings', () => {
  test('each in the Improvements group with its default, out of the helper’s reach', () => {
    for (const [key, value] of Object.entries(DEFAULTS)) {
      expect(settingOf(key)).toMatchObject({
        group: 'improvements',
        helper: 'never',
        default: value,
      });
    }
  });

  test('a session cannot change them; the owner can, and an hour that is not whole is refused', async () => {
    for (const key of Object.keys(DEFAULTS)) {
      const value =
        key === 'improveModel' ? 'claude-sonnet-5-5' : key === 'improveRunAt' ? '06:00' : '2';
      const inside = await cli.run(['settings', 'set', key, value]);
      expect(inside.code).toBe(2);
      expect(inside.err).toContain(
        'one of the Improvements settings, which only the owner changes',
      );
    }
    const owner = { env: { CLAUDE_CODE_SESSION_ID: '' } };
    expect((await cli.run(['settings', 'set', 'improveRunAt', '06:00'], owner)).code).toBe(0);
    expect((await cli.run(['settings', 'set', 'improveRunAt', '06:30'], owner)).code).not.toBe(0);
  }, 60_000);
});
