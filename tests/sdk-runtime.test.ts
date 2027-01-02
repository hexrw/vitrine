// The runtime of a session through the Agent SDK (src/daemon/sdk.ts) on a scripted query, a fake
// child and a clock moved by hand (tests/sdk-fake.ts): prompts, the ring of messages, held
// requests, the relayed controls, its state, and every way it ends. No process and no socket.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { SDK_NO_BYPASS } from '../src/core/agent/session-options.ts';
import {
  ABORT_MS,
  CLOSE_MS,
  CONTROLS,
  type HeldRequest,
  KILL_MS,
  MessageRing,
  type RuntimeExit,
  type RuntimeHost,
  type RuntimeState,
  SdkRuntime,
  type Settled,
} from '../src/daemon/sdk.ts';
import {
  ask,
  askOn,
  delta,
  FakeChild,
  FakeClock,
  FakeSdk,
  init,
  read,
  recordedMessages,
  replay,
  result,
  type Step,
  said,
  say,
  settle,
} from './sdk-fake.ts';

// Whatever goes wrong in a runtime stays in it: no test here may leave a rejection to the process.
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

const prompt = (content: string): SDKUserMessage => ({
  type: 'user',
  message: { role: 'user', content },
  parent_tool_use_id: null,
});

interface RigOptions {
  /** The first prompt; null: none. */
  first?: string | null;
  /** The child the query starts; absent: it starts none. */
  child?: FakeChild;
  host?: Partial<RuntimeHost>;
}

function rig(steps: readonly Step[], { first = 'hi', child, host = {} }: RigOptions = {}) {
  const sdk = new FakeSdk(steps, { spawns: child !== undefined });
  const clock = new FakeClock();
  const messages: { seq: number; message: unknown }[] = [];
  const requests: HeldRequest[] = [];
  const settled: [string, Settled][] = [];
  const states: RuntimeState[] = [];
  const exits: RuntimeExit[] = [];
  const runtime = new SdkRuntime(
    { id: 'h1', options: { cwd: '/Users/me/work' }, first: first === null ? null : prompt(first) },
    {
      load: sdk.load,
      clock,
      spawn: () => child ?? new FakeChild(),
      onMessage: (message, seq) => {
        messages.push({ seq, message });
      },
      onRequest: (request) => {
        requests.push(request);
      },
      onSettled: (requestId, how) => {
        settled.push([requestId, how]);
      },
      onState: (state) => {
        states.push(state);
      },
      onExit: (exit) => {
        exits.push(exit);
      },
      ...host,
    },
  );
  return { runtime, sdk, clock, messages, requests, settled, states, exits };
}

async function started(steps: readonly Step[], options?: RigOptions) {
  const made = rig(steps, options);
  await made.runtime.start();
  await settle();
  return made;
}

const contents = (sdk: FakeSdk) => sdk.pushed.map((message) => message.message.content);

