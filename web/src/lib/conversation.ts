// The chat view's logic (docs/chat.md): the conversation held by the page (the server's answers
// merged by cursor, older pages added, results put on their calls), the window of rows drawn,
// the prompts sent and not yet seen in the transcript, the prompt box's history and state.
// Plain data only: the components are in features/chat/.
import { unlanded, withoutPasteMarks } from '@shared/chat';
import type {
  ChatCallItem,
  ChatItem,
  ChatLiveLine,
  ChatLiveMessage,
  ChatPromptItem,
  ChatResultItem,
  ConversationResponse,
} from '@shared/types';
import { asksTrust } from './hosted';

export interface HeldConversation {
  sessionId: string;
  /** The cursor of the last answer. */
  seq: number;
  /** Prompts, text, calls and notes, in the transcript's order. */
  items: ChatItem[];
  /** Results whose call is not held yet (an older page will bring it), by call id. */
  results: Record<string, ChatResultItem>;
  /** Where the items held start: older ones come from here; null at the transcript's start. */
  from: number | null;
  missing: boolean;
}

const order = (a: ChatItem, b: ChatItem) => a.pos - b.pos || a.sub - b.sub;

function withResult(call: ChatCallItem, result: ChatResultItem): ChatCallItem {
  return {
    ...call,
    state: result.state,
    endAt: result.endAt,
    output: result.output,
    outputLines: result.outputLines,
    images: result.images,
    resultPos: result.images > 0 ? result.pos : null,
    agentId: result.agentId ?? call.agentId,
  };
}

/** Upserts items by id, puts results on their calls, keeps the rest of the results for later. */
function put(
  base: readonly ChatItem[],
  results: Record<string, ChatResultItem>,
  incoming: readonly ChatItem[],
): { items: ChatItem[]; results: Record<string, ChatResultItem> } {
  const byId = new Map(base.map((item) => [item.id, item]));
  const waiting = { ...results };
  for (const item of incoming) {
    if (item.kind === 'result') waiting[item.callId] = item;
    else byId.set(item.id, item);
  }
  for (const [callId, result] of Object.entries(waiting)) {
    const call = byId.get(callId);
    if (call?.kind !== 'call') continue;
    // A result newer than the call's own state: the call has ended since.
    if (call.state === 'running' || call.output === null)
      byId.set(callId, withResult(call, result));
    delete waiting[callId];
  }
  return { items: [...byId.values()].sort(order), results: waiting };
}

/** The server's answer merged into what the page holds. */
export function mergeConversation(
  held: HeldConversation | undefined,
  answer: ConversationResponse,
): HeldConversation {
  if (answer.missing) {
    return {
      sessionId: answer.sessionId,
      seq: answer.seq,
      items: [],
      results: {},
      from: null,
      missing: true,
    };
  }
  const same = held !== undefined && held.sessionId === answer.sessionId && !held.missing;
  if (!held || !same || answer.reset) {
    // Older pages the page read stay, when they lie before what the server answered from.
    const keep =
      held && same && answer.from !== null
        ? held.items.filter((i) => i.pos < (answer.from ?? 0))
        : [];
    const merged = put(keep, held && same ? held.results : {}, answer.items);
    return {
      sessionId: answer.sessionId,
      seq: answer.seq,
      ...merged,
      from: keep.length > 0 && held ? held.from : answer.from,
      missing: false,
    };
  }
  const merged = put(held.items, held.results, answer.items);
  return { ...held, seq: answer.seq, ...merged };
}

/** An older page added in front. */
export function addOlder(held: HeldConversation, older: ConversationResponse): HeldConversation {
  if (older.missing) return { ...held, from: null };
  const merged = put(held.items, held.results, older.items);
  return { ...held, ...merged, from: older.from };
}

// ------------------------------------------------------------------- rows

export type ChatRow =
  | { kind: 'item'; key: string; item: ChatItem }
  | { kind: 'live'; key: string; message: ChatLiveMessage }
  | { kind: 'sent'; key: string; sent: SentPrompt }
  /** What a session through the Agent SDK says beside its messages (lib/chat-lines.ts). */
  | { kind: 'line'; key: string; line: ChatLiveLine };

/**
 * What the view draws, in order: the transcript's items, then the prompts sent from here that it
 * does not hold yet, then the lines Claude Code drew that it does not hold yet.
 */
