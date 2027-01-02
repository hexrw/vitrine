// What a session run through the Agent SDK does now, read from the SDK's messages into the same
// live state and held requests that ChatLive (chat-live.ts) makes from the hooks (docs/chat.md).
// sdk-sessions.ts hands it what the session daemon relays.
//
// Pure: a state and a message in, the next state and the `live` events to push out (none when
// nothing a page shows changed). Several requests can wait at once, unlike a terminal's one
// dialog, and each holds its call until it is answered: the oldest shows, the next one follows.
//
// Bounded as ChatLive: MESSAGES messages of MESSAGE_CHARS characters (their end kept), CALLS
// calls, LINES lines.
import type {
  CanUseTool,
  PermissionResult,
  PermissionUpdate,
  SDKAssistantMessage,
  SDKMessage,
  SDKPartialAssistantMessage,
  SDKRateLimitInfo,
  SDKResultMessage,
  SDKToolProgressMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { limitInfoOf, windowName } from '../core/agent/limits.ts';
import {
  type AutoAcceptPolicy,
  type AutoVerdict,
  autoVerdict,
  ruleOf,
} from '../core/auto-accept.ts';
import { SDK_WAITS } from '../core/hosted.ts';
import { type LimitStop, streamStop } from '../core/limit-stop.ts';
import { clip, redact } from '../core/redact.ts';
import { isFiller, toolAction } from '../core/transcript.ts';
import {
  ELICIT_ANSWER_MS,
  ELICIT_CONTENT_CHARS,
  elicitFields,
  elicitMisfit,
  elicitUrl,
  NO_EXPIRY,
} from '../shared/elicitation.ts';
import { modelName } from '../shared/model-name.ts';
import { refusalOf, refusedWords } from '../shared/refusal.ts';
import type {
  AutoAcceptRule,
  ChatAnswer,
  ChatElicitation,
  ChatLiveCall,
  ChatLiveLine,
  ChatLiveMessage,
  ChatLiveSdk,
  ChatLiveState,
  ChatRequest,
  ChatRequestEnd,
  SdkAnswerResult,
  SdkHeld,
  SdkQueued,
  SdkState,
} from '../shared/types.ts';
import {
  ChatAnswerError,
  cardOf,
  DETAIL_CHARS,
  decide,
  ENDED_MS,
  MESSAGE_CHARS,
  MESSAGES,
  TARGET_CHARS,
} from './chat-live.ts';

export const CALLS = 20;
export const LINES = 20;
const COMMANDS = 500;
/**
 * Left out of the / menu besides the ones Claude Code itself says need a terminal
 * (`terminal_slash_commands`, which lacks some: 2.1.357 offers /model without one). The model has
 * its menu in the header; the others open a screen of their own, or are about the terminal, the
 * sign-in or the owner's settings, not this conversation. Typed by hand, each is still sent.
 */
export const NOT_OFFERED: ReadonlySet<string> = new Set([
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
]);
const SUGGESTIONS = 20;
const WORDS_CHARS = 500;
/** What a slash command answers can be a whole report (/context). */
const COMMAND_CHARS = 4000;
/** Queued messages shown, and characters of each. */
const QUEUED = 50;
const QUEUED_CHARS = 4000;
/** A call's input is kept this far while it is written; the finished message has it whole. */
const INPUT_CHARS = DETAIL_CHARS * 2;
/** An MCP server's question, and the schema of a form the card cannot draw. */
const ELICIT_CHARS = 4000;
/** An elicitation gone this shortly before its time, or after it, was declined for want of an answer. */
const ELICIT_SLACK_MS = 1000;

/** Why a request's card closed with no answer here. */
export const CLOSED = {
  interrupted: 'The turn was interrupted',
  elsewhere: 'Answered on another page',
  stopped: 'The session was stopped',
  restart: 'Cut off by a restart',
  /** An MCP server's question only: the session daemon declined it. */
  timeout: `Nobody answered within ${ELICIT_ANSWER_MS / 1000} seconds: declined`,
  /** The choice after a refusal only: the session daemon closed it. */
  undecided: 'Nobody chose in time: the turn ended with the refusal',
} as const;
/** The chat's line for an MCP server's question nobody answered in time. */
export const inputDeclined = (server: string): string =>
  `The MCP server ${server} asked for input. Nobody answered within ${ELICIT_ANSWER_MS / 1000} seconds, so it was declined.`;
/** What Claude is told of a call denied with no reason given. */
export const DENIED = 'The owner denied this.';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A block of the message Claude writes now. */
interface Block {
  kind: 'text' | 'thinking' | 'call';
  /** The live message's or the call's id. */
  id: string;
  /** call: its input so far, as it came. */
  json: string;
}

/** A request held here: its card, and what answering it needs (SdkHeld is the daemon's own). */
interface HeldCard {
  request: ChatRequest;
  input: Obj;
  /** As they came, in the card's order; none when the request takes no "always". */
  suggestions: PermissionUpdate[];
}

/** A session's state between two messages. Never changed in place. */
export interface SdkLive {
  readonly sessionId: string;
  readonly turn: boolean;
  /** When the text drawn now started. */
  readonly since: number | null;
  readonly messages: readonly ChatLiveMessage[];
  /** The message Claude writes now, block by block; null between messages. */
  readonly stream: { readonly id: string; readonly blocks: Readonly<Record<number, Block>> } | null;
  readonly status: ChatLiveSdk['status'];
  readonly thinking: ChatLiveSdk['thinking'];
  readonly calls: readonly ChatLiveCall[];
  readonly lines: readonly ChatLiveLine[];
  /** Lines made so far: the next one's id. */
  readonly made: number;
  /** A message of this turn said why it failed: its result says it no second time. */
  readonly failed: boolean;
  /** When Claude Code was last refused for want of a login; null once it answered since. */
  readonly login: number | null;
  /** The plan limit last said to refuse; null once it is said to let through again. */
  readonly spent: SDKRateLimitInfo | null;
  /** The turn's last message when it says that a limit refused the request: its uuid. */
  readonly refused: string | null;
  /**
   * The plan limit that stopped it (src/core/limit-stop.ts); null when its last turn went on or
   * ended another way, undefined while no turn was heard.
   */
  readonly stop: LimitStop | null | undefined;
  readonly mode: string | null;
  readonly model: string | null;
  readonly commands: readonly string[];
  /** Oldest first. */
  readonly held: readonly HeldCard[];
  /** How many messages wait to be read, and which when the daemon says; null: not said. */
  readonly queued: {
    readonly count: number;
    readonly messages: readonly SdkQueued[] | null;
  } | null;
  readonly ended: ChatRequestEnd | null;
  readonly heardAt: number | null;
  readonly version: number;
}

export interface SdkStep {
  state: SdkLive;
  /** The data of each `live` event to push. */
  events: ChatLiveState[];
}

export const sdkLive = (sessionId: string): SdkLive => ({
  sessionId,
  turn: false,
  since: null,
  messages: [],
  stream: null,
  status: null,
  thinking: null,
  calls: [],
  lines: [],
  made: 0,
  failed: false,
  login: null,
  spent: null,
  refused: null,
  stop: undefined,
  mode: null,
  model: null,
  commands: [],
  held: [],
  queued: null,
  ended: null,
  heardAt: null,
  version: 0,
});

/** What the pages get, as ChatLive.state gives it. */
export function sdkLiveState(state: SdkLive, now: number): ChatLiveState {
  const { ended } = state;
  return {
    sessionId: state.sessionId,
    working: state.messages.some((m) => !m.final),
    since: state.since,
    messages: [...state.messages],
    request: state.held[0]?.request ?? null,
    ended: ended && now - ended.at < ENDED_MS ? ended : null,
    heardAt: state.heardAt,
    version: state.version,
    source: 'sdk',
    sdk: {
      turn: state.turn,
      status: state.status,
      thinking: state.thinking,
      calls: [...state.calls],
      lines: [...state.lines],
      mode: state.mode,
      model: state.model,
      commands: [...state.commands],
      pending: state.held.length,
      ...(state.login === null ? {} : { login: { at: state.login } }),
      ...(state.queued ? { queuedCount: state.queued.count } : {}),
      ...(state.queued?.messages ? { queued: [...state.queued.messages] } : {}),
    },
  };
}

/** `after` as the next state: with an event when it is another than `before`. */
function step(before: SdkLive, after: SdkLive, now: number): SdkStep {
  if (after === before) return { state: before, events: [] };
  const state = { ...after, version: before.version + 1 };
  return { state, events: [sdkLiveState(state, now)] };
}

// ------------------------------------------------------------- the messages

/** One message of the SDK. One it does not know, or cannot read, changes nothing. */
export function readSdkMessage(state: SdkLive, message: SDKMessage, now: number): SdkStep {
  const heard = { ...state, heardAt: now };
  try {
    return step(heard, read(heard, message, now), now);
  } catch (error) {
    console.error('vitrine: a message of the Agent SDK could not be read:', error);
    return { state: heard, events: [] };
  }
}

function read(state: SdkLive, message: SDKMessage, now: number): SdkLive {
  switch (message.type) {
    case 'stream_event':
      // A subagent's text is not the conversation's, and its calls come whole, as messages.
      return message.parent_tool_use_id ? state : streamed(state, message.event, now);
    case 'assistant':
      return finished(state, message, now);
    case 'user':
      return results(state, message.message.content, refusedCalls(message));
    case 'tool_progress':
      return progress(state, message, now);
    case 'result':
      return turnOver(state, message, now);
    case 'rate_limit_event':
      return limit(state, message.rate_limit_info, now);
    case 'system':
      return system(state, message, now);
    default:
      return state;
  }
}

function system(
  state: SdkLive,
  message: Extract<SDKMessage, { type: 'system' }>,
  now: number,
): SdkLive {
  switch (message.subtype) {
    case 'init': {
      // One comes with every turn: the settings this turn runs with, never a start of the session.
      const { session_id: sessionId, permissionMode: mode, model } = message;
      const inTerminal = new Set(arr(message.terminal_slash_commands));
      const commands = arr(message.slash_commands)
        .filter(
          (c): c is string => typeof c === 'string' && !inTerminal.has(c) && !NOT_OFFERED.has(c),
        )
        .slice(0, COMMANDS);
      const going = onward(state);
      const same =
        state.sessionId === sessionId &&
        state.mode === mode &&
        state.model === model &&
        state.commands.length === commands.length &&
        state.commands.every((c, i) => c === commands[i]);
      return same ? going : { ...going, sessionId, mode, model, commands };
    }
    case 'status': {
      const next = {
        ...state,
        turn: state.turn || message.status !== null,
        status: message.status,
        mode: message.permissionMode ?? state.mode,
      };
      if (message.compact_result !== 'failed') return next;
      const why = message.compact_error ? `: ${words(message.compact_error)}` : '';
      return withLine(
        next,
        { level: 'error', about: 'compact', code: null, text: `Compacting failed${why}` },
        now,
      );
    }
    case 'thinking_tokens':
      return {
        ...state,
        thinking: { since: state.thinking?.since ?? now, tokens: message.estimated_tokens },
      };
    case 'compact_boundary': {
      const { pre_tokens: before, post_tokens: after } = message.compact_metadata;
      const text =
        after === undefined
          ? `Compacted from ${count(before)} tokens`
          : `Compacted from ${count(before)} tokens to ${count(after)}`;
      return withLine(
        { ...state, status: null },
        { level: 'info', about: 'compact', code: message.compact_metadata.trigger, text },
        now,
      );
    }
    // What a slash command answers by itself ("/theme isn't available in this environment"): the
    // transcript shows none of it, so a quiet line does.
    case 'local_command_output': {
      const text = words(message.content.trim(), COMMAND_CHARS);
      if (!text) return state;
      return withLine(state, { level: 'info', about: 'command', code: null, text }, now);
    }
    // Another model answers in the place of the one that refused: what that one began is taken back.
    case 'model_refusal_fallback': {
      const text = words(message.content.trim()) || 'Another model answers: the first one refused';
      return withLine(
        message.scope === 'local' ? state : unfinishedGone(state),
        { level: 'info', about: 'message', code: 'refusal', text },
        now,
      );
    }
    case 'api_retry': {
      const seconds = Math.max(1, Math.round(message.retry_delay_ms / 1000));
      const text = `${errorWords(message.error)}: trying again in ${seconds} s (attempt ${message.attempt} of ${message.max_retries})`;
      const last = state.lines.at(-1);
      // One line for a row of them.
      return withLine(
        state,
        { level: 'warning', about: 'retry', code: message.error, text },
        now,
        last?.about === 'retry' ? last : null,
      );
    }
    default:
      return state;
  }
}

const count = (tokens: number): string => tokens.toLocaleString('en-US');
const words = (text: string, max = WORDS_CHARS): string => clip(redact(text), max);

// ------------------------------------------------------ a message as it is written

function streamed(
  state: SdkLive,
  event: SDKPartialAssistantMessage['event'],
  now: number,
): SdkLive {
  switch (event.type) {
    case 'message_start':
      return {
        ...unfinishedGone(state),
        turn: true,
        status: state.status === 'requesting' ? null : state.status,
        thinking: null,
        stream: { id: event.message.id, blocks: {} },
      };
    case 'content_block_start': {
      const { stream } = state;
      // Heard from the middle of a message on: the finished one brings it whole.
      if (!stream) return state;
      const { content_block: block, index } = event;
      const add = (made: Block): SdkLive => ({
        ...state,
        stream: { ...stream, blocks: { ...stream.blocks, [index]: made } },
        thinking: made.kind === 'thinking' ? { since: now, tokens: null } : null,
      });
      const id = `${stream.id}:${index}`;
      switch (block.type) {
        case 'text': {
          const next = add({ kind: 'text', id, json: '' });
          return block.text ? withText(next, id, block.text, now) : next;
        }
        case 'thinking':
        case 'redacted_thinking':
          return add({ kind: 'thinking', id, json: '' });
        case 'tool_use':
        case 'server_tool_use':
        case 'mcp_tool_use':
          return withCall(add({ kind: 'call', id: block.id, json: '' }), {
            id: block.id,
            tool: block.name,
            state: 'writing',
            input: '',
            target: null,
            elapsed: null,
            parent: null,
            at: now,
          });
        default:
          return state;
      }
    }
    case 'content_block_delta': {
      const block = state.stream?.blocks[event.index];
      if (!block) return state;
      const { delta } = event;
      if (block.kind === 'text' && delta.type === 'text_delta') {
        return withText(state, block.id, delta.text, now);
      }
      if (block.kind === 'call' && delta.type === 'input_json_delta') {
        return withInput(state, event.index, block, delta.partial_json);
      }
      return state;
    }
    case 'content_block_stop': {
      const block = state.stream?.blocks[event.index];
      if (block?.kind === 'thinking') return state.thinking ? { ...state, thinking: null } : state;
      const drawn = block && state.messages.find((m) => m.id === block.id);
      return drawn && !drawn.final ? withMessage(state, { ...drawn, final: true }) : state;
    }
    default:
      return state;
  }
}

/** Without what a message that never finished left: the request is made again from its start. */
function unfinishedGone(state: SdkLive): SdkLive {
  return {
    ...state,
    messages: state.messages.filter((m) => m.final),
    calls: state.calls.filter((c) => c.state !== 'writing'),
    since: null,
  };
}

/** At most MESSAGE_CHARS characters of it, its end. */
const bounded = (message: ChatLiveMessage): ChatLiveMessage =>
  message.text.length <= MESSAGE_CHARS
    ? message
    : { ...message, text: message.text.slice(-MESSAGE_CHARS), cut: true, tail: 0 };

/** The message in place of the one with its id, else after the others. */
function withMessage(state: SdkLive, message: ChatLiveMessage): SdkLive {
  const known = state.messages.some((m) => m.id === message.id);
  const messages = known
    ? state.messages.map((m) => (m.id === message.id ? message : m))
    : [...state.messages, message].slice(-MESSAGES);
  const drawing = messages.some((m) => !m.final);
  return { ...state, messages, since: drawing ? (state.since ?? message.at) : null };
}

function withText(state: SdkLive, id: string, delta: string, now: number): SdkLive {
  const known = state.messages.find((m) => m.id === id);
  if (known?.final || !delta) return state;
  const message: ChatLiveMessage = known
    ? { ...known, text: known.text + delta, at: now }
    : { id, turnId: null, text: delta, final: false, at: now, source: 'sdk' };
  return withMessage(state, bounded(message));
}

/** The call in place of the one with its id, else after the others; one that ended goes first. */
function withCall(state: SdkLive, call: ChatLiveCall): SdkLive {
  if (state.calls.some((c) => c.id === call.id)) {
    return { ...state, calls: state.calls.map((c) => (c.id === call.id ? call : c)) };
  }
  const calls = [...state.calls, call];
  if (calls.length > CALLS) calls.splice(Math.max(0, calls.findIndex(isOver)), 1);
  return { ...state, calls };
}

const isOver = ({ state }: ChatLiveCall): boolean =>
  state === 'done' || state === 'failed' || state === 'denied';

function withInput(state: SdkLive, index: number, block: Block, delta: string): SdkLive {
  const { stream } = state;
  const call = state.calls.find((c) => c.id === block.id);
  if (!stream || call?.state !== 'writing' || !delta || block.json.length >= INPUT_CHARS) {
    return state;
  }
  const json = (block.json + delta).slice(0, INPUT_CHARS);
  return withCall(
    { ...state, stream: { ...stream, blocks: { ...stream.blocks, [index]: { ...block, json } } } },
    { ...call, input: words(json, DETAIL_CHARS) },
  );
}

// ------------------------------------------------------ what comes whole

/** A finished message: Claude Code sends one for each block, all with the message's own id. */
function finished(state: SdkLive, message: SDKAssistantMessage, now: number): SdkLive {
  const parent = message.parent_tool_use_id;
  let next = state;
  if (!parent) {
    const replaced: readonly string[] = message.supersedes ?? [];
    next = {
      ...onward(state),
      refused: message.error === 'rate_limit' ? message.uuid : null,
      login: message.error === 'authentication_failed' ? now : null,
      turn: true,
      thinking: null,
      messages: state.messages.filter((m) => !m.uuid || !replaced.includes(m.uuid)),
    };
  }
  for (const [i, raw] of arr(message.message.content).entries()) {
    const block = obj(raw);
    const type = str(block?.type);
    if (!block || !type) continue;
    if (type === 'text' && !parent) {
      const words = str(block.text) ?? '';
      if (!isFiller(message.message.model, words)) next = wholeText(next, message, words, i, now);
    } else if (type === 'tool_use' || type === 'server_tool_use' || type === 'mcp_tool_use') {
      next = wholeCall(next, block, parent, now);
    }
  }
  if (!message.error || parent) return next;
  return withLine(
    { ...next, failed: true },
    {
      level: 'error',
      about: 'message',
      code: message.error,
      text: errorWords(message.error),
    },
    now,
  );
}

/** The text as the transcript has it, in place of what was streamed of it. */
function wholeText(
  state: SdkLive,
  message: SDKAssistantMessage,
  text: string,
  index: number,
  now: number,
): SdkLive {
  const { id } = message.message;
  const drawn = state.messages.find((m) => !m.uuid && m.id.startsWith(`${id}:`));
  if (!drawn && !text.trim()) return state;
  return withMessage(
    state,
    bounded({
      id: drawn?.id ?? `${id}:${message.uuid}:${index}`,
      turnId: null,
      text,
      final: true,
      at: now,
      source: 'sdk',
      uuid: message.uuid,
    }),
  );
}

function wholeCall(state: SdkLive, block: Obj, parent: string | null, now: number): SdkLive {
  const id = str(block.id);
  const tool = str(block.name);
  if (!id || !tool) return state;
  const known = state.calls.find((c) => c.id === id);
  if (known && isOver(known)) return state;
  const action = toolAction(tool, obj(block.input) ?? {});
  return withCall(state, {
    id,
    tool,
    state: 'running',
    input: null,
    target: action ? words(action, TARGET_CHARS) : null,
    elapsed: known?.elapsed ?? null,
    parent,
    at: known?.at ?? now,
  });
}

/**
 * The calls a message's results are refusals of. Claude Code gives a refused call an error for
 * its result, as it does one that ran and failed; only this field, which the SDK's type leaves
 * out, tells them apart.
 */
function refusedCalls(message: unknown): Set<string> {
  return new Set(
    arr(obj(message)?.tool_result_meta).flatMap((raw) => {
      const meta = obj(raw);
      const id = str(meta?.id);
      return id && obj(meta?.permission_decision)?.decision === 'reject' ? [id] : [];
    }),
  );
}

/** The results of calls, in the message that answers them. */
function results(state: SdkLive, content: unknown, refused: ReadonlySet<string>): SdkLive {
  let next = state;
  for (const raw of arr(content)) {
    const block = obj(raw);
    if (block?.type !== 'tool_result') continue;
    const call = next.calls.find((c) => c.id === block.tool_use_id);
    if (!call || isOver(call)) continue;
    next = withCall(next, {
      ...call,
      state: refused.has(call.id) ? 'denied' : block.is_error === true ? 'failed' : 'done',
      input: null,
    });
  }
  return next;
}

function progress(state: SdkLive, message: SDKToolProgressMessage, now: number): SdkLive {
  const call = state.calls.find((c) => c.id === message.tool_use_id);
  if (call && isOver(call)) return state;
  return withCall(state, {
    id: message.tool_use_id,
    tool: message.tool_name,
    target: call?.target ?? null,
    parent: call?.parent ?? message.parent_tool_use_id,
    at: call?.at ?? now,
    state: 'running',
    input: null,
    elapsed: message.elapsed_time_seconds,
  });
}

const RESULTS: Record<Exclude<SDKResultMessage['subtype'], 'success'>, string> = {
  error_during_execution: 'The turn failed',
  error_max_turns: 'Stopped: it reached the most turns allowed',
  error_max_budget_usd: 'Stopped: it reached the most it may cost',
  error_max_structured_output_retries: 'Stopped: it gave no answer in the form asked for',
};

/** A turn goes on: what stopped the one before is over. */
const onward = (state: SdkLive): SdkLive =>
  state.stop === null && state.refused === null ? state : { ...state, stop: null, refused: null };

/** No turn runs: nothing is written, thought or waited for, and a call with no end never got one. */
const settled = (state: SdkLive): SdkLive => ({
  ...state,
  turn: false,
  since: null,
  stream: null,
  status: null,
  thinking: null,
  messages: state.messages.map((m) => (m.final ? m : { ...m, final: true })),
  calls: state.calls.map(
    (c): ChatLiveCall => (isOver(c) ? c : { ...c, state: 'failed', input: null }),
  ),
});

/** The turn's end: nothing is written or runs any more, and a line when it did not go well. */
function turnOver(state: SdkLive, message: SDKResultMessage, now: number): SdkLive {
  // The turn's refused calls, once more: for a result that did not say so.
  const denials = arr(obj(message)?.permission_denials).map((raw) => obj(raw)?.tool_use_id);
  const calls = state.calls.map(
    (c): ChatLiveCall =>
      c.state !== 'done' && denials.includes(c.id) ? { ...c, state: 'denied', input: null } : c,
  );
  const next: SdkLive = {
    ...settled({ ...state, calls }),
    // Messages wait: the next turn follows with nothing more sent, and nothing says it started.
    turn: (message.queued_turn_count ?? 0) > 0,
    failed: false,
    stop: state.refused ? streamStop(state.spent, state.refused, now) : null,
  };
  const reason = message.terminal_reason;
  if (reason === 'aborted_streaming' || reason === 'aborted_tools') {
    return withLine(
      next,
      { level: 'info', about: 'result', code: reason, text: CLOSED.interrupted },
      now,
    );
  }
  if (message.subtype === 'success') {
    if (!message.is_error || state.failed) return next;
    const text = words(message.result) || RESULTS.error_during_execution;
    return withLine(next, { level: 'error', about: 'result', code: null, text }, now);
  }
  const why = message.subtype === 'error_during_execution' ? str(message.errors?.[0]) : null;
  const text = RESULTS[message.subtype];
  return withLine(
    next,
    {
      level: 'error',
      about: 'result',
      code: message.subtype,
      text: why ? `${text}: ${words(why)}` : text,
    },
    now,
  );
}

function limit(before: SdkLive, said: SDKRateLimitInfo, now: number): SdkLive {
  const info = limitInfoOf(said);
  if (!info) return before;
  const again = (before.spent?.rateLimitType ?? null) === info.rateLimitType;
  const spent = info.status === 'rejected' ? said : again ? null : before.spent;
  const state = spent === before.spent ? before : { ...before, spent };
  if (info.status === 'allowed') return state;
  const name = info.rateLimitType ? `, ${windowName(info.rateLimitType).label}` : '';
  const used = info.usedPercent === null ? 'nearly used' : `${Math.round(info.usedPercent)}% used`;
  const line = {
    level: 'warning' as const,
    about: 'limit' as const,
    code: info.rateLimitType,
    text: `Plan limit${name}: ${info.status === 'rejected' ? 'reached' : used}`,
    resetsAt: info.resetsAt,
  };
  // One line for each limit, whatever the number of messages that name it.
  const known = state.lines.find((l) => l.about === 'limit' && l.code === line.code) ?? null;
  if (known?.text === line.text && known.resetsAt === line.resetsAt) return state;
  return withLine(state, line, now, known);
}

/** Claude Code's words for why a request failed (SDKAssistantMessageError). */
const ERRORS: Record<string, string> = {
  authentication_failed: 'Claude Code is not logged in, or its login was refused',
  oauth_org_not_allowed: 'This organization may not use Claude Code',
  account_on_hold: 'The account is on hold',
  verification_required: 'The account must be verified first',
  billing_error: 'The account could not be billed',
  rate_limit: 'Too many requests, or a plan limit was reached',
  overloaded: 'The model is overloaded',
  invalid_request: 'The request was refused as not valid',
  model_not_found: 'The model was not found',
  server_error: 'The service failed',
  max_output_tokens: 'The reply reached its longest length',
  cloud_credential_error: 'The cloud provider’s login failed',
};
const errorWords = (code: string): string => ERRORS[code] ?? 'The request failed';

/** A line in place of `instead`, else after the others. */
function withLine(
  state: SdkLive,
  line: Omit<ChatLiveLine, 'id' | 'at'>,
  now: number,
  instead: ChatLiveLine | null = null,
): SdkLive {
  if (instead) {
    const next = { ...line, id: instead.id, at: now };
    return { ...state, lines: state.lines.map((l) => (l.id === instead.id ? next : l)) };
  }
  const next = { ...line, id: `l${state.made}`, at: now };
  return { ...state, made: state.made + 1, lines: [...state.lines, next].slice(-LINES) };
}

// ------------------------------------------------------------- the requests

/** What `canUseTool` is asked, as the session daemon keeps it until it is answered. */
export interface SdkRequest
  extends Pick<
    Parameters<CanUseTool>[2],
    | 'suggestions'
    | 'title'
    | 'displayName'
    | 'description'
    | 'blockedPath'
    | 'decisionReason'
    | 'defaultToNo'
    | 'suppressAlwaysAllowRule'
    | 'matchedAskRule'
  > {
  requestId: string;
  tool: string;
  input: Record<string, unknown>;
  arrivedAt: number;
  /**
   * Only a person may answer it, such as a call auto mode's classifier blocked. The SDK passes it
   * to canUseTool, though its type of the call leaves it out.
   */
  requiresUserInteraction?: boolean;
}

/**
 * The daemon's held request as the card's maker takes it; null for an MCP server's question,
 * whose card holdSdkElicitation makes.
 */
export function sdkRequestOf(held: SdkHeld): SdkRequest | null {
  if (held.kind !== 'tool') return null;
  const { suggestions, ...rest } = held;
  return {
    ...rest,
    // The SDK's own updates, relayed as they came.
    ...(suggestions ? { suggestions: suggestions as PermissionUpdate[] } : {}),
  };
}

/** What decides whether a request is accepted by itself (src/core/auto-accept.ts). */
export interface SdkAuto {
  policy: AutoAcceptPolicy;
  session: { hosted: boolean; on: boolean };
  /** The session's folder. */
  cwd: string | null;
  home?: string;
  /** The owner allowed this very call after it was declined (src/core/refusals.ts): it runs at once. */
  granted?: (tool: string, input: Record<string, unknown>) => boolean;
}

/** An answer to give back to the SDK, beside the next state. Null: no such request (any more). */
export interface SdkAnswer extends SdkStep {
  result: PermissionResult | null;
}

/**
 * The setting's verdict on a request of the SDK: autoVerdict's own, and never "accept" where a
 * rule of the owner's or Claude Code asks for a person.
 */
export function sdkVerdict(
  request: Pick<
    SdkRequest,
    'tool' | 'input' | 'defaultToNo' | 'matchedAskRule' | 'requiresUserInteraction'
  >,
  auto: SdkAuto,
): AutoVerdict {
  const { tool, input } = request;
  // A rule that asks for a person had one.
  if (auto.granted?.(tool, input)) return { accept: true, rule: ruleOf(tool), waitMs: 0 };
  const verdict = autoVerdict({ tool, input, cwd: auto.cwd }, auto.policy, auto.session, auto.home);
  if (!verdict.accept) return verdict;
  if (request.matchedAskRule) {
    return { accept: false, why: 'never', never: 'matches your own rule to ask first' };
  }
  if (request.defaultToNo || request.requiresUserInteraction) {
    return { accept: false, why: 'never', never: 'needs a deliberate answer' };
  }
  return verdict;
}

/** Holds a request until it is answered; one held already (told again) changes nothing. */
export function holdSdkRequest(
  state: SdkLive,
  asked: SdkRequest,
  now: number,
  auto: SdkAuto | null = null,
): SdkStep {
  if (state.held.some((h) => h.request.id === asked.requestId)) return { state, events: [] };
  const suggestions = asked.suppressAlwaysAllowRule
    ? []
    : (asked.suggestions ?? []).slice(0, SUGGESTIONS);
  const made = cardOf(asked.tool, asked.input, suggestions);
  // Questions that cannot be read: a card to allow or deny. With none the call would wait for good.
  const card =
    made.kind === 'question' && !made.questions?.length
      ? { ...made, kind: 'permission' as const, questions: null }
      : made;
  const verdict = auto ? sdkVerdict(asked, auto) : null;
  const said = (text: string | undefined) => (text ? words(text, TARGET_CHARS) : null);
  const request: ChatRequest = {
    id: asked.requestId,
    sessionId: state.sessionId,
    ...card,
    mode: state.mode,
    at: asked.arrivedAt,
    until: NO_EXPIRY,
    source: 'sdk',
    arrivedAt: asked.arrivedAt,
    // Seldom given: the card then has the heading of a hook's (cardHeading in lib/chat-cards.ts).
    title: said(asked.title),
    displayName: said(asked.displayName),
    description: said(asked.description),
    blockedPath: said(asked.blockedPath),
    decisionReason: said(asked.decisionReason),
    defaultToNo: asked.defaultToNo === true,
    suppressAlwaysAllowRule: asked.suppressAlwaysAllowRule === true,
    matchedAskRule: asked.matchedAskRule ?? null,
    ...(verdict?.accept
      ? { auto: { at: asked.arrivedAt + verdict.waitMs, rule: verdict.rule } }
      : {}),
    ...(verdict && !verdict.accept && verdict.why === 'never'
      ? { autoNever: verdict.never ?? null }
      : {}),
  };
  const held = [...state.held, { request, input: asked.input, suggestions }].sort(
    (a, b) => a.request.at - b.request.at,
  );
  return step(state, { ...state, held }, now);
}

/** What an MCP server asks, read from the SDK's ElicitationRequest: nothing of it is trusted. */
function elicitationOf(input: Obj): ChatElicitation {
  const message = clip(redact(str(input.message)?.trim() ?? ''), ELICIT_CHARS);
  if (input.mode === 'url' || (input.mode !== 'form' && str(input.url))) {
    return { mode: 'url', message, url: elicitUrl(input.url), fields: [], schema: null };
  }
  const fields = elicitFields(input.requestedSchema);
  const schema = fields ? null : clip(JSON.stringify(input.requestedSchema, null, 2), ELICIT_CHARS);
  return { mode: 'form', message, url: null, fields, schema };
}

/**
 * Holds an MCP server's question (kind `elicitation`) as a card. Only a person answers it: the
 * setting that accepts prompts by itself never sees it. The daemon declines it at `until`:
 * NO_EXPIRY for one it holds for the card (sdkHold). One held already only takes the new time.
 */
export function holdSdkElicitation(
  state: SdkLive,
  asked: SdkHeld,
  now: number,
  until = asked.arrivedAt + ELICIT_ANSWER_MS,
): SdkStep {
  if (state.held.some((h) => h.request.id === asked.requestId)) {
    return timeSdkElicitation(state, asked.requestId, until, now);
  }
  const { input } = asked;
  const said = (given: unknown) => {
    const text = str(given);
    return text ? words(text, TARGET_CHARS) : null;
  };
  const request: ChatRequest = {
    id: asked.requestId,
    sessionId: state.sessionId,
    kind: 'elicitation',
    tool: words(asked.tool, TARGET_CHARS),
    target: null,
    detail: null,
    suggestions: [],
    questions: null,
    plan: null,
    mode: state.mode,
    at: asked.arrivedAt,
    until,
    source: 'sdk',
    arrivedAt: asked.arrivedAt,
    title: said(input.title),
    displayName: said(input.displayName),
    description: said(input.description),
    elicitation: elicitationOf(input),
  };
  const held = [...state.held, { request, input, suggestions: [] }].sort(
    (a, b) => a.request.at - b.request.at,
  );
  return step(state, { ...state, held }, now);
}

/**
 * Holds Claude Code's own question after a model refused to answer (kind `refusal`) as a card. Only
 * a person answers it. Its time is as an MCP server's question's: the daemon closes it at `until`
 * unless it holds it for the card.
 */
export function holdSdkRefusal(
  state: SdkLive,
  asked: SdkHeld,
  now: number,
  until = asked.arrivedAt + ELICIT_ANSWER_MS,
): SdkStep {
  if (state.held.some((h) => h.request.id === asked.requestId)) {
    return timeSdkElicitation(state, asked.requestId, until, now);
  }
  const refusal = refusalOf(asked.input);
  const said = (text: string | null) => (text ? redact(text) : null);
  const request: ChatRequest = {
    id: asked.requestId,
    sessionId: state.sessionId,
    kind: 'refusal',
    tool: refusal.model ?? 'Claude',
    target: null,
    detail: null,
    suggestions: [],
    questions: null,
    plan: null,
    mode: state.mode,
    at: asked.arrivedAt,
    until,
    source: 'sdk',
    arrivedAt: asked.arrivedAt,
    refusal: { ...refusal, guidance: said(refusal.guidance), notice: said(refusal.notice) },
  };
  const held = [...state.held, { request, input: asked.input, suggestions: [] }].sort(
    (a, b) => a.request.at - b.request.at,
  );
  return step(state, { ...state, held }, now);
}

/** What a session waits for while `held` is its oldest request, as Claude's live file would say it. */
export const sdkWaitsFor = (held: Pick<ChatRequest, 'kind' | 'tool'>): string =>
  held.kind === 'refusal' ? refusedWords(modelName(held.tool)) : SDK_WAITS;

/** An MCP server's question, or one after a refusal, has this time from now on. */
export function timeSdkElicitation(
  state: SdkLive,
  requestId: string,
  until: number,
  now: number,
): SdkStep {
  const known = state.held.find((h) => h.request.id === requestId)?.request;
  if (!known || !isTimed(known.kind) || known.until === until) return { state, events: [] };
  const held = state.held.map((h) =>
    h.request === known ? { ...h, request: { ...known, until } } : h,
  );
  return step(state, { ...state, held }, now);
}

/** The kinds the daemon closes by itself when no server says that it shows them. */
const isTimed = (kind: ChatRequest['kind']): boolean =>
  kind === 'elicitation' || kind === 'refusal';

/** The state without a held request, which ended so. */
function over(
  state: SdkLive,
  { request }: HeldCard,
  end: Pick<ChatRequestEnd, 'how' | 'answer' | 'rule' | 'why'>,
  now: number,
): SdkStep {
  const { id, kind, tool, target } = request;
  return step(
    state,
    {
      ...state,
      held: state.held.filter((h) => h.request !== request),
      ended: { id, kind, tool, target, ...end, at: now, source: 'sdk' },
    },
    now,
  );
}

/** What an allow gives the SDK: always with the input, which older Claude Code insists on. */
const allow = (input: Obj, updatedPermissions?: PermissionUpdate[]): PermissionResult => ({
  behavior: 'allow',
  updatedInput: input,
  ...(updatedPermissions ? { updatedPermissions } : {}),
});

/**
 * The owner's answer from a card, as what `canUseTool` returns. ChatAnswerError, in words, when
 * it does not fit the request, which then stays held.
 */
export function answerSdkRequest(
  state: SdkLive,
  requestId: string,
  given: ChatAnswer,
  now: number,
): SdkAnswer {
  const held = state.held.find((h) => h.request.id === requestId);
  if (!held) return { state, events: [], result: null };
  const decision = decide(held, given);
  let result: PermissionResult;
  if (decision.behavior === 'deny') {
    result = { behavior: 'deny', message: decision.message ?? DENIED };
  } else if (given.kind === 'answers') {
    const full: Obj = decision.updatedInput ?? {};
    result = allow({ questions: full.questions, answers: full.answers });
  } else {
    // decide's own: a suggestion as it came, or the mode a plan is approved into.
    const permissions = decision.updatedPermissions as PermissionUpdate[] | undefined;
    result = allow(decision.updatedInput ?? held.input, permissions);
  }
  return { ...over(state, held, { how: 'answered', answer: given }, now), result };
}

/** The SDK's own answer to an MCP server's question. */
export type SdkElicitResult = Extract<SdkAnswerResult, { action: unknown }>;

/**
 * The owner's answer to an MCP server's question, as the SDK's ElicitationResult. ChatAnswerError,
 * in words, when it does not fit what was asked, which then stays held. What was filled in is not
 * kept with the card that ended.
 */
export function answerSdkElicitation(
  state: SdkLive,
  requestId: string,
  given: ChatAnswer,
  now: number,
): SdkStep & { result: SdkElicitResult | null } {
  const held = state.held.find((h) => h.request.id === requestId);
  const asked = held?.request.elicitation;
  if (!held || !asked) return { state, events: [], result: null };
  // An older page draws it as a permission: its Deny declines.
  const action = given.kind === 'deny' ? 'decline' : given.kind === 'elicit' ? given.action : null;
  if (action !== 'accept' && action !== 'decline' && action !== 'cancel') {
    throw new ChatAnswerError('this request takes Send, Decline or Cancel: reload the page');
  }
  const result: SdkElicitResult = { action };
  if (action === 'accept' && asked.mode === 'form') {
    const content = given.kind === 'elicit' ? obj(given.content ?? {}) : null;
    if (!content) throw new ChatAnswerError('the answer must be a JSON object');
    if (JSON.stringify(content).length > ELICIT_CONTENT_CHARS) {
      throw new ChatAnswerError('the answer is too long');
    }
    const misfit = asked.fields && elicitMisfit(asked.fields, content);
    if (misfit) throw new ChatAnswerError(`"${misfit.label}" does not fit what was asked`);
    result.content = content;
  }
  const answer: ChatAnswer = { kind: 'elicit', action };
  return { ...over(state, held, { how: 'answered', answer }, now), result };
}

/** The dialog's own answer, as the SDK takes it. */
export type SdkDialogResult = Extract<
  SdkAnswerResult,
  { behavior: 'completed' } | { behavior: 'cancelled' }
>;

const REFUSAL_RESULT: Record<Extract<ChatAnswer, { kind: 'refusal' }>['choice'], SdkDialogResult> =
  {
    fallback: { behavior: 'completed', result: 'retry_fallback' },
    edit: { behavior: 'completed', result: 'edit_prompt' },
    leave: { behavior: 'cancelled' },
  };

/** The owner's choice after a model refused. ChatAnswerError for an answer of another kind. */
export function answerSdkRefusal(
  state: SdkLive,
  requestId: string,
  given: ChatAnswer,
  now: number,
): SdkStep & { result: SdkDialogResult | null } {
  const held = state.held.find((h) => h.request.id === requestId);
  if (!held) return { state, events: [], result: null };
  // An older page draws it as a permission: its Deny leaves it.
  const choice = given.kind === 'deny' ? 'leave' : given.kind === 'refusal' ? given.choice : null;
  const result = choice && Object.hasOwn(REFUSAL_RESULT, choice) ? REFUSAL_RESULT[choice] : null;
  if (!choice || !result) {
    throw new ChatAnswerError('this request takes one of its own choices: reload the page');
  }
  const answer: ChatAnswer = { kind: 'refusal', choice };
  return { ...over(state, held, { how: 'answered', answer }, now), result };
}

/** The wait is over and nobody answered: accepted once, by the setting's rule. */
export function acceptSdkRequest(
  state: SdkLive,
  requestId: string,
  now: number,
): SdkAnswer & { rule: AutoAcceptRule | null } {
  const held = state.held.find((h) => h.request.id === requestId);
  const auto = held?.request.auto;
  if (!held || !auto || now < auto.at) return { state, events: [], result: null, rule: null };
  return {
    ...over(state, held, { how: 'auto', answer: { kind: 'allow' }, rule: auto.rule }, now),
    result: allow(held.input),
    rule: auto.rule,
  };
}

/** Not this request: it waits for a person, whatever the setting. */
export function keepSdkRequest(state: SdkLive, requestId: string, now: number): SdkStep {
  if (!state.held.some((h) => h.request.id === requestId && h.request.auto)) {
    return { state, events: [] };
  }
  const held = state.held.map((h) =>
    h.request.id === requestId ? { ...h, request: { ...h.request, auto: null } } : h,
  );
  return step(state, { ...state, held }, now);
}

/**
 * A request that needs no answer from here any more: its card closes and says why, in the
 * daemon's own words (`said`) when it gave some. An MCP server's question the daemon answered
 * itself at the end of its time is told as any answer is, so its age tells it; a line stays in the
 * chat then, since the card goes after its while.
 */
export function closeSdkRequest(
  state: SdkLive,
  requestId: string,
  why: keyof typeof CLOSED,
  now: number,
  said: string | null = null,
): SdkStep {
  const held = state.held.find((h) => h.request.id === requestId);
  if (!held) return { state, events: [] };
  const { kind, tool, until } = held.request;
  const late = why === 'elsewhere' && now >= until - ELICIT_SLACK_MS;
  // The turn's own error, which follows, is in the chat already.
  if (late && kind === 'refusal') {
    return over(state, held, { how: 'expired', answer: null, why: CLOSED.undecided }, now);
  }
  if (late && kind === 'elicitation') {
    const line = {
      level: 'info',
      about: 'message',
      code: null,
      text: inputDeclined(tool),
    } as const;
    const told = withLine(state, line, now);
    return over(told, held, { how: 'expired', answer: null, why: CLOSED.timeout }, now);
  }
  const how = why === 'stopped' || why === 'restart' ? 'lost' : 'elsewhere';
  return over(state, held, { how, answer: null, why: said ? words(said) : CLOSED[why] }, now);
}

// ------------------------------------------------------- what the daemon says of it

const sameQueue = (a: SdkLive['queued'], b: SdkLive['queued']): boolean =>
  a?.count === b?.count &&
  (a?.messages ?? null)?.map((m) => m.uuid).join() ===
    (b?.messages ?? null)?.map((m) => m.uuid).join();

/** The daemon's own state of the session, which has the last word on whether a turn runs. */
export function readSdkState(state: SdkLive, said: SdkState, now: number): SdkStep {
  const queued = {
    count: said.queued,
    messages: said.queuedMessages
      ? said.queuedMessages
          .slice(0, QUEUED)
          .map(({ uuid, text }) => ({ uuid, text: clip(text, QUEUED_CHARS) }))
      : null,
  };
  const next: SdkLive = {
    ...(state.turn && !said.turn ? settled(state) : state),
    turn: said.turn,
    mode: said.mode ?? state.mode,
    model: said.model ?? state.model,
    sessionId: said.sessionId ?? state.sessionId,
    queued,
  };
  const same =
    next.turn === state.turn &&
    next.mode === state.mode &&
    next.model === state.model &&
    next.sessionId === state.sessionId &&
    sameQueue(state.queued, queued);
  return same ? { state, events: [] } : step(state, next, now);
}

/** The turn went with its process (a restart, or messages missed): nothing of it goes on. */
export const settleSdk = (state: SdkLive, now: number): SdkStep =>
  state.turn || state.messages.some((m) => !m.final)
    ? step(state, settled(state), now)
    : { state, events: [] };

/** The session runs no more: only the card that closed last stays, for its while. */
export const sdkAsleep = (state: SdkLive, now: number): SdkStep =>
  step(
    state,
    {
      ...sdkLive(state.sessionId),
      ended: state.ended,
      heardAt: state.heardAt,
      version: state.version,
    },
    now,
  );
