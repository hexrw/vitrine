// The daemon's sessions through the Agent SDK (src/daemon/sdk-sessions.ts) on a store of their own,
// the scripted query and the fake child of tests/sdk-fake.ts: what each call answers, what the
// record gets, what attached servers hear, and that one session's failure stays its own. No process
// and no socket.
import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIN_CLAUDE } from '../src/core/agent/claude.ts';
import { SDK_NO_BYPASS } from '../src/core/agent/session-options.ts';
import { open } from '../src/core/db.ts';
import {
  createHosted,
  deleteHosted,
  getHosted,
  type HostedRow,
  TERMINAL_ENV,
  toHosted,
  updateHosted,
} from '../src/core/hosted.ts';
import { planSdk } from '../src/daemon/launch.ts';
import type { Notice } from '../src/daemon/notify.ts';
import {
  FRAME_JSON,
  FrameReader,
  MAX_FRAME,
  parseMessage,
  SDK_NO_TERMINAL,
  type ServerMessage,
} from '../src/daemon/protocol.ts';
import { type RuntimeHost, SdkRuntime } from '../src/daemon/sdk.ts';
import { fakeSdkPath } from '../src/daemon/sdk-load.ts';
import {
  heldOf,
  SDK_IN_TERMINAL,
  type SdkListener,
  SdkSessions,
  type SdkSessionsOptions,
  type SdkStart,
} from '../src/daemon/sdk-sessions.ts';
import {
  ask,
  delta,
  FakeChild,
  FakeClock,
  FakeSdk,
  init,
  read,
  result,
  type Step,
  said,
  say,
  settle,
} from './sdk-fake.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-sdk-sessions-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

let unhandled: unknown[] = [];
const note = (reason: unknown) => {
  unhandled.push(reason);
};
beforeEach(() => {
  unhandled = [];
  process.on('unhandledRejection', note);
});
afterEach(async () => {
  await settle();
  process.off('unhandledRejection', note);
  expect(unhandled).toEqual([]);
});

const make = (fields: { claudeSessionId?: string; backing?: 'chat' | 'terminal' } = {}) =>
  createHosted(db, {
    cwd: HOME,
    title: 'Tide',
    state: 'exited',
    origin: 'new',
    backing: 'chat',
    ...fields,
  });

const rowOf = (id: string): HostedRow => {
  const row = getHosted(db, id);
  if (!row) throw new Error(`no record ${id}`);
  return row;
};

