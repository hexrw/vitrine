// What sessions do now, from Claude Code's hooks (docs/chat.md): the reply's lines as Claude Code
// draws them (MessageDisplay), and the held PermissionRequest: one per session, answered from a
// page, or let go when the call goes on without it (answered in the terminal: Claude Code cancels
// the hook's request; or Claude's status leaves "waiting", or another request comes), when its
// time is up, or when the server stops. Whether a turn runs is Claude's status
// in its live session file, as everywhere else in Vitrine. Nothing is stored; a restart forgets it all, and the
// terminal's own dialog is still there to answer.
//
// A session run through the Agent SDK is not read here: its subscriber (sdk-sessions.ts) keeps what
// it does and is asked for it (SdkSource), so that the pages, To do and the master meet one place
// whichever kind a session is.
//
// Bounded: at most MAX_SESSIONS sessions (the longest quiet first, never one holding a request),
// MESSAGES messages per session, MESSAGE_CHARS characters per message (its end kept).

import { type AutoVerdict, isOn, leavesSandbox, SHELL_TOOLS } from '../core/auto-accept.ts';
import { askedEdit } from '../core/conversation.ts';
import { clip, redact } from '../core/redact.ts';
import { timed } from '../core/timed.ts';
import { questionsOf, toolAction } from '../core/transcript.ts';
import { HOLD_MS } from '../hooks/chat-hooks.ts';
import type {
  AskedQuestion,
  AutoAcceptRule,
  ChatAnswer,
  ChatAnswerResponse,
  ChatLiveMessage,
  ChatLiveState,
  ChatPlanAsk,
  ChatRequest,
  ChatRequestEnd,
  ChatShellOptions,
  ChatSuggestion,
} from '../shared/types.ts';

export const MESSAGES = 6;
export const MESSAGE_CHARS = 64_000;
export const MAX_SESSIONS = 64;
/** An ended request shows on its card this long. */
export const ENDED_MS = 60_000;
export const TARGET_CHARS = 2000;
export const DETAIL_CHARS = 3000;
const PLAN_CHARS = 20_000;
/** The permissions a plan asks for: so many on its card, each part so long. */
const PLAN_ASKS = 30;
const PLAN_ASK_CHARS = 400;
/** A card holds a command, an address or a tool's input whole up to this; past it, it says so. */
export const CARD_CHARS = 20_000;
const ANSWER_CHARS = 4000;
const REASON_CHARS = 2000;
/** Modes a plan may be approved into (setMode with destination session). */
export const PLAN_MODES = ['auto', 'acceptEdits', 'default'] as const;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** What a hook gets back: a JSON body, or nothing (an empty 200: no decision). */
export type HookReply = Obj | null;

export class ChatAnswerError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

/** A session run through the Agent SDK, as its subscriber answers for it. */
export interface SdkSource {
  state(): ChatLiveState;
  /** Every request it holds, oldest first. */
  requests(): readonly ChatRequest[];
  /** ChatAnswerError when the answer does not fit, or the daemon refuses it in words. */
  answer(requestId: string, given: ChatAnswer): Promise<ChatAnswerResponse>;
  /** Not this one: it waits for a person, whatever the setting. */
  keep(requestId: string): boolean;
  /** The call a request it holds is about, whole; null for another's, or one that is no tool's. */
  callOf(requestId: string): HeldCall | null;
}

/** The call a held request is about, as Claude Code asked: whole, where a card shows it cut. */
export interface HeldCall {
  tool: string;
  input: Obj;
  cwd: string | null;
}

interface Held {
  request: ChatRequest;
  input: Obj;
  /** The hook's whole input (its session, folder, tool and input). */
  hookInput: Obj;
  suggestions: unknown[];
  settle: (reply: HookReply) => void;
  timer: ReturnType<typeof setTimeout>;
  /** Claude's status said "waiting" since the request came. */
  sawWaiting: boolean;
  /** Polls in a row since then that it did not. */
  notWaiting: number;
  /** Accepts it by itself when it fires (the setting), unless answered first. */
  autoTimer: ReturnType<typeof setTimeout> | null;
}

interface Live {
  id: string;
  working: boolean;
  since: number | null;
  messages: ChatLiveMessage[];
  /** The index of the last batch taken, per message. */
  batches: Map<string, number>;
  held: Held | null;
  ended: ChatRequestEnd | null;
  endedTimer: ReturnType<typeof setTimeout> | null;
  heardAt: number | null;
  version: number;
}

