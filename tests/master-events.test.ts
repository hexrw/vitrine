// The master acting on events (src/server/master/events.ts, switch.ts, docs/master.md "Acting on
// events"): each rule as a pure function, the entries posted with their cards and with no model,
// folding, the caps, the setting and the stop switch, the sessions never looked at, open cards
// going stale on Off, an unasked run's tools, and `vitrine master`. The Agent SDK is a fake that
// counts its calls: none is expected. The store is a temporary one; nothing reads ~/.claude.
import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { MASTER_FOLDER } from '../src/core/sessions.ts';
import { getSettings, resetSettings, setSettings } from '../src/core/settings.ts';
import type { MasterActs, MasterAnswers } from '../src/server/master/acts.ts';
import {
  cacheRule,
  considered,
  type EventFacts,
  failedRule,
  heavyRule,
  SETTLE_MS,
  waitingRule,
} from '../src/server/master/events.ts';
import { Master, type MasterOptions } from '../src/server/master/service.ts';
import { switchActs } from '../src/server/master/switch.ts';
import { masterTools } from '../src/server/master/tools.ts';
import type {
  ChatRequest,
  HostedSession,
  MasterCard,
  MasterMessage,
  MasterState,
} from '../src/shared/types.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const cli = makeCli('vitrine-master-events-', 'unused');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
process.env.HOME = join(cli.home, 'home');
mkdirSync(process.env.HOME, { recursive: true });
const db: Db = open();
const FOLDER = join(cli.home, MASTER_FOLDER);
const SHOP = join(cli.home, 'work', 'shop');
mkdirSync(SHOP, { recursive: true });

afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.now();
let clock = NOW;

function hosted(fields: Partial<HostedSession> & { id: string }): HostedSession {
  return {
    title: null,
    cwd: SHOP,
    claudeSessionId: null,
    backing: 'terminal',
    state: 'running',
    position: 0,
    origin: 'new',
    originRef: null,
    pid: null,
    exitCode: null,
    cols: null,
    rows: null,
    createdAt: NOW - 5 * HOUR,
    updatedAt: NOW - 5 * HOUR,
    startedAt: null,
    exitedAt: null,
    lastAttachedAt: null,
    status: null,
    waitingFor: null,
    viewers: 0,
    activeAt: NOW - HOUR,
    keepAwake: false,
    archivedAt: null,
    ...fields,
  };
}

function request(fields: Partial<ChatRequest> & { id: string; sessionId: string }): ChatRequest {
  return {
    kind: 'permission',
    tool: 'Bash',
    target: 'rm -rf build',
    detail: null,
    suggestions: [],
    questions: null,
    plan: null,
    mode: 'default',
    at: clock,
    until: clock + HOUR,
    ...fields,
  };
}

const SID = {
  waits: '0193b000-0000-7000-8000-00000000e001',
  heavy: '0193b000-0000-7000-8000-00000000e002',
};

/** A session waiting on a permission prompt the hooks hold. */
const waits = () =>
  hosted({
    id: 'h-waits',
    title: 'Notes',
    claudeSessionId: SID.waits,
    status: 'waiting',
    statusAt: clock - MIN,
    waitingFor: 'Allow Bash: rm -rf build?',
  });
/** A session that crashed. */
const crashed = () =>
  hosted({
    id: 'h-crashed',
    title: 'Docs sweep',
    state: 'exited',
    exitReason: 'crashed',
    exitCode: 1,
    exitedAt: clock - 2 * MIN,
  });
/** A running session flagged for heavy use. */
const heavy = () =>
  hosted({
    id: 'h-heavy',
    title: 'Billing rework',
    claudeSessionId: SID.heavy,
    status: 'busy',
    heavy: { factor: 4.2, step: 2, agentId: null },
  });

let HOSTED: HostedSession[] = [];
let REQUESTS: ChatRequest[] = [];
let sdkCalls = 0;

const acts: MasterActs = {
  async wake() {},
  async stop() {},
  async sleep() {},
  async compact() {},
  async archive() {},
  async keepAwake() {},
  async rename() {},
  async worktree() {
    return SHOP;
  },
  async start() {
    throw new Error('no start in these tests');
  },
  async prompt() {
    throw new Error('no prompt in these tests');
  },
};

const answers: MasterAnswers = {
  requests: () => REQUESTS,
  answer() {
    return { outcome: 'answered', ended: null };
  },
  async deliver() {},
};

function masterWith(options: Partial<MasterOptions> = {}): Master {
  return new Master({
    db,
    notify: () => {},
    hosted: async () => HOSTED,
    acts,
    answers,
    sdk: async () => {
      sdkCalls++;
      throw new Error('events never call a model');
    },
    claude: async () => ({ ok: true, path: '/usr/bin/false', version: '2.1.400' }),
    now: () => clock,
    folder: FOLDER,
    watchEveryMs: 60_000,
    eventsEveryMs: 0,
    ...options,
  });
}