/** An attached server: every frame it got, in order. */
class Listener implements SdkListener {
  readonly got: ServerMessage[] = [];
  readonly #reader = new FrameReader();
  send(message: ServerMessage): void {
    this.got.push(message);
  }
  relay(frame: Uint8Array): void {
    for (const { type, payload } of this.#reader.push(frame)) {
      expect(type).toBe(FRAME_JSON);
      this.got.push(parseMessage(payload) as unknown as ServerMessage);
    }
  }
  kinds(): string[] {
    return this.got.map((message) => message.t);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.got.findLast((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
}

interface Rig {
  sessions: SdkSessions;
  /** One for each start, in order. */
  sdks: FakeSdk[];
  children: FakeChild[];
  notices: Notice[];
  logs: string[];
  announced: HostedRow[];
  records: { id: string; busy: boolean }[][];
  clock: FakeClock;
  start(row: HostedRow, fields?: Partial<SdkStart>): Promise<HostedRow>;
}

/** `scripts`: what the query of each start does; a start after the last one idles. */
function rig(
  scripts: (readonly Step[])[] = [],
  given: Partial<SdkSessionsOptions> = {},
  survives?: 'kill',
): Rig {
  const clock = new FakeClock();
  const made: Rig = {
    sdks: [],
    children: [],
    notices: [],
    logs: [],
    announced: [],
    records: [],
    clock,
    start: (row, fields = {}) => made.sessions.start(row, { startOptions: {}, ...fields }),
    sessions: new SdkSessions({
      db,
      load: () => {
        const sdk = new FakeSdk(scripts[made.sdks.length] ?? [], { spawns: true });
        made.sdks.push(sdk);
        return sdk.load();
      },
      place: async (row) => ({
        ok: true,
        claude: '/opt/fake/claude',
        env: { [TERMINAL_ENV]: row.id },
        note: null,
      }),
      version: async () => MIN_CLAUDE,
      wake: (id) => made.start(rowOf(id)),
      refuseDuplicate: () => {},
      stopping: () => false,
      record: () => made.records.push(made.sessions.running()),
      announce: (row) => made.announced.push(row),
      notify: (notice) => made.notices.push(notice),
      notifyAfterMs: 0,
      log: (line) => made.logs.push(line),
      runtime: {
        clock,
        spawn: () => {
          const child = new FakeChild(5000 + made.children.length, survives);
          made.children.push(child);
          return child;
        },
      },
      ...given,
    }),
  };
  return made;
}

/** A turn that answers `text`. */
const turn = (text: string, session = 'c-1'): Step[] => [
  read,
  ...say(
    init({ session_id: session }),
    delta(text.slice(0, 2), { session_id: session }),
    said(text, { session_id: session }),
    result({ session_id: session }),
  ),
];
const asking: Step[] = [
  read,
  ...say(init({ session_id: 'c-1' })),
  ask('Bash', { command: 'ls' }, { title: 'Claude wants to run ls', mcpServer: 'none' }),
  ...say(said('done'), result()),
];

describe('starting', () => {
  test('writes the record, and gives the SDK the folder, the environment and the session to resume', async () => {
    const r = rig();
    const row = make({ claudeSessionId: 'c-old' });
    const next = await r.start(row, { startOptions: { permissionMode: 'plan' }, model: 'sonnet' });
    expect(next).toMatchObject({ state: 'running', pid: 5000, exitReason: null });
    expect(r.sdks[0]?.options).toMatchObject({
      cwd: HOME,
      resume: 'c-old',
      model: 'sonnet',
      permissionMode: 'plan',
      pathToClaudeCodeExecutable: '/opt/fake/claude',
      env: { [TERMINAL_ENV]: row.id },
    });
    expect(r.sessions.runs(row.id)).toBe(true);
    expect(r.sessions.pid(row.id)).toBe(5000);
    // One that runs is not started twice.
    await r.start(row);
    expect(r.sdks).toHaveLength(1);
  });

  test('a first prompt runs, and the record learns the Claude session id', async () => {
    const r = rig([turn('hello')]);
    const row = make();
    await r.start(row, { prompt: 'hi' });
    await settle();
    expect(r.sdks[0]?.pushed.map((m) => m.message.content)).toEqual(['hi']);
    expect(rowOf(row.id).claudeSessionId).toBe('c-1');
    expect(r.announced.at(-1)?.claudeSessionId).toBe('c-1');
  });

  test('another id after /clear replaces it', async () => {
    const r = rig([[...turn('one', 'c-1'), ...turn('two', 'c-2')]]);
    const row = make();
    await r.start(row, { prompt: 'a' });
    await settle();
    r.sessions.prompt(row.id, '/clear', false);
    await settle();
    expect(rowOf(row.id).claudeSessionId).toBe('c-2');
  });

  const refusals: [string, Partial<SdkSessionsOptions>, Partial<SdkStart>, string][] = [
    [
      'bypass permissions',
      {},
      { startOptions: { permissionMode: 'bypassPermissions' } },
      SDK_NO_BYPASS,
    ],
    [
      'no environment',
      { place: async () => ({ ok: false, why: 'no environment today' }) },
      {},
      'no environment today',
    ],
    ['an old Claude Code', { version: async () => '1.0.0' }, {}, MIN_CLAUDE],
    ['a daemon that stops', { stopping: () => true }, {}, 'the daemon is stopping'],
    [
      'an SDK that does not load',
      { load: () => Promise.reject(new Error('no such module')) },
      {},
      'no such module',
    ],
    [
      'an SDK that throws as it opens',
      {
        load: async () =>
          ({
            query: () => {
              throw new Error('does not open');
            },
          }) as unknown as Awaited<ReturnType<RuntimeHost['load']>>,
      },
      {},
      'does not open',
    ],
    [
      'the same session running elsewhere',
      {
        refuseDuplicate: () => {
          throw new Error('still running (pid 7)');
        },
      },
      {},
      'still running',
    ],
  ];
  test.each(refusals)(
    '%s: refused in words, the record as it was',
    async (_what, given, start, words) => {
      const r = rig([], given);
      const row = make({ claudeSessionId: 'c-9' });
      await expect(r.start(row, start)).rejects.toThrow(words);
      expect(rowOf(row.id)).toEqual(row);
      expect(r.sessions.runs(row.id)).toBe(false);
    },
  );

  test('a Claude Code that does not say its version is let through', async () => {
    const r = rig([], { version: async () => null });
    expect((await r.start(make())).state).toBe('running');
  });

  test('a process of its last run that has not ended keeps it asleep', async () => {
    const r = rig([], {}, 'kill');
    const row = make();
    await r.start(row);
    // Its pid is this test's own: alive.
    Object.defineProperty(r.children[0], 'pid', { value: process.pid });
    const stopped = r.sessions.stop(row.id);
    await settle();
    await r.clock.advance(60_000);
    await stopped;
    await expect(r.start(rowOf(row.id))).rejects.toThrow('has not ended yet');
  });
});

describe('what the owner sends', () => {
  test('a prompt goes in as next; one while Claude waits is refused unless forced', async () => {
    const r = rig([asking]);
    const row = make();
    await r.start(row);
    r.sessions.prompt(row.id, 'list the files', false);
    await settle();
    expect(r.sdks[0]?.pushed[0]).toMatchObject({
      message: { role: 'user', content: 'list the files' },
      priority: 'next',
    });
    expect(rowOf(row.id).promptedAt).not.toBeNull();
    expect(() => r.sessions.prompt(row.id, 'more', false)).toThrow(/waiting on a question/);
    r.sessions.prompt(row.id, 'more', true);
  });

  test('to one that does not run: refused', () => {
    expect(() => rig().sessions.prompt(make().id, 'hi', false)).toThrow(/not running/);
  });

  test('read answers the last reply, running or not, and no input box', async () => {
    const r = rig([turn('the tide is out')]);
    const row = make();
    const size = { cols: 80, rows: 24 };
    expect(r.sessions.read(row, size)).toEqual({ text: '', ...size, state: 'exited', draft: null });
    await r.start(row, { prompt: 'how is the tide' });
    await settle();
    expect(r.sessions.read(rowOf(row.id), size)).toMatchObject({
      text: 'the tide is out',
      state: 'running',
      draft: null,
    });
    await r.sessions.stop(row.id);
    r.sessions.freeIdle(0);
    expect(r.sessions.read(rowOf(row.id), size).text).toBe('the tide is out');
  });

  test('a lone Esc interrupts; anything else needs a terminal', async () => {
    const r = rig([[read, ...say(init(), delta('wri')), { do: 'interrupted' }, ...say(result())]]);
    const row = make();
    await r.start(row, { prompt: 'write' });
    await settle();
    expect(await r.sessions.send(row.id, '\x1b')).toEqual({ sent: 1 });
    expect(r.sdks[0]?.calls.map((c) => c.method)).toEqual(['interrupt']);
    for (const data of ['a', '\r', '\x1b[A', '\x1b\x1b', '']) {
      await expect(r.sessions.send(row.id, data)).rejects.toThrow(SDK_NO_TERMINAL);
    }
  });

  test('sdkSend wakes it, and does not send one message twice', async () => {
    const r = rig();
    const row = make();
    const uuid = crypto.randomUUID();
    const content = [{ type: 'text', text: 'look' }];
    const both = await Promise.all([
      r.sessions.call('sdkSend', row.id, { content, uuid }),
      settle().then(() => r.sessions.call('sdkSend', row.id, { content, uuid })),
    ]);
    expect(both).toEqual([
      { ok: true, uuid },
      { ok: true, uuid },
    ]);
    await settle();
    expect(r.sdks[0]?.pushed.map((m) => m.uuid)).toEqual([uuid]);
  });

  test('sdkSend: nothing to send, or a session that does not start, is answered in words', async () => {
    const r = rig([], { version: async () => '1.0.0' });
    const { id } = make();
    const send = (content: unknown) => r.sessions.call('sdkSend', id, { content });
    expect(await send([])).toMatchObject({ ok: false });
    expect(await send([{ type: 'text', text: ' ' }])).toMatchObject({ ok: false });
    expect(await send([{ type: 'text', text: 'hi' }])).toEqual({
      ok: false,
      why: expect.stringContaining(MIN_CLAUDE),
    });
    await expect(send('hi')).rejects.toThrow('list of blocks');
    await expect(send([{ type: 'image', source: { type: 'url' } }])).rejects.toThrow('a block is');
  });
});

describe('the calls of the contract', () => {
  test('sdkPending shows what is held, sdkAnswer answers it once', async () => {
    const r = rig([asking]);
    const row = make();
    await r.start(row, { prompt: 'go' });
    await settle();
    const { sessions } = r;
    expect(await sessions.call('sdkPending', row.id, {})).toEqual({
      requests: [
        {
          requestId: 'r1',
          kind: 'tool',
          tool: 'Bash',
          input: { command: 'ls' },
          arrivedAt: expect.any(Number),
          toolUseID: 'toolu_1',
          title: 'Claude wants to run ls',
          extra: { mcpServer: 'none' },
        },
      ],
      seq: 1,
      state: expect.objectContaining({ turn: true, pending: 1, sessionId: 'c-1', pid: 5000 }),
    });
    const answer = (requestId: string, said: unknown) =>
      sessions.call('sdkAnswer', row.id, { requestId, result: said });
    expect(await answer('r1', { action: 'accept' })).toMatchObject({ ok: false });
    expect(await answer('r1', { behavior: 'allow' })).toEqual({ ok: true });
    expect(await answer('r1', { behavior: 'allow' })).toMatchObject({ ok: false });
    await settle();
    expect(r.sdks[0]?.answers.get('r1')).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'ls' },
    });
  });

  test('sdkControl reaches the session; bypass and unknown methods do not', async () => {
    const r = rig();
    const row = make();
    await r.start(row);
    const control = (method: string, args: unknown[] = []) =>
      r.sessions.call('sdkControl', row.id, { method, args });
    expect(await control('setModel', ['opus'])).toMatchObject({ ok: true });
    expect(r.sdks[0]?.calls).toEqual([{ method: 'setModel', args: ['opus'] }]);
    expect(await control('setPermissionMode', ['bypassPermissions'])).toEqual({
      ok: false,
      why: SDK_NO_BYPASS,
    });
    expect(await control('close')).toMatchObject({ ok: false });
  });

  test('asleep: the calls that act say so, the ones that read answer what there is', async () => {
    const { sessions } = rig();
    const { id } = make();
    const no = { ok: false as const, why: expect.stringContaining('not running') };
    expect(await sessions.call('sdkAnswer', id, { requestId: 'r1', result: {} })).toEqual(no);
    expect(await sessions.call('sdkControl', id, { method: 'interrupt', args: [] })).toEqual(no);
    expect(await sessions.call('sdkWithdraw', id, { uuid: 'u' })).toEqual(no);
    expect(await sessions.call('sdkSince', id, { seq: 0 })).toEqual({
      messages: [],
      gap: false,
      seq: 0,
    });
    expect(await sessions.call('sdkPending', id, {})).toMatchObject({
      requests: [],
      seq: 0,
      state: { turn: false, pid: null },
    });
  });

  test('what does not fit, no session, a session in a terminal', async () => {
    const { sessions } = rig();
    const { id } = make();
    const fails = (call: Promise<unknown>, status: number) =>
      expect(call).rejects.toMatchObject({ status });
    await fails(sessions.call('sdkAnswer', id, {}), 400);
    await fails(sessions.call('sdkSince', id, { seq: '1' }), 400);
    await fails(sessions.call('sdkSend', id, { content: [], priority: 'later' }), 400);
    await fails(sessions.call('sdkPending', 'nobody', {}), 404);
    const terminal = make({ backing: 'terminal' });
    await fails(sessions.call('sdkPending', terminal.id, {}), 409);
    await expect(sessions.call('sdkSince', terminal.id, { seq: 0 })).rejects.toThrow(
      SDK_IN_TERMINAL,
    );
  });

  test('a runtime that throws is that call’s refusal', async () => {
    const r = rig();
    const row = make();
    await r.start(row);
    const broken = [
      spyOn(SdkRuntime.prototype, 'push').mockImplementation(() => {
        throw new Error('push broke');
      }),
      spyOn(SdkRuntime.prototype, 'answer').mockImplementation(() => {
        throw new Error('answer broke');
      }),
    ];
    try {
      expect(() => r.sessions.prompt(row.id, 'hi', false)).toThrow('push broke');
      const content = [{ type: 'text', text: 'hi' }];
      expect(await r.sessions.call('sdkSend', row.id, { content })).toEqual({
        ok: false,
        why: 'push broke',
      });
      expect(await r.sessions.call('sdkAnswer', row.id, { requestId: 'r1' })).toEqual({
        ok: false,
        why: 'answer broke',
      });
    } finally {
      for (const spy of broken) spy.mockRestore();
    }
    expect(r.sessions.runs(row.id)).toBe(true);
  });
});

