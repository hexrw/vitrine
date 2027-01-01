// The plan's limits (docs/usage.md, "Plan limits"): the adapter over the Agent SDK's experimental
// usage method and its rate-limit event (src/core/agent/limits.ts), the driver's watcher, the
// server's service with its refresh rules on a fake clock and its notification
// (src/server/limits.ts), and GET /api/usage/limits. No real SDK or claude: fakes throughout.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
import {
  AccountsFile,
  accountsOfClaudeSwap,
  expandPath,
  knownPlaces,
} from '../src/core/agent/limits-file.ts';
import { type Db, open } from '../src/core/db.ts';
import { listInbox } from '../src/core/inbox.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import {
  KEPT_KEY,
  LONG_EVERY_MS,
  loadKept,
  type PlanLimitsOptions,
  PlanLimitsService,
  planLimitsLine,
  planLimitsLines,
  READ_EVERY_MS,
  REFRESH_EVERY_MS,
  resetClock,
} from '../src/server/limits.ts';
import { accountKey, accountLabel, toldApart } from '../src/shared/plan-accounts.ts';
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

  test('while a long-living session goes on: every 30 minutes, page or not, and not with limits off', async () => {
    let reads = 0;
    const { service, clock } = serviceWith({
      clients: () => 0,
      readAlone: async () => {
        reads++;
        return limitsRead(20, clock.now);
      },
    });
    expect(service.active()).toBeNull();
    expect(await service.whileGoing()).toBe(true);
    expect(service.active()?.windows.length).toBeGreaterThan(0);
    clock.now += LONG_EVERY_MS - 1;
    expect(await service.whileGoing()).toBe(false);
    clock.now += 1;
    expect(await service.whileGoing()).toBe(true);
    setSettings(db, { planLimits: false });
    clock.now += LONG_EVERY_MS;
    expect(await service.whileGoing()).toBe(false);
    expect(reads).toBe(2);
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
  test('its reset’s time follows the Clock setting', () => {
    const at = new Date(2026, 11, 18, 14, 0).getTime();
    const same = new Date(2026, 11, 18, 9, 0).getTime();
    const before = new Date(2026, 11, 17, 9, 0).getTime();
    expect(resetClock(at, same)).toBe('14:00');
    expect(resetClock(at, same, { timeFormat: '12h' })).toBe('2:00 PM');
    expect(resetClock(at, before, { timeFormat: '24h' })).toBe('Fri 14:00');
  });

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
    // It leads to the screen with every subscription.
    expect(listInbox(db).notifications[0]?.about).toMatchObject({ path: '/usage/limits' });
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
      findSession: async () => null,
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
    const app = createApp({
      db,
      hub: new ChangeHub(5),
      webRoot: join(HOME, 'no-web'),
      findSession: async () => null,
    });
    const body = (await (await app.request('/api/usage/limits')).json()) as PlanLimitsResponse;
    expect(body.reason).toBe('not-read');
  });
});

// ------------------------------------------------------------ several accounts

const ADA = 'ada@example.com';
const GRACE = 'grace@example.com';

/** limitsRead, as a read that names the login it ran on. */
function readAs(email: string, five: number, at: number, fiveReset = FIVE_RESET): PlanLimitsRead {
  const r = limitsRead(five, at, fiveReset);
  if (!r.ok) return r;
  const named = { email };
  return {
    ok: true,
    limits: {
      ...r.limits,
      account: email,
      accountKey: accountKey(named),
      accountLabel: accountLabel(named),
    },
  };
}

/** A service whose reads give what `next` holds at the time. */
function accountsService(over: Partial<PlanLimitsOptions> = {}) {
  const box: { next: PlanLimitsRead } = { next: readAs(ADA, 40, NOW) };
  const made = serviceWith({ readAlone: async () => box.next, ...over });
  /** Reads `read` as the owner's Refresh would, 5 minutes after the last. */
  const readNow = async (read: PlanLimitsRead) => {
    box.next = read;
    made.clock.now += READ_EVERY_MS;
    await made.service.refresh();
  };
  return { ...made, readNow };
}

