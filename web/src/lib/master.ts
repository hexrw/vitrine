// The Master page as plain data: the server's events applied to the chat, what a tool did in
// words, how an answer ended, whether a message can go, the @ that picks a session in the box,
// what a card says and its button, and the cold-send question before Send as mine. Its acts as
// lines of a session's Activity are in master-activity.ts, which loads with that panel.
import { type ColdRule, coldSend } from '@shared/cold-send';
import { BACKINGS } from '@shared/start-options';
import type {
  ChatAnswer,
  HelperRow,
  HelperStep,
  HostedSession,
  MasterActs,
  MasterCard,
  MasterEvent,
  MasterMessage,
  MasterNote,
  MasterState,
  MasterTarget,
} from '@shared/types';
import { CARD as CHAT_CARD } from './glossary-chat';
import { CARD, CARD_TITLE, MASTER_STEP, MASTER_TEXT, NOTE } from './glossary-master';
import { cardWhere, clockOf, stepLabel as helperStepLabel, money } from './helper';
import { activeAtOf, type StateKey, stateOf } from './terminal-list';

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
    case 'recall':
      line = MASTER_STEP.recall(subject, count);
      break;
    case 'forget':
      line = MASTER_STEP.forget(subject);
      break;
    case 'search_conversation':
      line = MASTER_STEP.search_conversation(subject, count);
      break;
    case 'read_answer':
      line = MASTER_STEP.read_answer(subject);
      break;
    case 'session_card':
      line = MASTER_STEP.session_card(subject);
      break;
    case 'session_changes':
      line = MASTER_STEP.session_changes(subject, count);
      break;
    case 'list_answers':
      line = MASTER_STEP.list_answers(subject, count);
      break;
    case 'list_teams':
      line = MASTER_STEP.list_teams(count);
      break;
    case 'waiting_on_me':
      line = MASTER_STEP.waiting_on_me(count);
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
    case 'send':
    case 'answer_question':
    case 'answer_permission':
    case 'answer_plan':
    case 'team':
    case 'team_act':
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

// The @ pick (a session as a chip) is the prompt box's: lib/prompt-box.ts.
export { mentionAt, type Pickable, pickMatches, withoutMention } from './prompt-box';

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
  const targets = card.send?.targets ?? [];
  if (card.kind === 'send' && card.pending && card.state === 'open') {
    return CARD.sendWhenIdle(card.target?.title ?? targets[0]?.target.title ?? '');
  }
  if (card.kind === 'send' && targets.length > 1) return CARD.sendSeveral(targets.length);
  if (card.kind === 'send' && !card.target && targets[0])
    return CARD_TITLE.send(targets[0].target.title);
  if (card.kind === 'archive' && card.on === false) return CARD.bringBack(card.target?.title ?? '');
  if (card.kind === 'keep_awake' && card.on === false)
    return CARD.letSleep(card.target?.title ?? '');
  if (card.team?.act) return CARD.teamAct[card.team.act].title(card.team.name);
  const title = card.target?.title ?? card.start?.title ?? card.team?.name ?? '';
  return CARD_TITLE[card.kind](title);
}

/** A note's heading: what a watch or an event rule posted, about which session. */
export function noteTitle(note: MasterNote): string {
  const title = note.target.title;
  switch (note.kind) {
    case 'reply':
      return NOTE.reply(title);
    case 'question':
      return NOTE.question(title);
    case 'waiting':
      return NOTE.waiting(title);
    case 'failed':
      return NOTE.failed(title);
    case 'heavy':
      return NOTE.heavy(title);
    case 'cache':
      return NOTE.cache(title);
    case 'told':
      return NOTE.told(title);
    case 'asked':
      return NOTE.asked(title);
    default:
      return NOTE.ended(title);
  }
}

/** Under a session's question to the master: a line, and the answer once there is one. */
export function askedAnswer(message: MasterMessage): { line: string; text: string | null } | null {
  if (message.note?.kind !== 'asked') return null;
  if (message.state === 'answering') return { line: NOTE.answering, text: null };
  const text = message.state === 'done' ? message.text.trim() : '';
  return text
    ? { line: NOTE.answer, text }
    : { line: NOTE.notAnswered(message.error ?? null), text: null };
}