describe('attached servers', () => {
  test('get the past they ask for, the requests, the state, then everything as it comes', async () => {
    const r = rig([asking]);
    const row = make();
    await r.start(row, { prompt: 'go' });
    await settle();
    const late = new Listener();
    r.sessions.attach(row.id, late, 0);
    expect(late.kinds()).toEqual(['sdk', 'sdk-request', 'sdk-state']);
    expect(late.got[0]).toMatchObject({ t: 'sdk', seq: 1, message: { subtype: 'init' } });
    const fresh = new Listener();
    r.sessions.attach(row.id, fresh, null);
    expect(fresh.kinds()).toEqual(['sdk-request', 'sdk-state']);
    await r.sessions.call('sdkAnswer', row.id, { requestId: 'r1', result: { behavior: 'allow' } });
    await settle();
    for (const listener of [late, fresh]) {
      expect(listener.last('sdk-settled')).toEqual({
        t: 'sdk-settled',
        requestId: 'r1',
        how: 'answered',
      });
      expect(listener.last('sdk')).toMatchObject({ seq: 3, message: { type: 'result' } });
      expect(listener.last('sdk-state')?.state).toMatchObject({ turn: false, pending: 0 });
    }
    // A server's subscription is no viewer: with one, the session would never sleep idle.
    expect(toHosted(rowOf(row.id), r.sessions.look(rowOf(row.id))).viewers).toBe(0);
    const heard = late.got.length;
    r.sessions.detach(row.id, late);
    r.sessions.prompt(row.id, 'more', false);
    await settle();
    expect(late.got).toHaveLength(heard);
    expect(fresh.last('sdk-state')?.state.turn).toBe(true);
  });

  test('the state says which messages wait, as they come, go back and are read', async () => {
    const r = rig([[read, ...say(init()), { do: 'interrupted' }]]);
    const row = make();
    await r.start(row, { prompt: 'go' });
    await settle();
    const listener = new Listener();
    r.sessions.attach(row.id, listener, null);
    const waiting = () => listener.last('sdk-state')?.state.queuedMessages;
    expect(waiting()).toEqual([]);
    r.sessions.prompt(row.id, 'then the tests', false);
    const uuid = crypto.randomUUID();
    const source = { type: 'base64', media_type: 'image/png', data: 'aGk=' };
    const content = [
      { type: 'text', text: 'like this' },
      { type: 'image', source },
    ];
    await r.sessions.call('sdkSend', row.id, { content, uuid });
    expect(waiting()).toEqual([
      { uuid: expect.any(String), text: 'then the tests' },
      { uuid, text: 'like this' },
    ]);
    expect(listener.last('sdk-state')?.state.queued).toBe(2);
    await r.sessions.call('sdkWithdraw', row.id, { uuid });
    expect(waiting()).toMatchObject([{ text: 'then the tests' }]);
    await r.sessions.send(row.id, '\x1b');
    await settle();
    expect(waiting()).toEqual([]);
    expect(r.sdks[0]?.pushed.map((m) => m.message.content)).toEqual(['go', 'then the tests']);
  });

  test('one that cannot be written to is dropped, and the session and the others go on', async () => {
    const r = rig([turn('fine')]);
    const row = make();
    await r.start(row);
    const relay = mock((_frame: Uint8Array) => {
      throw new Error('gone');
    });
    const dead: SdkListener = { send: () => {}, relay };
    const alive = new Listener();
    r.sessions.attach(row.id, dead, null);
    r.sessions.attach(row.id, alive, null);
    r.sessions.prompt(row.id, 'hi', false);
    await settle();
    expect(alive.last('sdk')).toMatchObject({ message: { type: 'result' } });
    expect(relay).toHaveBeenCalledTimes(1);
    expect(r.sessions.runs(row.id)).toBe(true);
  });

  test('a message too large for a frame is a gap', async () => {
    const r = rig([[read, ...say(said('x'.repeat(MAX_FRAME + 1)), result())]]);
    const row = make();
    await r.start(row);
    const listener = new Listener();
    r.sessions.attach(row.id, listener, null);
    r.sessions.prompt(row.id, 'hi', false);
    await settle();
    expect(listener.kinds()).toContain('sdk-gap');
    expect(listener.got.filter((m) => m.t === 'sdk')).toHaveLength(1);
  });

  test('the numbers go on through a sleep; what is gone is a gap', async () => {
    const r = rig([turn('one'), turn('two')]);
    const row = make();
    await r.start(row, { prompt: 'a' });
    await settle();
    const since = (seq: number) => r.sessions.call('sdkSince', row.id, { seq });
    expect(await since(4)).toEqual({ messages: [], gap: false, seq: 4 });
    await r.sessions.stop(row.id);
    expect(await since(3)).toMatchObject({ messages: [{ seq: 4 }], gap: false, seq: 4 });
    await r.start(rowOf(row.id), { prompt: 'b' });
    await settle();
    expect(await since(4)).toMatchObject({
      messages: [{ seq: 5 }, { seq: 6 }, { seq: 7 }, { seq: 8 }],
      gap: false,
      seq: 8,
    });
    expect(await since(2)).toMatchObject({ gap: true, seq: 8 });
    expect(await since(99)).toMatchObject({ gap: true, seq: 8 });
    await r.sessions.stop(row.id);
    r.sessions.freeIdle(0);
    expect(await since(8)).toEqual({ messages: [], gap: false, seq: 8 });
    expect(await since(0)).toEqual({ messages: [], gap: true, seq: 8 });
  });
});