describe('several accounts', () => {
  test('the one-reading row of an older build loads as the first account, its notices kept', () => {
    const limits = readAs(ADA, 92, NOW);
    if (!limits.ok) throw new Error('not ok');
    const { accountKey: _k, accountLabel: _l, ...old } = limits.limits;
    const told = { 'plan-limit:five_hour:123': { level: 'near', until: FIVE_RESET } };
    db.insert(t.settings)
      .values({
        key: KEPT_KEY,
        value: JSON.stringify({ limits: old, reason: null, checkedAt: NOW, told }),
        updatedAt: NOW,
      })
      .run();
    const kept = loadKept(db);
    expect(kept.accounts).toEqual([{ key: ADA, label: 'ad…@example.com', limits: old }]);
    expect(kept.active).toBe(ADA);
    expect(kept.told).toEqual({
      [`plan-limit:${ADA}:five_hour:123`]: { level: 'near', until: FIVE_RESET },
    });
    const r = serviceWith().service.response();
    expect(r.limits).toEqual(old);
    expect(r.accounts?.map((a) => [a.key, a.label, a.active, a.source])).toEqual([
      [ADA, 'ad…@example.com', true, 'sdk'],
    ]);
  });

  test('a change of login keeps the other account’s reading; both survive a restart', async () => {
    const { service, clock, readNow } = accountsService();
    await service.refresh();
    const adaAt = clock.now;
    await readNow(readAs(GRACE, 20, clock.now + READ_EVERY_MS));
    const r = service.response();
    expect(r.limits?.accountKey).toBe(GRACE);
    expect(r.accounts?.map((a) => [a.key, a.active, a.readAt])).toEqual([
      [GRACE, true, clock.now],
      [ADA, false, adaAt],
    ]);
    expect(r.accounts?.[1]?.windows[0]?.usedPercent).toBe(40);
    const again = serviceWith({ at: clock }).service.response();
    expect(again.accounts).toEqual(r.accounts);
    const lines = await planLimitsLines(db, { now: clock.now });
    expect(lines[0]).toBe('2 accounts known');
    expect(lines[1]).toStartWith('gr…@example.com (active): read 0 min ago, highest 30%');
    expect(lines[2]).toStartWith('ad…@example.com: read 5 min ago, highest 40%');
    // A read that names no login, with two known: kept apart as an unknown account.
    await readNow(limitsRead(70, clock.now + READ_EVERY_MS));
    expect(service.response().accounts?.map((a) => [a.key, a.label, a.active])).toEqual([
      ['unknown', null, true],
      [ADA, 'ad…@example.com', false],
      [GRACE, 'gr…@example.com', false],
    ]);
  });

  test('a read that names no login updates the one account known', async () => {
    const { service, clock, readNow } = accountsService();
    await service.refresh();
    await readNow(limitsRead(66, clock.now + READ_EVERY_MS));
    const r = service.response();
    expect(r.accounts?.map((a) => [a.key, a.label, a.active])).toEqual([
      [ADA, 'ad…@example.com', true],
    ]);
    expect(r.accounts?.[0]?.windows[0]?.usedPercent).toBe(66);
  });

  test('a window whose reset has passed shows as reset, never its old share', async () => {
    const { service, clock, readNow } = accountsService();
    await readNow(readAs(ADA, 80, NOW));
    await readNow(readAs(GRACE, 20, clock.now, FIVE_RESET + 5 * HOUR));
    clock.now = FIVE_RESET + MINUTE;
    const ada = service.response().accounts?.find((a) => a.key === ADA);
    expect(ada?.windows[0]).toMatchObject({ key: 'five_hour', usedPercent: 0, severity: null });
    expect(ada?.windows[0]?.resetsAt).toBe(FIVE_RESET);
    // The week has not reset: its share stays.
    expect(ada?.windows[1]?.usedPercent).toBe(30);
    expect((await planLimitsLines(db, { now: clock.now }))[2]).toContain('highest 30%');
  });

  test('a rate-limit event updates the active account only', async () => {
    const { service, clock, readNow } = accountsService();
    await readNow(readAs(ADA, 40, NOW));
    await readNow(readAs(GRACE, 20, clock.now));
    service.limit({
      status: 'allowed',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: 77,
    });
    const r = service.response();
    expect(r.accounts?.find((a) => a.key === GRACE)?.windows[0]?.usedPercent).toBe(77);
    expect(r.accounts?.find((a) => a.key === ADA)?.windows[0]?.usedPercent).toBe(40);
    expect(r.limits?.windows[0]?.usedPercent).toBe(77);
  });

  test('notices per account, naming it; none from an old reading of an account not active', async () => {
    setSettings(db, { planLimitsWarnAt: 95 });
    const { service, clock, readNow } = accountsService();
    await readNow(readAs(ADA, 92, NOW));
    expect(notes()).toHaveLength(0);
    await readNow(readAs(GRACE, 93, clock.now));
    setSettings(db, { planLimitsWarnAt: 90 });
    // Grace's window is near now; Ada's old 92% raises nothing.
    service.limit({
      status: 'allowed',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: 93,
    });
    expect(notes().map((n) => [n.title, n.key])).toEqual([
      [
        `Plan limit, gr…@example.com: the 5-hour window is at 93%, resets at ${resetClock(FIVE_RESET, clock.now)}`,
        `plan-limit:${GRACE}:five_hour:${Math.round(FIVE_RESET / (15 * MINUTE))}`,
      ],
    ]);
  });

  test('forget: an account not active goes, the active one cannot, an unknown one is not found', async () => {
    const { service, clock, readNow } = accountsService();
    await readNow(readAs(ADA, 40, NOW));
    await readNow(readAs(GRACE, 20, clock.now));
    expect(service.forget(GRACE)).toBe('active');
    expect(service.forget('nobody@example.com')).toBe('unknown');
    expect(service.forget(ADA)).toBe('forgotten');
    expect(service.response().accounts?.map((a) => a.key)).toEqual([GRACE]);
    expect(service.forget(ADA)).toBe('unknown');
    expect(loadKept(db).accounts.map((a) => a.key)).toEqual([GRACE]);
  });

  test('POST /api/usage/limits/forget: this machine only; 409 for the active account', async () => {
    const { service, clock, readNow } = accountsService();
    await readNow(readAs(ADA, 40, NOW));
    await readNow(readAs(GRACE, 20, clock.now));
    const app = createApp({
      db,
      hub: new ChangeHub(5),
      webRoot: join(HOME, 'no-web'),
      findSession: async () => null,
      planLimits: service,
    });
    const forget = (account: unknown, address = '127.0.0.1') =>
      app.request(
        '/api/usage/limits/forget',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account }),
        },
        { requestIP: () => ({ address }) },
      );
    expect((await forget(ADA, '192.168.1.20')).status).toBe(403);
    expect((await forget(3)).status).toBe(400);
    expect((await forget(GRACE)).status).toBe(409);
    const done = await forget(ADA);
    expect(done.status).toBe(200);
    expect(((await done.json()) as PlanLimitsResponse).accounts?.map((a) => a.key)).toEqual([
      GRACE,
    ]);
    expect((await forget(ADA)).status).toBe(404);
  });
});