export function chatRows(
  held: HeldConversation | undefined,
  live: readonly ChatLiveMessage[],
  sent: readonly SentPrompt[],
  { now, busy }: { now: number; busy: boolean },
): ChatRow[] {
  const items = held?.items ?? [];
  const rows: ChatRow[] = items.map((item) => ({ kind: 'item', key: item.id, item }));
  for (const s of waitingPrompts(sent, items)) {
    rows.push({ kind: 'sent', key: `sent:${s.id}`, sent: s });
  }
  for (const message of unlanded(live, items, { now, busy })) {
    rows.push({ kind: 'live', key: `live:${message.id}`, message });
  }
  return rows;
}

// ----------------------------------------------------------------- window

/** Rows drawn at first, and how many more each time the top is reached. */
export const WINDOW = 80;
export const WINDOW_STEP = 60;
/** Past this many rows drawn, following the end lets the oldest go again. */
export const WINDOW_MAX = 400;

/**
 * The first row drawn. It holds still as rows come at the end, unless the view follows the end
 * and too many are drawn; `grow` draws WINDOW_STEP more at the top. Rows `owed` by a grow that
 * reached the top of what was held are drawn as soon as an older page brings them in front.
 */
export function windowStart(
  start: number | null,
  count: number,
  { atEnd, grow = false, owed = 0 }: { atEnd: boolean; grow?: boolean; owed?: number },
): number {
  if (start === null) return Math.max(0, count - WINDOW);
  let next = Math.min(start, count);
  if (grow) next = Math.max(0, next - WINDOW_STEP);
  else if (atEnd) {
    if (count - next > WINDOW_MAX) next = count - WINDOW;
  } else if (owed > 0) next = Math.max(0, next - owed);
  return Math.max(0, next);
}

/**
 * Whether the window may hold on to its first row: once something of the transcript is read. What
 * Claude draws now can reach the page before it, and is always the end: held on to, all that is read
 * after it would stand above the window, with nothing to scroll that would bring it in.
 */
export const holdsStart = (held: HeldConversation | undefined): boolean =>
  held !== undefined && held.items.length > 0;

/**
 * The window grown at the top: its new first row, and how many of the WINDOW_STEP rows it could
 * not draw because they are not held yet. Those are owed: the older page read now brings them.
 */
export function growWindow(start: number): { start: number; owed: number } {
  const next = Math.max(0, start - WINDOW_STEP);
  return { start: next, owed: WINDOW_STEP - (start - next) };
}

/** The window reaches the rows held at the top: older ones must be read first. */
export const needsOlder = (start: number, held: HeldConversation | undefined): boolean =>
  start <= WINDOW_STEP && held?.from !== null && held !== undefined && !held.missing;

// --------------------------------------------------------- the prompt box

/** A prompt sent from the page, until the transcript shows it. */
export interface SentPrompt {
  id: number;
  text: string;
  at: number;
  /** Sent while Claude worked: Claude Code queues it. */
  queued: boolean;
  /** Sent with Send now, so Send again is too. */
  now?: boolean;
  state: 'sending' | 'sent' | 'failed';
  error?: string;
  /** The press's one-time id (src/lib/send-once.ts), kept for Send again. */
  sendId?: string;
  /** What the transcript will hold in place of `text`, when its images went as images. */
  says?: string;
  /** Its id in the transcript, when the server said one (a session through the Agent SDK). */
  uuid?: string;
  /** The prompt its session was started with, while Claude starts (lib/first-prompt.ts). */
  starting?: boolean;
}

/** A sent prompt's words, as the transcript and the queue hold them. */
export const sentWords = (s: Pick<SentPrompt, 'text' | 'says'>): string => s.says ?? s.text;

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The prompts sent from here that the transcript does not show yet (or that failed). Matched by
 * their words, white space and Claude Code's paste markers aside: a multi-line prompt is typed as
 * a paste and comes back between them.
 */
export function waitingPrompts(
  sent: readonly SentPrompt[],
  items: readonly ChatItem[],
): SentPrompt[] {
  const prompts = items.filter((i): i is ChatPromptItem => i.kind === 'prompt');
  const used = new Set<string>();
  return sent.filter((s) => {
    if (s.state === 'failed') return true;
    const text = flat(withoutPasteMarks(sentWords(s)));
    const seen = prompts.find(
      (p) =>
        !used.has(p.id) &&
        (p.at === null || p.at >= s.at - 5000) &&
        ((s.uuid !== undefined && p.id.startsWith(`${s.uuid}:`)) ||
          flat(withoutPasteMarks(p.text)) === text),
    );
    if (!seen) return true;
    used.add(seen.id);
    return false;
  });
}

