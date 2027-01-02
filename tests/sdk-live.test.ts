// The Agent SDK's messages read into the chat's live state (src/server/sdk-live.ts): scripted
// sequences in the SDK's own types (text and calls as they stream, results, errors, retries,
// limits, a type it does not know), and what canUseTool asks held as the chat's requests, each
// answer as the PermissionResult that goes back. No SDK query and no Claude Code runs.
import { describe, expect, spyOn, test } from 'bun:test';
import type {
  SDKAPIRetryMessage,
  SDKAssistantMessage,
  SDKCompactBoundaryMessage,
  SDKLocalCommandOutputMessage,
  SDKMessage,
  SDKPartialAssistantMessage,
  SDKRateLimitEvent,
  SDKResultError,
  SDKResultSuccess,
  SDKStatusMessage,
  SDKSystemMessage,
  SDKThinkingTokensMessage,
  SDKToolProgressMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { AutoAcceptPolicy } from '../src/core/auto-accept.ts';
import { ChatAnswerError, MESSAGE_CHARS } from '../src/server/chat-live.ts';
import {
  acceptSdkRequest,
  answerSdkElicitation,
  answerSdkRefusal,
  answerSdkRequest,
  CALLS,
  CLOSED,
  closeSdkRequest,
  DENIED,
  holdSdkElicitation,
  holdSdkRefusal,
  holdSdkRequest,
  inputDeclined,
  keepSdkRequest,
  readSdkMessage,
  type SdkAuto,
  type SdkLive,
  type SdkRequest,
  sdkLive,
  sdkLiveState,
  sdkWaitsFor,
  timeSdkElicitation,
} from '../src/server/sdk-live.ts';
import { ELICIT_ANSWER_MS, NO_EXPIRY } from '../src/shared/elicitation.ts';
import type { ChatAnswer, ChatLiveState, SdkHeld } from '../src/shared/types.ts';
import { type RecordedRow, recorded } from './sdk-fake.ts';

const SID = 'c0ffee00-0000-4000-8000-0000000000d1';
type Uuid = SDKAssistantMessage['uuid'];
let made = 0;
const uuid = (): Uuid => `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`;

// ------------------------------------------------------------------ messages

const init = (over: Partial<SDKSystemMessage> = {}): SDKSystemMessage => ({
  type: 'system',
  subtype: 'init',
  apiKeySource: 'none',
  claude_code_version: '2.1.337',
  cwd: '/Users/me/shop',
  tools: ['Bash', 'Read'],
  mcp_servers: [],
  model: 'claude-sonnet-5-6',
  permissionMode: 'default',
  slash_commands: ['compact', 'review'],
  output_style: 'default',
  skills: [],
  plugins: [],
  uuid: uuid(),
  session_id: SID,
  ...over,
});

const stream = (event: unknown, parent: string | null = null): SDKPartialAssistantMessage => ({
  type: 'stream_event',
  event: event as SDKPartialAssistantMessage['event'],
  parent_tool_use_id: parent,
  uuid: uuid(),
  session_id: SID,
});
const begin = (id: string) => stream({ type: 'message_start', message: { id } });
const block = (index: number, content_block: Record<string, unknown>) =>
  stream({ type: 'content_block_start', index, content_block });
const text = (index: number, delta: string) =>
  stream({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: delta } });
const json = (index: number, partial_json: string) =>
  stream({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } });
const stop = (index: number) => stream({ type: 'content_block_stop', index });

const whole = (
  id: string,
  content: unknown[],
  over: Partial<SDKAssistantMessage> = {},
): SDKAssistantMessage => ({
  type: 'assistant',
  message: { id, role: 'assistant', content } as unknown as SDKAssistantMessage['message'],
  parent_tool_use_id: null,
  uuid: uuid(),
  session_id: SID,
  ...over,
});

const answered = (id: string, failed = false): SDKUserMessage => ({
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content: 'done', is_error: failed }],
  },
  parent_tool_use_id: null,
});

const progress = (id: string, seconds: number): SDKToolProgressMessage => ({
  type: 'tool_progress',
  tool_use_id: id,
  tool_name: 'Bash',
  parent_tool_use_id: null,
  elapsed_time_seconds: seconds,
  uuid: uuid(),
  session_id: SID,
});

const cost = {
  duration_ms: 1200,
  duration_api_ms: 900,
  num_turns: 1,
  stop_reason: null,
  total_cost_usd: 0.01,
  usage: {} as SDKResultSuccess['usage'],
  modelUsage: {},
  permission_denials: [],
};
const success = (over: Partial<SDKResultSuccess> = {}): SDKResultSuccess => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'Done.',
  ...cost,
  uuid: uuid(),
  session_id: SID,
  ...over,
});
const failure = (over: Partial<SDKResultError> = {}): SDKResultError => ({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  errors: [],
  ...cost,
  uuid: uuid(),
  session_id: SID,
  ...over,
});

const retry = (attempt: number): SDKAPIRetryMessage => ({
  type: 'system',
  subtype: 'api_retry',
  attempt,
  max_retries: 10,
  retry_delay_ms: 4000,
  error_status: 529,
  error: 'overloaded',
  uuid: uuid(),
  session_id: SID,
});
const status = (over: Partial<SDKStatusMessage>): SDKStatusMessage => ({
  type: 'system',
  subtype: 'status',
  status: null,
  uuid: uuid(),
  session_id: SID,
  ...over,
});
const thought = (tokens: number): SDKThinkingTokensMessage => ({
  type: 'system',
  subtype: 'thinking_tokens',
  estimated_tokens: tokens,
  estimated_tokens_delta: 50,
  uuid: uuid(),
  session_id: SID,
});
const compacted = (post_tokens?: number): SDKCompactBoundaryMessage => ({
  type: 'system',
  subtype: 'compact_boundary',
  compact_metadata: { trigger: 'auto', pre_tokens: 180_000, post_tokens },
  uuid: uuid(),
  session_id: SID,
});
const limited = (rate_limit_info: SDKRateLimitEvent['rate_limit_info']): SDKRateLimitEvent => ({
  type: 'rate_limit_event',
  rate_limit_info,
  uuid: uuid(),
  session_id: SID,
});

// -------------------------------------------------------------------- reading

/** Reads the messages one after the other, a millisecond apart from 1000 on. */
function run(messages: SDKMessage[], from: SdkLive = sdkLive(SID)) {
  let state = from;
  let now = 1000;
  const events: ChatLiveState[] = [];
  for (const message of messages) {
    const step = readSdkMessage(state, message, now++);
    state = step.state;
    events.push(...step.events);
  }
  const shown = sdkLiveState(state, now);
  if (!shown.sdk) throw new Error('no sdk state');
  return { state, events, shown, sdk: shown.sdk };
}

