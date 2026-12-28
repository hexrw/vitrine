// The helper's panel as plain data: the server's events applied to the conversation, the lines a
// panel shows in order (how the conversation began, the messages, the note once the quiet time has
// passed), what a tool did in words, how an answer ended, and whether a message can go now.
import type {
  HelperEarlier,
  HelperEvent,
  HelperMessage,
  HelperState,
  HelperStep,
  StartWhere,
} from '@shared/types';
import { stamp } from './format';
import { HELPER_STEP, HELPER_TEXT } from './glossary-helper';

/**
 * The questions an empty chat offers: a newcomer's while Vitrine knows no session and runs none;
 * the usual ones otherwise, and until both lists are read (`undefined`).
 */
export function suggestionsFor(
  known: number | undefined,
  hosted: number | undefined,
): readonly string[] {
  return known === 0 && hosted === 0 ? HELPER_TEXT.firstSuggestions : HELPER_TEXT.suggestions;
}

/** How far the panel stands from the window's bottom, in px, with nothing under it to keep free. */
export const HELPER_CORNER = 16;

/**
 * How far the panel stands from the window's bottom: over the page's message box with 8 px between
 * them, when the box is at the window's foot. Never past the window's middle, whatever is written.
 */
export function helperBottom(height: number, box: { top: number; bottom: number } | null): number {
  if (!box || height - box.bottom > 160) return HELPER_CORNER;
  const over = Math.round(height - box.top + 8);
  return Math.max(HELPER_CORNER, Math.min(over, Math.round(height / 2)));
}

/** The complete lines of a stream's text so far, and what is left for the next read. */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';
  return { lines: parts.filter((l) => l.trim() !== ''), rest };
}

/** One line of the stream as an event; null for anything else. */
export function parseEvent(line: string): HelperEvent | null {
  try {
    const value: unknown = JSON.parse(line);
    if (!value || typeof value !== 'object') return null;
    const t = (value as { t?: unknown }).t;
    return t === 'state' || t === 'message' || t === 'text' || t === 'navigate' || t === 'ping'
      ? (value as HelperEvent)
      : null;
  } catch {
    return null;
  }
}

function withMessage(
  state: HelperState,
  id: string,
  change: (m: HelperMessage) => HelperMessage,
): HelperState {
  const conversation = state.conversation;
  if (!conversation) return state;
  let found = false;
  const messages = conversation.messages.map((m) => {
    if (m.id !== id) return m;
    found = true;
    return change(m);
  });
  return found ? { ...state, conversation: { ...conversation, messages } } : state;
}

/** The panel's state after an event from the server. */
export function applyEvent(state: HelperState | null, event: HelperEvent): HelperState | null {
  switch (event.t) {
    case 'state':
      return event.state;
    case 'message':
      return state ? withMessage(state, event.message.id, () => event.message) : state;
    case 'text':
      return state
        ? withMessage(state, event.message, (m) =>
            m.state === 'answering' ? { ...m, text: m.text + event.text } : m,
          )
        : state;
    default:
      return state;
  }
}

/** Where a proposed session starts, as its card says: the dialog's own choice, else the folder. */
export function cardWhere(where: StartWhere | null | undefined, folder: string | null): string {
  if (!where) return folder ?? '';
  if (where.kind === 'new') return where.folder ? HELPER_TEXT.card.newWorktreeIn(where.folder) : '';
  if (where.kind === 'worktree') return where.worktree ?? '';
  return where.folder ?? '';
}

/** A tool's quiet line. */
export function stepLabel(step: HelperStep): string {
  const count = step.count ?? null;
  const subject = step.subject ?? null;
  let line: string;
  switch (step.tool) {
    case 'find_sessions':
      line = HELPER_STEP.find_sessions(count, subject);
      break;
    case 'get_session':
      line = HELPER_STEP.get_session(subject);
      break;
    case 'open_page':
      line = HELPER_STEP.open_page(subject);
      break;
    case 'list_settings':
      line = HELPER_STEP.list_settings(count);
      break;
    case 'change_settings':
      line = HELPER_STEP.change_settings(count);
      break;
    case 'reset_settings':
      line = HELPER_STEP.reset_settings(count);
      break;
    case 'undo_last_change':
      line = HELPER_STEP.undo_last_change;
      break;
    case 'propose_new_session':
      line = HELPER_STEP.propose_new_session;
      break;
    case 'propose_session_action':
      line = HELPER_STEP.propose_session_action(subject);
      break;
    case 'list_projects':
      line = HELPER_STEP.list_projects(count);
      break;
    case 'list_project_sections':
      line = HELPER_STEP.list_project_sections(count, subject);
      break;
    case 'propose_section_change':
      line = HELPER_STEP.propose_section_change(subject);
      break;
    case 'list_todo':
      line = HELPER_STEP.list_todo(count);
      break;
    case 'list_inbox':
      line = HELPER_STEP.list_inbox(count);
      break;
    case 'mark_inbox':
      line = HELPER_STEP.mark_inbox(count, subject);
      break;
    case 'create_reminder':
      line = HELPER_STEP.create_reminder(subject);
      break;
    case 'search_guide':
      line = HELPER_STEP.search_guide(count, subject);
      break;
    case 'read_guide':
      line = HELPER_STEP.read_guide(subject);
      break;
    case 'list_skills':
      line = HELPER_STEP.list_skills(count);
      break;
    case 'list_plugins':
      line = HELPER_STEP.list_plugins(count);
      break;
    case 'usage_summary':
      line = HELPER_STEP.usage_summary(count);
      break;
    case 'usage_now':
      line = HELPER_STEP.usage_now(count);
      break;
    default:
      line = HELPER_STEP.other(step.tool);
  }
  return step.failed ? HELPER_STEP.failed(line) : line;
}

