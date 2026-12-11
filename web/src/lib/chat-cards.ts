// The cards for what Claude Code asks the owner (features/chat/request-card.tsx), as plain data:
// the answers a question card sends, an "always" choice and what became of a request in words,
// and which card a page shows (the held request, one lost to a restart, or how the last ended).
import type { AskedQuestion, ChatRequest, ChatRequestEnd, ChatSuggestion } from '@shared/types';
import { CARD } from './glossary-chat';

/** What the owner chose for one question: options, and their own words. */
export interface AnswerDraft {
  chosen: string[];
  own: string;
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
    const draft = drafts[i] ?? { chosen: [], own: '' };
    const own = draft.own.trim();
    let value: string;
    if (q.multiSelect) {
      const labels = q.options.map((o) => o.label).filter((l) => draft.chosen.includes(l));
      value = [...labels, own].filter(Boolean).join(', ');
    } else value = own || draft.chosen[0] || '';
    if (!value) return null;
    out[q.question] = value;
  }
  return questions.length > 0 ? out : null;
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

/** What became of a request, in a few words. */
export function endWords(ended: ChatRequestEnd): string {
  const answer = ended.answer;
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
      return CARD.answer.deny;
    case 'answers':
      return CARD.answer.answers;
    case 'approve':
      return CARD.answer.approve(answer.mode);
    case 'keep-planning':
      return CARD.answer.keepPlanning;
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
 * else how the last request ended, for a while.
 */
export function cardState(
  shown: ChatRequest | null,
  live: { request: ChatRequest | null; ended: ChatRequestEnd | null } | null,
  waiting: boolean,
): CardState {
  if (live?.request) return { kind: 'request', request: live.request };
  if (shown && waiting && live?.ended?.id !== shown.id) return { kind: 'lost', request: shown };
  if (live?.ended) return { kind: 'ended', ended: live.ended };
  return null;
}

/** Whole seconds left before a request is accepted by itself; null when it will not be. */
export function autoSecondsLeft(request: ChatRequest, now: number): number | null {
  if (!request.auto) return null;
  return Math.max(0, Math.ceil((request.auto.at - now) / 1000));
}