describe('prompts', () => {
  test('the first one goes in as the query opens, with the runtime’s own options added', async () => {
    const { runtime, sdk, messages, exits } = await started([
      read,
      ...say(init(), delta('hel'), said('hello'), result()),
    ]);
    expect(contents(sdk)).toEqual(['hi']);
    expect(sdk.pushed[0]?.uuid).toBeString();
    expect(sdk.options).toMatchObject({
      cwd: '/Users/me/work',
      includePartialMessages: true,
      perTaskStopAffordance: true,
    });
    expect(messages.map(({ seq }) => seq)).toEqual([1, 2, 3, 4]);
    expect(runtime.state()).toEqual({
      turn: false,
      pending: 0,
      queued: 0,
      mode: 'default',
      model: 'claude-haiku-5-5',
      sessionId: 's1',
      error: null,
      pid: null,
      lastText: 'hello',
    });
    expect(exits).toEqual([]);
  });

  test('a second start joins the first', async () => {
    const { runtime, sdk } = await started([read]);
    await runtime.start();
    expect(sdk.opened).toBe(1);
  });

  test('one pushed while idle has no priority; while a turn runs it is next', async () => {
    const { runtime, sdk } = await started([], { first: null });
    expect(runtime.state().turn).toBe(false);
    runtime.push({ content: 'one' });
    await settle();
    expect(runtime.state().turn).toBe(true);
    const blocks = [{ type: 'text' as const, text: 'two' }];
    runtime.push({ content: blocks });
    await settle();
    expect(contents(sdk)).toEqual(['one', blocks]);
    expect(sdk.pushed.map((message) => message.priority)).toEqual([undefined, 'next']);
  });

  test('now goes before next, and a withdrawn one is never read', async () => {
    const { runtime, sdk, states } = await started([read, { do: 'interrupted' }]);
    const uuid = crypto.randomUUID();
    runtime.push({ content: 'one' });
    runtime.push({ content: 'two', uuid });
    runtime.push({ content: 'urgent', priority: 'now' });
    runtime.push({ content: 'urgent too', priority: 'now' });
    runtime.push({ content: 'three' });
    expect(runtime.push({ content: 'again', uuid })).toEqual({ ok: false, why: 'queued already' });
    expect(states.at(-1)?.queued).toBe(5);
    expect(await runtime.withdraw(uuid)).toEqual({ ok: true });
    expect(states.at(-1)?.queued).toBe(4);
    expect((await runtime.withdraw(uuid)).ok).toBe(false);
    expect(runtime.queued().map(({ content, priority }) => [content, priority])).toEqual([
      ['urgent', 'now'],
      ['urgent too', 'now'],
      ['one', 'next'],
      ['three', 'next'],
    ]);
    await runtime.interrupt();
    await settle();
    expect(contents(sdk)).toEqual(['hi', 'urgent', 'urgent too', 'one', 'three']);
    expect(runtime.queued()).toEqual([]);
    expect(states.at(-1)?.queued).toBe(0);
  });

  describe('one that waits in Claude Code’s own queue', () => {
    /** The line Claude Code writes about a prompt; the SDK's types lack it. */
    const became = (command_uuid: string, state: string): Step => ({
      do: 'say',
      message: { type: 'command_lifecycle', command_uuid, state } as unknown as SDKMessage,
    });
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    const waiting = (runtime: SdkRuntime) => runtime.queued().map(({ content }) => content);
    const inTurn = async (...steps: Step[]) => {
      const run = await started([
        read,
        became(crypto.randomUUID(), 'started'),
        read,
        read,
        ...steps,
      ]);
      run.runtime.push({ content: 'first', uuid: first });
      run.runtime.push({ content: 'second', uuid: second });
      await settle();
      return run;
    };

    test('is listed until Claude takes it up', async () => {
      const { runtime, sdk, states } = await inTurn(
        became(first, 'queued'),
        became(second, 'queued'),
        { do: 'interrupted' },
        became(first, 'started'),
      );
      expect(contents(sdk)).toEqual(['hi', 'first', 'second']);
      expect(waiting(runtime)).toEqual(['first', 'second']);
      expect(states.at(-1)?.queued).toBe(2);
      expect(runtime.push({ content: 'again', uuid: first }).ok).toBe(false);
      await runtime.interrupt();
      await settle();
      expect(waiting(runtime)).toEqual(['second']);
      expect(states.at(-1)?.queued).toBe(1);
      expect((await runtime.withdraw(first)).ok).toBe(false);
    });

    test('is taken back by asking Claude Code, unless that was too late', async () => {
      const { runtime, sdk, states } = await inTurn({ do: 'interrupted' });
      sdk.control.cancelAsyncMessage = (uuid) => uuid === second;
      expect(await runtime.withdraw(second)).toEqual({ ok: true });
      expect(sdk.calls.at(-1)).toEqual({ method: 'cancelAsyncMessage', args: [second] });
      expect(waiting(runtime)).toEqual(['first']);
      expect(states.at(-1)?.queued).toBe(1);
      expect((await runtime.withdraw(first)).ok).toBe(false);
      expect(waiting(runtime)).toEqual(['first']);
    });
  });

  test('nothing to send, an odd uuid and a session that has ended are refused', async () => {
    const { runtime } = await started([read]);
    expect(runtime.push({ content: '  ' }).ok).toBe(false);
    expect(runtime.push({ content: [] }).ok).toBe(false);
    expect(runtime.push({ content: 'one', uuid: 'mine' }).ok).toBe(false);
    await runtime.close();
    expect(runtime.push({ content: 'late' })).toEqual({
      ok: false,
      why: 'The session has ended.',
    });
  });
});