describe('a reply', () => {
  test('its text streams, and the finished message takes its place with the transcript’s uuid', () => {
    const said = whole('msg_1', [{ type: 'text', text: 'Bread rises. Twice.' }]);
    const { events, shown, sdk } = run([
      init(),
      begin('msg_1'),
      block(0, { type: 'text', text: '' }),
      text(0, 'Bread '),
      text(0, 'rises.'),
      said,
      stop(0),
      stream({ type: 'message_stop' }),
      success(),
    ]);
    const texts = events.map((e) => e.messages.map((m) => m.text).join('|'));
    expect(texts).toEqual([
      '',
      '',
      '',
      'Bread ',
      'Bread rises.',
      'Bread rises. Twice.',
      'Bread rises. Twice.',
    ]);
    expect(events.map((e) => e.working)).toEqual([false, false, false, true, true, false, false]);
    expect(events[4]?.since).toBe(events[3]?.since ?? Number.NaN);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const event of events) expect(event).toMatchObject({ sessionId: SID, source: 'sdk' });
    expect(shown.messages).toEqual([
      {
        id: 'msg_1:0',
        turnId: null,
        text: 'Bread rises. Twice.',
        final: true,
        at: 1005,
        source: 'sdk',
        uuid: said.uuid,
      },
    ]);
    expect(shown).toMatchObject({ working: false, since: null, heardAt: 1008 });
    expect(sdk).toMatchObject({ turn: false, lines: [], calls: [] });
  });

  test('two texts of one message are two, each finished by its own', () => {
    const { shown } = run([
      begin('msg_1'),
      block(0, { type: 'text', text: '' }),
      text(0, 'One'),
      whole('msg_1', [{ type: 'text', text: 'One.' }]),
      stop(0),
      block(1, { type: 'text', text: '' }),
      text(1, 'Two'),
      whole('msg_1', [{ type: 'text', text: 'Two.' }]),
      stop(1),
    ]);
    expect(shown.messages.map((m) => [m.id, m.text])).toEqual([
      ['msg_1:0', 'One.'],
      ['msg_1:1', 'Two.'],
    ]);
  });

  test('heard from its middle on, the finished message brings it whole', () => {
    const { shown } = run([
      text(0, 'ises.'),
      whole('msg_1', [{ type: 'text', text: 'Bread rises.' }]),
    ]);
    expect(shown.messages.map((m) => m.text)).toEqual(['Bread rises.']);
  });

  test('what Claude Code writes in its place after a turn that was cut off is none', () => {
    const filler = whole('m1', [{ type: 'text', text: 'No response requested.' }]);
    Object.assign(filler.message, { model: '<synthetic>' });
    expect(run([filler]).state.messages).toEqual([]);
    const said = whole('m2', [{ type: 'text', text: 'No response requested.' }]);
    expect(run([said]).state.messages).toHaveLength(1);
  });

  test('one cut off and asked for again leaves nothing of the first', () => {
    const { shown, sdk } = run([
      begin('msg_1'),
      block(0, { type: 'text', text: '' }),
      text(0, 'Bre'),
      block(1, { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }),
      retry(1),
      begin('msg_2'),
      block(0, { type: 'text', text: '' }),
      text(0, 'Bread'),
    ]);
    expect(shown.messages.map((m) => m.text)).toEqual(['Bread']);
    expect(sdk.calls).toEqual([]);
  });

  test('a message that replaces earlier ones removes them', () => {
    const first = whole('msg_1', [{ type: 'text', text: 'First.' }]);
    const { shown } = run([
      first,
      whole('msg_2', [{ type: 'text', text: 'Second.' }], { supersedes: [first.uuid] }),
    ]);
    expect(shown.messages.map((m) => m.text)).toEqual(['Second.']);
  });

  test('a long one keeps its end and says it is cut', () => {
    const { shown } = run([
      begin('msg_1'),
      block(0, { type: 'text', text: '' }),
      text(0, 'a'.repeat(MESSAGE_CHARS)),
      text(0, 'end'),
    ]);
    const [message] = shown.messages;
    expect(message?.text).toHaveLength(MESSAGE_CHARS);
    expect(message?.text.endsWith('aend')).toBe(true);
    expect(message).toMatchObject({ cut: true, tail: 0 });
  });

  test('a subagent’s text is not the conversation’s; its calls are, under the call that made it', () => {
    const { shown, sdk } = run([
      stream({ type: 'message_start', message: { id: 'msg_s' } }, 'toolu_agent'),
      whole(
        'msg_s',
        [
          { type: 'text', text: 'Reading.' },
          { type: 'tool_use', id: 'toolu_s', name: 'Read', input: { file_path: '/Users/me/a.ts' } },
        ],
        { parent_tool_use_id: 'toolu_agent' },
      ),
    ]);
    expect(shown.messages).toEqual([]);
    expect(sdk.calls).toMatchObject([
      { id: 'toolu_s', tool: 'Read', parent: 'toolu_agent', state: 'running' },
    ]);
  });
});