describe('the model’s refusal, Claude Code’s own dialog', () => {
  const payload = { originalModel: 'claude-opus-5-6', fallbackModel: 'claude-sonnet-5-6' };
  async function refused() {
    const request = { dialogKind: 'refusal_fallback_prompt', payload };
    const r = rig([[read, { do: 'dialog', request, options: {} }, ...say(said('ok'), result())]]);
    const { id } = make();
    await r.start(rowOf(id));
    const listener = new Listener();
    r.sessions.attach(id, listener, null);
    r.sessions.prompt(id, 'hi', false);
    await settle();
    return { r, id, listener, given: () => r.sdks[0]?.answers.get('r1') };
  }

  test('is held and relayed, the session waits, and its owner is told', async () => {
    const { r, id, listener } = await refused();
    expect(listener.last('sdk-request')?.request).toMatchObject({
      requestId: 'r1',
      kind: 'dialog',
      tool: 'refusal_fallback_prompt',
      input: payload,
    });
    expect(r.sessions.look(rowOf(id))).toMatchObject({
      status: 'waiting',
      waitingFor: expect.stringContaining('refused'),
    });
    await r.clock.advance(3000);
    expect(r.notices.filter((n) => n.title === 'Tide needs you')).toEqual([
      expect.objectContaining({ body: expect.stringContaining('the model refused') }),
    ]);
  });

  test('shown by no server, it is closed in its time and the turn goes on', async () => {
    const { r, id, given } = await refused();
    await r.clock.advance(29_999);
    expect(given()).toBeUndefined();
    await r.clock.advance(1);
    expect(given()).toEqual({ behavior: 'cancelled' });
    expect(r.sessions.facts(id)).toMatchObject({ waits: false, works: false });
  });

  test('held by a server that shows it, it waits for the choice', async () => {
    const { r, id, given } = await refused();
    expect(await r.sessions.call('sdkHold', id, { requestId: 'r1' }, {})).toEqual({ ok: true });
    await r.clock.advance(200_000);
    expect(given()).toBeUndefined();
    const result = { behavior: 'completed', result: 'edit_prompt' };
    expect(await r.sessions.call('sdkAnswer', id, { requestId: 'r1', result })).toEqual({
      ok: true,
    });
    await settle();
    expect(given()).toEqual(result);
  });
});

