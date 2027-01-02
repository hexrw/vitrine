// Changing an answer the session has heard, and the list of what the owner answered a session
// (features/answers/change-answer.tsx, answered-list.tsx; docs/questions.md, "Changing an answer"):
// what the form holds first, the ways of telling the session, where an answer was given, the
// search in the list. Plain data, no DOM.

import { type AnswerTarget, answerChoice } from '@shared/answers';
import { placeWords } from '@shared/sent-from';
import type { GivenAnswer, QuestionRecord } from '@shared/types';
import { type AnswerPlan, answerPlan } from './answers';
import { ANSWER, CHANGE, DEFAULTS, GIVEN } from './glossary-todo';
import { questionView } from './question-card';

/** What the answer box holds when it opens: its field and the options picked. */
export interface FirstValues {
  text: string;
  picked: string[];
}

/**
 * The answer that stands, as the box that gave it would hold it (composeAnswer read backwards): in
 * the field where an option fills the field, else as picks in the session's order with the owner's
 * own words after a semicolon. An option may hold a comma or a semicolon itself. What is no pick is
 * the owner's words, dropped where the question takes none.
 */
export function firstValues(q: QuestionRecord): FirstValues {
  const answer = q.answer?.trim() ?? '';
  const view = questionView(q);
  if (!view.multiple && view.freeText) return { text: answer, picked: [] };
  const picked: string[] = [];
  let rest = answer;
  for (const option of q.options ?? []) {
    if (rest !== option && !rest.startsWith(`${option}, `) && !rest.startsWith(`${option}; `)) {
      continue;
    }
    picked.push(option);
    const next = rest.slice(option.length);
    rest = next.slice(2);
    if (!view.multiple || !next.startsWith(', ')) break;
  }
  return { text: view.freeText ? rest : '', picked };
}

/**
 * The ways of telling the session, the default first. One that does not run is never woken by the
 * default, a warm cache included: the change waits for the next prompt, and waking it is a choice.
 */
export function changePlan(target: AnswerTarget, now: number): AnswerPlan {
  const plan = answerPlan(target, now);
  const { only, wakes } = answerChoice(target, now);
  if (only !== null) return plan;
  if (!wakes && !target.archived) {
    return {
      ...plan,
      buttons: plan.buttons.map((b) => (b.via === 'now' ? { ...b, label: CHANGE.now } : b)),
    };
  }
  return {
    buttons: [
      { action: 'next', via: 'next', label: ANSWER.next, hint: ANSWER.hintNext, primary: true },
      { action: 'wake', via: 'now', label: CHANGE.wake, hint: CHANGE.hintWake, primary: false },
    ],
    // An archived session's note says already that it waits; the cost of waking comes after either.
    note: [target.archived ? null : CHANGE.asleep, plan.note].filter(Boolean).join(' '),
  };
}

/** Where the answer that stands was given: "on your phone"; null when nothing says. */
export function givenWhere(
  q: Pick<QuestionRecord, 'answer' | 'answerFrom' | 'settledBy' | 'sentFrom'>,
): string | null {
  if (q.answer?.startsWith(DEFAULTS.answer(''))) return GIVEN.byDefault;
  if (q.sentFrom) return GIVEN.place(placeWords(q.sentFrom));
  if (q.answerFrom) return GIVEN.from[q.answerFrom];
  return q.settledBy === 'chat' ? GIVEN.chat : null;
}

/** The answers whose question or answer, an earlier one too, holds every word written. */
export function filterGiven(items: readonly GivenAnswer[], query: string): GivenAnswer[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...items];
  return items.filter(({ question: q, kind, ref }) => {
    const text = [
      ref,
      GIVEN.kind[kind],
      q.text,
      q.answer,
      q.change?.why,
      ...(q.earlier ?? []).map((e) => e.answer),
    ]
      .filter(Boolean)
      .join('\n')
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The records a call of ask_owner says it asked ("q3 (record 0193...)"), in order, each once. */
export function askedRecords(output: string | null): string[] {
  const found = (output ?? '').matchAll(/\bq\d+ \(record ([\w-]{8,64})\)/g);
  return [...new Set([...found].flatMap((m) => (m[1] ? [m[1]] : [])))];
}