describe('the ring', () => {
  const seqs = (ring: MessageRing, after: number) => ring.since(after).messages.map((m) => m.seq);

  test('a runtime hands out what came after a number, the same objects', async () => {
    const { runtime, messages } = await started([
      read,
      ...say(init(), delta('a'), delta('b'), result()),
    ]);
    const { gap, last, messages: later } = runtime.since(2);
    expect({ gap, last }).toEqual({ gap: false, last: 4 });
    expect(later.map(({ seq }) => seq)).toEqual([3, 4]);
    expect(later[0]?.message).toBe(messages[2]?.message as never);
  });

  test('keeps no more than its count, and says when what is asked for is gone', () => {
    const ring = new MessageRing(3, 1_000_000);
    expect(ring.since(0)).toEqual({ gap: false, last: 0, messages: [] });
    for (const text of ['a', 'b', 'c', 'd', 'e']) ring.add(delta(text));
    expect(ring.since(1).gap).toBe(true);
    expect(seqs(ring, 1)).toEqual([3, 4, 5]);
    expect(ring.since(2).gap).toBe(false);
    expect(seqs(ring, 2)).toEqual([3, 4, 5]);
    expect(seqs(ring, 4)).toEqual([5]);
    expect(ring.since(5)).toEqual({ gap: false, last: 5, messages: [] });
  });

  test('a number it never gave is another runtime’s: a gap, with everything kept', () => {
    const ring = new MessageRing();
    ring.add(delta('a'));
    for (const odd of [7, -1, Number.NaN]) {
      expect(ring.since(odd).gap).toBe(true);
      expect(seqs(ring, odd)).toEqual([1]);
    }
  });

  test('keeps no more than its bytes; one larger than all of them is not kept', () => {
    const size = Buffer.byteLength(JSON.stringify(delta('x'.repeat(100))));
    const ring = new MessageRing(1000, size * 2 + 10);
    for (let n = 0; n < 5; n += 1) ring.add(delta('x'.repeat(100)));
    expect(seqs(ring, 3)).toEqual([4, 5]);
    expect(ring.since(2).gap).toBe(true);
    ring.add(delta('x'.repeat(size * 3)));
    expect(ring.since(5)).toEqual({ gap: true, last: 6, messages: [] });
    expect(ring.since(6).gap).toBe(false);
  });
});

