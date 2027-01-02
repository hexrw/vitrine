// The cards for what Claude Code asks the owner (features/chat/request-card.tsx), as plain data:
// the answers a question card sends, an "always" choice and what became of a request in words,
// and which card a page shows (the held request, one lost to a restart, or how the last ended).
import { remoteAnswerRefusal } from '@shared/sdk-control';
import type {
  AskedQuestion,
  ChatItem,
  ChatRefusal,
  ChatRequest,
  ChatRequestEdit,
  ChatRequestEnd,
  ChatSuggestion,
} from '@shared/types';
import { BOX, CARD, CHAT } from './glossary-chat';
import { modelName } from './usage';

/** What the owner chose for one question: options, and their own words. */
export interface AnswerDraft {
  chosen: string[];
  own: string;
  /**
   * Whether Something else is chosen, where it is a row that opens the field of their own words:
   * put away, the words are kept and do not count. Absent where the field always shows (a phone).
   */
  other?: boolean;
}

/** The value of the row Something else, which no option's label can be. */
export const OTHER = '\u0000other';

/** Whether the row Something else is chosen, so its field shows. */
export const otherOpen = (draft: AnswerDraft): boolean => draft.other ?? draft.own.trim() !== '';

/** The rows chosen for a question, Something else among them. */
export const pickedIn = (draft: AnswerDraft): string[] => [
  ...draft.chosen,
  ...(otherOpen(draft) ? [OTHER] : []),
];

/** A question's draft with these rows chosen. */
export function picked(
  q: AskedQuestion,
  draft: AnswerDraft,
  values: readonly string[],
): AnswerDraft {
  const chosen = values.filter((v) => q.options.some((o) => o.label === v));
  return { ...draft, chosen, other: values.includes(OTHER) };
}

/** The answer to one question as it is sent; empty while it has none. */
function answerOf(q: AskedQuestion, draft: AnswerDraft | undefined): string {
  if (!draft) return '';
  const own = draft.other === false ? '' : draft.own.trim();
  if (!q.multiSelect) return own || draft.chosen[0] || '';
  const labels = q.options.map((o) => o.label).filter((l) => draft.chosen.includes(l));
  return [...labels, own].filter(Boolean).join(', ');
}

/**
 * The answers to send, keyed by each question as asked: a single choice's label or the owner's
 * words; for a multi-select the labels chosen (in the options' order) and the words, joined by
 * ", " as Claude Code joins them. Null while a question has no answer.
 */
export function answersOf(
  questions: readonly AskedQuestion[],
  drafts: readonly AnswerDraft[],
): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [i, q] of questions.entries()) {
    const value = answerOf(q, drafts[i]);
    if (!value) return null;
    out[q.question] = value;
  }
  return questions.length > 0 ? out : null;
}

/**
 * The question whose options the keys 1 to 9 choose, which alone shows them: the one the focus is
 * in (`focused`), else the one of several answers the last key went to, since another key may add
 * to it, else the first without an answer. With all answered the keys stay where the last one went.
 * -1 for `focused` and `last` is none.
 */
export function keysGoTo(
  questions: readonly AskedQuestion[],
  drafts: readonly AnswerDraft[],
  focused: number,
  last: number,
): number {
  if (focused >= 0) return focused;
  if (questions[last]?.multiSelect) return last;
  const open = questions.findIndex((q, i) => answerOf(q, drafts[i]) === '');
  return open >= 0 ? open : Math.max(last, 0);
}

/**
 * What stands beside Send answers: how many of the questions have an answer, and which are left by
 * their short names; for one question, that it needs an answer. Null when nothing need be said.
 */
export function answeredWords(
  questions: readonly AskedQuestion[],
  drafts: readonly AnswerDraft[],
): string | null {
  const left = questions.filter((q, i) => answerOf(q, drafts[i]) === '');
  if (questions.length <= 1) return left.length > 0 ? CARD.answerFirst : null;
  const names = left.map((q) => q.header).filter((h): h is string => Boolean(h));
  return CARD.answered(
    questions.length - left.length,
    questions.length,
    names.length === left.length ? names : [],
  );
}

const PLAN_MODES = ['auto', 'acceptEdits', 'default'] as const;
export type PlanMode = (typeof PLAN_MODES)[number];

/**
 * The modes a plan may be approved into, the first the one the card starts on. `away` (a paired
 * device): only those the server takes from there, the ones that ask.
 */
export function planModes(away: boolean): readonly PlanMode[] {
  if (!away) return PLAN_MODES;
  return PLAN_MODES.filter((mode) => remoteAnswerRefusal({ kind: 'approve', mode }) === null);
}

