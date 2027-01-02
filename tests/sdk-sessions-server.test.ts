// The server's subscription to the sessions the daemon runs through the Agent SDK (src/server/
// sdk-sessions.ts), on the fake daemon: attached once, what it relays as the chat's live state,
// held requests as cards and their answers, accepting by itself, waiting on the owner in To do and
// on the row, the daemon's drop and restart, the session's sleep.
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AutoAcceptPolicy } from '../src/core/auto-accept.ts';
import { open } from '../src/core/db.ts';
import { waitingDialogs } from '../src/core/dialogs.ts';
import {
  createHosted,
  deleteHosted,
  type HostedRow,
  updateHosted,
  withSdkStatus,
} from '../src/core/hosted.ts';
import { readLive, syncLive } from '../src/core/sessions.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { inputDeclined } from '../src/server/sdk-live.ts';
import { SdkSessions, type SdkSessionsOptions } from '../src/server/sdk-sessions.ts';
import { ELICIT_ANSWER_MS, NO_EXPIRY } from '../src/shared/elicitation.ts';
import { RESTART_FIRST } from '../src/shared/start-options.ts';
import type { ChatLiveState, SdkHeld } from '../src/shared/types.ts';
import { heldRequest, SdkDaemonFake } from './sdk-daemon-fake.ts';

const root = mkdtempSync(join(tmpdir(), 'vitrine-sdk-sessions-'));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const CWD = join(root, 'shop');
mkdirSync(CWD, { recursive: true });
const db = open();
const SID = '11111111-2222-4333-8444-555555555555';
const GROUP = 40;

let made = 0;
let daemon: SdkDaemonFake;
let chat: ChatLive;
let sessions: SdkSessions;
let row: HostedRow;
let told: string[][] = [];

const until = async (what: string, ready: () => boolean): Promise<void> => {
  for (let i = 0; i < 300; i++) {
    if (ready()) return;
    await Bun.sleep(10);
  }
  throw new Error(`never: ${what}`);
};

function follow(options: Partial<SdkSessionsOptions> = {}): SdkSessions {
  const next = new SdkSessions({
    db,
    chat,
    socket: daemon.socket,
    keptFile: join(root, `kept-${made}.json`),
    notify: (ids) => told.push(ids),
    followMs: 20,
    groupMs: GROUP,
    retryMs: 20,
    ...options,
  });
  next.start();
  return next;
}

/** A server stopped and started: a new live state, the daemon as it was. */
async function serverRestart(options: Partial<SdkSessionsOptions> = {}): Promise<void> {
  chat.close();
  sessions.close();
  chat = new ChatLive();
  sessions = follow(options);
  await attached();
}

const attached = () => until('attached', () => daemon.viewers(row.id) === 1);
const live = (): ChatLiveState => chat.state(SID);
const held = () => live().request?.id ?? null;

/** Why an answer was refused, as the route would say it; null when it was taken. */
const refusal = (answer: Promise<unknown>): Promise<unknown> =>
  answer.then(
    () => null,
    (error: Error & { status?: number }) => ({ why: error.message, status: error.status }),
  );

const uuid = () => crypto.randomUUID();
const stream = (event: unknown) => ({
  type: 'stream_event',
  event,
  parent_tool_use_id: null,
  uuid: uuid(),
  session_id: SID,
});
const begin = (id: string) => [
  stream({ type: 'message_start', message: { id } }),
  stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
];
const delta = (text: string) =>
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
const result = () => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'Done',
  uuid: uuid(),
  session_id: SID,
});

beforeEach(async () => {
  made++;
  told = [];
  daemon = new SdkDaemonFake(join(root, `d${made}.sock`));
  chat = new ChatLive();
  const fresh = createHosted(db, {
    cwd: CWD,
    claudeSessionId: SID,
    state: 'running',
    origin: 'new',
  });
  row = updateHosted(db, fresh.id, { backing: 'chat', startedAt: Date.now() }) ?? fresh;
  daemon.add(row);
  sessions = follow();
  await attached();
});

afterEach(() => {
  chat.close();
  sessions.close();
  daemon.stop();
  deleteHosted(db, row.id);
});