// ------------------------------------------------------------ the accounts file

/** A cache file as claude-swap writes it, with invented accounts. */
function swapCache(
  accounts: { email: string; at: number; five: number; week?: number; org?: string }[],
): string {
  const window = (pct: number, at: number) => ({
    pct,
    resets_at: new Date(at).toISOString(),
    countdown: '4h',
    clock: '14:00',
  });
  return JSON.stringify({
    schemaVersion: 1,
    accounts: Object.fromEntries(
      accounts.map((a, i) => [
        String(i + 1),
        {
          email: a.email,
          organizationUuid: a.org ?? `0000000${i}-aaaa-4bbb-8ccc-dddddddddddd`,
          claimId: null,
          claimUntil: 0,
          consecutiveFailures: 0,
          lastError: null,
          lastGood: {
            five_hour: window(a.five, FIVE_RESET),
            seven_day: window(a.week ?? 10, WEEK_RESET),
            scoped: [{ name: 'Fable', ...window(12, WEEK_RESET) }],
          },
          fetchedAt: a.at / 1000,
          nextPollAt: a.at / 1000 + 300,
          pollIntervalS: 300,
          last429At: 0,
        },
      ]),
    ),
  });
}

const FILE_DIR = join(HOME, 'switcher');
const FILE = join(FILE_DIR, 'usage.json');