/**
 * The prompts sent from here that Claude Code put back in its own input box: it does on an
 * interrupt before its turn answered, and the next prompt typed would then be added to them. The
 * newest ones whose texts, joined, are the draft (white space aside); none when it holds something
 * else.
 */
export function restoredPrompts(draft: string, sent: readonly SentPrompt[]): SentPrompt[] {
  const bare = (text: string) => text.replace(/\s+/g, '');
  const want = bare(draft);
  if (!want) return [];
  const out = sent.filter((s) => s.state === 'sent');
  for (let k = 1; k <= out.length; k++) {
    const newest = out.slice(-k);
    if (bare(newest.map((s) => s.text).join('')) === want) return newest;
  }
  return [];
}

/** Prompts to step through with the up arrow, newest first: sent here, then the transcript's. */
export function promptHistory(items: readonly ChatItem[], sent: readonly SentPrompt[]): string[] {
  const out: string[] = [];
  const add = (text: string) => {
    const t = text.trim();
    if (t && !out.includes(t)) out.push(t);
  };
  for (let i = sent.length - 1; i >= 0; i--) add(sent[i]?.text ?? '');
  for (let i = items.length - 1; i >= 0 && out.length < 50; i--) {
    const item = items[i];
    if (item?.kind === 'prompt') add(item.text);
  }
  return out.slice(0, 50);
}

/** The history entry the up (-1 older) or down (+1 newer) arrow moves to; null past the newest. */
export function historyStep(at: number | null, by: 1 | -1, length: number): number | null {
  if (length === 0) return null;
  if (at === null) return by === -1 ? 0 : null;
  const next = at - by;
  if (next < 0) return null;
  return Math.min(next, length - 1);
}

export type BoxState =
  /** Vitrine does not run the session, or it runs elsewhere: nothing can be typed into it here. */
  | 'not-hosted'
  /** No session daemon answers. */
  | 'no-daemon'
  /** Sleeping: sending wakes it first. */
  | 'asleep'
  /** Claude works: a prompt sent now is queued, as typing would. */
  | 'busy'
  /** Claude waits on a dialog: answer it first. */
  | 'waiting'
  /** Claude Code asks whether to trust the folder: only the terminal answers it. */
  | 'trust'
  | 'ready';

export function boxState(
  hosted: {
    state: string;
    status: string | null;
    dialog?: string | null;
    liveElsewhere?: boolean;
  } | null,
  daemon: boolean,
): BoxState {
  if (!hosted) return 'not-hosted';
  // Asleep here while its Claude session runs elsewhere: a wake would be refused.
  if (hosted.state !== 'running' && hosted.liveElsewhere) return 'not-hosted';
  if (!daemon) return 'no-daemon';
  if (hosted.state !== 'running') return 'asleep';
  if (hosted.status === 'busy') return 'busy';
  if (hosted.status === 'waiting') return 'waiting';
  if (asksTrust(hosted)) return 'trust';
  return 'ready';
}

/** The prompt box sends in this state. */
export const canSend = (state: BoxState): boolean =>
  state === 'ready' || state === 'busy' || state === 'asleep';

/** A slash command typed: sent as typed (Claude Code runs it). */
export const isCommand = (text: string): boolean => /^\/[\w:.-]+/.test(text.trim());

// ------------------------------------------------------------------- text

const FENCE = /^\s*(```|~~~)/;
/** Lines that start a block of their own in Markdown: a list item, a heading, a quote, a table. */
const BLOCK_START = /^\s*([-*+]\s|\d+[.)]\s|#{1,6}\s|>|\|)/;

/**
 * Claude's text as the chat shows it: a single line break stays a break, as on Claude Code's own
 * screen, where Markdown would join the two lines. Code fences, tables and lines that start a
 * block of their own are left as they are.
 */
export function hardBreaks(text: string): string {
  const lines = text.split('\n');
  let fenced = false;
  return lines
    .map((line, i) => {
      if (FENCE.test(line)) {
        fenced = !fenced;
        return line;
      }
      const next = lines[i + 1];
      const keep =
        fenced ||
        next === undefined ||
        line.trim() === '' ||
        next.trim() === '' ||
        FENCE.test(next) ||
        BLOCK_START.test(next) ||
        /^\s*\|/.test(line) ||
        / {2}$|\\$/.test(line);
      return keep ? line : `${line}  `;
    })
    .join('\n');
}
