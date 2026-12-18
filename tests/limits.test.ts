// The plan's limits (docs/usage.md, "Plan limits"): the adapter over the Agent SDK's experimental
// usage method and its rate-limit event (src/core/agent/limits.ts), the driver's watcher, the
// server's service with its refresh rules on a fake clock and its notification
// (src/server/limits.ts), and GET /api/usage/limits. No real SDK or claude: fakes throughout.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SDKControlGetUsageResponse } from '@anthropic-ai/claude-agent-sdk';
import { eq } from 'drizzle-orm';
import { type AgentSdk, startTurn, turnEvent, watchTurns } from '../src/core/agent/driver.ts';
import {
  type LimitInfo,
  limitInfoOf,
  planLimitsOf,
  readPlanLimits,
  readPlanLimitsAlone,
  USAGE_METHOD,
  windowOfEvent,
} from '../src/core/agent/limits.ts';
import { type Db, open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import {
  KEPT_KEY,
  type PlanLimitsOptions,
  PlanLimitsService,
  planLimitsLine,
  READ_EVERY_MS,
  REFRESH_EVERY_MS,
  resetClock,
} from '../src/server/limits.ts';
import type { PlanLimitsRead, PlanLimitsResponse } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-limits-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse('2026-12-18T10:00:00.000Z');
const FIVE_RESET = NOW + 4 * HOUR;
const WEEK_RESET = NOW + 4 * 24 * HOUR;

/** The usage method's whole answer, as the SDK's type describes it. */
const FULL = {
  session: {
    total_cost_usd: 0,
    total_api_duration_ms: 0,
    total_duration_ms: 0,
    total_lines_added: 0,
    total_lines_removed: 0,
    model_usage: {},
  },
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: {
      utilization: 42,
      utilization_precise: 42.4,
      resets_at: new Date(FIVE_RESET).toISOString(),
    },
    seven_day: { utilization: 63, resets_at: new Date(WEEK_RESET).toISOString() },
    seven_day_oauth_apps: null,
    seven_day_opus: { utilization: 10, resets_at: new Date(WEEK_RESET).toISOString() },
    seven_day_sonnet: null,
    model_scoped: [
      { display_name: 'Fable', utilization: 91, resets_at: new Date(WEEK_RESET).toISOString() },
    ],
    extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null },
  },
  behaviors: null,
} satisfies Partial<SDKControlGetUsageResponse>;

const ACCOUNT = { email: 'me@example.com', subscriptionType: 'max', apiProvider: 'firstParty' };

/** A Query as the adapter sees it: the usage method and the login's description. */
function fakeQuery(answer: () => unknown, account: unknown = ACCOUNT) {
  const asked: unknown[] = [];
  return {
    asked,
    [USAGE_METHOD]: async (opts: unknown) => {
      asked.push(opts);
      return answer();
    },
    accountInfo: async () => account,
  };
}

/** A read that gives these windows: five_hour at `five`, the week at `week`. */
function limitsRead(five: number, at: number, fiveReset = FIVE_RESET, week = 30): PlanLimitsRead {
  return {
    ok: true,
    limits: {
      readAt: at,
      account: null,
      plan: 'max',
      windows: [
        {
          key: 'five_hour',
          kind: 'five-hour',
          label: '5-hour window',
          usedPercent: five,
          resetsAt: fiveReset,
          severity: null,
          readAt: at,
        },
        {
          key: 'seven_day',
          kind: 'weekly',
          label: 'Weekly',
          usedPercent: week,
          resetsAt: WEEK_RESET,
          severity: null,
          readAt: at,
        },
      ],
    },
  };
}

let db: Db;