afterAll(() => {
  for (const [key, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

describe('the subscription', () => {
  test('asks what is held, then what it missed, then attaches with the view, once', async () => {
    const order = daemon.asked.map((a) => a.method);
    expect(order).toEqual(['hello', 'sdkPending', 'sdkSince']);
    expect(daemon.calls('sdkSince')[0]?.params).toEqual({ id: row.id, seq: 0 });
    expect(daemon.attaches).toEqual([{ session: row.id, view: 'sdk', since: 0 }]);
    // More looks at the records, and two pages listening, change nothing.
    chat.subscribe(SID, () => {});
    chat.subscribe(SID, () => {});
    await Bun.sleep(80);
    expect(daemon.attaches).toHaveLength(1);
    expect(live().source).toBe('sdk');
  });

  test('the records are read again when something was written, by whoever, and not at rest', async () => {
    const other = open();
    const asked = spyOn(db.sqlite, 'prepare');
    const looks = () =>
      asked.mock.calls.filter(([sql]) => String(sql).includes('hosted_sessions')).length;
    try {
      await Bun.sleep(100);
      asked.mockClear();
      // Some ten rounds of the timer.
      await Bun.sleep(200);
      expect(looks()).toBe(0);
      // Put to sleep and woken by another process, as the daemon writes it.
      updateHosted(other, row.id, { state: 'sleeping' });
      await until('let go', () => daemon.viewers(row.id) === 0);
      updateHosted(other, row.id, { state: 'running' });
      await attached();
      expect(looks()).toBeGreaterThanOrEqual(2);
      // And by this one.
      updateHosted(db, row.id, { state: 'sleeping' });
      await until('let go again', () => daemon.viewers(row.id) === 0);
    } finally {
      asked.mockRestore();
      other.sqlite.close();
    }
  });

  test('a session in a terminal is not followed', async () => {
    updateHosted(db, row.id, { backing: 'terminal' });
    await until('let go', () => daemon.viewers(row.id) === 0);
    expect(live().source).toBeUndefined();
  });

  test('a plan limit its stream names goes to the readings, and is known as its stop', async () => {
    const limits: (string | null)[] = [];
    await serverRestart({
      onLimit: (limit) => limits.push(`${limit.status} ${limit.rateLimitType}`),
    });
    expect(sessions.limitStop(row.id)).toBeUndefined();
    const file = Bun.file(join(import.meta.dir, 'fixtures/sdk-limit-by-hand.jsonl'));
    const rows = (await file.text()).split('\n').filter(Boolean);
    // Claude Code’s messages of the turn that was refused, as if its limit reset in an hour.
    for (const { turn, message } of rows.map((line) => JSON.parse(line))) {
      if (turn !== 2) continue;
      if (message.rate_limit_info) message.rate_limit_info.resetsAt = Date.now() / 1000 + 3600;
      daemon.relay(row.id, { ...message, session_id: SID });
    }
    await until('its stop', () => !!sessions.limitStop(row.id));
    expect(sessions.limitStop(row.id)).toMatchObject({ window: 'five_hour' });
    expect(limits).toEqual(['rejected five_hour']);
    expect(sessions.limitStop('another')).toBeUndefined();
  });

  test('text as it streams, in few events, the last one always', async () => {
    const events: ChatLiveState[] = [];
    chat.subscribe(SID, (state) => events.push(state));
    daemon.say(row.id, { turn: true });
    for (const message of begin('m1')) daemon.relay(row.id, message);
    for (let i = 0; i < 40; i++) daemon.relay(row.id, delta('ab'));
    const whole = 'ab'.repeat(40);
    await until('the text', () => events.at(-1)?.messages[0]?.text === whole);
    // 43 frames at once: the first goes out, the rest are one or two groups.
    expect(events.length).toBeLessThan(8);
    expect(live()).toMatchObject({ working: true, sdk: { turn: true } });
    daemon.relay(row.id, result());
    daemon.say(row.id, { turn: false });
    await until('its end', () => events.at(-1)?.sdk?.turn === false);
    expect(live().working).toBe(false);
  });

  test('a turn with messages waiting goes on after a result', async () => {
    daemon.say(row.id, { turn: true, queued: 1 });
    daemon.relay(row.id, { ...result(), queued_turn_count: 1 });
    await until('the message read', () => live().heardAt !== null);
    expect(live().sdk).toMatchObject({ turn: true, queuedCount: 1 });
    expect(live().sdk?.queued).toBeUndefined();
    const queuedMessages = [{ uuid: 'u-1', text: 'Then the tests' }];
    daemon.say(row.id, { queuedMessages });
    await until('the list', () => live().sdk?.queued !== undefined);
    expect(live().sdk?.queued).toEqual(queuedMessages);
  });

  test('a message that cannot be read is dropped, and the next one counts', async () => {
    daemon.relay(row.id, null);
    daemon.relay(row.id, { type: 'assistant' });
    for (const message of begin('m2')) daemon.relay(row.id, message);
    daemon.relay(row.id, delta('still here'));
    await until('the text', () => live().messages[0]?.text === 'still here');
  });

  test('the daemon drops the connection: attached again from the last message', async () => {
    daemon.say(row.id, { turn: true });
    for (const message of begin('m3')) daemon.relay(row.id, message);
    daemon.relay(row.id, delta('one '));
    await until('the text', () => live().messages[0]?.text === 'one ');
    daemon.stop();
    await Bun.sleep(30);
    // Said while nobody listened, by the same daemon.
    daemon.relay(row.id, delta('two'));
    daemon.start();
    await until('the rest', () => live().messages[0]?.text === 'one two');
    expect(daemon.calls('sdkSince').at(-1)?.params.seq).toBe(3);
    await attached();
  });

  test('a gap: what is there stays, and what comes next is read', async () => {
    for (const message of begin('m4')) daemon.relay(row.id, message);
    daemon.relay(row.id, delta('kept'));
    await until('the text', () => live().messages[0]?.text === 'kept');
    daemon.stop();
    const session = daemon.sessions.get(row.id);
    if (!session) throw new Error('no session');
    session.ring = [];
    session.seq = 50;
    daemon.start();
    await attached();
    expect(live().messages[0]?.text).toBe('kept');
    for (const message of begin('m5')) daemon.relay(row.id, message);
    daemon.relay(row.id, delta('new'));
    await until('the next', () => live().messages.at(-1)?.text === 'new');
  });

  test('a restarted daemon counts anew: asked from 0, and its cut turn is over', async () => {
    daemon.say(row.id, { turn: true });
    for (const message of begin('m6')) daemon.relay(row.id, message);
    daemon.relay(row.id, delta('cut'));
    daemon.hold(row.id, heldRequest({ requestId: 'req-cut' }));
    await until('the card', () => held() === 'req-cut');
    daemon.restart();
    await until('the card closed', () => held() === null);
    expect(live().ended).toMatchObject({ how: 'lost', why: 'Cut off by a restart' });
    expect(daemon.calls('sdkSince').at(-1)?.params.seq).toBe(0);
    expect(live()).toMatchObject({ working: false, sdk: { turn: false } });
    // Said once: no card is left, and an answer sent from an old page reaches nobody.
    expect(chat.requests()).toEqual([]);
    const { outcome } = await chat.respond('req-cut', { kind: 'allow' });
    expect(outcome).not.toBe('answered');
    expect(daemon.answers).toEqual([]);
  });

  test('its sleep drops its state; its wake follows it anew', async () => {
    for (const message of begin('m7')) daemon.relay(row.id, message);
    daemon.relay(row.id, delta('text'));
    await until('the text', () => live().messages.length === 1);
    daemon.exit(row.id);
    updateHosted(db, row.id, { state: 'sleeping', pid: null });
    await until('dropped', () => live().source === undefined);
    expect(live().messages).toEqual([]);
    expect(readLive().has(SID)).toBe(false);
    updateHosted(db, row.id, { state: 'running' });
    await attached();
    await until('followed', () => live().source === 'sdk');
  });

  test('an older daemon is asked hello and nothing more', async () => {
    sessions.close();
    daemon.features = ['wake-queue'];
    daemon.asked.length = 0;
    daemon.attaches.length = 0;
    sessions = follow();
    await Bun.sleep(100);
    expect(daemon.asked.map((a) => a.method)).toEqual(['hello']);
    expect(daemon.attaches).toEqual([]);
  });

  test('a daemon that does not know the calls is left alone', async () => {
    sessions.close();
    daemon.unknown.add('sdkPending');
    daemon.asked.length = 0;
    daemon.attaches.length = 0;
    sessions = follow();
    await Bun.sleep(100);
    expect(daemon.asked.map((a) => a.method)).toEqual(['hello', 'sdkPending']);
    expect(daemon.attaches).toEqual([]);
  });
});

describe('held requests', () => {
  test('a card with no end by time; several, the oldest shown', async () => {
    daemon.hold(row.id, heldRequest({ requestId: 'req-2', arrivedAt: 2000 }));
    daemon.hold(row.id, heldRequest({ requestId: 'req-1', arrivedAt: 1000 }));
    await until('both', () => live().sdk?.pending === 2);
    expect(live().request).toMatchObject({ id: 'req-1', source: 'sdk', at: 1000 });
    expect(live().request?.until).toBeGreaterThan(Date.now() + 1e12);
    expect(chat.requests().map((r) => r.id)).toEqual(['req-1', 'req-2']);
    expect(told.flat()).toContain(SID);
  });

  test('allowed once, always, denied with a reason: the SDK’s own results', async () => {
    const suggestion = { type: 'setMode', mode: 'acceptEdits', destination: 'session' };
    const input = { command: 'bun test' };
    for (const requestId of ['a', 'b', 'c']) {
      daemon.hold(row.id, heldRequest({ requestId, input, suggestions: [suggestion] }));
    }
    await until('three', () => live().sdk?.pending === 3);
    const one = await chat.respond('a', { kind: 'allow' });
    expect(one).toMatchObject({ outcome: 'answered', ended: { id: 'a', how: 'answered' } });
    await chat.respond('b', { kind: 'always', suggestion: 0 });
    await chat.respond('c', { kind: 'deny', message: 'Not now.' });
    expect(daemon.answers).toEqual([
      { requestId: 'a', result: { behavior: 'allow', updatedInput: input } },
      {
        requestId: 'b',
        result: { behavior: 'allow', updatedInput: input, updatedPermissions: [suggestion] },
      },
      { requestId: 'c', result: { behavior: 'deny', message: 'Not now.' } },
    ]);
    expect(chat.requests()).toEqual([]);
    expect(await chat.respond('c', { kind: 'allow' })).toMatchObject({
      outcome: 'gone',
      ended: { id: 'c' },
    });
  });

  test('a question’s answers; a plan approved into a mode, or sent back', async () => {
    const questions = [
      {
        question: 'Red or blue?',
        header: 'Colour',
        multiSelect: false,
        options: [
          { label: 'Red', description: 'Warm' },
          { label: 'Blue', description: 'Cold' },
        ],
      },
    ];
    const plan = { plan: 'Do it in two steps' };
    daemon.hold(
      row.id,
      heldRequest({ requestId: 'q', tool: 'AskUserQuestion', input: { questions } }),
    );
    await until('the question', () => live().request?.kind === 'question');
    expect(await refusal(chat.respond('q', { kind: 'answers', answers: {} }))).toEqual({
      why: 'answer every question',
      status: 400,
    });
    await chat.respond('q', { kind: 'answers', answers: { 'Red or blue?': 'Red' } });
    for (const requestId of ['p1', 'p2']) {
      daemon.hold(row.id, heldRequest({ requestId, tool: 'ExitPlanMode', input: plan }));
    }
    await until('the plans', () => live().sdk?.pending === 2);
    await chat.respond('p1', { kind: 'keep-planning', message: 'One step' });
    await chat.respond('p2', { kind: 'approve', mode: 'acceptEdits' });
    expect(daemon.answers.map((a) => a.result)).toEqual([
      { behavior: 'allow', updatedInput: { questions, answers: { 'Red or blue?': 'Red' } } },
      { behavior: 'deny', message: 'One step' },
      {
        behavior: 'allow',
        updatedInput: plan,
        updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
      },
    ]);
  });

  test('refused by the daemon: its words, and the card stays', async () => {
    daemon.hold(row.id, heldRequest({ requestId: 'r' }));
    await until('the card', () => held() === 'r');
    daemon.refuses.set('sdkAnswer', 'Claude Code is busy.');
    expect(await refusal(chat.respond('r', { kind: 'allow' }))).toEqual({
      why: 'Claude Code is busy.',
      status: 409,
    });
    expect(held()).toBe('r');
    // An older daemon: the restart words.
    daemon.unknown.add('sdkAnswer');
    expect(await refusal(chat.respond('r', { kind: 'allow' }))).toEqual({
      why: RESTART_FIRST,
      status: 409,
    });
    expect(held()).toBe('r');
    daemon.unknown.clear();
    daemon.refuses.clear();
    expect((await chat.respond('r', { kind: 'allow' })).outcome).toBe('answered');
  });

  test('withdrawn, answered elsewhere, lost: each closes in its words', async () => {
    for (const [requestId, how, why, words] of [
      ['w', 'cancelled', undefined, 'The turn was interrupted'],
      ['e', 'answered', undefined, 'Answered on another page'],
      ['l', 'lost', undefined, 'Cut off by a restart'],
      ['s', 'lost', 'The session was stopped', 'The session was stopped'],
    ] as const) {
      daemon.hold(row.id, heldRequest({ requestId }));
      await until(`${requestId} held`, () => held() === requestId);
      daemon.settle(row.id, requestId, how, why);
      await until(`${requestId} closed`, () => held() === null);
      expect(live().ended).toMatchObject({ id: requestId, why: words, answer: null });
    }
  });

  const mcp = (over: Partial<SdkHeld> = {}) =>
    heldRequest({
      requestId: 'mcp',
      kind: 'elicitation',
      tool: 'shop',
      input: {
        serverName: 'shop',
        message: 'Which size?',
        requestedSchema: { type: 'object', properties: { size: { type: 'string' } } },
      },
      ...over,
    });
  const declined = () =>
    live().sdk?.lines.filter((line) => line.text === inputDeclined('shop')).length ?? 0;

  test('an MCP server’s question is a card a person answers, and waits as any request', async () => {
    daemon.hold(row.id, mcp());
    await until('the card', () => held() === 'mcp');
    expect(live().request).toMatchObject({ kind: 'elicitation', tool: 'shop' });
    expect(chat.requests()).toHaveLength(1);
    await until('waiting', () => readLive().get(SID)?.status === 'waiting');
    syncLive(db);
    expect(waitingDialogs(db)).toMatchObject([{ session: { id: SID } }]);
    expect(daemon.answers).toEqual([]);
    const content = { size: 'M' };
    expect((await chat.respond('mcp', { kind: 'elicit', action: 'accept', content })).outcome).toBe(
      'answered',
    );
    expect(daemon.answers).toEqual([{ requestId: 'mcp', result: { action: 'accept', content } }]);
    expect(held()).toBeNull();
    expect(declined()).toBe(0);
  });

  test('so is what to do after the model refused; a dialog of a kind not known here is left alone', async () => {
    daemon.hold(row.id, heldRequest({ requestId: 'other', kind: 'dialog', tool: 'something_new' }));
    const payload = { originalModel: 'claude-opus-5-6', fallbackModel: 'claude-sonnet-5-6' };
    const tool = 'refusal_fallback_prompt';
    daemon.hold(
      row.id,
      heldRequest({ requestId: 'refused', kind: 'dialog', tool, input: payload }),
    );
    await until('the card', () => held() === 'refused');
    expect(live().request).toMatchObject({ kind: 'refusal', until: NO_EXPIRY });
    const waitsFor = () => readLive().get(SID)?.waitingFor;
    await until('what it waits for', () => waitsFor() === 'Opus 5.6 refused to answer');
    expect(chat.requests()).toHaveLength(1);
    await until('the hold', () => daemon.holds.length === 1);
    expect(daemon.holds[0]).toMatchObject({ requestId: 'refused' });
    const said = await chat.respond('refused', { kind: 'refusal', choice: 'fallback' });
    expect(said.outcome).toBe('answered');
    const result = { behavior: 'completed', result: 'retry_fallback' } as const;
    expect(daemon.answers).toEqual([{ requestId: 'refused', result }]);
  });

  test('it is never accepted by itself, whatever the setting', async () => {
    chat.close();
    sessions.close();
    chat = new ChatLive();
    const asked: string[] = [];
    sessions = follow({
      auto: (session) => {
        asked.push(session.id);
        return null;
      },
    });
    await attached();
    daemon.hold(row.id, mcp());
    await until('the card', () => held() === 'mcp');
    expect(asked).toEqual([]);
    expect(live().request?.auto ?? null).toBeNull();
  });

  test('the daemon holds it for the card, which has no time limit then; a new server says so again', async () => {
    daemon.hold(row.id, mcp());
    await until('the card', () => held() === 'mcp');
    expect(live().request?.until).toBe(NO_EXPIRY);
    await until('the hold', () => daemon.holds.length === 1);
    daemon.hold(row.id, heldRequest({ requestId: 'tool' }));
    await until('both', () => chat.requests().length === 2);
    await serverRestart();
    await until('the hold again', () => daemon.holds.length === 2);
    expect(live().request).toMatchObject({ id: 'mcp', until: NO_EXPIRY });
    // On the attached connection, which it lasts as long as; never for a tool's request.
    const own = { requestId: 'mcp', attached: true };
    expect(daemon.holds).toEqual([own, own]);
    expect(daemon.calls('sdkHold')).toHaveLength(2);
  });

  test('one the daemon refuses to hold keeps its time', async () => {
    daemon.refuses.set('sdkHold', 'Not now.');
    const asked = mcp();
    daemon.hold(row.id, asked);
    const time = asked.arrivedAt + ELICIT_ANSWER_MS;
    await until('its time', () => live().request?.until === time);
    expect(daemon.calls('sdkHold')).toHaveLength(1);
  });

  test('the connection lost, its time runs again until it is held again', async () => {
    daemon.hold(row.id, mcp());
    await until('the hold', () => daemon.holds.length === 1);
    const from = Date.now();
    daemon.stop();
    await until('its time', () => live().request?.until !== NO_EXPIRY);
    expect(live().request?.until).toBeGreaterThanOrEqual(from + ELICIT_ANSWER_MS);
    daemon.start();
    await until('the hold again', () => daemon.holds.length === 2);
    expect(live().request?.until).toBe(NO_EXPIRY);
  });

  test('with an older daemon, one held before the server came keeps its time; declined, it closes with a line', async () => {
    daemon.features = daemon.features.filter((feature) => feature !== 'sdk-hold');
    const arrivedAt = Date.now() - ELICIT_ANSWER_MS;
    daemon.hold(row.id, mcp({ arrivedAt }));
    await serverRestart();
    await until('the card', () => held() === 'mcp');
    expect(live().request?.until).toBe(arrivedAt + ELICIT_ANSWER_MS);
    expect(daemon.calls('sdkHold')).toEqual([]);
    daemon.settle(row.id, 'mcp', 'answered');
    await until('closed', () => held() === null);
    expect(live().ended).toMatchObject({ how: 'expired', kind: 'elicitation' });
    expect(declined()).toBe(1);
  });

  test('back after a restart of the server, with its age; answered then', async () => {
    const arrivedAt = Date.now() - 60_000;
    daemon.hold(row.id, heldRequest({ requestId: 'old', arrivedAt }));
    await until('the card', () => held() === 'old');
    await serverRestart();
    await until('back', () => held() === 'old');
    expect(live().request).toMatchObject({ at: arrivedAt, arrivedAt });
    expect((await chat.respond('old', { kind: 'allow' })).outcome).toBe('answered');
  });

  test('waits on the owner as one in a terminal: live files, To do, the row', async () => {
    daemon.say(row.id, { turn: true });
    await until('busy', () => readLive().get(SID)?.status === 'busy');
    const arrivedAt = Date.now() - 5000;
    daemon.hold(row.id, heldRequest({ requestId: 'todo', arrivedAt }));
    await until('waiting', () => readLive().get(SID)?.status === 'waiting');
    expect(readLive().get(SID)).toMatchObject({ statusAt: arrivedAt, cwd: CWD, pid: process.pid });
    syncLive(db);
    expect(waitingDialogs(db)).toMatchObject([
      { session: { id: SID }, kind: 'permission', since: arrivedAt },
    ]);
    await chat.respond('todo', { kind: 'allow' });
    await until('busy again', () => readLive().get(SID)?.status === 'busy');
    syncLive(db);
    expect(waitingDialogs(db)).toEqual([]);
  });

  test('a live file that names no status: idle once no turn runs, as the daemon says', async () => {
    const dir = join(root, 'claude', 'sessions');
    const file = join(dir, `${process.pid}.json`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify({ sessionId: SID, pid: process.pid, cwd: CWD }));
    try {
      daemon.say(row.id, { turn: true });
      await until('busy', () => readLive().get(SID)?.status === 'busy');
      daemon.say(row.id, { turn: false });
      await until('idle', () => readLive().get(SID)?.status === 'idle');
      // What the file does say is kept: background work, while no turn runs.
      writeFileSync(
        file,
        JSON.stringify({ sessionId: SID, pid: process.pid, cwd: CWD, status: 'busy' }),
      );
      expect(readLive().get(SID)?.status).toBe('busy');
    } finally {
      rmSync(file, { force: true });
    }
  });

  test('the row’s status from the daemon’s list', () => {
    const { session } = daemon.add(row);
    const sdk = { turn: false, pending: 0 };
    const words = (over: Partial<typeof session>) => {
      const { status, waitingFor, viewers } = withSdkStatus({ ...session, viewers: 1, ...over });
      return [status, waitingFor, viewers];
    };
    expect(words({ sdk })).toEqual(['idle', null, 0]);
    expect(words({ sdk: { ...sdk, turn: true } })).toEqual(['busy', null, 0]);
    expect(words({ sdk: { turn: true, pending: 1 } })).toEqual(['waiting', 'permission prompt', 0]);
    // An older daemon says nothing of it, and a terminal's row is as it came.
    expect(words({ status: 'busy' })).toEqual(['busy', null, 0]);
    expect(words({ backing: 'terminal', sdk })).toEqual([null, null, 1]);
  });
});

describe('accepting by itself', () => {
  const policy = (over: Partial<AutoAcceptPolicy> = {}): AutoAcceptPolicy => ({
    kinds: 'everything',
    scope: 'hosted',
    waitSeconds: 0,
    never: [],
    ...over,
  });
  const accepted: { tool: unknown; rule: string }[] = [];
  const restart = (over: Partial<AutoAcceptPolicy> = {}) =>
    serverRestart({
      auto: ({ cwd }) => ({
        policy: policy(over),
        session: { hosted: true, on: true },
        cwd,
        home: join(root, 'home'),
      }),
      onAuto: (input, rule) => accepted.push({ tool: input.tool_name, rule }),
    });

  beforeEach(() => {
    accepted.length = 0;
  });

  test('once its wait is over, once, and kept', async () => {
    await restart();
    daemon.hold(row.id, heldRequest({ requestId: 'auto' }));
    await until('accepted', () => accepted.length === 1);
    expect(daemon.answers).toEqual([
      { requestId: 'auto', result: { behavior: 'allow', updatedInput: { command: 'ls -la' } } },
    ]);
    expect(accepted).toEqual([{ tool: 'Bash', rule: 'commands' }]);
    expect(live().ended).toMatchObject({ id: 'auto', how: 'auto', rule: 'commands' });
  });

  test('the wait counts from when the daemon got it, over a restart of the server', async () => {
    const arrivedAt = Date.now() - 20_000;
    daemon.hold(row.id, heldRequest({ requestId: 'late', arrivedAt }));
    await until('the card', () => held() === 'late');
    expect(daemon.answers).toEqual([]);
    await restart({ waitSeconds: 10 });
    await until('accepted', () => daemon.answers.length === 1);
  });

  test('never a question, a plan, or what asks for a person', async () => {
    await restart();
    const rule = { source: 'userSettings', toolName: 'Bash' };
    const requests = [
      heldRequest({ requestId: 'n1', tool: 'ExitPlanMode', input: { plan: 'A plan' } }),
      heldRequest({ requestId: 'n2', requiresUserInteraction: true }),
      heldRequest({ requestId: 'n3', defaultToNo: true }),
      heldRequest({ requestId: 'n4', matchedAskRule: rule }),
      heldRequest({ requestId: 'n5', input: { command: 'sudo rm -rf /' } }),
    ];
    for (const request of requests) daemon.hold(row.id, request);
    await until('all', () => live().sdk?.pending === requests.length);
    await Bun.sleep(80);
    expect(daemon.answers).toEqual([]);
    expect(chat.requests().every((r) => !r.auto)).toBe(true);
  });

  test('one kept for a person stays so, over a restart of the server too', async () => {
    await restart({ waitSeconds: 1 });
    daemon.hold(row.id, heldRequest({ requestId: 'mine' }));
    await until('counting', () => !!live().request?.auto);
    expect(chat.keep('mine')).toBe(true);
    expect(live().request?.auto).toBeNull();
    await restart({ waitSeconds: 0 });
    await until('back', () => held() === 'mine');
    await Bun.sleep(80);
    expect(daemon.answers).toEqual([]);
  });

  test('the owner’s answer that failed is not replaced by the setting’s', async () => {
    await restart({ waitSeconds: 1 });
    daemon.refuses.set('sdkAnswer', 'Not now.');
    daemon.hold(row.id, heldRequest({ requestId: 'no' }));
    await until('counting', () => !!live().request?.auto);
    expect(await refusal(chat.respond('no', { kind: 'deny' }))).toMatchObject({ why: 'Not now.' });
    daemon.refuses.clear();
    await Bun.sleep(1200);
    expect(daemon.answers).toEqual([]);
    expect(held()).toBe('no');
  });
});