const entries = (s: MasterState): MasterMessage[] =>
  (s.conversation?.messages ?? []).filter((m) => m.role === 'event');
const cardsOf = (s: MasterState): MasterCard[] => entries(s).flatMap((m) => m.cards);

beforeEach(() => {
  clock += 2 * 24 * HOUR;
  resetSettings(db, null);
  setSettings(db, { masterActs: 'events' });
  for (const table of [
    t.masterEvents,
    t.masterCards,
    t.masterMessages,
    t.masterConversations,
    t.masterWatches,
  ]) {
    db.delete(table).run();
  }
  HOSTED = [];
  REQUESTS = [];
  sdkCalls = 0;
});

const facts = (fields: Partial<EventFacts> = {}): EventFacts => ({
  now: clock,
  requests: REQUESTS,
  waiting: new Map(),
  settings: getSettings(db),
  ...fields,
});

// ---------------------------------------------------------------- the rules

describe('the rules, each a pure function', () => {
  test('waiting: a held permission gets an answer card with no suggestion; a fresh status waits', () => {
    REQUESTS = [request({ id: 'r1', sessionId: SID.waits })];
    const entry = waitingRule(waits(), facts());
    expect(entry?.kind).toBe('waiting');
    expect(entry?.text).toBe('Allow Bash: rm -rf build?');
    expect(entry?.card?.kind).toBe('answer_permission');
    expect(entry?.card?.payload.answer?.request).toBe('r1');
    expect(entry?.card?.payload.answer?.answer).toBeNull();
    expect(entry?.card?.payload.answer?.asks).toBe('Bash: rm -rf build');
    // The hook's request may follow the status by a moment: the next read posts it.
    expect(waitingRule({ ...waits(), statusAt: clock - SETTLE_MS + 500 }, facts())).toBeNull();
    // Nothing held (its trust dialog, a prompt Vitrine does not hold): the line only.
    expect(waitingRule(waits(), facts({ requests: [] }))?.card).toBeNull();
    // A question dialog of two questions is left to To do.
    const two = request({
      id: 'r2',
      sessionId: SID.waits,
      kind: 'question',
      questions: [
        {
          question: 'Which?',
          header: null,
          multiSelect: false,
          options: [],
          answer: null,
          notes: null,
        },
        {
          question: 'And?',
          header: null,
          multiSelect: false,
          options: [],
          answer: null,
          notes: null,
        },
      ],
    });
    expect(waitingRule(waits(), facts({ requests: [two] }))?.card).toBeNull();
    // Working, or idle: nothing.
    expect(waitingRule({ ...waits(), status: 'busy' }, facts())).toBeNull();
  });

  test('failed: a crash proposes Continue (wake); a cut session that runs again gets the line only', () => {
    const entry = failedRule(crashed(), facts());
    expect(entry?.text).toBe('It ended unexpectedly (exit code 1).');
    expect(entry?.card?.kind).toBe('wake');
    expect(entry?.card?.payload.cold).toEqual({ tokens: null });
    const cut = hosted({
      id: 'h-cut',
      cutBusy: true,
      restartResumedAt: clock - MIN,
      status: 'idle',
    });
    expect(failedRule(cut, facts())?.text).toBe('A restart cut it off in the middle of a turn.');
    expect(failedRule(cut, facts())?.card).toBeNull();
    expect(failedRule({ ...cut, state: 'sleeping', status: null }, facts())?.card?.kind).toBe(
      'wake',
    );
    // Ended by /exit or stopped by someone: nothing.
    expect(failedRule({ ...crashed(), exitReason: 'exited' }, facts())).toBeNull();
    expect(failedRule({ ...crashed(), exitReason: 'stopped' }, facts())).toBeNull();
  });

  test('heavy: a running session over its usual proposes Sleep; one asleep is left alone', () => {
    const entry = heavyRule(heavy(), facts());
    expect(entry?.text).toStartWith('It costs 4x the usual so far.');
    expect(entry?.card?.kind).toBe('sleep');
    expect(entry?.signature).toBe('2:');
    expect(heavyRule({ ...heavy(), state: 'sleeping' }, facts())).toBeNull();
    expect(heavyRule({ ...heavy(), heavy: null }, facts())).toBeNull();
  });

  test('cache: answers waiting and less than ten minutes of cache left', () => {
    const cache = (left: number) => ({
      refreshedAt: clock - HOUR + left,
      expiresAt: clock + left,
      lifetimeMs: HOUR,
      lifetimeFrom: 'written' as const,
      tokens: 120_000,
    });
    const waiting = new Map([[SID.heavy, 2]]);
    const h = { ...heavy(), heavy: null, status: 'idle' as const, cache: cache(4 * MIN) };
    const entry = cacheRule(h, facts({ waiting }));
    expect(entry?.text).toBe(
      '2 answers wait for its next prompt and its cache runs out in 4 min; after that the next prompt reads 120k tokens again. Send them now from To do.',
    );
    expect(entry?.card).toBeNull();
    expect(cacheRule({ ...h, cache: cache(20 * MIN) }, facts({ waiting }))).toBeNull();
    expect(cacheRule({ ...h, cache: cache(-MIN) }, facts({ waiting }))).toBeNull();
    expect(cacheRule(h, facts())).toBeNull();
  });

  test('never a watched or archived session, nor the master’s own folder or Claude session', () => {
    const own = { folder: FOLDER, claudeSession: SID.heavy };
    expect(considered(waits(), new Set(), own)).toBe(true);
    expect(considered(waits(), new Set(['h-waits']), own)).toBe(false);
    expect(considered({ ...waits(), archivedAt: clock }, new Set(), own)).toBe(false);
    expect(considered({ ...waits(), cwd: FOLDER }, new Set(), own)).toBe(false);
    expect(considered(heavy(), new Set(), own)).toBe(false);
  });
});