/**
 * An answer card an event posted holds no suggestion: the owner chooses on To do's card inside it,
 * and the card has no button of its own.
 */
export function choosesOnHeld(card: MasterCard): boolean {
  return !!card.answer?.request && !card.answer.answer;
}

/** Whether the stop switch shows on: anything but Off (the state's word first, then the setting). */
export function actsSwitchOn(acts: MasterActs | null | undefined): boolean {
  return (acts ?? 'spoken') !== 'off';
}

/** The card's button. */
export function cardPress(card: MasterCard, ticked = 1): string {
  if (card.kind === 'send') return ticked > 1 ? CARD.sendTo(ticked) : CARD.press.send;
  if ((card.kind === 'answer_permission' || card.kind === 'answer_plan') && card.answer?.answer) {
    return pressWords(card.answer.answer);
  }
  if (card.kind === 'archive' && card.on === false) return CARD.unarchive;
  if (card.kind === 'keep_awake' && card.on === false) return CARD.keepAwakeOff;
  if (card.team?.act) return CARD.teamAct[card.team.act].press;
  return CARD.press[card.kind];
}

const thousands = (n: number) => `${Math.round(n / 1000).toLocaleString('en')}k`;

/** What a card will do, field by field: the exact target and what it types or sets. */
export function cardLines(card: MasterCard): [string, string][] {
  const lines: [string, string | null | undefined][] = [];
  if (card.target?.project) lines.push([CARD.project, card.target.project]);
  // A session resumed; a new one's card says it in its own way (startWords).
  const s = card.kind === 'start' ? null : card.start;
  if (s) {
    lines.push([CARD.project, s.projectName]);
    lines.push([CARD.where, cardWhere(s.where, s.folder) || s.folder]);
    lines.push([CARD.ticket, s.ticket]);
    lines.push([CARD.prompt, s.prompt || s.ticketPrompt]);
    lines.push([CARD.model, s.model ? MASTER_TEXT.model(s.model) : CARD.modelDefault]);
    // Only when it was asked for by name: else the setting decides as it starts.
    lines.push([CARD.runsIn, BACKINGS.find((b) => b.value === s.backing)?.label]);
  }
  if (card.rename) {
    lines.push([CARD.from, card.rename.from]);
    lines.push([CARD.to, card.rename.to]);
  }
  if (card.kind === 'compact') lines.push([CARD.focus, card.focus]);
  if (card.team) {
    const { goal, members, lead, act } = card.team;
    lines.push([CARD.goal, goal]);
    if (act) lines.push([CARD.means, CARD.teamAct[act].means]);
    lines.push([
      CARD.members,
      members.map((m) => (m.hosted === lead ? CARD.lead(m.title) : m.title)).join(', ') ||
        CARD.noMembers,
    ]);
  }
  const a = card.answer;
  if (a) {
    lines.push([CARD.asks, a.asks]);
    if (a.change) lines.push([CARD.answeredBefore, a.change.before]);
    if (card.kind === 'answer_question') lines.push([CARD.answerField, a.text]);
    else if (a.answer) lines.push([CARD.suggests, answerWords(a.answer)]);
    lines.push([CARD.because, a.reason]);
  }
  if (card.cold) lines.push(['', CARD.cold(card.cold.tokens ? thousands(card.cold.tokens) : null)]);
  return lines.filter((l): l is [string, string] => typeof l[1] === 'string' && l[1] !== '');
}

/** What the card's foot says: how it was decided, or why it waits. */
export function cardStatus(card: MasterCard, now: number): string {
  if (card.state === 'open' && card.pending) return CARD.pending;
  if (card.state === 'open') return card.why ? CARD.why(card.why) : CARD.state.open;
  if (card.state === 'done' && card.decidedBy === 'asked-now') return CARD.doneNow;
  if (card.state === 'done' && card.decidedBy === 'right-away') return CARD.doneRightAway;
  const at = card.decidedAt ? ` · ${clockOf(card.decidedAt, now)}` : '';
  const said = card.state === 'stale' || card.state === 'failed' ? card.outcome : null;
  return `${CARD.state[card.state]}${said ? `: ${said}` : ''}${at}`;
}