export interface ChatLiveOptions {
  /** How long a PermissionRequest is held (a little less than its hook's timeout). */
  holdMs?: number;
  /** Claude's status for a session from its live file (waiting, busy, idle), or null. */
  status?: (sessionId: string) => string | null;
  /** How often a held request's session status is read. */
  pollMs?: number;
  /** Tells the pages that what waits on the owner changed for these sessions. */
  notify?: (sessions: string[]) => void;
  now?: () => number;
  /**
   * Whether a permission request is accepted by itself, and after how long (the setting,
   * src/core/auto-accept.ts); none when not given.
   */
  auto?: (input: Obj) => AutoVerdict | null;
  /** A request was accepted by itself: keep it, say so (its hook input and the rule). */
  onAuto?: (input: Obj, rule: AutoAcceptRule) => void;
  /** The owner said no to a permission prompt, with what they added (docs/blocked.md). */
  onDenied?: (sessionId: string, call: HeldCall, message: string | null) => void;
}

let requestCounter = 0;

/** A permission update entry as a suggestion the page can word; null when it is not one. */
function suggestionOf(raw: unknown, index: number): ChatSuggestion | null {
  const s = obj(raw);
  const type = str(s?.type);
  if (!s || !type) return null;
  const rules = arr(s.rules).flatMap((r) => {
    const rule = obj(r);
    const tool = str(rule?.toolName);
    if (!tool) return [];
    const content = str(rule?.ruleContent);
    return [content ? `${tool}(${content})` : tool];
  });
  return {
    index,
    type,
    behavior: str(s.behavior),
    rules: rules.slice(0, 20).map((r) => clip(r, 400)),
    directories: arr(s.directories)
      .filter((d): d is string => typeof d === 'string')
      .slice(0, 20),
    mode: str(s.mode),
    destination: str(s.destination),
  };
}

function askedOf(input: Obj): AskedQuestion[] {
  return questionsOf(input).map((q) => ({
    question: clip(q.question, 500),
    header: q.header ? clip(q.header, 120) : null,
    multiSelect: q.multiSelect,
    options: q.options.slice(0, 8).map((o) => ({
      label: clip(o.label, 120),
      description: o.description ? clip(o.description, 300) : null,
    })),
    answer: null,
    notes: null,
  }));
}

/** A card's text, redacted, and whether the card holds only its start. */
function onCard(text: string, max: number): { text: string; cut: boolean } {
  // A little more than is shown is redacted, so a secret cut at the edge is still caught.
  const shown = redact(text.slice(0, max * 2));
  return { text: clip(shown, max), cut: text.length > max * 2 || shown.length > max };
}

/** What the card says under `action`: a command's description, else the rest of the tool's input. */
function detailOf(tool: string, input: Obj, action: string | null): string | null {
  if (tool === 'Bash') return str(input.description);
  const rest = { ...input };
  // Said by the action already; under another name than the action's it stays, so nothing is hidden.
  for (const key of ['command', 'file_path', 'url', 'query', 'pattern']) {
    if (rest[key] === action) delete rest[key];
  }
  if (Object.keys(rest).length === 0) return null;
  try {
    return JSON.stringify(rest, null, 2) ?? '';
  } catch {
    return null;
  }
}

/** The options of a shell command that change what allowing it means; null when it sets none. */
function shellOf(tool: string, input: Obj): ChatShellOptions | null {
  if (!SHELL_TOOLS.has(tool)) return null;
  const { timeout } = input;
  const out: ChatShellOptions = {
    ...(leavesSandbox(tool, input) ? { unsandboxed: true } : {}),
    ...(isOn(input.run_in_background) ? { background: true } : {}),
    ...(typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
      ? { timeoutMs: timeout }
      : {}),
  };
  return Object.keys(out).length > 0 ? out : null;
}