describe('held requests', () => {
  const input = { file_path: '/Users/me/work/a.txt', content: 'x' };

  test('one is held with everything the SDK said, and an allow gets its input', async () => {
    const { runtime, sdk, clock, requests, settled } = await started([
      read,
      ...say(init()),
      ask('Write', input, {
        requestId: 'q1',
        displayName: 'Write',
        requiresUserInteraction: true,
        notInTheTypes: { a: 1 },
      }),
      ...say(result()),
    ]);
    const request: HeldRequest = {
      requestId: 'q1',
      kind: 'tool',
      tool: 'Write',
      input,
      options: {
        requestId: 'q1',
        toolUseID: 'toolu_1',
        displayName: 'Write',
        requiresUserInteraction: true,
        notInTheTypes: { a: 1 },
      },
      arrivedAt: clock.now(),
    };
    expect(requests).toEqual([request]);
    expect(runtime.pending()).toEqual([request]);
    expect(runtime.state()).toMatchObject({ pending: 1, turn: true });

    expect(runtime.answer('q1', { behavior: 'allow' })).toEqual({ ok: true });
    await settle();
    expect(sdk.answers.get('q1')).toEqual({ behavior: 'allow', updatedInput: input });
    expect(settled).toEqual([['q1', 'answered']]);
    expect(runtime.state()).toMatchObject({ pending: 0, turn: false });
    expect(runtime.answer('q1', { behavior: 'deny', message: 'no' })).toEqual({
      ok: false,
      why: 'This request was answered already.',
    });
    expect(runtime.answer('other', { behavior: 'allow' })).toEqual({
      ok: false,
      why: 'No such request.',
    });
  });

  test('an answer goes through as given; a deny always has words', async () => {
    const { runtime, sdk } = await started([
      read,
      askOn('Bash', { command: 'ls' }),
      askOn('Bash', { command: 'pwd' }),
      askOn('Bash', { command: 'id' }),
      { do: 'answers' },
    ]);
    const allowed = {
      behavior: 'allow',
      updatedInput: { command: 'ls -a' },
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    };
    const denied = { behavior: 'deny', message: 'Not now.', interrupt: true };
    expect(runtime.answer('r1', allowed).ok).toBe(true);
    expect(runtime.answer('r2', denied).ok).toBe(true);
    expect(runtime.answer('r3', { behavior: 'deny' }).ok).toBe(true);
    await settle();
    expect(sdk.answers.get('r1')).toEqual(allowed);
    expect(sdk.answers.get('r2')).toEqual(denied);
    expect(sdk.answers.get('r3')).toEqual({ behavior: 'deny', message: 'The owner denied this.' });
  });

  test('what is no answer is refused, and the request stays held', async () => {
    const { runtime, sdk, settled } = await started([read, ask('Bash', { command: 'ls' })]);
    for (const odd of [
      null,
      undefined,
      'allow',
      [],
      { behavior: 'maybe' },
      { behavior: 'allow', updatedInput: 'ls' },
      { behavior: 'allow', updatedPermissions: 'all' },
      { action: 'accept' },
    ]) {
      expect(runtime.answer('r1', odd).ok).toBe(false);
    }
    await settle();
    expect(runtime.pending()).toHaveLength(1);
    expect(settled).toEqual([]);
    expect(sdk.answers.size).toBe(0);
  });

  test('one that Claude Code withdraws is closed, and a late answer refused', async () => {
    const withdrawn = new AbortController();
    const { runtime, sdk, settled } = await started([
      read,
      ask('Bash', { command: 'ls' }, {}, withdrawn.signal),
    ]);
    expect(runtime.pending()).toHaveLength(1);
    withdrawn.abort();
    await settle();
    expect(settled).toEqual([['r1', 'cancelled']]);
    expect(runtime.state().pending).toBe(0);
    expect(runtime.answer('r1', { behavior: 'allow' })).toEqual({
      ok: false,
      why: 'Claude Code withdrew this request.',
    });
    expect(sdk.answers.get('r1')).toMatchObject({ behavior: 'deny' });
  });

  test('one withdrawn before it arrives is never told', async () => {
    const { requests, sdk } = await started([
      read,
      ask('Bash', { command: 'ls' }, {}, AbortSignal.abort()),
    ]);
    expect(requests).toEqual([]);
    expect(sdk.answers.get('r1')).toMatchObject({ behavior: 'deny' });
  });

  test('two are held at once and answered in any order', async () => {
    const { runtime, sdk, settled } = await started([
      read,
      askOn('Bash', { command: 'ls' }),
      askOn('Bash', { command: 'pwd' }),
      { do: 'answers' },
      ...say(result()),
    ]);
    expect(runtime.pending().map(({ requestId }) => requestId)).toEqual(['r1', 'r2']);
    runtime.answer('r2', { behavior: 'allow' });
    await settle();
    expect(runtime.state()).toMatchObject({ pending: 1, turn: true });
    runtime.answer('r1', { behavior: 'deny', message: 'no' });
    await settle();
    expect(settled).toEqual([
      ['r2', 'answered'],
      ['r1', 'answered'],
    ]);
    expect(sdk.answers.get('r2')).toEqual({ behavior: 'allow', updatedInput: { command: 'pwd' } });
    expect(runtime.state().turn).toBe(false);
  });

  test('two under one id are both held, the second under its own', async () => {
    const { runtime } = await started([
      read,
      askOn('Bash', { command: 'ls' }, { requestId: 'same' }),
      askOn('Bash', { command: 'pwd' }, { requestId: 'same' }),
      { do: 'answers' },
    ]);
    const ids = runtime.pending().map(({ requestId }) => requestId);
    expect(ids[0]).toBe('same');
    expect(new Set(ids).size).toBe(2);
  });

  test('those still held when the session is closed are lost, and their calls denied', async () => {
    const { runtime, sdk, settled } = await started([
      read,
      ask('Bash', { command: 'ls' }),
      ...say(result()),
    ]);
    const exit = await runtime.close();
    expect(exit).toMatchObject({ how: 'closed', forced: null });
    expect(settled).toEqual([['r1', 'lost']]);
    expect(sdk.answers.get('r1')).toMatchObject({ behavior: 'deny', interrupt: true });
    expect(runtime.answer('r1', { behavior: 'allow' })).toEqual({
      ok: false,
      why: 'The session ended before this request was answered.',
    });
  });

  test('an MCP server’s question is held the same way, with its own answers', async () => {
    const asked = { serverName: 'files', message: 'Which folder?', mode: 'form' as const };
    const { runtime, sdk, requests } = await started([
      read,
      { do: 'elicit', request: asked, options: {} },
    ]);
    expect(requests[0]).toMatchObject({
      requestId: 'r1',
      kind: 'elicitation',
      tool: 'files',
      input: asked,
    });
    expect(runtime.answer('r1', { behavior: 'allow' }).ok).toBe(false);
    const answer = { action: 'accept', content: { folder: 'docs' } };
    expect(runtime.answer('r1', answer)).toEqual({ ok: true });
    await settle();
    expect(sdk.answers.get('r1')).toEqual(answer);
  });

  describe('a dialog of Claude Code’s own', () => {
    const refusal = {
      dialogKind: 'refusal_fallback_prompt',
      payload: { originalModel: 'claude-opus-5-6', fallbackModel: 'claude-sonnet-5-6' },
    };

    test('the one it can draw is declared and held, with its own answers', async () => {
      const { runtime, sdk, requests } = await started([
        read,
        { do: 'dialog', request: refusal, options: {} },
      ]);
      expect(sdk.options?.supportedDialogKinds).toEqual(['refusal_fallback_prompt']);
      expect(requests[0]).toMatchObject({
        requestId: 'r1',
        kind: 'dialog',
        tool: 'refusal_fallback_prompt',
        input: refusal.payload,
      });
      for (const wrong of [
        { behavior: 'allow' },
        { action: 'accept' },
        { behavior: 'completed', result: 'rm' },
        { behavior: 'completed' },
      ]) {
        expect(runtime.answer('r1', wrong).ok).toBe(false);
      }
      const answer = { behavior: 'completed', result: 'retry_fallback' };
      expect(runtime.answer('r1', answer)).toEqual({ ok: true });
      await settle();
      expect(sdk.answers.get('r1')).toEqual(answer);
    });

    test('one it cannot draw, one withdrawn and one of a session that ends are cancelled', async () => {
      const other = { dialogKind: 'something_new', payload: {} };
      const { sdk, requests } = await started([
        read,
        { do: 'dialog', request: other, options: {} },
      ]);
      expect(requests).toEqual([]);
      expect(sdk.answers.get('r1')).toEqual({ behavior: 'cancelled' });

      const withdrawn = new AbortController();
      const two = await started([
        read,
        { do: 'dialog', request: refusal, options: {}, signal: withdrawn.signal },
      ]);
      withdrawn.abort();
      await settle();
      expect(two.settled).toEqual([['r1', 'cancelled']]);
      expect(two.sdk.answers.get('r1')).toEqual({ behavior: 'cancelled' });

      const three = await started([read, { do: 'dialog', request: refusal, options: {} }]);
      await three.runtime.close();
      expect(three.settled).toEqual([['r1', 'lost']]);
    });
  });

  test('the recorded requests: a Write denied, then a question answered', async () => {
    const { runtime, sdk, requests, messages, exits } = await started([
      ...(await replay(3)),
      ...(await replay(4)),
    ]);
    const write = runtime.pending()[0];
    expect(write).toMatchObject({ tool: 'Write', options: { description: 'denied.txt' } });
    runtime.answer(write?.requestId ?? '', { behavior: 'deny', message: 'Not now.' });
    await settle();
    expect(runtime.state()).toMatchObject({ turn: false, pending: 0, error: null });

    runtime.push({ content: 'the next one' });
    await settle();
    const question = runtime.pending()[0];
    expect(question).toMatchObject({
      tool: 'AskUserQuestion',
      options: { requiresUserInteraction: true },
    });
    const answers = { 'Do you prefer red or blue?': 'Red' };
    const updatedInput = { ...question?.input, answers };
    runtime.answer(question?.requestId ?? '', { behavior: 'allow', updatedInput });
    await settle();
    expect(sdk.answers.get(question?.requestId ?? '')).toEqual({ behavior: 'allow', updatedInput });
    expect(requests).toHaveLength(2);
    expect(messages.map(({ message }) => message)).toEqual([
      ...(await recordedMessages(3)),
      ...(await recordedMessages(4)),
    ]);
    expect(runtime.state()).toMatchObject({ turn: false, pending: 0 });
    expect(exits).toEqual([]);
  });
});