/** A message waiting for its session's turn to end: what it waits for and when it is dropped. */
export function pendingNote(card: MasterCard, now: number): string | null {
  if (card.state !== 'open' || !card.pending) return null;
  return CARD.pendingNote(clockOf(card.pending.until, now));
}

/** A card done under "Act right away", as one line in its place. */
export interface DoneLine {
  /** What was done, before the session's title: "Archived", "Sent to". */
  verb: string;
  /** The session's title (a link to it); for a new session, its title or "a new session". */
  title: string;
  /** The session it links to: the target, or the session started. */
  session: string | null;
  /** What was typed or set, with its field: the message, the new title, the first message, the focus. */
  field: [string, string] | null;
  /** Undo's words where the act has one: Undo, or "Stop and archive it" for a session started. */
  undo: string | null;
  /** "Done right away", or "Put back" once undone. */
  status: string;
}

/** The done line of a card the master acted on right away; null for any other card. */
export function doneLine(card: MasterCard): DoneLine | null {
  if (card.decidedBy !== 'right-away' || card.state !== 'done') return null;
  let verb = CARD.rightAwayVerb[card.kind];
  if (card.kind === 'archive' && card.on === false) verb = CARD.rightAwayBringBack;
  if (card.kind === 'keep_awake' && card.on === false) verb = CARD.rightAwayLetSleep;
  const sendTo = card.send?.targets[0]?.target ?? null;
  const target = card.target ?? sendTo;
  const title = target?.title ?? card.start?.title ?? CARD.newSession;
  const firstMessage = card.start?.prompt || card.start?.ticketPrompt;
  let field: [string, string] | null = null;
  if (card.send?.text) field = [CARD.typed, card.send.text];
  else if (card.rename) field = [CARD.to, card.rename.to];
  else if (card.kind === 'start' && firstMessage) field = [CARD.prompt, firstMessage];
  else if (card.kind === 'compact' && card.focus) field = [CARD.focus, card.focus];
  const undoable = card.action?.undoable === true;
  return {
    verb,
    title,
    session: card.started ?? target?.hosted ?? null,
    field,
    undo: undoable
      ? card.kind === 'start' || card.kind === 'resume'
        ? CARD.stopAndArchive
        : CARD.undo
      : null,
    status: card.action?.undone
      ? CARD.undone
      : card.action?.stale
        ? CARD.undoStale(card.action.stale)
        : CARD.doneRightAway,
  };
}

/** An answer to a held request in words, as the card suggests it. */
export function answerWords(answer: ChatAnswer): string {
  switch (answer.kind) {
    case 'allow':
      return CARD.decision.allow;
    case 'always':
      return CARD.decision.always;
    case 'deny':
      return answer.message ? CARD.denyWith(answer.message) : CARD.decision.deny;
    case 'answers':
      return Object.values(answer.answers).join('; ');
    case 'approve':
      return CARD.approveInto(answer.mode);
    case 'keep-planning':
      return CARD.keepPlanningWith(answer.message);
    // The master suggests no answer to an MCP server's question; its card is the chat's alone.
    case 'elicit':
      return CHAT_CARD.elicit.answered[answer.action];
    // Nor to a refusal.
    case 'refusal':
      return CHAT_CARD.refusal.answered[answer.choice];
  }
}

/** The button that gives the suggested answer in one press. */
function pressWords(answer: ChatAnswer): string {
  switch (answer.kind) {
    case 'allow':
      return CARD.decision.allow;
    case 'always':
      return CARD.decision.always;
    case 'deny':
      return CARD.decision.deny;
    case 'approve':
      return CARD.decision.approve;
    case 'keep-planning':
      return CARD.decision.keepPlanning;
    case 'answers':
    case 'elicit':
    case 'refusal':
      return CARD.press.answer_question;
  }
}

/** A send card's targets ticked when it is made: every one that can take the message. */
export function sendTicks(card: MasterCard): string[] {
  return (card.send?.targets ?? [])
    .filter((x) => x.ticked && !x.refused)
    .map((x) => x.target.hosted);
}

/** One session of a card that was sent: what became of the message, and what came back. */
export interface SentRow {
  target: MasterTarget;
  /** "Sent.", "Not ticked.", why it could not take it; null while nothing is known. */
  said: string | null;
  notes: MasterNote[];
}