/** The permissions a plan asks for; `cut`: more than the card holds. */
function planAsksOf(input: Obj): { asksFor: ChatPlanAsk[]; cut: boolean } {
  const asked = arr(input.allowedPrompts).flatMap((raw) => {
    const entry = obj(raw);
    const [tool, prompt] = [str(entry?.tool), str(entry?.prompt)];
    return tool && prompt
      ? [{ tool: onCard(tool, PLAN_ASK_CHARS), prompt: onCard(prompt, PLAN_ASK_CHARS) }]
      : [];
  });
  return {
    asksFor: asked
      .slice(0, PLAN_ASKS)
      .map(({ tool, prompt }) => ({ tool: tool.text, prompt: prompt.text })),
    cut: asked.length > PLAN_ASKS || asked.some((a) => a.tool.cut || a.prompt.cut),
  };
}

/** What a card shows of the call it asks about, whoever asks (a hook, the Agent SDK). */
export type RequestCard = Pick<
  ChatRequest,
  | 'kind'
  | 'tool'
  | 'target'
  | 'detail'
  | 'edit'
  | 'suggestions'
  | 'questions'
  | 'plan'
  | 'asksFor'
  | 'cut'
  | 'shell'
>;

/** The card of a tool call; `suggestions` as they came, their index kept. */
export function cardOf(tool: string, input: Obj, suggestions: readonly unknown[]): RequestCard {
  const kind: ChatRequest['kind'] =
    tool === 'AskUserQuestion' ? 'question' : tool === 'ExitPlanMode' ? 'plan' : 'permission';
  const action = toolAction(tool, input);
  // A file edit is shown as a diff, and in words only what the diff does not say.
  const change = kind === 'permission' ? askedEdit(tool, input, CARD_CHARS) : null;
  const words = kind === 'permission' ? detailOf(tool, change?.rest ?? input, action) : null;
  const target = kind === 'permission' && action ? onCard(action, CARD_CHARS) : null;
  const detail = words === null ? null : onCard(words, CARD_CHARS);
  const planText = kind === 'plan' ? (str(input.plan) ?? '') : null;
  const asked = kind === 'plan' ? planAsksOf(input) : null;
  const cut =
    target?.cut ||
    detail?.cut ||
    change?.cut ||
    asked?.cut ||
    (planText !== null && planText.length > PLAN_CHARS);
  const shell = shellOf(tool, input);
  return {
    kind,
    tool,
    target: target?.text ?? null,
    detail: detail?.text ?? null,
    ...(change ? { edit: change.edit } : {}),
    suggestions:
      kind === 'permission'
        ? suggestions.flatMap((s, i) => {
            const made = suggestionOf(s, i);
            return made ? [made] : [];
          })
        : [],
    questions: kind === 'question' ? askedOf(input) : null,
    plan: planText === null ? null : clip(planText, PLAN_CHARS),
    ...(asked?.asksFor.length ? { asksFor: asked.asksFor } : {}),
    ...(cut ? { cut: true } : {}),
    ...(shell ? { shell } : {}),
  };
}

const output = (decision: Obj): Obj => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
});

/** What the owner's answer decides. */
export type Decision =
  | { behavior: 'deny'; message?: string }
  | { behavior: 'allow'; updatedInput?: Obj; updatedPermissions?: unknown[] };

/**
 * An answer from a card as a decision on the call it is about; ChatAnswerError, in words, when it
 * does not fit the request. `suggestions` as they came, in the card's order.
 */