describe('control', () => {
  const running = [read, ...say(init(), delta('a'))];
  const PROMPT = '11111111-2222-4333-8444-555555555555';

  test('relays each method it knows, with its arguments', async () => {
    const { runtime, sdk } = await started(running);
    sdk.control.setPermissionMode = (mode) => ({ mode });
    sdk.control.supportedCommands = () => [{ name: 'compact' }];
    expect(await runtime.control('setPermissionMode', ['plan'])).toEqual({
      ok: true,
      value: { mode: 'plan' },
    });
    await runtime.control('setModel', ['opus']);
    await runtime.control('setModel');
    await runtime.control('stopTask', ['t1']);
    expect(await runtime.control('supportedCommands')).toEqual({
      ok: true,
      value: [{ name: 'compact' }],
    });
    await runtime.control('getContextUsage');
    await runtime.control('getContextUsage', [{ detail: 'summary', more: 1 }]);
    await runtime.control('rewindFiles', [PROMPT, { dryRun: true, more: 1 }]);
    expect(await runtime.control('interrupt')).toEqual({
      ok: true,
      value: { interrupted: true, stillQueued: [] },
    });
    expect(sdk.calls).toEqual([
      { method: 'setPermissionMode', args: ['plan'] },
      { method: 'setModel', args: ['opus'] },
      { method: 'setModel', args: [] },
      { method: 'stopTask', args: ['t1'] },
      { method: 'supportedCommands', args: [] },
      { method: 'getContextUsage', args: [] },
      { method: 'getContextUsage', args: [{ detail: 'summary' }] },
      { method: 'rewindFiles', args: [PROMPT, { dryRun: true }] },
      { method: 'interrupt', args: [] },
    ]);
    expect(new Set(sdk.calls.map(({ method }) => method))).toEqual(new Set(CONTROLS));
  });

  test('refuses every other name, bypass mode and arguments that do not fit', async () => {
    const { runtime, sdk } = await started(running);
    for (const [method, args] of [
      ['updateSettings', ['userSettings', {}]],
      ['close', []],
      ['constructor', []],
      ['setPermissionMode', ['manual']],
      ['setPermissionMode', []],
      ['setModel', ['--resume']],
      ['stopTask', []],
      ['rewindFiles', []],
      ['rewindFiles', ['p120', { dryRun: true }]],
      // Never by default: what it does is said, or it does nothing.
      ['rewindFiles', [PROMPT]],
      ['rewindFiles', [PROMPT, { dryRun: 'yes' }]],
    ] as const) {
      expect((await runtime.control(method, args)).ok).toBe(false);
    }
    expect(await runtime.control('setPermissionMode', ['bypassPermissions'])).toEqual({
      ok: false,
      why: SDK_NO_BYPASS,
    });
    expect(sdk.calls).toEqual([]);
  });

  test('files are put back between two turns only; what would change is told at any time', async () => {
    const back = { canRewind: true, filesChanged: ['/Users/me/work/cart.ts'] };
    const busy = await started(running);
    busy.sdk.control.rewindFiles = () => back;
    expect(await busy.runtime.control('rewindFiles', [PROMPT, { dryRun: true }])).toEqual({
      ok: true,
      value: back,
    });
    expect(await busy.runtime.control('rewindFiles', [PROMPT, { dryRun: false }])).toEqual({
      ok: false,
      why: expect.stringContaining('Claude is working'),
    });
    const idle = await started([read, ...say(init(), said('done'), result())]);
    idle.sdk.control.rewindFiles = () => ({ canRewind: true });
    expect(await idle.runtime.control('rewindFiles', [PROMPT, { dryRun: false }])).toEqual({
      ok: true,
      value: { canRewind: true },
    });
    expect(idle.sdk.calls).toEqual([{ method: 'rewindFiles', args: [PROMPT, { dryRun: false }] }]);
  });

  test('says why when the SDK refuses, when nothing runs and when the session ends first', async () => {
    const { runtime, sdk } = rig(running);
    expect((await runtime.control('supportedCommands')).ok).toBe(false);
    await runtime.start();
    await settle();
    sdk.control.setModel = () => {
      throw new Error('no such model');
    };
    expect(await runtime.control('setModel', ['nope'])).toEqual({
      ok: false,
      why: 'no such model',
    });
    sdk.control.supportedCommands = () => new Promise(() => {});
    const asked = runtime.control('supportedCommands');
    await runtime.close();
    expect(await asked).toEqual({ ok: false, why: 'The session ended first.' });
  });
});