// ------------------------------------------------------------------ posting

describe('posting into the chat', () => {
  test('each rule posts once, with its card, and no model; a repeat folds until it changes', async () => {
    HOSTED = [waits(), crashed(), heavy()];
    REQUESTS = [request({ id: 'r1', sessionId: SID.waits })];
    const master = masterWith();
    expect(await master.eventsTick()).toBe(3);
    const s = master.state();
    expect(entries(s).map((m) => m.note?.kind)).toEqual(['waiting', 'failed', 'heavy']);
    expect(entries(s).every((m) => m.startedBy === 'event')).toBe(true);
    expect(cardsOf(s).map((c) => [c.kind, c.state])).toEqual([
      ['answer_permission', 'open'],
      ['wake', 'open'],
      ['sleep', 'open'],
    ]);
    expect(entries(s)[0]?.note?.target.title).toBe('Notes');
    // The same again: folded.
    expect(await master.eventsTick()).toBe(0);
    // A restart remembers what was posted.
    expect(await masterWith().eventsTick()).toBe(0);
    // It waits again later, and the heavy use reached its next step: posted again.
    HOSTED = [
      { ...waits(), statusAt: clock - 10_000 },
      crashed(),
      { ...heavy(), heavy: { factor: 8, step: 3, agentId: null } },
    ];
    expect(await master.eventsTick()).toBe(2);
    expect(sdkCalls).toBe(0);
    await master.close();
  });

  test('the caps: per hour, then per day', async () => {
    setSettings(db, { masterEventsPerHour: 2 });
    HOSTED = [waits(), crashed(), heavy()];
    const master = masterWith();
    expect(await master.eventsTick()).toBe(2);
    expect(await master.eventsTick()).toBe(0);
    clock += HOUR + MIN;
    expect(await master.eventsTick()).toBe(1);
    await master.close();

    db.delete(t.masterEvents).run();
    setSettings(db, { masterEventsPerHour: 60, masterEventsPerDay: 1 });
    const daily = masterWith();
    expect(await daily.eventsTick()).toBe(1);
    // Within the hour's cap of 60, the day's cap of 1 holds the next one back.
    expect(await daily.eventsTick()).toBe(0);
    await daily.close();
  });

  test('nothing unless Also on events, the master on and the switch on', async () => {
    HOSTED = [waits(), crashed(), heavy()];
    const master = masterWith();
    setSettings(db, { masterActs: 'spoken' });
    expect(await master.eventsTick()).toBe(0);
    setSettings(db, { masterActs: 'events', master: false });
    expect(await master.eventsTick()).toBe(0);
    setSettings(db, { master: true });
    master.off();
    expect(await master.eventsTick()).toBe(0);
    expect(entries(master.state())).toEqual([]);
    master.on();
    expect(master.state().acts).toBe('events');
    expect(await master.eventsTick()).toBe(3);
    await master.close();
  });

  test('never about a session a watch follows', async () => {
    HOSTED = [waits()];
    db.insert(t.masterWatches)
      .values({
        id: 'w1',
        hostedId: 'h-waits',
        title: 'Notes',
        actionId: null,
        messageId: null,
        since: clock - MIN,
        until: clock + HOUR,
        state: 'watching',
        busyAt: null,
        askedAt: null,
        endedAt: null,
      })
      .run();
    const master = masterWith();
    expect(await master.eventsTick()).toBe(0);
    await master.close();
  });
});

// ---------------------------------------------------------------- the switch