/**
 * A time as the panel says it: the clock time today, otherwise with its day ("14:02", "9 Dec,
 * 2:02 PM"), by the clock and date-format settings as every other time.
 */
export function clockOf(ms: number, now: number): string {
  return stamp(ms, now);
}

/** Dollars at list price, as the header shows them. */
export const money = (usd: number): string =>
  usd > 0 && usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`;

export type HelperItem =
  | { kind: 'start'; text: string; previous: HelperEarlier | null }
  | { kind: 'message'; message: HelperMessage; answering: boolean }
  | { kind: 'fresh'; text: string; conversation: string };

/** What the panel shows, top to bottom. */
export function helperItems(state: HelperState | null): HelperItem[] {
  const conversation = state?.conversation;
  if (!state || !conversation) return [];
  const items: HelperItem[] = [];
  const minutes = state.quietMinutes;
  const start =
    conversation.start === 'quiet'
      ? HELPER_TEXT.startedFresh(minutes)
      : conversation.start === 'summary'
        ? HELPER_TEXT.startedSummary(minutes)
        : conversation.start === 'new'
          ? HELPER_TEXT.startedNew
          : conversation.start === 'continued'
            ? HELPER_TEXT.startedContinued
            : null;
  if (start && (conversation.messages.length > 0 || conversation.previous)) {
    items.push({ kind: 'start', text: start, previous: conversation.previous ?? null });
  }
  for (const message of conversation.messages) {
    items.push({ kind: 'message', message, answering: state.answering === message.id });
  }
  if (state.freshNext) {
    items.push({
      kind: 'fresh',
      text:
        state.afterQuiet === 'summary'
          ? HELPER_TEXT.freshNextSummary(minutes)
          : HELPER_TEXT.freshNext(minutes),
      conversation: conversation.id,
    });
  }
  return items;
}

/** How an answer ended, when not as usual. */
export function endNote(
  message: HelperMessage,
): { kind: 'cut' | 'stopped' | 'failed'; text: string } | null {
  switch (message.state) {
    case 'cut':
      return { kind: 'cut', text: HELPER_TEXT.cut };
    case 'stopped':
      return { kind: 'stopped', text: HELPER_TEXT.stopped };
    case 'failed':
      return { kind: 'failed', text: message.error || HELPER_TEXT.failed };
    default:
      return null;
  }
}

/** Whether a message's changes can still be put back from its Undo. */
export function undoable(message: Pick<HelperMessage, 'changes'>): boolean {
  return message.changes.some((c) => !c.undone && !c.revert);
}

/** Why a message cannot go now, in words; null when it can. */
export function cannotSend(state: HelperState | null, text: string, now: number): string | null {
  if (!state || !text.trim() || state.answering) return '';
  if (state.problem) return state.problem;
  if (state.today.costUsd >= state.today.capUsd) {
    return HELPER_TEXT.capReached(money(state.today.capUsd));
  }
  if (state.limit?.status === 'reached' && (state.limit.resetsAt ?? Infinity) > now) {
    return HELPER_TEXT.limitReached(
      state.limit.resetsAt ? clockOf(state.limit.resetsAt, now) : null,
    );
  }
  return null;
}

/** What Enter does with what is typed: send it, keep it to send when the answer ends, or neither. */
export type Submit =
  | { kind: 'send'; text: string }
  | { kind: 'wait'; text: string }
  | { kind: 'keep'; why: string | null };

/**
 * Enter on the input. While an answer is being written the message waits on the page, one at a
 * time, and goes when the answer ends; otherwise it goes now unless something stops it.
 */
export function submitOf(
  state: HelperState | null,
  text: string,
  waiting: string | null,
  now: number,
): Submit {
  const words = text.trim();
  if (!state || !words) return { kind: 'keep', why: null };
  if (state.answering) {
    return waiting === null
      ? { kind: 'wait', text: words }
      : { kind: 'keep', why: HELPER_TEXT.oneWaiting };
  }
  const blocked = cannotSend(state, words, now);
  return blocked === null ? { kind: 'send', text: words } : { kind: 'keep', why: blocked || null };
}

/**
 * The waiting message once the answer before it has ended: it goes, or it comes back to the input
 * when it cannot go (the day's limit, the usage limit); null while it still waits.
 */
export function releaseOf(
  state: HelperState | null,
  waiting: string | null,
  now: number,
): { kind: 'send' | 'back'; text: string } | null {
  if (waiting === null || !state || state.answering) return null;
  return cannotSend(state, waiting, now) === null
    ? { kind: 'send', text: waiting }
    : { kind: 'back', text: waiting };
}

/** The input once a waiting message comes back to it (Edit, Stop, Esc): that message first. */
export function backToInput(input: string, waiting: string): string {
  return input.trim() ? `${waiting}\n${input}` : waiting;
}