/** Writes the cache file with this modification time. */
function writeCache(text: string, mtime: number): void {
  mkdirSync(FILE_DIR, { recursive: true });
  writeFileSync(FILE, text);
  utimesSync(FILE, mtime / 1000, mtime / 1000);
}

/** An accounts file whose `~` is the test's home, counting its reads. */
function countedFile() {
  let reads = 0;
  const file = new AccountsFile({
    home: () => HOME,
    read: async (path) => {
      reads++;
      return await Bun.file(path).text();
    },
  });
  return { file, reads: () => reads };
}

describe('the accounts file', () => {
  test('claude-swap’s cache: every account with its windows; fields checked, the rest unread', () => {
    const read = accountsOfClaudeSwap(
      JSON.parse(swapCache([{ email: 'Ada@Example.com', at: NOW - MINUTE, five: 42.5 }])),
      NOW,
    );
    expect(read).toEqual({
      ok: true,
      accounts: [
        {
          key: ADA,
          label: 'Ad…@Example.com',
          limits: {
            readAt: NOW - MINUTE,
            plan: null,
            windows: [
              {
                key: 'five_hour',
                kind: 'five-hour',
                label: '5-hour window',
                usedPercent: 42.5,
                resetsAt: FIVE_RESET,
                severity: null,
                readAt: NOW - MINUTE,
              },
              {
                key: 'seven_day',
                kind: 'weekly',
                label: 'Weekly',
                usedPercent: 10,
                resetsAt: WEEK_RESET,
                severity: null,
                readAt: NOW - MINUTE,
              },
              {
                key: 'model:Fable',
                kind: 'weekly-model',
                label: 'Fable',
                usedPercent: 12,
                resetsAt: WEEK_RESET,
                severity: null,
                readAt: NOW - MINUTE,
              },
            ],
          },
        },
      ],
      unread: [],
    });
    // One e-mail in two organizations: two accounts, told apart.
    const twice = accountsOfClaudeSwap(
      JSON.parse(
        swapCache([
          { email: ADA, at: NOW, five: 1, org: '11111111-aaaa-4bbb-8ccc-dddddddddddd' },
          { email: ADA, at: NOW, five: 2, org: '22222222-aaaa-4bbb-8ccc-dddddddddddd' },
        ]),
      ),
      NOW,
    );
    expect(twice.ok && twice.accounts.map((a) => a.key)).toEqual([
      `${ADA}#11111111`,
      `${ADA}#22222222`,
    ]);
    // Bad fields are left out; a file without accounts is foreign.
    const bad = JSON.parse(swapCache([{ email: ADA, at: NOW, five: 1 }]));
    bad.accounts['2'] = { email: 'not an e-mail', lastGood: {}, fetchedAt: 1 };
    bad.accounts['3'] = { email: GRACE, lastGood: { five_hour: { pct: 'x' } }, fetchedAt: 1 };
    bad.accounts['4'] = { email: 'lin@example.org', lastGood: null };
    // A row without a reading beside one that has one is the same account, under the same key.
    bad.accounts['5'] = { email: ADA, organizationUuid: '55555555-aaaa', lastGood: null };
    const checked = accountsOfClaudeSwap(bad, NOW);
    expect(checked.ok && checked.accounts.map((a) => a.key)).toEqual([ADA]);
    // Known by name, with nothing read that could be used: told of, with no figure.
    expect(checked.ok && checked.unread).toEqual([
      { key: GRACE, label: 'gr…@example.com' },
      { key: 'lin@example.org', label: 'li…@example.org' },
    ]);
    expect(accountsOfClaudeSwap({ something: 'else' }, NOW).ok).toBe(false);
    expect(accountsOfClaudeSwap([], NOW).ok).toBe(false);
    expect(expandPath('~/x/usage.json', '/Users/me')).toBe('/Users/me/x/usage.json');
    expect(expandPath('x/usage.json', '/Users/me')).toBeNull();
  });

  test('off while the setting is empty: nothing read', async () => {
    writeCache(swapCache([{ email: GRACE, at: NOW, five: 5 }]), NOW);
    const { file, reads } = countedFile();
    const { service } = serviceWith({ accountsFile: file });
    expect(await service.poll()).toBe(false);
    expect(reads()).toBe(0);
    const r = service.response();
    expect(r.accounts).toEqual([]);
    expect(r.accountsFileProblem).toBeNull();
  });

  test('merged by account: the newer reading wins, the file never makes one active', async () => {
    setSettings(db, { planLimitsAccountsFile: '~/switcher/usage.json' });
    writeCache(
      swapCache([
        { email: ADA, at: NOW - 10 * MINUTE, five: 10 },
        { email: GRACE, at: NOW - 2 * MINUTE, five: 5 },
      ]),
      NOW - MINUTE,
    );
    const { file } = countedFile();
    const { service, clock } = serviceWith({
      accountsFile: file,
      readAlone: async () => readAs(ADA, 40, clock.now),
    });
    await service.refresh();
    expect(await service.poll()).toBe(true);
    let r = service.response();
    expect(r.accounts?.map((a) => [a.key, a.active, a.source, a.windows[0]?.usedPercent])).toEqual([
      [ADA, true, 'sdk', 40],
      [GRACE, false, 'file', 5],
    ]);
    // The file's reading of Ada is newer now: it wins, and Ada stays the active account.
    clock.now += 2 * MINUTE;
    writeCache(
      swapCache([
        { email: ADA, at: clock.now - 30_000, five: 55 },
        { email: GRACE, at: NOW - 2 * MINUTE, five: 5 },
      ]),
      clock.now,
    );
    expect(await service.poll()).toBe(true);
    r = service.response();
    expect(r.accounts?.[0]).toMatchObject({ key: ADA, active: true, source: 'file' });
    expect(r.accounts?.[0]?.windows[0]?.usedPercent).toBe(55);
    expect(r.limits?.windows[0]?.usedPercent).toBe(55);
    expect(r.accountsFileProblem).toBeNull();
    // A file account can be forgotten; its older readings stay out.
    expect(service.forget(GRACE)).toBe('forgotten');
    expect(service.response().accounts?.map((a) => a.key)).toEqual([ADA]);
  });

  test('looked at once a minute at most, and read only when its modification time changed', async () => {
    setSettings(db, { planLimitsAccountsFile: FILE });
    writeCache(swapCache([{ email: GRACE, at: NOW, five: 5 }]), NOW - MINUTE);
    const { file, reads } = countedFile();
    const { service, clock } = serviceWith({ accountsFile: file });
    await service.poll();
    expect(reads()).toBe(1);
    clock.now += 30_000;
    writeCache(swapCache([{ email: GRACE, at: NOW, five: 6 }]), NOW);
    await service.poll();
    expect(reads()).toBe(1);
    // A minute on, the same modification time: not read again.
    utimesSync(FILE, (NOW - MINUTE) / 1000, (NOW - MINUTE) / 1000);
    clock.now += MINUTE;
    expect(await service.poll()).toBe(false);
    expect(reads()).toBe(1);
    // Changed: read.
    utimesSync(FILE, (NOW + MINUTE) / 1000, (NOW + MINUTE) / 1000);
    clock.now += MINUTE;
    expect(await service.poll()).toBe(true);
    expect(reads()).toBe(2);
    expect(service.response().accounts?.[0]?.windows[0]?.usedPercent).toBe(6);
  });

  test('a file that cannot be read or is foreign: no accounts from it, one plain doctor line', async () => {
    setSettings(db, { planLimitsAccountsFile: FILE });
    writeCache('{"not": "a cache"', NOW);
    const { file } = countedFile();
    const { service, clock } = serviceWith({
      accountsFile: file,
      readAlone: async () => readAs(ADA, 40, clock.now),
    });
    await service.refresh();
    await service.poll();
    const r = service.response();
    expect(r.accounts?.map((a) => a.key)).toEqual([ADA]);
    expect(r.accountsFileProblem).toBe('it is not an account switcher’s cache file Vitrine knows');
    const lines = await planLimitsLines(db, { now: clock.now, accountsFile: countedFile().file });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(
      'accounts file not used: it is not an account switcher’s cache file Vitrine knows',
    );
    rmSync(FILE);
    clock.now += MINUTE;
    await service.poll();
    expect(service.response().accountsFileProblem).toContain('cannot be read');
  });
});