describe('the stop switch', () => {
  test('Off makes the open cards of events stale; Off from Settings too, at the next read', async () => {
    HOSTED = [heavy(), crashed()];
    const master = masterWith();
    await master.eventsTick();
    master.off();
    expect(cardsOf(master.state()).map((c) => c.state)).toEqual(['stale', 'stale']);
    expect(cardsOf(master.state())[0]?.outcome).toBe('the master was switched off');
    master.on();

    HOSTED = [{ ...heavy(), heavy: { factor: 9, step: 3, agentId: null } }];
    await master.eventsTick();
    const open = cardsOf(master.state()).filter((c) => c.state === 'open');
    expect(open.length).toBe(1);
    setSettings(db, { masterActs: 'off' });
    expect(await master.eventsTick()).toBe(0);
    expect(cardsOf(master.state()).every((c) => c.state === 'stale')).toBe(true);
    await master.close();
  });

  test('On brings back the level before Off, When spoken to when nothing says', () => {
    expect(switchActs(db, false, clock)).toEqual({ acts: 'off', was: 'events', staled: 0 });
    expect(getSettings(db).masterActs).toBe('off');
    expect(switchActs(db, true, clock + 1).acts).toBe('events');
    db.delete(t.masterEvents).run();
    setSettings(db, { masterActs: 'off' });
    expect(switchActs(db, true, clock + 2).acts).toBe('spoken');
    // On when on changes nothing.
    expect(switchActs(db, true, clock + 3)).toEqual({ acts: 'spoken', was: 'spoken', staled: 0 });
  });
});

// ------------------------------------------------------------ unasked runs

describe('an unasked run', () => {
  test('gets no tool that writes to a session or changes a setting, with Act right away on too: the list, not the prompt', () => {
    setSettings(db, { masterConfirm: 'auto' });
    const message: MasterMessage = {
      id: 'm1',
      role: 'master',
      text: '',
      state: 'answering',
      at: clock,
      startedBy: 'event',
      picks: [],
      steps: [],
      rows: [],
      links: [],
      cards: [],
    };
    const tools = masterTools({
      db,
      now: () => clock,
      hosted: async () => HOSTED,
      notify: () => {},
      message,
      turn: { startedBy: 'event', text: '', picks: [], done: new Set() },
      acts,
      changed: () => {},
      watch: () => {},
    });
    const writes = [
      'send_message',
      'answer_question',
      'answer_permission',
      'answer_plan',
      'wake',
      'stop_turn',
      'sleep',
      'compact',
      'start_session',
      'archive',
      'keep_awake',
      'rename_session',
      'make_team',
      'send_when_idle',
      'change_settings',
      'reset_settings',
      'undo_last_change',
      'mark_inbox',
      'create_reminder',
      'propose_section_change',
      'remember',
      'revise_rule',
      'forget',
    ];
    const all = tools.map((x) => x.name);
    for (const name of writes) expect(all).toContain(name);
    for (const startedBy of ['event', 'schedule'] as const) {
      const offered = Master.only(tools, startedBy);
      for (const name of writes) expect(offered).not.toContain(name);
      expect(offered).toContain('list_sessions');
      const byName = new Map(tools.map((x) => [x.name, x]));
      expect(offered.every((name) => byName.get(name)?.acts === false)).toBe(true);
    }
  });
});

// --------------------------------------------------------------- the command

describe('vitrine master', () => {
  const owner = { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: '' };

  test('off, status, on: through the same switch, both refused inside a session', async () => {
    // In the words of `vitrine settings set masterActs`, the setting they stand for.
    const refused = 'masterActs is a setting only the owner changes: in Settings, or with vitrine';
    let run = await cli.run(['master', 'off'], { env: { CLAUDE_CODE_SESSION_ID: 'a-session' } });
    expect(run.code).toBe(2);
    expect(run.err).toContain(refused);
    expect(getSettings(db).masterActs).toBe('events');

    run = await cli.run(['master', 'off'], { env: owner });
    expect(run.code).toBe(0);
    expect(run.out).toContain('Master acts: Off (it was Also on events)');
    expect(getSettings(db).masterActs).toBe('off');

    run = await cli.run(['master'], { env: owner });
    expect(run.code).toBe(0);
    expect(run.out).toContain('Master acts: Off');

    run = await cli.run(['master', 'on'], { env: { CLAUDE_CODE_SESSION_ID: 'a-session' } });
    expect(run.code).toBe(2);
    expect(run.err).toContain(refused);
    expect(getSettings(db).masterActs).toBe('off');

    run = await cli.run(['master', 'on'], { env: owner });
    expect(run.code).toBe(0);
    expect(run.out).toContain('Master acts: Also on events');

    run = await cli.run(['master', 'status', '--json'], { env: owner });
    expect(run.code).toBe(0);
    const status = JSON.parse(run.out) as { acts: string; events: { perHour: number } };
    expect(status.acts).toBe('events');
    expect(status.events.perHour).toBe(6);
  });
});