/** A request's "always" choices a page may press; `away` as planModes takes it. */
export function offeredSuggestions(
  suggestions: readonly ChatSuggestion[],
  away: boolean,
): readonly ChatSuggestion[] {
  if (!away) return suggestions;
  return suggestions.filter(
    (s) => remoteAnswerRefusal({ kind: 'always', suggestion: s.index }, suggestions) === null,
  );
}

/** An "always" choice in words: what it does, and where it is saved. */
export function suggestionWords(s: ChatSuggestion): { label: string; where: string } {
  const where = CARD.savedIn(s.destination);
  if ((s.type === 'addRules' || s.type === 'replaceRules') && s.rules.length > 0) {
    return { label: CARD.always.rules(s.rules, s.behavior), where };
  }
  if (s.type === 'addDirectories' && s.directories.length > 0) {
    return { label: CARD.always.directories(s.directories), where };
  }
  if (s.type === 'setMode') return { label: CARD.always.mode(s.mode), where };
  return { label: CARD.always.other(s.type), where };
}

/** It comes from the Agent SDK: only pages answer it, no time runs out, no terminal shows it. */
const fromSdk = (r: Pick<ChatRequest, 'source'>): boolean => r.source === 'sdk';

/** The card's heading: the server's whole question when it gives one, else made from the tool. */
export function cardHeading(r: ChatRequest): string {
  if (r.title) return r.title;
  if (r.kind === 'elicitation') return CARD.elicit.asks(r.tool);
  if (r.kind === 'refusal') return CARD.refusal.asks(modelName(r.tool));
  if (r.kind === 'question') return CARD.questions(r.questions?.length ?? 0);
  return r.kind === 'plan' ? CARD.plan : CARD.asks(r.tool);
}

/** A reason this long still reads as part of the heading. */
const REASON_CHARS = 200;

/**
 * Claude's own words on why it asks (a command's description), said after the heading, whole. Null
 * where there are none, and where they are long or an input written out: those stand in the card,
 * in a box that is read to its end.
 */
export function cardReason(
  r: Pick<ChatRequest, 'kind' | 'tool' | 'detail' | 'cut'>,
): string | null {
  const said = r.detail?.trim();
  if (r.kind !== 'permission' || r.tool !== 'Bash' || !said || r.cut) return null;
  return said.length > REASON_CHARS || said.includes('\n') || said.startsWith('{') ? null : said;
}

/** What the Agent SDK says of a request, a line each under its heading; none for a hook's. */
export function cardNotes(r: ChatRequest): string[] {
  const out: string[] = [];
  const said = new Set([r.title, r.detail, r.target].map((t) => t?.trim()));
  // Its heading is then the server's own words: who asks stands under it.
  if (r.kind === 'elicitation' && r.title) out.push(CARD.elicit.from(r.tool));
  const description = r.description?.trim();
  // The server's own heading ("Read file: notes.txt") may hold it already.
  if (description && !said.has(description) && !r.title?.includes(description)) {
    out.push(description);
  }
  if (r.decisionReason) out.push(CARD.because(r.decisionReason));
  if (r.blockedPath && !said.has(r.blockedPath.trim())) out.push(CARD.blockedPath(r.blockedPath));
  const rule = r.matchedAskRule;
  if (rule) {
    out.push(
      CARD.askRule(rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : rule.toolName),
    );
  }
  return out;
}

/** What the card of a refusal says, a line each: Claude Code's own notice first, when it gives one. */
export function refusalLines(refusal: ChatRefusal): string[] {
  const named = refusal.model ? modelName(refusal.model) : 'This model';
  const notice = refusal.notice?.replaceAll('{model}', named);
  return [
    ...(notice ? [notice] : []),
    ...(refusal.category ? [CARD.refusal.category(refusal.category)] : []),
    ...(refusal.guidance && refusal.guidance !== notice ? [refusal.guidance] : []),
  ];
}

/** The model that would answer, as its button names it. */
export const fallbackName = (refusal: Pick<ChatRefusal, 'fallback'> | null | undefined): string =>
  refusal?.fallback ? modelName(refusal.fallback) : CARD.refusal.otherModel;

/**
 * The prompt a refusal was about, for the box once its turn was ended to change it: the owner's last
 * one, from what was `sent` on this page since the transcript was read, else from the chat's items.
 * One that waits its turn is not it.
 */