export function decide(
  held: { request: ChatRequest; input: Obj; suggestions: readonly unknown[] },
  given: ChatAnswer,
): Decision {
  const { kind } = held.request;
  const refuse = (why: string): never => {
    throw new ChatAnswerError(why);
  };
  switch (given.kind) {
    case 'deny': {
      const message = typeof given.message === 'string' ? given.message.trim() : '';
      return message
        ? { behavior: 'deny', message: clip(message, REASON_CHARS) }
        : { behavior: 'deny' };
    }
    case 'allow':
      if (kind !== 'permission') refuse('this request needs an answer, not allow');
      return { behavior: 'allow' };
    case 'always': {
      if (kind !== 'permission') refuse('this request offers no "always" choice');
      const index = given.suggestion;
      const known = held.request.suggestions.some((s) => s.index === index);
      const chosen = Number.isInteger(index) && known ? held.suggestions[index] : undefined;
      if (chosen === undefined) return refuse('no such suggestion');
      return { behavior: 'allow', updatedPermissions: [chosen] };
    }
    case 'answers': {
      if (kind !== 'question') refuse('this request asks no questions');
      const asked = held.request.questions ?? [];
      const raw = obj(given.answers) ?? {};
      const answers: Record<string, string> = {};
      // Keyed by the question's text as Claude asked it (not clipped), as the dialog answers.
      const texts = questionsOf(held.input).map((q) => q.question);
      asked.forEach((q, i) => {
        const value = raw[q.question];
        const text = texts[i];
        if (typeof value === 'string' && value.trim() && text) {
          answers[text] = clip(value.trim(), ANSWER_CHARS);
        }
      });
      if (Object.keys(answers).length !== asked.length) refuse('answer every question');
      return { behavior: 'allow', updatedInput: { ...held.input, answers } };
    }
    case 'approve': {
      if (kind !== 'plan') refuse('this request is not a plan');
      const mode = PLAN_MODES.find((m) => m === given.mode);
      if (!mode) return refuse('no such mode');
      return {
        behavior: 'allow',
        updatedInput: held.input,
        updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }],
      };
    }
    case 'keep-planning': {
      if (kind !== 'plan') refuse('this request is not a plan');
      const message = typeof given.message === 'string' ? given.message.trim() : '';
      if (!message) refuse('say what to change');
      return { behavior: 'deny', message: clip(message, REASON_CHARS) };
    }
    default:
      return refuse('unknown answer');
  }
}

export class ChatLive {
  readonly #sessions = new Map<string, Live>();
  readonly #listeners = new Map<string, Set<(state: ChatLiveState) => void>>();
  readonly #pending = new Set<string>();
  /** The sessions run through the Agent SDK, by their Claude session's id. */
  readonly #sdk = new Map<string, SdkSource>();
  readonly #options: Required<
    Omit<ChatLiveOptions, 'notify' | 'status' | 'auto' | 'onAuto' | 'onDenied'>
  > &
    Pick<ChatLiveOptions, 'notify' | 'status' | 'auto' | 'onAuto' | 'onDenied'>;
  #poll: ReturnType<typeof setInterval> | null = null;
  #closed = false;
  /** When this object began: what it heard is since then (the server's start). */
  readonly #startedAt: number;
  /** The last hook call taken, from any session. */
  #heardAt: number | null = null;
  /** The last hook call from this machine refused for its secret. */
  #refused: { at: number; why: string } | null = null;