describe('a tool call', () => {
  const call = { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} };

  test('shows as soon as Claude starts it, fills in, runs and ends', () => {
    const { events, sdk } = run([
      begin('msg_1'),
      block(0, call),
      json(0, '{"command": "npm'),
      json(0, ' test"}'),
      whole('msg_1', [{ ...call, input: { command: 'npm test' } }]),
      stop(0),
      progress('toolu_1', 12),
      answered('toolu_1'),
    ]);
    const steps = events.slice(1).map((e) => {
      const c = e.sdk?.calls[0];
      return [c?.state, c?.input, c?.target, c?.elapsed];
    });
    expect(steps).toEqual([
      ['writing', '', null, null],
      ['writing', '{"command": "npm', null, null],
      ['writing', '{"command": "npm test"}', null, null],
      ['running', null, 'npm test', null],
      ['running', null, 'npm test', 12],
      ['done', null, 'npm test', 12],
    ]);
    expect(sdk.turn).toBe(true);
  });

  test('a failed result, and what still ran when the turn ended, are failed', () => {
    const { sdk } = run([
      whole('msg_1', [{ ...call, input: { command: 'false' } }]),
      answered('toolu_1', true),
      whole('msg_2', [{ ...call, id: 'toolu_2', input: { command: 'sleep 60' } }]),
      failure({ terminal_reason: 'aborted_tools' }),
    ]);
    expect(sdk.calls.map((c) => [c.id, c.state])).toEqual([
      ['toolu_1', 'failed'],
      ['toolu_2', 'failed'],
    ]);
    expect(sdk.lines).toMatchObject([{ level: 'info', text: CLOSED.interrupted }]);
  });

  test('one the owner denied is not one that ran and failed', () => {
    const called = whole('msg_1', [{ ...call, input: { command: 'npm publish' } }]);
    const meta = (decision: string) => ({
      tool_result_meta: [{ id: 'toolu_1', permission_decision: { decision } }],
    });
    // Said with the result, in a field the SDK's type leaves out.
    const refused: SDKUserMessage = { ...answered('toolu_1', true), ...meta('reject') };
    expect(run([called, refused, success()]).sdk.calls[0]?.state).toBe('denied');
    const ran: SDKUserMessage = { ...answered('toolu_1', true), ...meta('accept') };
    expect(run([called, ran, success()]).sdk.calls[0]?.state).toBe('failed');
    // Or only at the turn's end.
    const denial = { tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: {} };
    const over = success({ permission_denials: [denial] });
    expect(run([called, answered('toolu_1', true)]).sdk.calls[0]?.state).toBe('failed');
    expect(run([called, answered('toolu_1', true), over]).sdk.calls[0]?.state).toBe('denied');
  });

  test('a secret in its input is not shown', () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const { sdk } = run([whole('msg_1', [{ ...call, input: { command: `echo ${token}` } }])]);
    expect(sdk.calls[0]?.target).not.toContain(token);
  });

  test('the newest are kept, one still running before one that ended', () => {
    const messages: SDKMessage[] = [whole('m', [{ ...call, id: 'long', input: {} }])];
    for (let i = 0; i < CALLS + 5; i++) {
      messages.push(whole('m', [{ ...call, id: `t${i}`, input: {} }]), answered(`t${i}`));
    }
    const { sdk } = run(messages);
    expect(sdk.calls).toHaveLength(CALLS);
    expect(sdk.calls[0]).toMatchObject({ id: 'long', state: 'running' });
    expect(sdk.calls.at(-1)?.id).toBe(`t${CALLS + 4}`);
  });
});

