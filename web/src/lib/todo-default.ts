// "Go with its default": agreeing to what a session said it does if nobody answers, in one press.
// It goes the way a typed answer goes, and never wakes a session: what cannot be sent to a running
// session with its cache warm waits for the next prompt. Plain data, no DOM.
import { type AnswerTarget, answerChoice } from '@shared/answers';
import type { AnswerVia, TodoItem } from '@shared/types';
import { DEFAULTS } from './glossary-todo';
import { sessionWords } from './todo';

/** How much of the default's words the answer repeats. */
export const DEFAULT_MAX = 500;

/** An open question's default, in its own words; null for one without. */
export function defaultOf(record: TodoItem['record']): string | null {
  if (record.kind !== 'question' || record.state !== 'open') return null;
  return record.defaultAction?.trim() || null;
}

/** What is sent: "Yes, go with your default: keep the old endpoint". */
export function defaultAnswer(words: string): string {
  const all = [...words];
  const cut = all.length > DEFAULT_MAX ? `${all.slice(0, DEFAULT_MAX - 1).join('')}…` : words;
  return DEFAULTS.answer(cut);
}

export interface DefaultWay {
  via: AnswerVia;
  /** The session hears it now: it is sent, or a call of the session waits for it. */
  atOnce: boolean;
}

/** How it goes: now only to a session that runs with its cache warm. */
export function defaultWay(
  record: TodoItem['record'],
  session: AnswerTarget,
  now: number,
): DefaultWay {
  const choice = answerChoice(session, now);
  const via = choice.actions[0] === 'answer' && !choice.wakes ? 'now' : 'next';
  // A call that waits takes the answer itself, whichever way it is given.
  const waits = record.kind === 'question' && (record.waitingUntil ?? 0) > now;
  return { via, atOnce: via === 'now' || waits };
}

/** One of several questions and the default that answers it, as the list before the press says. */
export interface DefaultLine {
  item: TodoItem;
  session: string;
  question: string;
  words: string;
}

/** Those of the chosen items that carry a default; the others are left out. */
export function defaultLines(items: readonly TodoItem[]): DefaultLine[] {
  return items.flatMap((item) => {
    const words = defaultOf(item.record);
    return words === null
      ? []
      : [{ item, session: sessionWords(item.session), question: item.record.text, words }];
  });
}

/** What the toast says once several were answered: how many, and which of them Undo takes back. */
export function defaultsToast(sent: number, kept: number): { words: string; note: string } {
  return {
    words: DEFAULTS.went(sent + kept),
    note:
      kept === 0 ? DEFAULTS.allSent : sent === 0 ? DEFAULTS.allKept : DEFAULTS.someKept(sent, kept),
  };
}
