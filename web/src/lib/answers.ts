// Answering a session's question from the board: which buttons the answer box shows and what
// each says (from src/shared/answers.ts), where an answer is on its way, and the answers that
// wait for a session's next prompt. Plain data, no DOM.
import { type AnswerAction, type AnswerTarget, answerChoice } from '@shared/answers';
import { coldSend } from '@shared/cold-send';
import type { AnswerDelivery, AnswerVia, SessionAsking, TodoItem } from '@shared/types';
import { coldWords } from './context';
import { ANSWER } from './glossary-todo';

/** What sending now costs, as the chat's confirm and the terminal's notice say it. */
const cost = (target: AnswerTarget, now: number): string | null =>
  coldWords(
    coldSend({ state: target.hostedState, cache: target.cache, context: target.context }, now),
  );

export interface AnswerButton {
  action: AnswerAction;
  /** How the answer travels when this one is used. */
  via: AnswerVia;
  label: string;
  /** What it does, on hover and for screen readers. */
  hint: string;
  /** The default: Enter uses it. */
  primary: boolean;
}

export interface AnswerPlan {
  /** The default first. */
  buttons: AnswerButton[];
  /** A line under the box: why only the next prompt, or what sending now costs. */
  note: string | null;
}

/** The answer box's buttons and its line, for a session as To do items carry it. */
export function answerPlan(target: AnswerTarget, now: number): AnswerPlan {
  const choice = answerChoice(target, now);
  const buttons = choice.actions.map((action, n): AnswerButton => {
    const primary = n === 0;
    if (action === 'answer') {
      return {
        action,
        via: 'now',
        label: ANSWER.answer,
        hint: choice.wakes ? ANSWER.hintAnswerWakes : ANSWER.hintAnswer,
        primary,
      };
    }
    if (action === 'next') {
      return { action, via: 'next', label: ANSWER.next, hint: ANSWER.hintNext, primary };
    }
    return { action, via: 'now', label: ANSWER.wake, hint: ANSWER.hintWake, primary };
  });
  let note: string | null = null;
  if (choice.only === 'not-hosted') note = ANSWER.notHosted;
  else if (choice.only === 'elsewhere') note = ANSWER.elsewhere;
  else if (choice.actions.includes('wake')) note = cost(target, now);
  if (target.archived) {
    note = join(choice.only === null ? ANSWER.archived : ANSWER.archivedNext, note);
  }
  return { buttons, note };
}

/** Two lines of a note as one, either of them possibly absent. */
const join = (first: string, second: string | null): string =>
  second ? `${first} ${second}` : first;

/** "Send now" for an answer that waits: offered for a session Vitrine can type into, with its cost. */
export function sendNowPlan(target: AnswerTarget, now: number): AnswerPlan | null {
  const choice = answerChoice(target, now);
  if (choice.only !== null) return null;
  const warm = choice.actions.includes('answer');
  return {
    buttons: [
      {
        action: warm ? 'answer' : 'wake',
        via: 'now',
        label: ANSWER.sendNow,
        hint: warm ? (choice.wakes ? ANSWER.hintAnswerWakes : ANSWER.hintAnswer) : ANSWER.hintWake,
        primary: true,
      },
    ],
    note: noteFor(target, warm ? null : cost(target, now)),
  };
}

/** Send now's line: that it brings an archived session back, then what it costs. */
const noteFor = (target: AnswerTarget, cost: string | null): string | null =>
  target.archived ? join(ANSWER.archivedSend, cost) : cost;

/** Where an answer is: "Waits for your next prompt", "Sending now…", "Sent", "Delivered". */
export function deliveryWord(delivery: AnswerDelivery | null | undefined): string | null {
  return delivery ? ANSWER.state[delivery.state] : null;
}

/** The answers that wait, per session, oldest first; and how many there are in all. */
export function waitingBySession(
  items: readonly TodoItem[],
): { sessionId: string; items: TodoItem[] }[] {
  const out = new Map<string, TodoItem[]>();
  for (const item of items) {
    const d = item.record.kind === 'question' ? item.record.delivery : null;
    if (d?.state !== 'waiting' && d?.state !== 'sending') continue;
    out.set(item.session.id, [...(out.get(item.session.id) ?? []), item]);
  }
  return [...out].map(([sessionId, list]) => ({
    sessionId,
    items: list.sort((a, b) => a.record.updatedAt - b.record.updatedAt),
  }));
}

/**
 * The answers on their way as To do shows them: per session, how many in all, and whether they
 * fold into one line. One stands as its row; more fold, or they push the items off the screen.
 */
export function answersOnTheirWay(items: readonly TodoItem[]): {
  groups: { sessionId: string; items: TodoItem[] }[];
  total: number;
  folds: boolean;
} {
  const groups = waitingBySession(items);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return { groups, total, folds: total > 1 };
}

/** An answer still waits for the next prompt (not being sent): it can be edited, sent or withdrawn. */
export const canChange = (item: TodoItem): boolean =>
  item.record.kind === 'question' && item.record.delivery?.state === 'waiting';

/**
 * Answering Claude Code's own question dialog from the board: one question at a time, chosen or
 * written, typed into the session's terminal; refused with why for what is only answered in the
 * session (a session Vitrine does not run, several questions, several answers to pick). With the
 * cache expired, the note says what the answer re-reads.
 */
export function dialogPlan(
  target: AnswerTarget,
  asking: SessionAsking,
  now: number,
): AnswerPlan | { refused: string } {
  if (!target.hostedId || target.hostedState !== 'running')
    return { refused: ANSWER.dialogNotHere };
  const first = asking.questions[0];
  if (!first || asking.questions.length > 1 || asking.more)
    return { refused: ANSWER.dialogSeveral };
  if (first.multiSelect) return { refused: ANSWER.dialogMulti };
  const choice = answerChoice(target, now);
  const warm = choice.actions.includes('answer');
  return {
    buttons: [
      {
        action: 'answer',
        via: 'now',
        label: ANSWER.answer,
        hint: ANSWER.hintDialog,
        primary: true,
      },
    ],
    note: warm ? null : cost(target, now),
  };
}