test('two e-mails that shorten to the same are told apart', () => {
  const labels = (keys: string[]) =>
    toldApart(keys.map((key) => ({ key, label: accountLabel({ email: key }) }))).map(
      (a) => a.label,
    );
  expect(labels(['ada.one@example.com', 'ada.two@example.com', GRACE])).toEqual([
    'ad…ne@example.com',
    'ad…wo@example.com',
    'gr…@example.com',
  ]);
  expect(labels(['ada.one@example.com', GRACE])).toEqual(['ad…@example.com', 'gr…@example.com']);
});

describe('the file found at a switcher’s own place', () => {
  const FOUND = join(HOME, '.claude-swap-backup', 'cache', 'usage.json');
  const write = (path: string, text: string) => {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  };
  afterEach(() => {
    rmSync(join(HOME, '.claude-swap-backup'), { recursive: true, force: true });
    rmSync(join(HOME, '.local'), { recursive: true, force: true });
  });
  const reader = (platform = 'darwin') => new AccountsFile({ home: () => HOME, platform });

  test('with no file named every subscription it holds shows, and the page is told which file', async () => {
    write(FOUND, swapCache([{ email: GRACE, at: NOW - MINUTE, five: 5 }]));
    const { service } = serviceWith({ accountsFile: reader() });
    expect(await service.poll()).toBe(true);
    const r = service.response();
    expect(r.accounts?.map((a) => [a.key, a.active, a.source])).toEqual([[GRACE, false, 'file']]);
    expect(r.accountsFrom).toEqual({
      path: '~/.claude-swap-backup/cache/usage.json',
      found: true,
    });
  });

  test('nothing there is nothing wrong; a file there that is not one says so', async () => {
    const { service, clock } = serviceWith({ accountsFile: reader() });
    expect(await service.poll()).toBe(false);
    expect(service.response()).toMatchObject({
      accounts: [],
      accountsFrom: null,
      accountsFileProblem: null,
    });
    write(FOUND, '[]');
    clock.now += MINUTE;
    await service.poll();
    expect(service.response().accountsFileProblem).toContain('not an account switcher');
  });

  test('the switch off looks at nothing; a file named by hand wins over the found one', async () => {
    write(FOUND, swapCache([{ email: GRACE, at: NOW - MINUTE, five: 5 }]));
    setSettings(db, { planLimitsFindAccounts: false });
    const { service, clock } = serviceWith({ accountsFile: reader() });
    expect(await service.poll()).toBe(false);
    expect(service.response().accounts).toEqual([]);
    // Turned on, it is looked at at once; then another is named, and only that one is read.
    setSettings(db, { planLimitsFindAccounts: true });
    expect(await service.poll()).toBe(true);
    writeCache(swapCache([{ email: ADA, at: NOW - MINUTE, five: 7 }]), clock.now);
    setSettings(db, { planLimitsAccountsFile: FILE });
    expect(await service.poll()).toBe(true);
    const r = service.response();
    expect(r.accounts?.map((a) => a.key)).toEqual([ADA]);
    expect(r.accountsFrom).toEqual({ path: FILE, found: false });
  });

  test('on Linux: the data folder first, then the older place', () => {
    expect(knownPlaces('/home/me', 'linux').map((p) => p.said)).toEqual([
      '~/.local/share/claude-swap/cache/usage.json',
      '~/.claude-swap-backup/cache/usage.json',
    ]);
    expect(knownPlaces('/home/me', 'linux', '/data')[0]?.path).toBe(
      '/data/claude-swap/cache/usage.json',
    );
    expect(knownPlaces('/Users/me', 'darwin').map((p) => p.path)).toEqual([
      '/Users/me/.claude-swap-backup/cache/usage.json',
    ]);
  });

  test('an account with no reading is listed until something reads it, and not once forgotten', async () => {
    const cache = JSON.parse(swapCache([{ email: GRACE, at: NOW, five: 5 }]));
    cache.accounts['9'] = { email: ADA, lastGood: null };
    write(FOUND, JSON.stringify(cache));
    const { service } = serviceWith({
      accountsFile: reader(),
      readAlone: async () => readAs(ADA, 40, NOW),
    });
    await service.poll();
    expect(service.response().unread).toEqual([{ key: ADA, label: 'ad…@example.com' }]);
    expect(service.response().activeReadAt).toBeNull();
    await service.refresh();
    expect(service.response().unread).toEqual([]);
    expect(service.response().activeReadAt).toBe(NOW);
  });

  test('a found file lets no held work go; a named one does', async () => {
    const text = swapCache([{ email: GRACE, at: NOW - MINUTE, five: 5 }]);
    write(FOUND, text);
    writeCache(text, NOW);
    const { service, clock } = serviceWith({
      accountsFile: reader(),
      readAlone: async () => readAs(ADA, 95, clock.now),
    });
    await service.refresh();
    await service.poll();
    expect(service.response().accounts).toHaveLength(2);
    expect(service.held('routine')).toMatchObject({ about: 'five-hour' });
    setSettings(db, { planLimitsAccountsFile: FILE });
    await service.poll();
    expect(service.held('routine')).toBeNull();
  });
});

