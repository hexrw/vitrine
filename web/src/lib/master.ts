// The Master page as plain data: the server's events applied to the chat, what a tool did in
// words, how an answer ended, whether a message can go, the @ that picks a session in the box,
// what a card says and its button, and the cold-send question before Send as mine. Its acts as
// lines of a session's Activity are in master-activity.ts, which loads with that panel.
import { type ColdRule, coldSend } from '@shared/cold-send';
import type {
  HelperStep,
  MasterCard,
  MasterEvent,
  MasterMessage,
  MasterState,
} from '@shared/types';
import { CARD, CARD_TITLE, MASTER_STEP, MASTER_TEXT } from './glossary-master';
import { cardWhere, clockOf, stepLabel as helperStepLabel, money } from './helper';

export { clockOf, money };

/** One line of the stream as an event; null for anything else. */
export function parseEvent(line: string): MasterEvent | null {
  try {
    const value: unknown = JSON.parse(line);
    if (!value || typeof value !== 'object') return null;
    const t = (value as { t?: unknown }).t;
    return t === 'state' || t === 'message' || t === 'text' || t === 'navigate' || t === 'ping'
      ? (value as MasterEvent)
      : null;
  } catch {
    return null;
  }
}

function withMessage(
  state: MasterState,
  id: string,
  change: (m: MasterMessage) => MasterMessage,
  add: MasterMessage | null = null,
): MasterState {
  const conversation = state.conversation;
  if (!conversation) return state;
  let found = false;
  const messages = conversation.messages.map((m) => {
    if (m.id !== id) return m;
    found = true;
    return change(m);
  });
  if (!found && add) messages.push(add);
  return found || add ? { ...state, conversation: { ...conversation, messages } } : state;
}