describe('an MCP server’s question', () => {
  const request = { serverName: 'maps', message: 'Which city?' };
  const elicit = (signal?: AbortSignal): Step[] => [
    read,
    { do: 'elicit', request, options: {}, signal },
    ...say(said('ok'), result()),
  ];
  /** One held, with a server attached. */
  async function asked(signal?: AbortSignal) {
    const r = rig([elicit(signal)]);
    const { id } = make();
    await r.start(rowOf(id));
    const listener = new Listener();
    r.sessions.attach(id, listener, null);
    r.sessions.prompt(id, 'hi', false);
    await settle();
    const answer = (said: unknown) =>
      r.sessions.call('sdkAnswer', id, { requestId: 'r1', result: said });
    return { r, id, listener, answer };
  }

  test('is held, relayed and listed as a tool’s is, and the session waits', async () => {
    const { r, id, listener } = await asked();
    const held = { requestId: 'r1', kind: 'elicitation', tool: 'maps', input: request };
    expect(r.sdks[0]?.answers.has('r1')).toBe(false);
    expect(listener.last('sdk-request')?.request).toMatchObject(held);
    expect(await r.sessions.call('sdkPending', id, {})).toMatchObject({
      requests: [held],
      state: { pending: 1 },
    });
    expect(r.sessions.look(rowOf(id))).toMatchObject({
      status: 'waiting',
      waitingFor: expect.stringContaining('maps'),
    });
    expect(r.sessions.facts(id)).toMatchObject({ waits: true, works: true });
    expect(() => r.sessions.prompt(id, 'more', false)).toThrow(/waiting on a question/);
    // One that attaches later gets it too.
    const later = new Listener();
    r.sessions.attach(id, later, null);
    expect(later.kinds()).toEqual(['sdk-request', 'sdk-state']);
  });

  test('takes an answer of its own kind only, once', async () => {
    const { r, listener, answer } = await asked();
    for (const wrong of [{ behavior: 'allow' }, { action: 'maybe' }, null, { content: {} }]) {
      expect(await answer(wrong)).toEqual({ ok: false, why: expect.stringContaining('action') });
    }
    const accept = { action: 'accept', content: { city: 'Lisbon' } };
    expect(await answer(accept)).toEqual({ ok: true });
    expect(await answer(accept)).toMatchObject({ ok: false });
    await settle();
    expect(r.sdks[0]?.answers.get('r1')).toEqual(accept);
    expect(listener.last('sdk-settled')).toMatchObject({ requestId: 'r1', how: 'answered' });
  });

  test('ends as a tool’s does: withdrawn, or lost with the session', async () => {
    const withdrawn = new AbortController();
    const one = await asked(withdrawn.signal);
    withdrawn.abort();
    await settle();
    expect(one.listener.last('sdk-settled')).toMatchObject({ how: 'cancelled' });
    const two = await asked();
    await two.r.sessions.stop(two.id);
    expect(two.listener.last('sdk-settled')).toMatchObject({ how: 'lost' });
  });

  test('raises a notification only once it has waited', async () => {
    const quick = await asked();
    await quick.answer({ action: 'decline' });
    const slow = await asked();
    for (const { r } of [quick, slow]) await r.clock.advance(3000);
    const needs = ({ r }: typeof quick) => r.notices.filter((n) => n.title === 'Tide needs you');
    expect(needs(quick)).toEqual([]);
    expect(needs(slow)).toEqual([
      expect.objectContaining({ body: expect.stringContaining('MCP server maps') }),
    ]);
    await slow.answer({ action: 'cancel' });
  });

  test('is declined once nobody answered it in time, so its turn goes on', async () => {
    const { r, id, listener, answer } = await asked();
    await r.clock.advance(29_999);
    expect(r.sessions.facts(id).waits).toBe(true);
    await r.clock.advance(1);
    expect(r.sdks[0]?.answers.get('r1')).toEqual({ action: 'decline' });
    expect(listener.last('sdk-settled')).toMatchObject({ requestId: 'r1', how: 'answered' });
    expect(r.sessions.facts(id)).toMatchObject({ waits: false, works: false });
    expect(await answer({ action: 'accept' })).toMatchObject({ ok: false });
    // One answered in time keeps its answer.
    const quick = await asked();
    await quick.answer({ action: 'cancel' });
    await quick.r.clock.advance(60_000);
    expect(quick.r.sdks[0]?.answers.get('r1')).toEqual({ action: 'cancel' });
  });

  describe('held by a server that shows it (sdkHold)', () => {
    const DECLINED = { action: 'decline' };
    const refused = (words: string) => ({
      ok: false as const,
      why: expect.stringContaining(words),
    });
    /** One held; `hold` as a connection makes the call, `given` what the MCP server was answered. */
    async function shown(signal?: AbortSignal) {
      const one = await asked(signal);
      const { sessions, sdks, logs, clock } = one.r;
      return {
        ...one,
        sessions,
        clock,
        hold: (conn?: object, requestId = 'r1') =>
          sessions.call('sdkHold', one.id, { requestId }, conn),
        given: () => sdks[0]?.answers.get('r1'),
        declines: () => logs.filter((line) => line.includes('declined a question')).length,
      };
    }

    test('it is not declined in its time, and is answered as any', async () => {
      const { sessions, clock, id, hold, given, answer } = await shown();
      await clock.advance(20_000);
      const conn = {};
      expect(await hold(conn)).toEqual({ ok: true });
      expect(await hold(conn)).toEqual({ ok: true });
      await clock.advance(11_000);
      expect(given()).toBeUndefined();
      await clock.advance(600_000);
      expect(given()).toBeUndefined();
      expect(sessions.facts(id).waits).toBe(true);
      expect(await answer({ action: 'accept', content: {} })).toEqual({ ok: true });
      await settle();
      expect(given()).toEqual({ action: 'accept', content: {} });
      // Its connection closes later: nothing is left to decline.
      sessions.closed(conn);
      await clock.advance(60_000);
      expect(given()).toEqual({ action: 'accept', content: {} });
    });

    test('its connection closes: declined after the whole time again', async () => {
      const { sessions, clock, hold, given, declines } = await shown();
      const conn = {};
      await hold(conn);
      await clock.advance(600_000);
      sessions.closed({});
      sessions.closed(conn);
      await clock.advance(29_999);
      expect(given()).toBeUndefined();
      await clock.advance(1);
      expect(given()).toEqual(DECLINED);
      expect(declines()).toBe(1);
    });

    test('held again in time by a new connection, it waits on', async () => {
      const { sessions, clock, hold, given } = await shown();
      const [old, next] = [{}, {}];
      await hold(old);
      sessions.closed(old);
      await clock.advance(20_000);
      expect(await hold(next)).toEqual({ ok: true });
      await clock.advance(600_000);
      expect(given()).toBeUndefined();
      sessions.closed(next);
      await clock.advance(30_000);
      expect(given()).toEqual(DECLINED);
    });

    test('two hold it: it waits until the last of them closed', async () => {
      const { sessions, clock, hold, given } = await shown();
      const [one, two] = [{}, {}];
      await hold(one);
      await hold(two);
      sessions.closed(one);
      await clock.advance(600_000);
      expect(given()).toBeUndefined();
      sessions.closed(two);
      await clock.advance(30_000);
      expect(given()).toEqual(DECLINED);
    });

    test('refused in words: a tool’s request, one that is over, no such one, no session of the kind', async () => {
      const { sessions, id, hold, answer } = await shown();
      expect(await hold({}, 'r9')).toEqual(refused('not held any more'));
      expect(await hold()).toEqual(refused('connection'));
      await answer({ action: 'cancel' });
      expect(await hold({})).toEqual(refused('not held any more'));
      const fails = (call: Promise<unknown>, status: number) =>
        expect(call).rejects.toMatchObject({ status });
      await fails(sessions.call('sdkHold', id, {}, {}), 400);
      await sessions.stop(id);
      expect(await hold({})).toEqual(refused('not running'));
      const terminal = make({ backing: 'terminal' });
      await fails(sessions.call('sdkHold', terminal.id, { requestId: 'r1' }, {}), 409);

      const r = rig([asking]);
      const row = make();
      await r.start(rowOf(row.id), { prompt: 'list' });
      await settle();
      const said = await r.sessions.call('sdkHold', row.id, { requestId: 'r1' }, {});
      expect(said).toEqual(refused('no time limit'));
      await r.clock.advance(600_000);
      expect(r.sessions.facts(row.id).waits).toBe(true);
    });

    test('no timer outlives it: a stop, a withdrawal, a connection that closes after', async () => {
      const unheld = await shown();
      await unheld.sessions.stop(unheld.id);
      const withdrawn = new AbortController();
      const cancelled = await shown(withdrawn.signal);
      const conn = {};
      await cancelled.hold(conn);
      cancelled.sessions.closed(conn);
      withdrawn.abort();
      await settle();
      const held = await shown();
      await held.hold(conn);
      await held.sessions.stop(held.id);
      held.sessions.closed(conn);
      for (const { clock, declines, listener } of [unheld, cancelled, held]) {
        await clock.advance(600_000);
        expect(declines()).toBe(0);
        expect(listener.got.filter((m) => m.t === 'sdk-settled')).toHaveLength(1);
      }
      expect(unheld.clock.waiting).toBe(0);
      expect(held.clock.waiting).toBe(0);
    });
  });
});