describe('what the session says of itself', () => {
  test('this turn’s settings: the id, the mode, the model and the commands', () => {
    const { shown, sdk } = run([init({ session_id: 'c-2', permissionMode: 'plan' })]);
    expect(shown.sessionId).toBe('c-2');
    expect(sdk).toMatchObject({
      mode: 'plan',
      model: 'claude-sonnet-5-6',
      commands: ['compact', 'review'],
    });
  });

  test('the same settings again, as each turn says them, are no news', () => {
    const first = run([init(), success()]);
    expect(run([init()], first.state).events).toEqual([]);
    expect(run([init({ model: 'claude-opus-5-6' })], first.state).events).toHaveLength(1);
  });

  test('commands that only work in a terminal are not offered', () => {
    const { sdk } = run([
      init({ slash_commands: ['compact', 'exit', 'review'], terminal_slash_commands: ['exit'] }),
    ]);
    expect(sdk.commands).toEqual(['compact', 'review']);
  });

  // Claude Code offers some of these without a terminal; the page has another way, or none.
  test.each([
    'model',
    'config',
    'login',
    'logout',
    'terminal-setup',
    'vim',
    'theme',
    'exit',
    'quit',
    'resume',
    'permissions',
    'hooks',
    'ide',
  ])('/%s is not offered, whatever Claude Code says of it', (name) => {
    const { sdk } = run([init({ slash_commands: ['compact', name, `${name}-notes`] })]);
    expect(sdk.commands).toEqual(['compact', `${name}-notes`]);
  });

  test('requesting, compacting and a changed mode', () => {
    expect(run([status({ status: 'requesting' })]).sdk).toMatchObject({
      turn: true,
      status: 'requesting',
    });
    expect(run([status({ status: 'requesting' }), begin('msg_1')]).sdk.status).toBeNull();
    const { sdk } = run([init(), status({ status: 'compacting', permissionMode: 'acceptEdits' })]);
    expect(sdk).toMatchObject({ status: 'compacting', mode: 'acceptEdits' });
  });

  test('thinking, with its tokens when said, until something else comes', () => {
    const thinking = [begin('msg_1'), block(0, { type: 'thinking', thinking: '' })];
    expect(run(thinking).sdk.thinking).toEqual({ since: 1001, tokens: null });
    expect(run([...thinking, thought(150)]).sdk.thinking).toEqual({ since: 1001, tokens: 150 });
    expect(run([...thinking, stop(0)]).sdk.thinking).toBeNull();
    expect(
      run([...thinking, thought(150), block(1, { type: 'text', text: '' })]).sdk.thinking,
    ).toBeNull();
  });

  test('a compaction, and one that failed', () => {
    const { sdk } = run([
      status({ status: 'compacting' }),
      compacted(30_000),
      status({ status: null, compact_result: 'failed', compact_error: 'no reply' }),
    ]);
    expect(sdk.status).toBeNull();
    expect(sdk.lines.map((l) => [l.level, l.text])).toEqual([
      ['info', 'Compacted from 180,000 tokens to 30,000'],
      ['error', 'Compacting failed: no reply'],
    ]);
    expect(run([compacted()]).sdk.lines[0]?.text).toBe('Compacted from 180,000 tokens');
  });

  test('what a slash command answers by itself is one quiet line, an empty answer none', () => {
    const answer = (content: string): SDKLocalCommandOutputMessage => ({
      type: 'system',
      subtype: 'local_command_output',
      content,
      uuid: uuid(),
      session_id: SID,
    });
    const said = "/theme isn't available in this environment.";
    const { sdk, shown } = run([answer(`${said}\n`), answer(' ')]);
    expect(sdk.lines.map((l) => [l.level, l.about, l.text])).toEqual([['info', 'command', said]]);
    expect(shown.messages).toEqual([]);
  });

  test('retries are one line, the newest', () => {
    const { sdk } = run([retry(1), retry(2)]);
    expect(sdk.lines).toEqual([
      {
        id: 'l0',
        level: 'warning',
        about: 'retry',
        code: 'overloaded',
        text: 'The model is overloaded: trying again in 4 s (attempt 2 of 10)',
        at: 1001,
      },
    ]);
  });

  test('a message’s error is a line, and its result says it no second time', () => {
    for (const error of ['authentication_failed', 'rate_limit', 'billing_error'] as const) {
      const { sdk } = run([
        whole('msg_1', [{ type: 'text', text: 'API Error' }], { error }),
        success({ is_error: true, result: 'API Error' }),
      ]);
      expect(sdk.lines).toHaveLength(1);
      expect(sdk.lines[0]).toMatchObject({ level: 'error', about: 'message', code: error });
      expect(sdk.lines[0]?.text).not.toBe('The request failed');
      expect(sdk.turn).toBe(false);
    }
    const alone = run([success({ is_error: true, result: 'API Error' })]);
    expect(alone.sdk.lines).toMatchObject([{ about: 'result', text: 'API Error' }]);
  });

  test('a login refused is said until Claude Code answers again', () => {
    const refused = [
      whole('msg_1', [{ type: 'text', text: 'Not logged in' }], { error: 'authentication_failed' }),
      success({ is_error: true, result: 'Not logged in' }),
    ];
    const out = run(refused);
    expect(out.sdk.login).toEqual({ at: out.sdk.lines[0]?.at ?? 0 });
    // The way to log in is the page's to offer (web/src/lib/chat-login.ts).
    expect(out.sdk.lines[0]?.text).toBe('Claude Code is not logged in, or its login was refused');
    const other = whole('msg_2', [{ type: 'text', text: 'API Error' }], { error: 'overloaded' });
    expect(run([...refused, other]).sdk.login).toBeUndefined();
    const answer = whole('msg_2', [{ type: 'text', text: 'Here it is.' }]);
    expect(run([...refused, answer, success()]).sdk.login).toBeUndefined();
    expect(run([answer, success()]).sdk.login).toBeUndefined();
  });

  test('a turn that did not go well says why', () => {
    const lines = (over: Partial<SDKResultError>) =>
      run([failure(over)]).sdk.lines.map((l) => [l.code, l.text]);
    expect(lines({ subtype: 'error_max_turns' })).toEqual([
      ['error_max_turns', 'Stopped: it reached the most turns allowed'],
    ]);
    expect(lines({ errors: ['no such file'] })).toEqual([
      ['error_during_execution', 'The turn failed: no such file'],
    ]);
  });

  test('interrupted while it wrote: a line that says so, not the CLI’s diagnostic', () => {
    const { sdk } = run([
      begin('msg_1'),
      block(0, { type: 'text', text: '' }),
      text(0, 'One, two'),
      failure({
        terminal_reason: 'aborted_streaming',
        errors: ['[ede_diagnostic] result_type=user'],
      }),
    ]);
    expect(sdk.turn).toBe(false);
    expect(sdk.lines).toMatchObject([
      { level: 'info', about: 'result', code: 'aborted_streaming', text: CLOSED.interrupted },
    ]);
  });

  test('a plan limit close or reached is one warning each; within it nothing', () => {
    const resetsAt = 1_800_000_000;
    const near = { status: 'allowed_warning', rateLimitType: 'five_hour', resetsAt } as const;
    const { events, sdk } = run([
      limited({ status: 'allowed', rateLimitType: 'five_hour' }),
      limited({ ...near, utilization: 0.85 }),
      limited({ ...near, utilization: 0.85 }),
      limited({ status: 'rejected', rateLimitType: 'seven_day' }),
      limited({ ...near, utilization: 0.9 }),
    ]);
    expect(events).toHaveLength(3);
    expect(sdk.lines.map((l) => [l.level, l.text])).toEqual([
      ['warning', 'Plan limit, 5-hour window: 90% used'],
      ['warning', 'Plan limit, Weekly: reached'],
    ]);
    expect(sdk.lines[0]?.resetsAt).toBe(resetsAt * 1000);
  });

  test('a message it does not know, or cannot read, changes nothing and throws nothing', () => {
    const { state } = run([init()]);
    for (const odd of [
      { type: 'tomorrow', uuid: uuid(), session_id: SID },
      { type: 'system', subtype: 'tomorrow', uuid: uuid(), session_id: SID },
      { type: 'stream_event', event: { type: 'tomorrow' }, parent_tool_use_id: null },
    ]) {
      const step = readSdkMessage(state, odd as unknown as SDKMessage, 2000);
      expect(step.events).toEqual([]);
      expect(step.state).toEqual({ ...state, heardAt: 2000 });
    }
    // Known by its type, without what the type holds.
    const said = console.error;
    console.error = () => {};
    try {
      const step = readSdkMessage(state, { type: 'assistant' } as unknown as SDKMessage, 2000);
      expect(step.events).toEqual([]);
      expect(step.state).toEqual({ ...state, heardAt: 2000 });
    } finally {
      console.error = said;
    }
  });
});

// ------------------------------------------------------------------- requests

const BASH = { command: 'npm publish', description: 'Publish the package' };
const RULE = {
  type: 'addRules' as const,
  rules: [{ toolName: 'Bash', ruleContent: 'npm publish' }],
  behavior: 'allow' as const,
  destination: 'localSettings' as const,
};
const bash = (over: Partial<SdkRequest> = {}): SdkRequest => ({
  requestId: 'req-1',
  tool: 'Bash',
  input: BASH,
  arrivedAt: 5000,
  suggestions: [RULE],
  ...over,
});
const hold = (request: SdkRequest, auto: SdkAuto | null = null, from = run([init()]).state) =>
  holdSdkRequest(from, request, 5001, auto);