/** The page's state after an event from the server. */
export function applyEvent(state: MasterState | null, event: MasterEvent): MasterState | null {
  switch (event.t) {
    case 'state':
      return event.state;
    case 'message':
      return state
        ? withMessage(state, event.message.id, () => event.message, event.message)
        : state;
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

/** A tool's quiet line: the master's own words, the helper's for the tools it shares. */
export function stepLabel(step: HelperStep): string {
  const count = step.count ?? null;
  const subject = step.subject ?? null;
  let line: string;
  switch (step.tool) {
    case 'list_sessions':
      line = MASTER_STEP.list_sessions(count, subject);
      break;
    case 'read_conversation':
      line = MASTER_STEP.read_conversation(subject);
      break;
    case 'search_conversation':
      line = MASTER_STEP.search_conversation(subject, count);
      break;
    case 'start_session':
      line = MASTER_STEP.start_session(subject);
      break;
    case 'wake':
    case 'sleep':
    case 'stop':
    case 'compact':
    case 'archive':
    case 'keep_awake':
    case 'rename':
      line = MASTER_STEP.act(step.tool, subject);
      break;
    default:
      return helperStepLabel(step);
  }
  return step.failed ? `${line} (refused)` : line;
}

/** How an answer ended, when not as usual. */
export function endNote(
  message: MasterMessage,
): { kind: 'cut' | 'stopped' | 'failed'; text: string } | null {
  switch (message.state) {
    case 'cut':
      return { kind: 'cut', text: MASTER_TEXT.cut };
    case 'stopped':
      return { kind: 'stopped', text: message.error || MASTER_TEXT.stopped };
    case 'failed':
      return { kind: 'failed', text: message.error || MASTER_TEXT.failed };
    default:
      return null;
  }
}

/** Why a message to the master cannot go now, in words; '' when nothing is typed; null when it can. */
export function cannotSend(state: MasterState | null, text: string, now: number): string | null {
  if (!state || !text.trim() || state.answering) return '';
  if (state.acts === 'off') return MASTER_TEXT.actsOff;
  if (state.problem) return state.problem;
  if (state.today.costUsd >= state.today.capUsd) {
    return MASTER_TEXT.capReached(money(state.today.capUsd));
  }
  if (state.limit?.status === 'reached' && (state.limit.resetsAt ?? Infinity) > now) {
    return MASTER_TEXT.limitReached(
      state.limit.resetsAt ? clockOf(state.limit.resetsAt, now) : null,
    );
  }
  return null;
}

// ------------------------------------------------------------------- the @ pick

/** An @ being typed right before the caret: where it starts and the words after it. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(before);
  if (!match) return null;
  const start = before.length - (match[2]?.length ?? 0) - 1;
  return { start, query: match[2] ?? '' };
}

/** The text once a picked session's @ is taken out of it (the pick shows as a chip instead). */
export function withoutMention(
  text: string,
  mention: { start: number; query: string },
): { text: string; caret: number } {
  const end = mention.start + 1 + mention.query.length;
  const next = `${text.slice(0, mention.start)}${text.slice(end)}`.replace(/ {2,}/g, ' ');
  return { text: next, caret: mention.start };
}

export interface Pickable {
  id: string;
  title: string;
  project: string | null;
  state: string;
  status: string | null;
}

/** Sessions for the @ list: those whose title or project holds every word, at most `max`. */
export function pickMatches<T extends Pickable>(
  sessions: readonly T[],
  query: string,
  picked: readonly string[],
  max = 8,
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return sessions
    .filter((s) => !picked.includes(s.id))
    .filter((s) => {
      const text = `${s.title} ${s.project ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .slice(0, max);
}

/** What Enter (or ⌥Enter) does with what is typed. */
export type Submit =
  | { kind: 'send'; text: string; picks: string[] }
  | { kind: 'direct'; text: string; session: string }
  | { kind: 'keep'; why: string | null };

export function submitOf(
  state: MasterState | null,
  text: string,
  picks: readonly string[],
  asMine: boolean,
  now: number,
): Submit {
  const words = text.trim();
  if (!words) return { kind: 'keep', why: null };
  if (asMine) {
    const [only] = picks;
    if (picks.length !== 1 || !only) return { kind: 'keep', why: MASTER_TEXT.sendAsMineHint };
    return { kind: 'direct', text: words, session: only };
  }
  const blocked = cannotSend(state, words, now);
  if (blocked === null) return { kind: 'send', text: words, picks: [...picks] };
  return { kind: 'keep', why: blocked || null };
}

/** Before Send as mine: whether to ask first, as the chat's box does (src/shared/cold-send.ts). */
export function directCold(
  target: Parameters<typeof coldSend>[0] | null,
  now: number,
  rule: ColdRule,
): { confirm: boolean; tokens: number | null; asleep: boolean } {
  if (!target) return { confirm: false, tokens: null, asleep: false };
  const cold = coldSend(target, now, rule);
  return { confirm: cold.confirm, tokens: cold.tokens, asleep: cold.asleep };
}

// ------------------------------------------------------------------- cards

/** A card's title. */
export function cardTitle(card: MasterCard): string {
  if (card.kind === 'archive' && card.on === false) return CARD.bringBack(card.target?.title ?? '');
  if (card.kind === 'keep_awake' && card.on === false)
    return CARD.letSleep(card.target?.title ?? '');
  const title = card.target?.title ?? card.start?.title ?? '';
  return CARD_TITLE[card.kind](title);
}

/** The card's button. */
export function cardPress(card: MasterCard): string {
  if (card.kind === 'archive' && card.on === false) return CARD.unarchive;
  if (card.kind === 'keep_awake' && card.on === false) return CARD.keepAwakeOff;
  return CARD.press[card.kind];
}

const thousands = (n: number) => `${Math.round(n / 1000).toLocaleString('en')}k`;

/** What a card will do, field by field: the exact target and what it types or sets. */
export function cardLines(card: MasterCard): [string, string][] {
  const lines: [string, string | null | undefined][] = [];
  if (card.target?.project) lines.push([CARD.project, card.target.project]);
  const s = card.start;
  if (s) {
    lines.push([CARD.project, s.projectName]);
    lines.push([CARD.where, cardWhere(s.where, s.folder) || s.folder]);
    lines.push([CARD.ticket, s.ticket]);
    if (card.kind === 'start') lines.push([CARD.titleField, s.title]);
    lines.push([CARD.prompt, s.prompt]);
    lines.push([CARD.model, s.model ? MASTER_TEXT.model(s.model) : CARD.modelDefault]);
  }
  if (card.rename) {
    lines.push([CARD.from, card.rename.from]);
    lines.push([CARD.to, card.rename.to]);
  }
  if (card.kind === 'compact') lines.push([CARD.focus, card.focus]);
  if (card.cold) lines.push(['', CARD.cold(card.cold.tokens ? thousands(card.cold.tokens) : null)]);
  return lines.filter((l): l is [string, string] => typeof l[1] === 'string' && l[1] !== '');
}

/** What the card's foot says: how it was decided, or why it waits. */
export function cardStatus(card: MasterCard, now: number): string {
  if (card.state === 'open') return card.why ? CARD.why(card.why) : CARD.state.open;
  if (card.state === 'done' && card.decidedBy === 'asked-now') return CARD.doneNow;
  const at = card.decidedAt ? ` · ${clockOf(card.decidedAt, now)}` : '';
  const said = card.state === 'stale' || card.state === 'failed' ? card.outcome : null;
  return `${CARD.state[card.state]}${said ? `: ${said}` : ''}${at}`;
}

/** The cards a person can still press, in a message: the ones the keys reach first. */
export const pressable = (card: MasterCard): boolean =>
  card.state === 'open' || card.state === 'failed';