describe('the forecast and the kept share', () => {
  const at = (used: number, readAt: number): PlanLimitsRead => limitsRead(used, readAt);

  test('a few readings are kept across a restart and give each window its rate', async () => {
    const { service, clock } = serviceWith({ readOpen: async () => at(20, clock.now) });
    const read = async (used: number) => {
      service.o.readOpen = async () => at(used, clock.now);
      service.turnOpened({}, { apiKey: false });
      await service.settled();
    };
    await read(20);
    clock.now += 30 * MINUTE;
    await read(50);
    // 30 points in half an hour: the other 50 take 50 minutes.
    const five = (s: PlanLimitsService) =>
      s.response().accounts?.[0]?.windows.find((w) => w.kind === 'five-hour');
    expect(five(service)?.forecast).toMatchObject({
      says: 'runs-out',
      emptyAt: clock.now + 50 * MINUTE,
    });
    const again = serviceWith({ at: clock }).service;
    expect(five(again)?.forecast?.emptyAt).toBe(clock.now + 50 * MINUTE);
  });

  test('a session a limit stopped tells the reading, unless it was another account’s window', async () => {
    const { service, clock } = serviceWith();
    service.turnOpened({}, { apiKey: false });
    service.limit({
      status: 'allowed',
      resetsAt: FIVE_RESET,
      rateLimitType: 'five_hour',
      usedPercent: 40,
    });
    const used = () => service.response().limits?.windows[0]?.usedPercent;
    service.stopped({ window: 'five_hour', resetsAt: FIVE_RESET + 2 * HOUR });
    expect(used()).toBe(40);
    expect(service.held('routine')).toBeNull();
    service.stopped({ window: 'five_hour', resetsAt: FIVE_RESET });
    expect(used()).toBe(100);
    expect(service.held('routine')).toMatchObject({ about: 'five-hour', until: FIVE_RESET });
    expect(service.response().held).toMatchObject({ left: 0 });
    clock.now = FIVE_RESET;
    expect(service.held('routine')).toBeNull();
  });

  test('a session through the Agent SDK tells the reading what its limit event says', async () => {
    const { service, clock } = serviceWith();
    service.turnOpened({}, { apiKey: false });
    const event = { resetsAt: FIVE_RESET, rateLimitType: 'five_hour' };
    const window = () => service.response().limits?.windows[0];
    const from = clock.now;
    service.heard({ ...event, status: 'allowed', usedPercent: 40 }, from);
    expect(window()).toMatchObject({ usedPercent: 40, severity: 'normal', readAt: from });
    clock.now += MINUTE;
    // Nothing new, another account's, one that reset, one without a reset, one from before.
    service.heard({ ...event, status: 'allowed', usedPercent: null }, clock.now);
    const other = FIVE_RESET + 2 * HOUR;
    service.heard({ ...event, resetsAt: other, status: 'rejected', usedPercent: null }, clock.now);
    service.heard({ ...event, resetsAt: from, status: 'rejected', usedPercent: null }, clock.now);
    service.heard({ ...event, resetsAt: null, status: 'rejected', usedPercent: null }, clock.now);
    service.heard({ ...event, status: 'allowed', usedPercent: 12 }, from - MINUTE);
    expect(window()).toMatchObject({ usedPercent: 40, readAt: from });
    service.heard({ ...event, status: 'rejected', usedPercent: null }, clock.now);
    expect(window()).toMatchObject({ usedPercent: 100, severity: 'critical', readAt: clock.now });
    expect(service.held('routine')).toMatchObject({ about: 'five-hour', until: FIVE_RESET });
  });
});