beforeAll(() => {
  db = open();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

beforeEach(() => {
  resetSettings(db, null);
  db.delete(t.settings).where(eq(t.settings.key, KEPT_KEY)).run();
  db.delete(t.notifications).run();
});

afterEach(() => {
  watchTurns(null);
});

// ------------------------------------------------------------ the adapter

describe('the adapter', () => {
  test('maps the whole answer: windows in order, the plan, the login, skipBehaviors asked', async () => {
    const q = fakeQuery(() => FULL);
    const read = await readPlanLimits(q, { now: () => NOW });
    expect(q.asked).toEqual([{ skipBehaviors: true }]);
    if (!read.ok) throw new Error(`not ok: ${read.reason}`);
    expect(read.limits.readAt).toBe(NOW);
    expect(read.limits.plan).toBe('max');
    expect(read.limits.account).toBe('me@example.com');
    expect(read.limits.windows.map((w) => [w.key, w.kind, w.label, w.usedPercent])).toEqual([
      ['five_hour', 'five-hour', '5-hour window', 42],
      ['seven_day', 'weekly', 'Weekly', 63],
      ['seven_day_opus', 'weekly-model', 'Opus', 10],
      ['model:Fable', 'weekly-model', 'Fable', 91],
    ]);
    expect(read.limits.windows[0]?.resetsAt).toBe(FIVE_RESET);
    expect(read.limits.windows[1]?.resetsAt).toBe(WEEK_RESET);
  });

  test('missing fields: a window without its reset, no plan, no login description', () => {
    const read = planLimitsOf({ rate_limits: { five_hour: { utilization: 50 } } }, null, NOW);
    expect(read).toEqual({
      ok: true,
      limits: {
        readAt: NOW,
        account: null,
        plan: null,
        windows: [
          {
            key: 'five_hour',
            kind: 'five-hour',
            label: '5-hour window',
            usedPercent: 50,
            resetsAt: null,
            severity: null,
            readAt: NOW,
          },
        ],
      },
    });
    // A window with no share used, and a share past 100, as the SDK could send them.
    const odd = planLimitsOf(
      { rate_limits: { five_hour: { utilization: null }, seven_day: { utilization: 130 } } },
      null,
      NOW,
    );
    expect(odd.ok && odd.limits.windows.map((w) => [w.key, w.usedPercent])).toEqual([
      ['seven_day', 100],
    ]);
  });

  test('an unknown window is kept as other with its key; what is no window is dropped', () => {
    const read = planLimitsOf(
      {
        rate_limits: {
          seven_day_haiku: { utilization: 5, resets_at: new Date(WEEK_RESET).toISOString() },
          five_hour: { utilization: 1 },
          something: 'not a window',
          model_scoped: [{ utilization: 4 }],
        },
      },
      null,
      NOW,
    );
    expect(read.ok && read.limits.windows.map((w) => [w.key, w.kind, w.label])).toEqual([
      ['five_hour', 'five-hour', '5-hour window'],
      ['seven_day_haiku', 'other', 'seven day haiku'],
    ]);
  });

  test('no plan limits: an API key, a login without the scope, an empty answer', () => {
    expect(
      planLimitsOf(
        { subscription_type: null, rate_limits_available: false, rate_limits: null },
        null,
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'not-a-subscription' });
    expect(planLimitsOf({ rate_limits: null }, { apiProvider: 'bedrock' }, NOW)).toEqual({
      ok: false,
      reason: 'not-a-subscription',
    });
    const scope = planLimitsOf(
      { subscription_type: 'pro', rate_limits_available: false, rate_limits: null },
      null,
      NOW,
    );
    expect(scope.ok === false && scope.reason).toBe('unavailable');
    expect(planLimitsOf(null, null, NOW)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(planLimitsOf({ rate_limits_available: true }, null, NOW)).toMatchObject({
      ok: false,
      reason: 'unavailable',
    });
  });

  test('the method absent is unsupported, and nothing else is asked', async () => {
    let asked = 0;
    const q = {
      accountInfo: async () => {
        asked++;
        return ACCOUNT;
      },
    };
    expect(await readPlanLimits(q)).toEqual({ ok: false, reason: 'unsupported' });
    expect(asked).toBe(0);
  });

  test('the method throwing, rejecting or hanging never throws into the caller', async () => {
    const throwing = {
      [USAGE_METHOD]: () => {
        throw new Error('control request failed');
      },
    };
    expect(await readPlanLimits(throwing)).toEqual({
      ok: false,
      reason: 'unavailable',
      detail: 'control request failed',
    });
    const noLogin = fakeQuery(() => Promise.reject(new Error('Not logged in · Please run /login')));
    expect(await readPlanLimits(noLogin)).toMatchObject({ ok: false, reason: 'no-login' });
    const hanging = { [USAGE_METHOD]: () => new Promise(() => {}) };
    expect(await readPlanLimits(hanging, { deadlineMs: 20 })).toMatchObject({
      ok: false,
      reason: 'unavailable',
    });
    // The login's description failing leaves the limits read.
    const account = {
      [USAGE_METHOD]: async () => FULL,
      accountInfo: async () => {
        throw new Error('no account');
      },
    };
    const read = await readPlanLimits(account, { now: () => NOW });
    expect(read.ok && read.limits.account).toBeNull();
    expect(read.ok && read.limits.windows.length).toBe(4);
  });
});

// ------------------------------------------------------------ the rate-limit event

describe('the rate-limit event', () => {
  test('keeps the status, the window and its share used', () => {
    expect(
      limitInfoOf({
        status: 'allowed_warning',
        resetsAt: FIVE_RESET / 1000,
        rateLimitType: 'five_hour',
        utilization: 0.92,
        surpassedThreshold: 0.9,
      }),
    ).toEqual({
      status: 'allowed_warning',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: 92,
    });
    expect(limitInfoOf({ status: 'allowed', utilization: 64 })?.usedPercent).toBe(64);
    expect(limitInfoOf({ status: 'rejected' })).toEqual({
      status: 'rejected',
      resetsAt: null,
      rateLimitType: null,
      usedPercent: null,
    });
    expect(limitInfoOf({ status: 'unknown' })).toBeNull();
    expect(limitInfoOf(null)).toBeNull();
  });

  test('the driver hands the whole event on', () => {
    expect(
      turnEvent(
        {
          type: 'rate_limit_event',
          rate_limit_info: { status: 'rejected', resetsAt: 1, rateLimitType: 'seven_day' },
        },
        'vitrine',
      ),
    ).toEqual([
      {
        t: 'limit',
        status: 'rejected',
        resetsAt: 1000,
        rateLimitType: 'seven_day',
        usedPercent: null,
      },
    ]);
  });

  test('a window from an event: merged with what was known, a refusal at 100', () => {
    const event: LimitInfo = {
      status: 'rejected',
      resetsAt: null,
      rateLimitType: 'five_hour',
      usedPercent: null,
    };
    const known = limitsRead(70, NOW);
    const before = known.ok ? (known.limits.windows[0] ?? null) : null;
    expect(windowOfEvent(event, before, NOW + MINUTE)).toMatchObject({
      key: 'five_hour',
      kind: 'five-hour',
      usedPercent: 100,
      resetsAt: FIVE_RESET,
      severity: 'critical',
      readAt: NOW + MINUTE,
    });
    // A warning without a share used, about a window nothing knew yet: nothing to show.
    expect(
      windowOfEvent(
        { ...event, status: 'allowed_warning', rateLimitType: 'seven_day_opus' },
        null,
        NOW,
      ),
    ).toBeNull();
    expect(windowOfEvent({ ...event, rateLimitType: null }, before, NOW)).toBeNull();
  });
});

// ------------------------------------------------------------ the driver's watcher

/** An SDK whose one turn says it started, reports a rate-limit event and ends. */
function turnSdk(made: object[]): AgentSdk {
  return {
    tool: () => ({}),
    createSdkMcpServer: () => ({}),
    query: () => {
      async function* go() {
        yield { type: 'system', subtype: 'init', session_id: 's1' };
        yield {
          type: 'rate_limit_event',
          rate_limit_info: {
            status: 'allowed_warning',
            rateLimitType: 'five_hour',
            utilization: 91,
          },
        };
        yield { type: 'result', subtype: 'success', result: 'ok', usage: {} };
      }
      const q = Object.assign(go(), { close: () => {}, interrupt: async () => {} });
      made.push(q);
      return q;
    },
  } as unknown as AgentSdk;
}

describe('the driver', () => {
  test('tells the watcher of the open Query once and of every rate-limit event', async () => {
    const made: object[] = [];
    const opened: { query: object; apiKey: boolean }[] = [];
    const limits: LimitInfo[] = [];
    watchTurns({
      opened: (query, turn) => opened.push({ query, apiKey: turn.apiKey }),
      limit: (event) => limits.push(event),
    });
    const turn = startTurn({
      sdk: turnSdk(made),
      claude: '/usr/bin/false',
      cwd: HOME,
      prompt: 'hi',
      resume: null,
      systemPrompt: '',
      model: 'haiku',
      server: 'vitrine',
      tools: [],
      maxTurns: 1,
      maxBudgetUsd: 0.01,
      env: { ANTHROPIC_API_KEY: 'sk-test' },
    });
    const events: string[] = [];
    for await (const event of turn) events.push(event.t);
    expect(events).toEqual(['session', 'limit', 'result']);
    expect(opened).toEqual([{ query: made[0] as object, apiKey: true }]);
    expect(limits).toEqual([
      { status: 'allowed_warning', resetsAt: null, rateLimitType: 'five_hour', usedPercent: 91 },
    ]);
  });

  test('a failing watcher never stops the turn', async () => {
    watchTurns({
      opened: () => {
        throw new Error('broken');
      },
    });
    const turn = startTurn({
      sdk: turnSdk([]),
      claude: '/usr/bin/false',
      cwd: HOME,
      prompt: 'hi',
      resume: null,
      systemPrompt: '',
      model: 'haiku',
      server: 'vitrine',
      tools: [],
      maxTurns: 1,
      maxBudgetUsd: 0.01,
      env: {},
    });
    const events: string[] = [];
    for await (const event of turn) events.push(event.t);
    expect(events).toEqual(['session', 'limit', 'result']);
  });
});

// ------------------------------------------------------------ a Query of its own

describe('a Query of its own', () => {
  test('sends no prompt, offers nothing, keeps no transcript and is closed', async () => {
    let options: Record<string, unknown> = {};
    let gave = 0;
    let closed = false;
    const sdk = {
      query: (o: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
        options = o.options;
        void (async () => {
          for await (const _m of o.prompt) gave++;
        })();
        async function* go() {
          yield { type: 'system', subtype: 'init', session_id: 's2' };
        }
        return Object.assign(go(), {
          [USAGE_METHOD]: async () => FULL,
          accountInfo: async () => ACCOUNT,
          close: () => {
            closed = true;
          },
        });
      },
    } as unknown as AgentSdk;
    const read = await readPlanLimitsAlone({
      sdk,
      claude: '/usr/bin/false',
      cwd: HOME,
      env: {},
      now: () => NOW,
    });
    expect(read.ok && read.limits.windows.length).toBe(4);
    expect(closed).toBe(true);
    expect(gave).toBe(0);
    expect(options).toMatchObject({
      tools: [],
      mcpServers: {},
      settingSources: [],
      strictMcpConfig: true,
      allowedTools: [],
      persistSession: false,
    });
  });

  test('a query that throws as it starts gives a reason', async () => {
    const sdk = {
      query: () => {
        throw new Error('spawn failed');
      },
    } as unknown as AgentSdk;
    expect(
      await readPlanLimitsAlone({ sdk, claude: '/usr/bin/false', cwd: HOME, env: {} }),
    ).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});

// ------------------------------------------------------------ the service

function serviceWith(over: Partial<PlanLimitsOptions> & { at?: { now: number } } = {}) {
  const clock = over.at ?? { now: NOW };
  let notified = 0;
  const service = new PlanLimitsService({
    db,
    notify: () => {
      notified++;
    },
    now: () => clock.now,
    ...over,
  });
  return { service, clock, notified: () => notified };
}

const notes = () => db.select().from(t.notifications).all();

describe('the service', () => {
  test('after a turn: read at once, then at most once per 5 minutes; never on an API key', async () => {
    let reads = 0;
    const { service, clock } = serviceWith({
      readOpen: async () => {
        reads++;
        return limitsRead(40, clock.now);
      },
    });
    expect(service.response().reason).toBe('not-read');
    expect(service.turnOpened({}, { apiKey: true })).toBe(false);
    expect(service.turnOpened({}, { apiKey: false })).toBe(true);
    // A second turn while the first read runs is not asked.
    expect(service.turnOpened({}, { apiKey: false })).toBe(false);
    await service.settled();
    expect(reads).toBe(1);
    expect(service.response().limits?.windows[0]?.usedPercent).toBe(40);
    expect(service.response().reason).toBeNull();
    clock.now += READ_EVERY_MS - 1;
    expect(service.turnOpened({}, { apiKey: false })).toBe(false);
    clock.now += 1;
    expect(service.turnOpened({}, { apiKey: false })).toBe(true);
    await service.settled();
    expect(reads).toBe(2);
    expect(service.response().nextReadAt).toBe(clock.now + READ_EVERY_MS);
  });

  test('the setting off: nothing read, and the page is told why', async () => {
    setSettings(db, { planLimits: false });
    let reads = 0;
    const { service } = serviceWith({
      readOpen: async () => {
        reads++;
        return limitsRead(40, NOW);
      },
      readAlone: async () => {
        reads++;
        return limitsRead(40, NOW);
      },
    });
    expect(service.turnOpened({}, { apiKey: false })).toBe(false);
    expect(await service.refresh()).toBe(false);
    expect(reads).toBe(0);
    expect(service.response().reason).toBe('off');
  });

  test('by itself: only with planLimitsRefresh on and a page open, every 10 minutes', async () => {
    let reads = 0;
    let pages = 0;
    const { service, clock } = serviceWith({
      clients: () => pages,
      readAlone: async () => {
        reads++;
        return limitsRead(20, clock.now);
      },
    });
    expect(await service.tick()).toBe(false);
    setSettings(db, { planLimitsRefresh: true });
    expect(await service.tick()).toBe(false);
    expect(reads).toBe(0);
    pages = 1;
    expect(await service.tick()).toBe(true);
    expect(reads).toBe(1);
    clock.now += REFRESH_EVERY_MS - MINUTE;
    expect(await service.tick()).toBe(false);
    clock.now += MINUTE;
    expect(await service.tick()).toBe(true);
    expect(reads).toBe(2);
    pages = 0;
    clock.now += REFRESH_EVERY_MS;
    expect(await service.tick()).toBe(false);
    expect(reads).toBe(2);
  });

  test('a page connecting starts the timer, and its first look reads; none left reading stops it', async () => {
    setSettings(db, { planLimitsRefresh: true });
    let reads = 0;
    let pages = 0;
    let hear: (clients: number) => void = () => {};
    const { service } = serviceWith({
      clients: () => pages,
      onClients: (fn) => {
        hear = fn;
        return () => {};
      },
      tickMs: HOUR,
      readAlone: async () => {
        reads++;
        return limitsRead(20, NOW);
      },
    });
    expect(reads).toBe(0);
    pages = 1;
    hear(1);
    await service.settled();
    expect(reads).toBe(1);
    pages = 0;
    hear(0);
    service.stop();
  });

  test('the owner’s Refresh: at most once per 5 minutes, and only with a read of its own', async () => {
    let reads = 0;
    const { service, clock } = serviceWith({
      readAlone: async () => {
        reads++;
        return limitsRead(20, clock.now);
      },
    });
    expect(await service.refresh()).toBe(true);
    expect(await service.refresh()).toBe(false);
    clock.now += READ_EVERY_MS;
    expect(await service.refresh()).toBe(true);
    expect(reads).toBe(2);
    expect(await serviceWith().service.refresh()).toBe(false);
  });

  test('a failed read keeps the figures and says why; they survive a restart', async () => {
    let next: PlanLimitsRead = limitsRead(55, NOW);
    const { service, clock } = serviceWith({ readAlone: async () => next });
    await service.refresh();
    next = { ok: false, reason: 'unavailable', detail: 'rate limited' };
    clock.now += READ_EVERY_MS;
    await service.refresh();
    const after = service.response();
    expect(after.reason).toBe('unavailable');
    expect(after.limits?.windows[0]?.usedPercent).toBe(55);
    const again = serviceWith({ at: clock }).service.response();
    expect(again.limits).toEqual(after.limits);
    expect(again.reason).toBe('unavailable');
    expect(again.checkedAt).toBe(clock.now);
    expect(planLimitsLine(db, clock.now)).toContain('highest 55% (the 5-hour window)');
    expect(planLimitsLine(db, clock.now)).toContain('the last read failed');
  });

  test('an event updates its window at once', () => {
    const { service, notified } = serviceWith();
    service.limit({
      status: 'allowed',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: 33,
    });
    const r = service.response();
    expect(r.limits?.windows).toEqual([
      {
        key: 'five_hour',
        kind: 'five-hour',
        label: '5-hour window',
        usedPercent: 33,
        resetsAt: FIVE_RESET,
        severity: 'normal',
        readAt: NOW,
      },
    ]);
    expect(notified()).toBe(1);
    expect(notes()).toHaveLength(0);
  });
});

describe('the notification', () => {
  test('once per window and reset period; a refusal folds into it; a new period raises again', async () => {
    let next = limitsRead(92, NOW);
    const { service, clock } = serviceWith({ readAlone: async () => next });
    await service.refresh();
    expect(notes().map((n) => [n.kind, n.title, n.severity])).toEqual([
      [
        'plan-limit',
        `Plan limit: the 5-hour window is at 92%, resets at ${resetClock(FIVE_RESET, NOW)}`,
        'warning',
      ],
    ]);
    // Higher, later in the same period: nothing new.
    clock.now += READ_EVERY_MS;
    next = limitsRead(96, clock.now);
    await service.refresh();
    expect(notes()).toHaveLength(1);
    // Refused: the same notification says so.
    service.limit({
      status: 'rejected',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: null,
    });
    expect(notes()).toHaveLength(1);
    expect(notes()[0]?.title).toBe(
      `Plan limit: the 5-hour window is used up, resets at ${resetClock(FIVE_RESET, clock.now)}`,
    );
    service.limit({
      status: 'rejected',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: null,
    });
    expect(notes()).toHaveLength(1);
    // The window reset; the next period near its limit is told again.
    clock.now = FIVE_RESET + MINUTE;
    next = limitsRead(93, clock.now, FIVE_RESET + 5 * HOUR);
    await service.refresh();
    expect(notes()).toHaveLength(2);
  });

  test('below planLimitsWarnAt nothing; Claude Code’s own warning always; 0 only that', () => {
    const { service } = serviceWith();
    service.limit({
      status: 'allowed',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: 89,
    });
    expect(notes()).toHaveLength(0);
    service.limit({
      status: 'allowed_warning',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: 80,
    });
    expect(notes()).toHaveLength(1);
    setSettings(db, { planLimitsWarnAt: 0 });
    service.limit({
      status: 'allowed',
      resetsAt: WEEK_RESET,
      rateLimitType: 'seven_day',
      usedPercent: 99,
    });
    expect(notes()).toHaveLength(1);
  });
});

// ------------------------------------------------------------ the route

describe('GET /api/usage/limits', () => {
  test('the latest read or why none; refresh=1 reads, at most once per 5 minutes', async () => {
    let reads = 0;
    const { service } = serviceWith({
      readAlone: async () => {
        reads++;
        return limitsRead(71, NOW);
      },
    });
    const app = createApp({
      db,
      hub: new ChangeHub(5),
      webRoot: join(HOME, 'no-web'),
      planLimits: service,
    });
    const first = (await (await app.request('/api/usage/limits')).json()) as PlanLimitsResponse;
    expect(first.reason).toBe('not-read');
    expect(first.limits).toBeNull();
    expect(first.warnAt).toBe(90);
    expect(reads).toBe(0);
    const res = await app.request('/api/usage/limits?refresh=1');
    expect(res.status).toBe(200);
    const read = (await res.json()) as PlanLimitsResponse;
    expect(read.limits?.windows.map((w) => w.usedPercent)).toEqual([71, 30]);
    await app.request('/api/usage/limits?refresh=1');
    expect(reads).toBe(1);
  });

  test('without the service: not read', async () => {
    const app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
    const body = (await (await app.request('/api/usage/limits')).json()) as PlanLimitsResponse;
    expect(body.reason).toBe('not-read');
  });
});