describe('state', () => {
  test('follows two turns, each with an init of its own', async () => {
    const { runtime, states } = await started([
      read,
      ...say(init(), said('one'), result(), delta('a subagent', { parent_tool_use_id: 'toolu_9' })),
      read,
      ...say(
        init({ session_id: 's2', model: 'claude-opus-5-6', permissionMode: 'plan' }),
        init({ subtype: 'status', status: null, permissionMode: 'acceptEdits' }),
        said('two'),
        said('of a subagent', { parent_tool_use_id: 'toolu_9' }),
        result(),
      ),
    ]);
    expect(runtime.state()).toMatchObject({ turn: false, sessionId: 's1', lastText: 'one' });
    runtime.push({ content: 'more' });
    await settle();
    expect(runtime.state()).toMatchObject({
      turn: false,
      sessionId: 's2',
      model: 'claude-opus-5-6',
      mode: 'acceptEdits',
      lastText: 'two',
    });
    const turns = states.map(({ turn }) => turn).filter((turn, n, all) => turn !== all[n - 1]);
    expect(turns).toEqual([true, false, true, false]);
    // Told only when it changed.
    states.forEach((state, n) => {
      if (n > 0) expect(state).not.toEqual(states[n - 1] as RuntimeState);
    });
  });

  test('a turn goes on while the CLI holds more prompts', async () => {
    const { runtime } = await started([
      read,
      ...say(init(), result({ queued_turn_count: 1 })),
      { do: 'interrupted' },
      ...say(result()),
    ]);
    expect(runtime.state().turn).toBe(true);
    await runtime.interrupt();
    await settle();
    expect(runtime.state().turn).toBe(false);
  });

  test('a failed turn leaves its words, until one ends without a failure', async () => {
    const failed = {
      subtype: 'error_during_execution',
      is_error: true,
      terminal_reason: 'api_error',
    };
    const { runtime, exits } = await started([
      read,
      ...say(init(), result({ ...failed, errors: ['[ede_diagnostic] a=b', 'Overloaded'] })),
      read,
      ...say(result({ is_error: true, result: 'Please run /login' })),
      read,
      ...say(result()),
    ]);
    expect(runtime.state().error).toBe('Overloaded');
    runtime.push({ content: 'again' });
    await settle();
    expect(runtime.state().error).toBe('Please run /login');
    runtime.push({ content: 'again' });
    await settle();
    expect(runtime.state().error).toBeNull();
    expect(exits).toEqual([]);
  });
});