/** A sent card's sessions, one row each, with the notes that came back for each. */
export function sentRows(card: MasterCard, notes: readonly MasterNote[]): SentRow[] {
  return (card.send?.targets ?? []).map((x) => ({
    target: x.target,
    said: x.refused ?? x.outcome,
    notes: notes.filter((n) => n.target.hosted === x.target.hosted),
  }));
}

/**
 * The rows to open under an answer: those of its tools and its links, without a session a send
 * card of the same answer names already, as a link in its own row.
 */
export function rowsUnder(message: MasterMessage): HelperRow[] {
  const named = new Set(
    message.cards.flatMap((c) =>
      (c.send?.targets ?? []).map((x) => `/sessions/${x.target.hosted}`),
    ),
  );
  return [...message.rows, ...message.links].filter((row) => !named.has(row.path));
}

/**
 * What a start card asks to be approved: the first message, and beside it in one line where it
 * starts and what it runs.
 */
export function startWords(card: MasterCard): { message: string; line: string } | null {
  const s = card.kind === 'start' ? card.start : null;
  if (!s) return null;
  const backing = BACKINGS.find((b) => b.value === s.backing)?.label;
  const line = [
    s.projectName,
    cardWhere(s.where, s.folder) || s.folder,
    s.ticket,
    s.title ? `${CARD.titleField}: ${s.title}` : null,
    `${CARD.model}: ${s.model ? MASTER_TEXT.model(s.model) : CARD.modelDefault}`,
    backing ? `${CARD.runsIn}: ${backing}` : null,
  ].filter(Boolean);
  // A ticket's own first message, made by the server, where nothing was written for it.
  return { message: s.prompt || s.ticketPrompt || '', line: line.join(' · ') };
}

/** A note longer than its two lines in a card's row: the rest is a press away. */
export const longNote = (text: string): boolean =>
  text.trim().length > 160 || text.trim().split('\n').length > 2;

/**
 * Notes a watch posted about a card's send, by card: the page shows them under the card and not
 * on their own. Notes about a card not in these messages stay where they are.
 */
export function repliesUnder(messages: readonly MasterMessage[]): Map<string, MasterMessage[]> {
  const cards = new Set(messages.flatMap((m) => m.cards.map((c) => c.id)));
  const out = new Map<string, MasterMessage[]>();
  for (const m of messages) {
    const card = m.role === 'event' ? m.note?.card : null;
    if (!card || !cards.has(card)) continue;
    const list = out.get(card) ?? [];
    list.push(m);
    out.set(card, list);
  }
  return out;
}

/** The cards a person can still press, in a message: the ones the keys reach first. */
export const pressable = (card: MasterCard): boolean =>
  card.state === 'open' || card.state === 'failed';

/**
 * Turning Act right away (masterConfirm auto) on asks first, the first time in a browser session;
 * turning it off never asks. `confirmed`: this browser session confirmed it once already.
 */
export function rightAwayAsks(on: boolean, confirmed: boolean): boolean {
  return on && !confirmed;
}

/**
 * The setting's own warning for the confirmation: masterConfirm's description (the registry's)
 * from "Act right away:" on, its first letter raised; the whole description when it has no such part.
 */
export function rightAwayWarning(description: string): string {
  const head = `${MASTER_TEXT.rightAway}:`;
  const at = description.indexOf(head);
  const part = at >= 0 ? description.slice(at + head.length).trim() : description.trim();
  return part.charAt(0).toUpperCase() + part.slice(1);
}

/** How many sessions the page lists before its first message. */
const ARRIVAL_CAP = 8;

/**
 * What the page shows before its first message: the sessions that wait on the owner, the longest
 * wait first, then the ones that work, the latest first. `more`: how many there was no room for.
 */
export function arrivalSessions(sessions: readonly HostedSession[]): {
  shown: HostedSession[];
  more: number;
} {
  const of = (state: StateKey) => sessions.filter((s) => stateOf(s) === state);
  const all = [
    ...of('needs').sort((a, b) => activeAtOf(a) - activeAtOf(b)),
    ...of('working').sort((a, b) => activeAtOf(b) - activeAtOf(a)),
  ];
  return { shown: all.slice(0, ARRIVAL_CAP), more: Math.max(0, all.length - ARRIVAL_CAP) };
}