describe('what a switch to a terminal asks', () => {
  const NOTHING = {
    starting: false,
    ending: false,
    waits: false,
    works: false,
    queued: false,
    left: null,
    background: 0,
  };

  test('nothing of one that idles, sleeps or never ran; a turn; a stop under way', async () => {
    const r = rig([[read, ...say(init()), { do: 'interrupted' }, ...say(result())]]);
    const { id } = make();
    expect(r.sessions.facts(id)).toEqual(NOTHING);
    await r.start(rowOf(id));
    expect(r.sessions.facts(id)).toEqual(NOTHING);
    r.sessions.prompt(id, 'write', false);
    await settle();
    expect(r.sessions.facts(id)).toMatchObject({ works: true, ending: false });
    const stopped = r.sessions.stop(id);
    expect(r.sessions.facts(id).ending).toBe(true);
    await stopped;
    expect(r.sessions.facts(id)).toEqual(NOTHING);
    expect(r.sessions.left(id)).toBeNull();
  });

  test('its viewers hear the turn’s end, then the session’s', async () => {
    const r = rig([turn('hello')]);
    const { id } = make();
    await r.start(rowOf(id), { prompt: 'hi' });
    await settle();
    const listener = new Listener();
    r.sessions.attach(id, listener, null);
    await r.sessions.stop(id);
    expect(listener.kinds().slice(-2)).toEqual(['sdk-state', 'exit']);
    expect(listener.last('sdk-state')?.state).toMatchObject({ turn: false, pid: null });
    expect(listener.last('exit')).toMatchObject({ stopped: true });
  });

  test('a message for one that became a session in a terminal while it woke: refused', async () => {
    const r = rig([], {
      wake: async (id) => updateHosted(db, id, { backing: 'terminal', state: 'running' }),
    });
    const { id } = make();
    const content = [{ type: 'text', text: 'hi' }];
    expect(await r.sessions.call('sdkSend', id, { content })).toEqual({
      ok: false,
      why: SDK_IN_TERMINAL,
    });
  });
});