describe('interrupt', () => {
  test('the recorded order: the partial text, then the result of an aborted turn', async () => {
    const { runtime, sdk, messages } = await started(await replay(5));
    expect(runtime.state()).toMatchObject({ turn: true, error: null });
    expect(await runtime.interrupt()).toEqual({
      ok: true,
      value: { interrupted: true, stillQueued: [] },
    });
    await settle();
    expect(messages.map(({ message }) => message)).toEqual(await recordedMessages(5));
    const last = messages.at(-1)?.message;
    expect(last).toMatchObject({
      subtype: 'error_during_execution',
      terminal_reason: 'aborted_streaming',
    });
    // Asked for, so no failure; and a text cut short is not a finished one.
    expect(runtime.state()).toMatchObject({ turn: false, error: null, lastText: null });

    expect(await runtime.interrupt()).toEqual({
      ok: true,
      value: { interrupted: false, why: 'no turn runs' },
    });
    expect(sdk.calls).toHaveLength(1);
  });
});

describe('close', () => {
  test('ends the input, and the query and its child end with it', async () => {
    const child = new FakeChild();
    const { runtime, sdk, clock, exits } = await started([read, ...say(init(), result())], {
      child,
    });
    expect(runtime.state().pid).toBe(4321);
    const exit = await runtime.close();
    expect(exit).toEqual({
      how: 'closed',
      error: null,
      code: 0,
      signal: null,
      forced: null,
      left: null,
    });
    expect([sdk.inputEnded, sdk.aborted, sdk.closed]).toEqual([true, false, false]);
    expect(child.signals).toEqual([]);
    expect(runtime.state().pid).toBeNull();
    expect(await runtime.close()).toBe(exit);
    expect(runtime.exit).toBe(exit);
    expect(exits).toEqual([exit]);
    expect(clock.waiting).toBe(0);
  });

  test('aborts a query that does not end in time', async () => {
    const child = new FakeChild();
    const { runtime, sdk, clock, exits } = await started([read, { do: 'hang', until: 'abort' }], {
      child,
    });
    const ending = runtime.close();
    await clock.advance(CLOSE_MS - 1);
    expect(sdk.aborted).toBe(false);
    expect(exits).toEqual([]);
    await clock.advance(1);
    expect(sdk.aborted).toBe(true);
    expect(await ending).toMatchObject({ how: 'closed', forced: 'abort', signal: 'SIGTERM' });
    expect(child.signals).toEqual(['SIGTERM']);
    expect(exits).toHaveLength(1);
  });

  test('kills a child that outlives the abort', async () => {
    const child = new FakeChild(4321, 'term');
    const { runtime, sdk, clock, exits } = await started([read, { do: 'hang', until: 'close' }], {
      child,
    });
    const ending = runtime.close();
    await clock.advance(CLOSE_MS + ABORT_MS - 1);
    expect(child.signals).toEqual(['SIGTERM']);
    await clock.advance(1);
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(sdk.closed).toBe(true);
    expect(await ending).toMatchObject({
      how: 'closed',
      forced: 'signal',
      signal: 'SIGKILL',
      left: null,
    });
    expect(exits).toHaveLength(1);
  });

  test('gives up on one that nothing ends, and names its process', async () => {
    const child = new FakeChild(4321, 'kill');
    const { runtime, clock, exits } = await started([read, { do: 'hang', until: 'never' }], {
      child,
    });
    const ending = runtime.close();
    await clock.advance(CLOSE_MS + ABORT_MS + KILL_MS);
    const exit = await ending;
    expect(exit).toMatchObject({ how: 'closed', forced: 'signal', left: 4321 });
    expect(exit.error).toContain('4321');
    // Its end is no news any more.
    child.exit(0);
    await settle();
    expect(exits).toEqual([exit]);
  });

  test('before the start, and while the SDK still loads, no query opens', async () => {
    const early = rig([read]);
    expect(await early.runtime.close()).toMatchObject({ how: 'closed' });
    await early.runtime.start();
    expect(early.sdk.opened).toBe(0);

    const loading = Promise.withResolvers<void>();
    const sdk = new FakeSdk([read]);
    const { runtime, exits } = rig([], {
      host: { load: () => loading.promise.then(() => sdk.load()) },
    });
    const opening = runtime.start();
    const ending = runtime.close();
    loading.resolve();
    await opening;
    expect(await ending).toMatchObject({ how: 'closed', forced: null });
    expect(sdk.opened).toBe(0);
    expect(exits).toHaveLength(1);
  });
});

