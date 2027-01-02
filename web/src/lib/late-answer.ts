// What the owner is told before answering a question that has waited (docs/questions.md, "A late
// answer"): how long ago it was asked, what its session went on with, that it was compacted since,
// and that it gets the answer with what it needs to remember. The rule is the server's own
// (src/shared/late-answer.ts). Plain data, no DOM.
import type { AnswerTarget } from '@shared/answers';
import { lateness, timesWords } from '@shared/late-answer';
import type { QuestionRecord } from '@shared/types';
import { ago } from './format';
import { LATE } from './glossary-todo';

/** The most of what a session went on with that a line quotes; the note under the question has it all. */
const QUOTE_MAX = 240;

/** What the session went on with, on one line that takes a word after it. */
export function wentOnWords(q: Pick<QuestionRecord, 'wentOn'>): string | null {
  const said = q.wentOn?.text.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  if (!said) return null;
  return said.length > QUOTE_MAX ? `${said.slice(0, QUOTE_MAX - 1)}…` : said;
}

/**
 * How a question stands before it is answered: "Asked 6 h ago; the session went on with: …; it was
 * compacted since and gets your answer with its own notes." Null while an answer still comes in
 * time. A session that is gone gets no answer, and none is promised.
 */
export function standing(
  q: Pick<QuestionRecord, 'createdAt' | 'compactions' | 'wentOn' | 'remember'>,
  target: Pick<AnswerTarget, 'gone'> | null | undefined,
  now: number,
  afterMinutes?: number,
): string | null {
  const late = lateness(q, now, { afterMinutes });
  if (!late) return null;
  const went = wentOnWords(q);
  const gets = q.remember ? LATE.withNotes : LATE.withQuestion;
  const compacted = late.compactions > 0 ? LATE.compacted(timesWords(late.compactions)) : null;
  const then = target?.gone ? compacted : [compacted, gets].filter(Boolean).join(LATE.and);
  return `${[
    LATE.asked(ago(q.createdAt, now)),
    went && LATE.wentOn(went),
    then && `${went ? LATE.it : LATE.session} ${then}`,
  ]
    .filter(Boolean)
    .join('; ')}.`;
}

/** What the session wrote for itself about the question, as the fold under it shows it. */
export function ownNotes(
  q: Pick<QuestionRecord, 'remember' | 'wentOn'>,
): { key: string; label: string | null; text: string; at: number }[] {
  return [
    ...(q.remember ? [{ key: 'remember', label: null, ...q.remember }] : []),
    ...(q.wentOn ? [{ key: 'went-on', label: LATE.row, ...q.wentOn }] : []),
  ];
}