describe('what it does now', () => {
  test('works during a turn, waits while a request is held, else idles', async () => {
    const r = rig([asking]);
    const row = make();
    await r.start(row);
    const look = () => r.sessions.look(rowOf(row.id));
    expect(look()).toMatchObject({
      status: 'idle',
      waitingFor: null,
      sdk: { turn: false, pending: 0 },
    });
    r.sessions.prompt(row.id, 'go', false);
    expect(look().status).toBe('busy');
    await settle();
    expect(look()).toMatchObject({
      status: 'waiting',
      waitingFor: 'permission to run Bash',
      sdk: { turn: true, pending: 1, mode: 'default', model: 'claude-haiku-5-5' },
    });
    expect(r.notices).toEqual([
      expect.objectContaining({
        session: row.id,
        title: 'Tide needs you',
        body: 'Claude waits for permission to run Bash',
      }),
    ]);
    expect(r.sessions.running()).toEqual([{ id: row.id, busy: true }]);
    expect(r.records.at(-1)).toEqual([{ id: row.id, busy: true }]);
    await r.sessions.call('sdkAnswer', row.id, { requestId: 'r1', result: { behavior: 'allow' } });
    await settle();
    expect(look().status).toBe('idle');
    expect(r.records.at(-1)).toEqual([{ id: row.id, busy: false }]);
    // The owner answered moments ago: that the turn ended is no news.
    expect(r.notices).toHaveLength(1);
    await r.sessions.stop(row.id);
    expect(look()).toMatchObject({ status: null, sdk: null });
  });

  test('counts background tasks as Claude Code last said', async () => {
    const tasks = (...ids: string[]) =>
      init({
        subtype: 'background_tasks_changed',
        tasks: [
          { task_id: 'w', task_type: 'monitor', description: 'live', ambient: true },
          ...ids.map((task_id) => ({ task_id, task_type: 'local_bash', description: 'build' })),
        ],
      });
    const r = rig([
      [read, ...say(init(), tasks('a', 'b'), result()), read, ...say(tasks(), result())],
    ]);
    const row = make();
    await r.start(row, { prompt: 'build' });
    await settle();
    expect(r.sessions.look(rowOf(row.id))).toMatchObject({
      status: 'idle',
      sdk: { background: 2 },
    });
    r.sessions.prompt(row.id, 'and now', false);
    await settle();
    expect(r.sessions.look(rowOf(row.id)).sdk?.background).toBe(0);
  });

  test('a turn clears the mark of one cut off by a restart', async () => {
    const r = rig([turn('on it')]);
    const row = make();
    await r.start(row);
    updateHosted(db, row.id, { cutBusy: 1 });
    r.sessions.prompt(row.id, 'continue', false);
    await settle();
    expect(rowOf(row.id).cutBusy).toBe(0);
  });
});