describe('a request', () => {
  test('is held as the hook’s are, with the SDK’s own words and no end by time', () => {
    const { events } = hold(
      bash({
        title: 'Claude wants to publish the package',
        displayName: 'Run command',
        description: 'It reaches the network',
        blockedPath: '/Users/me/other',
        decisionReason: 'Not allowed by a rule',
        matchedAskRule: { source: 'userSettings', toolName: 'Bash' },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.sdk?.pending).toBe(1);
    expect(events[0]?.request).toEqual({
      id: 'req-1',
      sessionId: SID,
      kind: 'permission',
      tool: 'Bash',
      target: 'npm publish',
      detail: 'Publish the package',
      suggestions: [
        {
          index: 0,
          type: 'addRules',
          behavior: 'allow',
          rules: ['Bash(npm publish)'],
          directories: [],
          mode: null,
          destination: 'localSettings',
        },
      ],
      questions: null,
      plan: null,
      mode: 'default',
      at: 5000,
      until: NO_EXPIRY,
      source: 'sdk',
      arrivedAt: 5000,
      title: 'Claude wants to publish the package',
      displayName: 'Run command',
      description: 'It reaches the network',
      blockedPath: '/Users/me/other',
      decisionReason: 'Not allowed by a rule',
      defaultToNo: false,
      suppressAlwaysAllowRule: false,
      matchedAskRule: { source: 'userSettings', toolName: 'Bash' },
    });
    expect(Number.isNaN(new Date(NO_EXPIRY).getTime())).toBe(false);
  });

  test('with no title, as the SDK mostly sends it, there is none: the card has a hook’s heading', () => {
    const title = (over: Partial<SdkRequest>) => hold(bash(over)).events[0]?.request?.title;
    const write = { tool: 'Write', input: { file_path: '/Users/me/shop/denied.txt' } };
    expect(title({ ...write, displayName: 'Write', description: 'denied.txt' })).toBeNull();
    expect(title({})).toBeNull();
    expect(title({ tool: 'ExitPlanMode', input: { plan: '1. Bake' } })).toBeNull();
    expect(title({ title: 'Claude wants to publish' })).toBe('Claude wants to publish');
  });

  test('an edit’s card counts the lines that change, as a hook’s does', () => {
    const input = {
      file_path: '/Users/me/shop/sum.ts',
      old_string: 'const a = 1;\nreturn a;',
      new_string: 'const a = 2;\nreturn a;',
    };
    const { edit } = hold(bash({ tool: 'Edit', input })).events[0]?.request ?? {};
    expect(edit).toMatchObject({ added: 1, removed: 1 });
    expect(edit?.diff).toEndWith('\n-const a = 1;\n+const a = 2;\n return a;');
  });

  test('allowed once: the input goes back with it', () => {
    const { state } = hold(bash());
    const step = answerSdkRequest(state, 'req-1', { kind: 'allow' }, 6000);
    expect(step.result).toEqual({ behavior: 'allow', updatedInput: BASH });
    expect(step.events[0]).toMatchObject({
      request: null,
      ended: { id: 'req-1', how: 'answered', answer: { kind: 'allow' }, source: 'sdk', at: 6000 },
      sdk: { pending: 0 },
    });
    // Its card stays a while, and a second answer finds nothing.
    expect(sdkLiveState(step.state, 6000 + 59_000).ended).not.toBeNull();
    expect(sdkLiveState(step.state, 6000 + 60_000).ended).toBeNull();
    const again = answerSdkRequest(step.state, 'req-1', { kind: 'allow' }, 6001);
    expect(again).toMatchObject({ result: null, events: [] });
  });

  test('allowed always: the suggestion as it came, and the input', () => {
    const { state } = hold(bash());
    const { result } = answerSdkRequest(state, 'req-1', { kind: 'always', suggestion: 0 }, 6000);
    expect(result).toEqual({
      behavior: 'allow',
      updatedInput: BASH,
      updatedPermissions: [RULE],
    });
    expect(() => answerSdkRequest(state, 'req-1', { kind: 'always', suggestion: 1 }, 6000)).toThrow(
      ChatAnswerError,
    );
  });

  test('no Always where the SDK says so, or suggests none', () => {
    for (const request of [
      bash({ suppressAlwaysAllowRule: true }),
      bash({ suggestions: undefined }),
    ]) {
      const { state, events } = hold(request);
      expect(events[0]?.request?.suggestions).toEqual([]);
      expect(() =>
        answerSdkRequest(state, 'req-1', { kind: 'always', suggestion: 0 }, 6000),
      ).toThrow('no such suggestion');
    }
  });

  test('denied, with the owner’s reason or plain words', () => {
    const { state } = hold(bash());
    expect(
      answerSdkRequest(state, 'req-1', { kind: 'deny', message: 'Not today' }, 6000).result,
    ).toEqual({ behavior: 'deny', message: 'Not today' });
    expect(answerSdkRequest(state, 'req-1', { kind: 'deny' }, 6000).result).toEqual({
      behavior: 'deny',
      message: DENIED,
    });
  });

  test('a question’s answer goes back with the questions', () => {
    const questions = [
      {
        question: 'Which flour?',
        header: 'Flour',
        multiSelect: false,
        options: [
          { label: 'Rye', description: 'Dark' },
          { label: 'Wheat', description: 'Light' },
        ],
      },
    ];
    const { state, events } = hold(
      bash({ tool: 'AskUserQuestion', input: { questions }, suggestions: [] }),
    );
    expect(events[0]?.request).toMatchObject({
      kind: 'question',
      target: null,
      questions: [{ question: 'Which flour?', options: [{ label: 'Rye' }, { label: 'Wheat' }] }],
    });
    expect(() => answerSdkRequest(state, 'req-1', { kind: 'allow' }, 6000)).toThrow(
      ChatAnswerError,
    );
    const answers = { 'Which flour?': 'Rye' };
    expect(answerSdkRequest(state, 'req-1', { kind: 'answers', answers }, 6000).result).toEqual({
      behavior: 'allow',
      updatedInput: { questions, answers },
    });
  });

  test('questions that cannot be read still get a card to answer', () => {
    const { state, events } = hold(bash({ tool: 'AskUserQuestion', input: {}, suggestions: [] }));
    expect(events[0]?.request).toMatchObject({ kind: 'permission', questions: null });
    expect(answerSdkRequest(state, 'req-1', { kind: 'deny' }, 6000).result?.behavior).toBe('deny');
  });

  test('a plan is approved into a mode, or kept in planning', () => {
    const input = { plan: '1. Bake' };
    const { state, events } = hold(bash({ tool: 'ExitPlanMode', input, suggestions: [] }));
    expect(events[0]?.request).toMatchObject({ kind: 'plan', plan: '1. Bake' });
    expect(
      answerSdkRequest(state, 'req-1', { kind: 'approve', mode: 'acceptEdits' }, 6000).result,
    ).toEqual({
      behavior: 'allow',
      updatedInput: input,
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    });
    expect(
      answerSdkRequest(state, 'req-1', { kind: 'keep-planning', message: 'Add salt' }, 6000).result,
    ).toEqual({ behavior: 'deny', message: 'Add salt' });
  });

  test('withdrawn: its card closes and says why', () => {
    const { state } = hold(bash());
    const step = closeSdkRequest(state, 'req-1', 'interrupted', 6000);
    expect(step.events[0]).toMatchObject({
      request: null,
      ended: { how: 'elsewhere', why: 'The turn was interrupted', answer: null },
    });
    expect(closeSdkRequest(state, 'req-1', 'stopped', 6000).state.ended).toMatchObject({
      how: 'lost',
      why: 'The session was stopped',
    });
    expect(closeSdkRequest(step.state, 'req-1', 'interrupted', 6001).events).toEqual([]);
  });

  test('two at once: the older shows, neither is let go for the other, one told twice is one', () => {
    const later = hold(bash({ requestId: 'req-2', arrivedAt: 5500 })).state;
    const both = hold(bash(), null, later);
    expect(both.events[0]?.request?.id).toBe('req-1');
    expect(both.events[0]?.sdk?.pending).toBe(2);
    expect(hold(bash(), null, both.state).events).toEqual([]);
    const { state, events } = answerSdkRequest(both.state, 'req-1', { kind: 'allow' }, 6000);
    expect(events[0]?.request?.id).toBe('req-2');
    expect(answerSdkRequest(state, 'req-2', { kind: 'allow' }, 6001).result).not.toBeNull();
  });
});

describe('an MCP server’s question', () => {
  const FORM = {
    type: 'object',
    properties: { city: { type: 'string', title: 'City' }, nights: { type: 'integer' } },
    required: ['city'],
  };
  const asks = (input: Record<string, unknown>): SdkHeld => ({
    requestId: 'ask-1',
    kind: 'elicitation',
    tool: 'maps',
    input: { serverName: 'maps', message: 'Where do you stay?', ...input },
    arrivedAt: 5000,
  });
  const held = (input: Record<string, unknown> = { mode: 'form', requestedSchema: FORM }) =>
    holdSdkElicitation(run([init()]).state, asks(input), 5001);
  const answer = (given: ChatAnswer, from = held().state) =>
    answerSdkElicitation(from, 'ask-1', given, 6000);

  test('is a card of its own kind, held until the daemon declines it, never accepted by itself', () => {
    const { state, events } = held();
    expect(events[0]?.request).toMatchObject({
      id: 'ask-1',
      kind: 'elicitation',
      source: 'sdk',
      tool: 'maps',
      at: 5000,
      until: 5000 + ELICIT_ANSWER_MS,
      elicitation: {
        mode: 'form',
        message: 'Where do you stay?',
        fields: [
          { name: 'city', type: 'text', label: 'City', required: true },
          { name: 'nights', type: 'number', whole: true, required: false },
        ],
      },
    });
    expect(events[0]?.request?.auto).toBeUndefined();
    expect(events[0]?.sdk?.pending).toBe(1);
    expect(acceptSdkRequest(state, 'ask-1', 90_000).result).toBeNull();
    expect(holdSdkElicitation(state, asks({}), 5002).events).toEqual([]);
  });

  test('Send gives what was filled in, which the card that ended does not keep', () => {
    const content = { city: 'Springfield', nights: 2 };
    const step = answer({ kind: 'elicit', action: 'accept', content });
    expect(step.result).toEqual({ action: 'accept', content });
    expect(step.state.ended).toMatchObject({
      how: 'answered',
      answer: { kind: 'elicit', action: 'accept' },
    });
    expect(JSON.stringify(step.state.ended)).not.toContain('Springfield');
    expect(step.state.held).toEqual([]);
  });

  test('Decline and Cancel carry nothing; an older page’s Deny declines', () => {
    expect(answer({ kind: 'elicit', action: 'decline', content: { city: 'x' } }).result).toEqual({
      action: 'decline',
    });
    expect(answer({ kind: 'elicit', action: 'cancel' }).result).toEqual({ action: 'cancel' });
    expect(answer({ kind: 'deny' }).result).toEqual({ action: 'decline' });
  });

  test('what does not fit is refused in words, and the question stays held', () => {
    const { state } = held();
    for (const given of [
      { kind: 'allow' },
      { kind: 'elicit', action: 'accept' },
      { kind: 'elicit', action: 'accept', content: { city: 7 } },
      { kind: 'elicit', action: 'accept', content: { city: 'x', nights: 1.5 } },
      { kind: 'elicit', action: 'later' },
    ]) {
      expect(() => answer(given as ChatAnswer, state)).toThrow(ChatAnswerError);
    }
    expect(state.held).toHaveLength(1);
  });

  test('a form the card cannot draw takes any JSON object, beside its schema', () => {
    const { state } = held({ requestedSchema: { properties: { tags: { type: 'array' } } } });
    const asked = state.held[0]?.request.elicitation;
    expect(asked?.fields).toBeNull();
    expect(asked?.schema).toContain('"tags"');
    const content = { tags: ['a'] };
    expect(answer({ kind: 'elicit', action: 'accept', content }, state).result).toEqual({
      action: 'accept',
      content,
    });
  });

  test('an address: Done accepts with nothing in it; one that is no web address is not offered', () => {
    const { state } = held({ mode: 'url', url: 'https://maps.example.com/sign-in' });
    expect(state.held[0]?.request.elicitation).toMatchObject({
      mode: 'url',
      url: 'https://maps.example.com/sign-in',
    });
    expect(answer({ kind: 'elicit', action: 'accept' }, state).result).toEqual({
      action: 'accept',
    });
    const other = held({ mode: 'url', url: 'javascript:alert(1)' }).state;
    expect(other.held[0]?.request.elicitation?.url).toBeNull();
  });

  test('held for its card it has no time limit, until it has one again', () => {
    const asked = asks({});
    const { state, events } = holdSdkElicitation(held().state, asked, 5002, NO_EXPIRY);
    expect(events).not.toEqual([]);
    expect(state.held.map((h) => h.request.until)).toEqual([NO_EXPIRY]);
    expect(holdSdkElicitation(state, asked, 5003, NO_EXPIRY).events).toEqual([]);
    const over = closeSdkRequest(state, 'ask-1', 'elsewhere', 5000 + 10 * ELICIT_ANSWER_MS);
    expect(over.state.ended).toMatchObject({ how: 'elsewhere' });
    const timed = timeSdkElicitation(state, 'ask-1', 90_000, 60_000).state;
    expect(timed.held[0]?.request.until).toBe(90_000);
    expect(closeSdkRequest(timed, 'ask-1', 'elsewhere', 90_000).state.ended).toMatchObject({
      how: 'expired',
    });
    expect(timeSdkElicitation(state, 'ask-2', 90_000, 60_000)).toEqual({ state, events: [] });
  });

  test('declined by the daemon at the end of its time: said so, on the card and in the chat', () => {
    const { state } = held();
    const late = closeSdkRequest(state, 'ask-1', 'elsewhere', 5000 + ELICIT_ANSWER_MS);
    expect(late.state.ended).toMatchObject({ how: 'expired', why: CLOSED.timeout });
    expect(late.state.lines.at(-1)?.text).toBe(inputDeclined('maps'));
    const early = closeSdkRequest(state, 'ask-1', 'elsewhere', 9000);
    expect(early.state.ended).toMatchObject({ how: 'elsewhere', why: CLOSED.elsewhere });
    expect(early.state.lines).toEqual([]);
  });
});

describe('a model that refused to answer', () => {
  const PAYLOAD = {
    originalModel: 'claude-opus-5-6',
    fallbackModel: 'claude-sonnet-5-6',
    apiRefusalCategory: 'bio',
    guidanceText: 'Say what it is for.',
    servedNotice: { text: '{model} has limits.', learnMoreUrl: 'https://support.example.com/a' },
  };
  const asks = (input: Record<string, unknown> = PAYLOAD): SdkHeld => ({
    requestId: 'dialog-1',
    kind: 'dialog',
    tool: 'refusal_fallback_prompt',
    input,
    arrivedAt: 5000,
  });
  const held = (input?: Record<string, unknown>) =>
    holdSdkRefusal(run([init()]).state, asks(input), 5001);
  const answer = (given: ChatAnswer) => answerSdkRefusal(held().state, 'dialog-1', given, 6000);

  test('is what its session waits for, in the words of the card’s heading', () => {
    const [refused] = held().state.held;
    expect(sdkWaitsFor(refused!.request)).toBe('Opus 5.6 refused to answer');
    expect(sdkWaitsFor({ kind: 'permission', tool: 'Bash' })).toBe('permission prompt');
  });

  test('is a card of its own kind, for a person alone', () => {
    const { state, events } = held();
    expect(events[0]?.request).toMatchObject({
      id: 'dialog-1',
      kind: 'refusal',
      source: 'sdk',
      tool: 'claude-opus-5-6',
      until: 5000 + ELICIT_ANSWER_MS,
      refusal: {
        model: 'claude-opus-5-6',
        fallback: 'claude-sonnet-5-6',
        category: 'bio',
        guidance: 'Say what it is for.',
        notice: '{model} has limits.',
        learnMore: 'https://support.example.com/a',
      },
    });
    expect(acceptSdkRequest(state, 'dialog-1', 90_000).result).toBeNull();
    const timed = holdSdkRefusal(state, asks(), 5002, NO_EXPIRY).state;
    expect(timed.held.map((h) => h.request.until)).toEqual([NO_EXPIRY]);
  });

  test('a dialog that says less, or something else, is a card all the same', () => {
    const refusal = held({
      originalModel: 7,
      servedNotice: { learnMoreUrl: 'javascript:alert(1)' },
    }).state.held[0]?.request;
    expect(refusal).toMatchObject({
      tool: 'Claude',
      refusal: { model: null, fallback: null, notice: null, learnMore: null },
    });
  });

  test('each choice is the dialog’s own answer; an older page’s Deny leaves it', () => {
    const result = (given: ChatAnswer) => answer(given).result;
    expect(result({ kind: 'refusal', choice: 'fallback' })).toEqual({
      behavior: 'completed',
      result: 'retry_fallback',
    });
    expect(result({ kind: 'refusal', choice: 'edit' })).toEqual({
      behavior: 'completed',
      result: 'edit_prompt',
    });
    expect(result({ kind: 'refusal', choice: 'leave' })).toEqual({ behavior: 'cancelled' });
    expect(result({ kind: 'deny' })).toEqual({ behavior: 'cancelled' });
    expect(answer({ kind: 'refusal', choice: 'edit' }).state).toMatchObject({
      held: [],
      ended: { how: 'answered', answer: { kind: 'refusal', choice: 'edit' } },
    });
    for (const wrong of [{ kind: 'allow' }, { kind: 'refusal', choice: 'toString' }]) {
      expect(() => answer(wrong as ChatAnswer)).toThrow(ChatAnswerError);
    }
  });

  test('closed by the daemon in its time, the card says that nobody chose', () => {
    const late = closeSdkRequest(held().state, 'dialog-1', 'elsewhere', 5000 + ELICIT_ANSWER_MS);
    expect(late.state.ended).toMatchObject({ how: 'expired', why: CLOSED.undecided });
  });

  test('another model answers: a line says so, and what the first one began is taken back', () => {
    const said = {
      type: 'system',
      subtype: 'model_refusal_fallback',
      trigger: 'refusal',
      direction: 'retry',
      original_model: 'claude-opus-5-6',
      fallback_model: 'claude-sonnet-5-6',
      request_id: null,
      content: 'Switched to Sonnet 5.6.',
      uuid: '11111111-2222-4333-8444-555555555555',
      session_id: 's1',
    } as unknown as SDKMessage;
    const { state } = run([
      init(),
      begin('m1'),
      block(0, { type: 'text', text: '' }),
      text(0, 'I can'),
    ]);
    expect(state.messages.some((m) => !m.final)).toBe(true);
    const after = readSdkMessage(state, said, 7000).state;
    expect(after.messages.some((m) => !m.final)).toBe(false);
    expect(after.lines.at(-1)).toMatchObject({ level: 'info', text: 'Switched to Sonnet 5.6.' });
  });
});

describe('accepted by itself', () => {
  const policy: AutoAcceptPolicy = {
    kinds: 'everything',
    waitSeconds: 20,
    scope: 'hosted',
    never: ['npm unpublish'],
  };
  const auto: SdkAuto = {
    policy,
    session: { hosted: true, on: false },
    cwd: '/Users/me/shop',
    home: '/Users/me',
  };

  test('a call declined while the owner was away and allowed since runs at once, its ask rule or not', () => {
    const allowed: SdkAuto = {
      ...auto,
      granted: (tool, input) => tool === 'Bash' && input.command === 'npm publish',
    };
    const asks = { matchedAskRule: { source: 'userSettings', toolName: 'Bash' } } as const;
    const at = (over: Partial<SdkRequest>) =>
      hold(bash(over), allowed).events[0]?.request?.auto?.at;
    // From when it came, with no wait.
    expect(at(asks)).toBe(5000);
    expect(at({ ...asks, input: { command: 'npm publish --tag next' } })).toBeUndefined();
  });

  test('the wait counts from when the request came, and the input goes back', () => {
    const { state, events } = hold(bash(), auto);
    expect(events[0]?.request?.auto).toEqual({ at: 25_000, rule: 'commands' });
    expect(acceptSdkRequest(state, 'req-1', 24_999)).toMatchObject({ result: null, events: [] });
    const step = acceptSdkRequest(state, 'req-1', 25_000);
    expect(step.result).toEqual({ behavior: 'allow', updatedInput: BASH });
    expect(step.rule).toBe('commands');
    expect(step.state.ended).toMatchObject({ how: 'auto', rule: 'commands' });
  });

  test('kept for a person: it waits', () => {
    const { state } = hold(bash(), auto);
    const kept = keepSdkRequest(state, 'req-1', 6000);
    expect(kept.events[0]?.request?.auto).toBeNull();
    expect(acceptSdkRequest(kept.state, 'req-1', 90_000).result).toBeNull();
    expect(keepSdkRequest(kept.state, 'req-1', 6001).events).toEqual([]);
  });

  test('never a question, a plan, the never list, a deliberate answer or the owner’s ask rule', () => {
    const cases: [string, Partial<SdkRequest>, string | null][] = [
      ['a question', { tool: 'AskUserQuestion', input: {} }, null],
      ['a plan', { tool: 'ExitPlanMode', input: { plan: 'x' } }, null],
      ['the list', { input: { command: 'npm unpublish shop' } }, 'npm unpublish'],
      [
        'a command outside the sandbox',
        { input: { command: 'npm test', dangerouslyDisableSandbox: true } },
        'outside Claude Code’s sandbox',
      ],
      ['a deliberate answer', { defaultToNo: true }, 'needs a deliberate answer'],
      ['a person only', { requiresUserInteraction: true }, 'needs a deliberate answer'],
      [
        'an ask rule',
        { matchedAskRule: { source: 'userSettings', toolName: 'Bash' } },
        'matches your own rule to ask first',
      ],
    ];
    for (const [name, over, never] of cases) {
      const { state, events } = hold(bash(over), auto);
      const request = events[0]?.request;
      expect([name, request?.auto ?? null]).toEqual([name, null]);
      if (never) expect(request?.autoNever).toContain(never);
      expect(acceptSdkRequest(state, 'req-1', 90_000).result).toBeNull();
    }
  });

  test('the setting off: no countdown, and no word of the list', () => {
    const off = { ...auto, policy: { ...policy, kinds: 'nothing' as const } };
    const request = hold(bash({ defaultToNo: true }), off).events[0]?.request;
    expect(request).not.toHaveProperty('auto');
    expect(request).not.toHaveProperty('autoNever');
  });
});

// One real run with invented names (tests/fixtures/sdk-recorded.jsonl, tests/sdk-fake.ts): what the
// SDK sends and in what order, where the tests above only script it.
describe('a recorded run', () => {
  const auto: SdkAuto = {
    policy: { kinds: 'everything', waitSeconds: 20, scope: 'hosted', never: [] },
    session: { hosted: true, on: false },
    cwd: '/Users/me/work',
    home: '/Users/me',
  };
  const asked = (row: RecordedRow) =>
    ({
      ...row.options,
      requestId: String(row.options?.requestId),
      tool: row.tool ?? '',
      input: row.input ?? {},
      arrivedAt: row.at,
    }) as SdkRequest;

  /** Reads the turns up to `last`, each request held as it came and answered at the turn's end. */
  async function play(last: number) {
    const rows = await recorded();
    let state = sdkLive(SID);
    const sessions = new Set<string>();
    const events: ChatLiveState[] = [];
    const requests: ChatLiveState['request'][] = [];
    for (let turn = 1; turn <= last; turn++) {
      for (const row of rows.filter((r) => r.turn === turn)) {
        if (row.message) {
          const step = readSdkMessage(state, row.message, row.at);
          state = step.state;
          events.push(...step.events);
          if (row.message.type === 'system' && row.message.subtype === 'init') {
            sessions.add(state.sessionId);
          }
        } else if (row.event === 'canUseTool') {
          const held = holdSdkRequest(state, asked(row), row.at, auto);
          requests.push(held.events[0]?.request ?? null);
          state = closeSdkRequest(held.state, asked(row).requestId, 'elsewhere', row.at).state;
        }
      }
      expect(state.turn).toBe(false);
      expect(state.stream).toBeNull();
    }
    const shown = sdkLiveState(state, rows.at(-1)?.at ?? 0);
    if (!shown.sdk) throw new Error('no sdk state');
    return { shown, sdk: shown.sdk, events, requests, sessions };
  }

  test('all six turns are read, each is over at its end, and it stays one session', async () => {
    const errors = spyOn(console, 'error');
    try {
      const { sessions, sdk } = await play(6);
      expect(errors).not.toHaveBeenCalled();
      expect(sessions.size).toBe(1);
      expect(sdk).toMatchObject({ mode: 'default', model: 'claude-haiku-5-5', status: null });
    } finally {
      errors.mockRestore();
    }
  });

  test('a short answer', async () => {
    const { shown } = await play(1);
    expect(shown.working).toBe(false);
    expect(shown.messages).toMatchObject([{ text: 'hello there', final: true }]);
  });

  test('a call that was denied, and the request it was asked with', async () => {
    const { sdk, requests } = await play(3);
    expect(sdk.calls.map((c) => [c.tool, c.state])).toEqual([
      ['Bash', 'done'],
      ['Write', 'denied'],
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      kind: 'permission',
      tool: 'Write',
      // No title from the SDK: the card has a hook's heading, and the path once, in its target.
      title: null,
      target: '/Users/me/work/denied.txt',
      detail: null,
      edit: { removed: 0, whole: true },
      suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    });
    // The setting would accept this one; a question it never does.
    expect(requests[0]?.auto).toMatchObject({ rule: 'edits' });
  });

  test('a question: its card, and never accepted by itself', async () => {
    const { sdk, requests } = await play(4);
    const question = requests[1];
    expect(question).toMatchObject({
      kind: 'question',
      tool: 'AskUserQuestion',
      title: null,
      questions: [
        {
          question: 'Do you prefer red or blue?',
          header: 'Color',
          multiSelect: false,
          options: [{ label: 'Red' }, { label: 'Blue' }],
        },
      ],
    });
    expect(question?.auto).toBeUndefined();
    expect(sdk.calls.at(-1)).toMatchObject({ tool: 'AskUserQuestion', state: 'done' });
  });

  test('interrupted while it wrote: the partial text once, and a plain line', async () => {
    const { shown, sdk, events } = await play(5);
    const partial = shown.messages.filter((m) => m.text.startsWith('1\n2\n3\n'));
    expect(partial).toHaveLength(1);
    expect(partial[0]?.final).toBe(true);
    expect(sdk.lines).toMatchObject([{ level: 'info', text: CLOSED.interrupted }]);
    expect(JSON.stringify(events)).not.toContain('ede_diagnostic');
    // Never twice on the way there either.
    for (const event of events) {
      const drawn = event.messages.filter((m) => m.text.startsWith('1\n2\n3\n'));
      expect(drawn.length).toBeLessThan(2);
    }
  });
});