describe('what goes wrong ends in one exit', () => {
  test('the query throws', async () => {
    const { runtime, exits } = await started([
      read,
      ...say(init(), delta('a')),
      { do: 'throw', error: new Error('boom') },
    ]);
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ how: 'failed', error: 'boom' });
    expect(runtime.state()).toMatchObject({ turn: false, error: 'boom' });
    expect(await runtime.close()).toBe(exits[0] as RuntimeExit);
  });

  test('the query ends by itself', async () => {
    const { runtime, exits } = await started([read, ...say(init()), { do: 'end' }]);
    expect(exits).toHaveLength(1);
    expect(exits[0]?.how).toBe('failed');
    expect(runtime.state().error).toBe('The Agent SDK ended the session by itself.');
  });

  test('the SDK does not load, or refuses to open a query', async () => {
    for (const load of [
      () => Promise.reject(new Error('no SDK')),
      () =>
        Promise.resolve({
          query: () => {
            throw new Error('no SDK');
          },
        }),
    ]) {
      const { runtime, exits } = await started([], { host: { load } });
      expect(exits).toHaveLength(1);
      expect(exits[0]).toMatchObject({ how: 'failed', error: 'no SDK' });
      expect(runtime.state().error).toBe('no SDK');
    }
  });

  test('the child dies: its exit and the end of its standard error are the words', async () => {
    const child = new FakeChild();
    const { runtime, exits, settled } = await started([read, ask('Bash', { command: 'ls' })], {
      child,
    });
    child.stderr.write('starting\nNo login found\n');
    await settle();
    child.exit(1);
    await settle();
    expect(settled).toEqual([['r1', 'lost']]);
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ how: 'died', code: 1, signal: null, forced: null });
    expect(exits[0]?.error).toContain('exit code 1');
    expect(exits[0]?.error).toContain('No login found');
    expect(runtime.state()).toMatchObject({ pid: null, error: exits[0]?.error });
  });

  test('the child is killed from outside', async () => {
    const child = new FakeChild();
    const { exits } = await started([read], { child });
    child.exit(null, 'SIGKILL');
    await settle();
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ how: 'died', signal: 'SIGKILL' });
    expect(exits[0]?.error).toContain('SIGKILL');
  });

  test('the child never starts', async () => {
    const child = new FakeChild(null);
    const { exits } = await started([], { child, first: null });
    child.emit('error', new Error('spawn claude ENOENT'));
    await settle();
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ how: 'failed', left: null });
    expect(exits[0]?.error).toContain('ENOENT');
  });

  const broken = () => {
    throw new Error('host broke');
  };
  const steps = () => [
    read,
    ...say(init()),
    ask('Bash', { command: 'ls' }),
    ...say(said('done'), result()),
  ];

  test.each([
    ['onMessage', broken],
    ['onRequest', broken],
    ['onSettled', broken],
    ['onState', broken],
    ['onMessage', async () => broken()],
    ['onSettled', async () => broken()],
  ] as const)('a callback throws or rejects: %s', async (name, callback) => {
    const host = { [name]: callback } as Partial<RuntimeHost>;
    const { runtime, exits } = await started(steps(), { host });
    runtime.answer('r1', { behavior: 'allow' });
    await settle();
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({
      how: 'failed',
      error: 'A callback failed: host broke',
    });
    expect(runtime.state()).toMatchObject({ turn: false, pending: 0 });
  });

  test('onExit itself throws', async () => {
    let told = 0;
    const { runtime } = await started([read], {
      host: {
        onExit: () => {
          told += 1;
          broken();
        },
      },
    });
    expect(await runtime.close()).toMatchObject({ how: 'closed' });
    await settle();
    expect(told).toBe(1);
  });
});
