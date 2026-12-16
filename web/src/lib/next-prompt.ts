// What goes with the next prompt to a session, said above the chat's box (features/chat/
// next-prompt.tsx), and what went with a prompt, said under it in the conversation: the owner's
// answers that wait for it, which Vitrine's prompt hook adds as context Claude reads once
// (src/core/answers.ts, answersContext). Plain data, no DOM.
import type { TodoItem } from '@shared/types';

/** The answers a session's next prompt carries (or being sent now), oldest first. */
export function nextPromptAnswers(items: readonly TodoItem[]): TodoItem[] {
  return items
    .filter((item) => {
      const d = item.record.kind === 'question' ? item.record.delivery : null;
      return item.record.state === 'answered' && (d?.state === 'waiting' || d?.state === 'sending');
    })
    .sort((a, b) => a.record.updatedAt - b.record.updatedAt);
}

/** The head of what Vitrine's prompt hook adds for answers (answersContext). */
const ANSWERS_HEAD = /^Vitrine, from the owner: (?:an answer|answers) to your questions?/m;
/** One answer in it: "- q1 (record <id>), ...". */
const ANSWER_LINE = /^- (q\d+) \(record [\w-]+\)/gm;

/**
 * What a prompt hook added to a prompt, for its line in the conversation: the answers it carried
 * (their short names, q1), and whether it holds anything else (another note, another hook's).
 */
export function contextParts(text: string): { answers: string[]; other: boolean } {
  const head = ANSWERS_HEAD.exec(text);
  if (!head) return { answers: [], other: text.trim() !== '' };
  const answers = [...text.matchAll(ANSWER_LINE)].flatMap((m) => (m[1] ? [m[1]] : []));
  // The answers' block ends with its closing line; anything before the head or after it is more.
  const end = text.indexOf('do not ask again.', head.index);
  const rest = `${text.slice(0, head.index)}${end < 0 ? '' : text.slice(end + 'do not ask again.'.length)}`;
  return { answers, other: rest.trim() !== '' };
}

/** A text long enough to show folded: more than `lines` lines or `chars` characters. */
export function isLong(text: string, { lines = 4, chars = 320 } = {}): boolean {
  return text.length > chars || text.split('\n').length > lines;
}