export function refusedPrompt(
  items: readonly ChatItem[],
  sent: readonly { text: string; at: number; queued: boolean }[] = [],
): string | null {
  const last = items.findLast(
    (i) => i.kind === 'prompt' && !i.sentBy && !i.queued && i.text.trim() !== '',
  );
  const mine = sent.findLast((s) => !s.queued);
  if (last?.kind !== 'prompt') return mine?.text ?? null;
  return mine && mine.at > (last.at ?? 0) ? mine.text : last.text;
}

/** Whether a shell command asks to run outside Claude Code's sandbox. */
export const outsideSandbox = (r: Pick<ChatRequest, 'shell'>): boolean =>
  r.shell?.unsandboxed === true;

/** A time limit in words, to the second: 45 s, 1 min 30 s, 10 min, 1 h 5 min. */
function limitWords(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const parts: [number, string][] = [
    [Math.floor(s / 3600), 'h'],
    [Math.floor((s % 3600) / 60), 'min'],
    [s % 60, 's'],
  ];
  return parts
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}`)
    .join(' ');
}

/** What stands beside a shell command: that it runs in the background, and its time limit. */
export function shellFacts(r: Pick<ChatRequest, 'shell'>): string[] {
  const { background, timeoutMs } = r.shell ?? {};
  return [
    ...(background ? [CARD.shell.background] : []),
    ...(timeoutMs ? [CARD.shell.upTo(limitWords(timeoutMs))] : []),
  ];
}

/** What a permission card shows of a call, in the order it is read. */
export type AskedPart = 'target' | 'edit' | 'detail';

/** An edit whose old and new texts are the same: the card says so, and has no diff to read. */
export const changesNothing = (edit: ChatRequestEdit): boolean => edit.added + edit.removed === 0;

export const askedParts = (r: Pick<ChatRequest, AskedPart>): AskedPart[] =>
  (['target', 'edit', 'detail'] as const).filter(
    (part) => Boolean(r[part]) && !(part === 'edit' && r.edit && changesNothing(r.edit)),
  );

/**
 * The first part whose end was not in view yet (`read`: those that were), null once all were: a
 * long command, a diff and a long input alike keep the card's key from allowing.
 */
export const unreadPart = (
  r: Pick<ChatRequest, AskedPart>,
  read: Readonly<Record<AskedPart, boolean>>,
): AskedPart | null => askedParts(r).find((part) => !read[part]) ?? null;

/** The line over a file edit's diff: a file written whole has nothing known to be removed. */
export const editLine = (edit: ChatRequestEdit): string =>
  edit.whole ? CARD.edit.whole(edit.added) : CHAT.call.changes(edit.added, edit.removed);

/**
 * What the card's key (card-key.ts) does for a permission prompt:
 * - read: the next part of what it asks about, until its end was in view (`unread`);
 * - allow: Allow once;
 * - click: nothing, and the page says that a click allows it: a command outside the sandbox;
 * - none: nothing: the card leads with Deny, or does not hold all it asks about.
 */
export type PermissionKey = 'read' | 'allow' | 'click' | 'none';

export function permissionKey(
  r: Pick<ChatRequest, 'cut' | 'defaultToNo' | 'shell'>,
  unread: boolean,
): PermissionKey {
  if (r.defaultToNo || r.cut) return 'none';
  if (unread) return 'read';
  return outsideSandbox(r) ? 'click' : 'allow';
}

/**
 * What a card that comes up over other work may do (the map's, docs/map.md), where a press meant for
 * something else could land on it:
 * - read: Allow and Approve are off until all it asks about was in view;
 * - open: it does not hold all of it, or the command would run outside the sandbox: only Deny is
 *   here, and the rest is done in the session;
 * - allow: as in the chat.
 */
export type CarefulStep = 'allow' | 'read' | 'open';

export const carefulStep = (r: Pick<ChatRequest, 'cut' | 'shell'>, unread: boolean): CarefulStep =>
  r.cut || outsideSandbox(r) ? 'open' : unread ? 'read' : 'allow';

/** The permissions a plan asks for, a line each; none for any other request. */
export const planAsks = (r: Pick<ChatRequest, 'asksFor'>): string[] =>
  (r.asksFor ?? []).map((a) => CARD.planAsk(a.tool, a.prompt));

/** What the card's key does now, for the line under the message box. */
export interface CardKeySays {
  /** The button it presses, in the button's words. */
  action: string;
  /** Not by the key: only a click presses it. */
  click: boolean;
}

/** That line, `key` as the keyboard prints it. */
export const cardKeyLine = (key: string, says: CardKeySays): string =>
  says.click ? BOX.clickCard(key, says.action) : BOX.keysCard(key, says.action);

/** Its heading's tooltip: for a hook's request, that the terminal shows the same question. */
export const cardHint = (r: ChatRequest): string | undefined =>
  fromSdk(r) ? undefined : CARD.terminalToo;

/** The card's last line, of the Agent SDK's requests: which of how many this is (`pending`). */
export function cardFoot(r: ChatRequest, pending: number | undefined): string | null {
  if (!fromSdk(r)) return null;
  return pending !== undefined && pending > 1 ? CARD.nth(pending) : null;
}

/** Told on an answer that came too late: how the request ended, where the server knows. */
export function goneWords(r: ChatRequest, ended: ChatRequestEnd | null): string {
  if (!fromSdk(r)) return CARD.gone;
  return ended ? endWords(ended) : CARD.goneSdk;
}

/** Whether a request ended with an answer (a check), not by itself. A hook's always shows one. */
export const endedAnswered = (ended: ChatRequestEnd): boolean =>
  ended.source !== 'sdk' || ended.how === 'answered' || ended.how === 'auto';

/** What became of a request, in a few words: the server's own where it gives them. */
export function endWords(ended: ChatRequestEnd): string {
  const answer = ended.answer;
  if (ended.how !== 'answered' && ended.how !== 'auto') {
    if (ended.why) return ended.why;
    if (ended.source === 'sdk') return CARD.endedSdk[ended.how];
  }
  if (ended.how === 'auto') {
    const rule = ended.rule ? CARD.auto.rule[ended.rule] : null;
    return rule ? `${CARD.ended.auto}: ${rule}` : CARD.ended.auto;
  }
  if (ended.how !== 'answered' || !answer) return CARD.ended[ended.how];
  switch (answer.kind) {
    case 'allow':
      return CARD.answer.allow;
    case 'always':
      return CARD.answer.always;
    case 'deny':
      return ended.kind === 'question' ? CARD.answer.skipped : CARD.answer.deny;
    case 'answers':
      return CARD.answer.answers;
    case 'approve':
      return CARD.answer.approve(answer.mode);
    case 'keep-planning':
      return CARD.answer.keepPlanning;
    case 'elicit':
      return CARD.elicit.answered[answer.action];
    case 'refusal':
      return CARD.refusal.answered[answer.choice];
  }
}

export type CardState =
  | { kind: 'request'; request: ChatRequest }
  /** The request shown went with no word of how (the server restarted) while Claude still waits. */
  | { kind: 'lost'; request: ChatRequest }
  | { kind: 'ended'; ended: ChatRequestEnd }
  | null;

/**
 * The card a page shows: the request held now; else, when the one it showed before is gone with
 * no end the server knows of and Claude still waits, that one as lost (answer in the terminal);
 * else how the last request ended, for a while. One of the Agent SDK's is never lost: the daemon
 * holds it through a restart of the server, and no terminal could answer it.
 */
export function cardState(
  shown: ChatRequest | null,
  live: { request: ChatRequest | null; ended: ChatRequestEnd | null } | null,
  waiting: boolean,
): CardState {
  if (live?.request) return { kind: 'request', request: live.request };
  if (shown && !fromSdk(shown) && waiting && live?.ended?.id !== shown.id) {
    return { kind: 'lost', request: shown };
  }
  if (live?.ended) return { kind: 'ended', ended: live.ended };
  return null;
}

/** How long the line over the message box says how the last request ended. */
export const NOTE_MS = 6000;
/** One that ended longer ago than this when the page first hears of it is no news (a reload). */
const NOTE_LATE_MS = 15_000;

/** From when that line counts, for an end first heard of at `now`: the page's clock, not `at`'s. */
export const noteSince = (ended: Pick<ChatRequestEnd, 'at'>, now: number): number =>
  now - ended.at > NOTE_LATE_MS ? ended.at : now;

/**
 * Whether that line still stands: for a few seconds, and gone with the next prompt, which it would
 * seem to speak of. `sentAt`: the last one sent from this page, by its clock; `promptAt`: the last
 * one in the transcript, by the clock `ended.at` is from.
 */
export const noteStays = (
  ended: Pick<ChatRequestEnd, 'at'>,
  at: { since: number; now: number; sentAt: number | null; promptAt: number | null },
): boolean =>
  at.now - at.since < NOTE_MS &&
  (at.sentAt === null || at.sentAt < at.since) &&
  (at.promptAt === null || at.promptAt <= ended.at);

/**
 * Whole seconds left before a request is accepted by itself; null when it will not be, as one kept
 * for a person never is.
 */
export function autoSecondsLeft(request: ChatRequest, now: number): number | null {
  if (!request.auto || request.autoNever) return null;
  return Math.max(0, Math.ceil((request.auto.at - now) / 1000));
}