describe('ending', () => {
  test('a stop interrupts the running turn first, then closes; what waited is lost', async () => {
    const r = rig([asking]);
    const row = make();
    await r.start(row, { prompt: 'go' });
    const listener = new Listener();
    await settle();
    r.sessions.attach(row.id, listener, null);
    await Promise.all([r.sessions.stop(row.id), r.sessions.stop(row.id)]);
    expect(r.sdks[0]?.calls.filter((c) => c.method === 'interrupt')).toHaveLength(1);
    expect(listener.last('sdk-settled')).toEqual({
      t: 'sdk-settled',
      requestId: 'r1',
      how: 'lost',
      why: 'The session was stopped',
    });
    expect(listener.last('exit')).toMatchObject({ stopped: true });
    expect(rowOf(row.id)).toMatchObject({ state: 'exited', pid: null, exitReason: 'stopped' });
    expect(r.sessions.runs(row.id)).toBe(false);
  });

  test('what waited when the daemon or Claude Code ended is lost, but not by a stop', async () => {
    let stopping = false;
    const r = rig([asking, asking], { stopping: () => stopping });
    const rows = [make(), make()];
    const [forced, died] = await Promise.all(
      rows.map(async (row) => {
        await r.start(row, { prompt: 'go' });
        await settle();
        const listener = new Listener();
        r.sessions.attach(row.id, listener, null);
        return listener;
      }),
    );
    r.children[1]?.exit(3, null);
    await settle();
    expect(died?.last('sdk-settled')).toMatchObject({
      how: 'lost',
      why: 'The session ended before it was answered',
    });
    stopping = true;
    await r.sessions.closeAll();
    expect(forced?.last('sdk-settled')).toEqual({ t: 'sdk-settled', requestId: 'r1', how: 'lost' });
  });

  test('stopped with the daemon it sleeps; woken, it resumes its Claude session', async () => {
    let stopping = false;
    const r = rig([turn('one')], { stopping: () => stopping });
    const row = make();
    await r.start(row, { prompt: 'a' });
    await settle();
    stopping = true;
    await r.sessions.closeAll();
    expect(rowOf(row.id)).toMatchObject({ state: 'sleeping', exitReason: 'stopped', pid: null });
    stopping = false;
    await r.start(rowOf(row.id));
    expect(r.sdks[1]?.options?.resume).toBe('c-1');
  });

  test.each([
    [3, null, 'crashed'],
    [0, null, 'exited'],
    [null, 'SIGKILL', 'crashed'],
  ] as const)('its child ends with %p, %p by itself: %s', async (code, signal, reason) => {
    const r = rig();
    const row = make();
    await r.start(row);
    r.children[0]?.exit(code, signal);
    await settle();
    expect(rowOf(row.id)).toMatchObject({ state: 'exited', exitCode: code, exitReason: reason });
  });

  test('a query that throws ends that session, with why, and no other', async () => {
    const r = rig([[read, { do: 'throw', error: new Error('the stream broke') }], turn('fine')]);
    const [one, two] = [make(), make()];
    await r.start(one);
    await r.start(two);
    r.sessions.prompt(one.id, 'hi', false);
    r.sessions.prompt(two.id, 'hi', false);
    await settle();
    expect(rowOf(one.id)).toMatchObject({ state: 'exited', exitReason: 'crashed' });
    expect(await r.sessions.call('sdkPending', one.id, {})).toMatchObject({
      state: { error: 'the stream broke', pid: null },
    });
    expect(rowOf(two.id).state).toBe('running');
    expect(r.sessions.read(rowOf(two.id), { cols: 80, rows: 24 }).text).toBe('fine');
  });

  test('a callback that fails is logged and the session goes on', async () => {
    const r = rig([turn('still here')], {
      announce: () => {
        throw new Error('no viewers today');
      },
    });
    const row = make();
    await r.start(row);
    r.sessions.prompt(row.id, 'hi', false);
    await settle();
    expect(r.logs.join('\n')).toContain('no viewers today');
    expect(r.sessions.runs(row.id)).toBe(true);
    expect(r.sessions.read(rowOf(row.id), { cols: 80, rows: 24 }).text).toBe('still here');
  });

  test('the daemon’s end closes every session, and kills the ones that do not end', async () => {
    const r = rig([[{ do: 'hang', until: 'close' }]]);
    const [stuck, idle] = [make(), make()];
    await r.start(stuck);
    await r.start(idle);
    await r.sessions.closeAll(20);
    expect(r.children[0]?.signals).toContain('SIGKILL');
    expect(r.children[1]?.signals).toEqual([]);
    for (const { id } of [stuck, idle]) {
      expect(rowOf(id)).toMatchObject({ state: 'exited', pid: null, exitReason: 'stopped' });
    }
  });

  test('a close that throws keeps neither the stop nor the daemon’s end from finishing', async () => {
    const r = rig();
    const row = make();
    await r.start(row);
    const close = spyOn(SdkRuntime.prototype, 'close').mockImplementation(() => {
      throw new Error('close broke');
    });
    try {
      await r.sessions.stop(row.id);
      expect(r.logs.join('\n')).toContain('close broke');
    } finally {
      close.mockRestore();
    }
    await r.sessions.closeAll(20);
    expect(rowOf(row.id).pid).toBeNull();
  });

  test('forgotten with its record, it writes nothing more', async () => {
    const r = rig();
    const row = make();
    await r.start(row);
    deleteHosted(db, row.id);
    r.sessions.forget(row.id);
    await settle();
    expect(getHosted(db, row.id)).toBeNull();
    expect(r.children[0]?.exitCode).toBe(0);
    expect(r.sessions.pid(row.id)).toBeNull();
  });

  test('forgotten while it does not end, it still ends with the daemon', async () => {
    const r = rig([[{ do: 'hang', until: 'close' }]]);
    const row = make();
    await r.start(row);
    deleteHosted(db, row.id);
    r.sessions.forget(row.id);
    await settle();
    expect(r.children[0]?.exitCode).toBeNull();
    await r.sessions.closeAll(20);
    expect(r.children[0]?.signals).toContain('SIGKILL');
  });
});

describe('around it', () => {
  test('a held request goes over the socket with the SDK’s own keys, the rest as extra', () => {
    const request = {
      requestId: 'made-here',
      kind: 'tool' as const,
      tool: 'Write',
      input: { file_path: '/Users/me/a.txt' },
      options: { requestId: 'theirs', blockedPath: undefined, defaultToNo: true, later: 1 },
      arrivedAt: 5,
    };
    expect(heldOf(request)).toEqual({
      requestId: 'made-here',
      kind: 'tool',
      tool: 'Write',
      input: { file_path: '/Users/me/a.txt' },
      arrivedAt: 5,
      defaultToNo: true,
      extra: { later: 1 },
    });
  });

  test('the fake SDK counts only beside the fake claude', () => {
    expect(fakeSdkPath({})).toBeNull();
    expect(fakeSdkPath({ VITRINE_SESSION_SDK: '/tmp/fake.ts' })).toBeNull();
    expect(fakeSdkPath({ VITRINE_SESSION_CLAUDE: '/tmp/claude' })).toBeNull();
    expect(
      fakeSdkPath({ VITRINE_SESSION_SDK: '/tmp/fake.ts', VITRINE_SESSION_CLAUDE: '/tmp/claude' }),
    ).toBe('/tmp/fake.ts');
  });

  test('its claude and environment are those of a terminal, without the terminal', () => {
    const plan = (env: Record<string, string>, command = 'sh') =>
      planSdk({
        id: 'h1',
        cwd: HOME,
        shell: '/bin/zsh',
        command,
        shellEnv: { ok: true, env, claudeIs: null },
      });
    expect(plan({ PATH: '/bin', GPG_TTY: 'not a tty', SHLVL: '2' })).toEqual({
      ok: true,
      claude: '/bin/sh',
      env: { PATH: '/bin', PWD: HOME, [TERMINAL_ENV]: 'h1' },
      note: null,
    });
    expect(plan({ PATH: '/bin' }, 'no-such-claude')).toMatchObject({ ok: false });
    const unread = planSdk({
      id: 'h1',
      cwd: HOME,
      shell: '/bin/zsh',
      command: 'claude',
      shellEnv: { ok: false, reason: 'it took too long' },
    });
    expect(unread).toEqual({ ok: false, why: expect.stringContaining('it took too long') });
  });
});