  constructor(options: ChatLiveOptions = {}) {
    this.#startedAt = (options.now ?? Date.now)();
    this.#options = {
      holdMs: options.holdMs ?? HOLD_MS,
      pollMs: options.pollMs ?? 2000,
      now: options.now ?? Date.now,
      notify: options.notify,
      status: options.status,
      auto: options.auto,
      onAuto: options.onAuto,
      onDenied: options.onDenied,
    };
  }

  // ------------------------------------------------------------ the hooks

  /**
   * One hook call, already checked (src/server/chat-routes.ts). Answers at once with nothing,
   * except a PermissionRequest: its answer waits for the owner, the call going on, or the time.
   */
  hook(event: string, input: Obj, signal?: AbortSignal): HookReply | Promise<HookReply> {
    const id = str(input.session_id);
    if (!id || this.#closed) return null;
    const live = this.#live(id);
    live.heardAt = this.#options.now();
    this.#heardAt = live.heardAt;
    switch (event) {
      case 'MessageDisplay':
        this.#display(live, input);
        break;
      case 'PermissionRequest':
        return this.#hold(live, input, signal);
    }
    return null;
  }

  #display(live: Live, input: Obj): void {
    const messageId = str(input.message_id);
    if (!messageId) return;
    const index = typeof input.index === 'number' ? input.index : 0;
    const delta = str(input.delta) ?? '';
    const last = live.batches.get(messageId);
    if (last !== undefined && index <= last) return; // a batch already taken
    // A held request stays: the text of the message that made the call can end after it (a
    // one-line text is drawn when its message ends), and a background subagent asks meanwhile.
    let message = live.messages.find((m) => m.id === messageId);
    if (!message) {
      message = {
        id: messageId,
        turnId: str(input.turn_id),
        text: '',
        final: false,
        at: this.#options.now(),
      };
      live.messages.push(message);
      while (live.messages.length > MESSAGES) {
        const gone = live.messages.shift();
        if (gone) live.batches.delete(gone.id);
      }
    }
    // A batch missed in between: the text has a gap; what follows it is whole.
    if (last !== undefined ? index > last + 1 : index > 0) {
      message.cut = true;
      message.tail = message.text.length;
    }
    live.batches.set(messageId, index);
    message.text += delta;
    if (message.text.length > MESSAGE_CHARS) {
      const removed = message.text.length - MESSAGE_CHARS;
      message.text = message.text.slice(removed);
      message.cut = true;
      message.tail = Math.max(0, (message.tail ?? 0) - removed);
    }
    message.final = input.final === true;
    message.at = this.#options.now();
    live.working = !message.final;
    live.since = live.working ? (live.since ?? message.at) : null;
    this.#changed(live);
  }

  #hold(live: Live, input: Obj, signal?: AbortSignal): Promise<HookReply> | HookReply {
    const tool = str(input.tool_name);
    if (!tool) return null;
    // A new request: the one held before went on (Claude Code shows one dialog at a time).
    this.#over(live, 'elsewhere');
    const toolInput = obj(input.tool_input) ?? {};
    const suggestions = arr(input.permission_suggestions).slice(0, 20);
    const at = this.#options.now();
    const card = cardOf(tool, toolInput, suggestions);
    const { kind } = card;
    const request: ChatRequest = {
      id: `r${at.toString(36)}${(++requestCounter).toString(36)}`,
      sessionId: live.id,
      ...card,
      mode: str(input.permission_mode),
      at,
      until: at + this.#options.holdMs,
    };
    if (kind === 'question' && (request.questions?.length ?? 0) === 0) return null;
    // Accepted by itself after a wait (the setting), or kept for a person by the never list.
    let verdict: AutoVerdict | null = null;
    try {
      verdict = kind === 'permission' ? (this.#options.auto?.(input) ?? null) : null;
    } catch (error) {
      console.error('vitrine: accepting a prompt by itself could not be decided:', error);
    }
    if (verdict?.accept) {
      const wait = Math.min(verdict.waitMs, Math.max(0, this.#options.holdMs - 1000));
      request.auto = { at: at + wait, rule: verdict.rule };
    } else if (verdict && verdict.why === 'never') request.autoNever = verdict.never ?? null;
    return new Promise<HookReply>((resolve) => {
      let settled = false;
      const held: Held = {
        request,
        input: toolInput,
        hookInput: input,
        suggestions,
        settle: (reply) => {
          if (settled) return;
          settled = true;
          resolve(reply);
        },
        timer: setTimeout(() => {
          if (live.held === held) this.#end(live, 'expired', null);
        }, this.#options.holdMs),
        sawWaiting: false,
        notWaiting: 0,
        autoTimer: null,
      };
      if (request.auto) {
        const delay = Math.max(0, request.auto.at - this.#options.now());
        held.autoTimer = setTimeout(() => this.#accept(live, held), delay);
      }
      live.held = held;
      this.#pending.add(live.id);
      // Claude Code gave up on the hook: the dialog was answered in the terminal, or it ended.
      signal?.addEventListener('abort', () => {
        if (live.held === held) this.#end(live, 'elsewhere', null);
      });
      if (signal?.aborted && live.held === held) this.#end(live, 'elsewhere', null);
      this.#startPoll();
      this.#changed(live);
      this.#options.notify?.([live.id]);
    });
  }

  /** The wait is over and nobody answered: the setting accepts it, once. */
  #accept(live: Live, held: Held): void {
    const auto = held.request.auto;
    if (live.held !== held || !auto) return;
    const input = held.hookInput;
    this.#end(live, 'auto', { kind: 'allow' }, output({ behavior: 'allow' }), auto.rule);
    try {
      this.#options.onAuto?.(input, auto.rule);
    } catch (error) {
      console.error('vitrine: an automatic answer could not be kept:', error);
    }
  }

  // --------------------------------------------- sessions through the Agent SDK

  /** From now on `source` answers for this Claude session, in place of the hooks. */
  adopt(sessionId: string, source: SdkSource): void {
    if (!this.#closed) this.#sdk.set(sessionId, source);
  }

  /** `source` answers for it no more; its pages are told what is left. */
  release(sessionId: string, source: SdkSource): void {
    if (this.#sdk.get(sessionId) !== source) return;
    this.#sdk.delete(sessionId);
    this.tell(sessionId);
  }

  /** Something changed that the session's pages show: one `live` event to each. */
  tell(sessionId: string): void {
    const listeners = this.#listeners.get(sessionId);
    if (!listeners || listeners.size === 0) return;
    const state = this.state(sessionId);
    for (const fn of listeners) fn(state);
  }

  #sdkHolding(requestId: string): SdkSource | undefined {
    return [...this.#sdk.values()].find((s) => s.requests().some((r) => r.id === requestId));
  }

  /** The owner's answer to a held request of either kind of session. */
  async respond(
    requestId: string,
    given: ChatAnswer,
    /** Vitrine answers while nobody is there (away-decline.ts), which keeps that itself. */
    { away = false }: { away?: boolean } = {},
  ): Promise<ChatAnswerResponse> {
    const asked = given.kind === 'deny' && !away && this.requests().find((r) => r.id === requestId);
    const call = asked && asked.kind === 'permission' ? this.callOf(requestId) : null;
    const source = this.#sdkHolding(requestId);
    const result = await (source ? source.answer(requestId, given) : this.answer(requestId, given));
    if (asked && call && given.kind === 'deny' && result.outcome === 'answered') {
      this.#options.onDenied?.(asked.sessionId, call, given.message ?? null);
    }
    return result;
  }

  /** The call a held request is about; null once it is over. */
  callOf(requestId: string): HeldCall | null {
    const source = this.#sdkHolding(requestId);
    if (source) return source.callOf(requestId);
    const live = [...this.#sessions.values()].find((l) => l.held?.request.id === requestId);
    if (!live?.held) return null;
    const { request, input, hookInput } = live.held;
    return { tool: request.tool, input, cwd: str(hookInput.cwd) };
  }

  /** Whether a page shows this session's chat now. */
  watched(sessionId: string): boolean {
    return (this.#listeners.get(sessionId)?.size ?? 0) > 0;
  }

  /** Not this prompt: it waits for a person, whatever the setting. */
  keep(requestId: string): boolean {
    const source = this.#sdkHolding(requestId);
    if (source) return source.keep(requestId);
    const live = [...this.#sessions.values()].find((l) => l.held?.request.id === requestId);
    const held = live?.held;
    if (!live || !held) return false;
    if (held.autoTimer) clearTimeout(held.autoTimer);
    held.autoTimer = null;
    held.request.auto = null;
    this.#changed(live);
    return true;
  }

  /** A held request ends because the session moved on without the owner's answer here. */
  #over(live: Live, how: ChatRequestEnd['how']): void {
    if (live.held) this.#end(live, how, null);
  }

  #end(
    live: Live,
    how: ChatRequestEnd['how'],
    answer: ChatAnswer | null,
    reply: HookReply = null,
    rule: AutoAcceptRule | null = null,
  ) {
    const held = live.held;
    if (!held) return null;
    live.held = null;
    this.#pending.delete(live.id);
    clearTimeout(held.timer);
    if (held.autoTimer) clearTimeout(held.autoTimer);
    held.settle(reply);
    const { request } = held;
    const ended: ChatRequestEnd = {
      id: request.id,
      kind: request.kind,
      tool: request.tool,
      target: request.target && clip(request.target, TARGET_CHARS),
      how,
      answer,
      at: this.#options.now(),
      ...(rule ? { rule } : {}),
    };
    live.ended = ended;
    if (live.endedTimer) clearTimeout(live.endedTimer);
    live.endedTimer = setTimeout(() => {
      if (live.ended === ended) {
        live.ended = null;
        this.#changed(live);
      }
    }, ENDED_MS);
    this.#changed(live);
    this.#options.notify?.([live.id]);
    if (this.#pending.size === 0) this.#stopPoll();
    return ended;
  }

  // ----------------------------------------------------------- the answers

  /**
   * The owner's answer to a hook's held request, as its decision (`respond` takes either kind's).
   * The "always" choice is one of
   * Claude Code's own suggestions, by index, echoed as it came; answers go to the questions asked.
   */
  answer(requestId: string, given: ChatAnswer): ChatAnswerResponse {
    const live = [...this.#sessions.values()].find((l) => l.held?.request.id === requestId);
    const held = live?.held;
    if (!live || !held) return { outcome: 'gone', ended: this.#endedFor(requestId) };
    const decision = decide(held, given);
    const ended = this.#end(live, 'answered', given, output(decision));
    return { outcome: 'answered', ended };
  }

  #endedFor(requestId: string): ChatRequestEnd | null {
    for (const live of this.#sessions.values()) {
      if (live.ended?.id === requestId) return live.ended;
    }
    for (const source of this.#sdk.values()) {
      const { ended } = source.state();
      if (ended?.id === requestId) return ended;
    }
    return null;
  }

  /** A hook call from this machine refused for a missing or wrong secret (chat-routes.ts). */
  refusedHook(why: string): void {
    this.#refused = { at: this.#options.now(), why };
  }

  /** What the hooks did since this server started, for GET /api/chat/hooks. */
  heard(): {
    startedAt: number;
    heardAt: number | null;
    refused: { at: number; why: string } | null;
  } {
    return { startedAt: this.#startedAt, heardAt: this.#heardAt, refused: this.#refused };
  }

  // ------------------------------------------------------------ the pages

  state(sessionId: string): ChatLiveState {
    const source = this.#sdk.get(sessionId);
    if (source) return source.state();
    const live = this.#sessions.get(sessionId);
    return {
      sessionId,
      working: live?.working ?? false,
      since: live?.since ?? null,
      messages: live ? live.messages.map((m) => ({ ...m })) : [],
      request: live?.held?.request ?? null,
      ended: live?.ended ?? null,
      heardAt: live?.heardAt ?? null,
      version: live?.version ?? 0,
    };
  }

  /** Every request held now, oldest first. */
  requests(): ChatRequest[] {
    return [...this.#pending]
      .flatMap((id) => {
        const request = this.#sessions.get(id)?.held?.request;
        return request ? [request] : [];
      })
      .concat([...this.#sdk.values()].flatMap((s) => s.requests()))
      .sort((a, b) => a.at - b.at);
  }

  subscribe(sessionId: string, fn: (state: ChatLiveState) => void): () => void {
    let set = this.#listeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.#listeners.set(sessionId, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) this.#listeners.delete(sessionId);
    };
  }

  /** Lets go of every held request (the server stops): Claude Code shows its own dialog. */
  close(): void {
    this.#closed = true;
    this.#stopPoll();
    for (const live of this.#sessions.values()) {
      if (live.held) this.#end(live, 'lost', null);
      if (live.endedTimer) clearTimeout(live.endedTimer);
    }
    this.#sdk.clear();
    this.#listeners.clear();
  }

  // ----------------------------------------------------------- internals

  #live(id: string): Live {
    let live = this.#sessions.get(id);
    if (live) {
      // Most recently heard last, so the longest quiet is let go first.
      this.#sessions.delete(id);
      this.#sessions.set(id, live);
      return live;
    }
    live = {
      id,
      working: false,
      since: null,
      messages: [],
      batches: new Map(),
      held: null,
      ended: null,
      endedTimer: null,
      heardAt: null,
      version: 0,
    };
    this.#sessions.set(id, live);
    if (this.#sessions.size > MAX_SESSIONS) {
      for (const [key, other] of this.#sessions) {
        if (this.#sessions.size <= MAX_SESSIONS) break;
        if (other.held || this.#listeners.has(key) || key === id) continue;
        if (other.endedTimer) clearTimeout(other.endedTimer);
        this.#sessions.delete(key);
      }
    }
    return live;
  }

  #changed(live: Live): void {
    live.version++;
    this.tell(live.id);
  }

  #startPoll(): void {
    if (this.#poll || !this.#options.status) return;
    this.#poll = setInterval(() => timed('chat poll', () => this.#check()), this.#options.pollMs);
  }

  #stopPoll(): void {
    if (this.#poll) clearInterval(this.#poll);
    this.#poll = null;
  }

  /** A dialog answered in the terminal leaves "waiting": once it said so and then twice not. */
  #check(): void {
    const status = this.#options.status;
    if (!status) return;
    for (const id of [...this.#pending]) {
      const live = this.#sessions.get(id);
      const held = live?.held;
      if (!live || !held) continue;
      let now: string | null = null;
      try {
        now = status(id);
      } catch {
        continue;
      }
      if (now === 'waiting') {
        held.sawWaiting = true;
        held.notWaiting = 0;
      } else if (held.sawWaiting && ++held.notWaiting >= 2) {
        this.#end(live, 'elsewhere', null);
      }
    }
  }
}
