// Above the chat's box: the questions this session recorded that are still open (vitrine question,
// ask_owner), each as the one question card with its material and answer box, so the owner
// answers them where they talk to the session. Nothing while none is open. On a phone each is a
// card of its own in the chat's sheet (phone-cards.tsx).
import { waitsOnOwner } from '@shared/late-answer';
import type { QuestionRecord, TodoSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { todoQuery } from '@/api/queries';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { CardFrame } from '@/features/conversation/card-frame';
import { ASKED } from '@/lib/glossary-chat';

interface OpenQuestion {
  question: QuestionRecord;
  session: TodoSession;
}

/**
 * The session's own questions still open that hold it up, in To do's order. One it went on without
 * is answered on its Overview and on To do.
 */
export function useOpenQuestions(sessionId: string): OpenQuestion[] {
  const { data } = useQuery(todoQuery('open'));
  return (data?.items ?? []).flatMap(({ record, session }) =>
    session.id === sessionId &&
    record.kind === 'question' &&
    record.state === 'open' &&
    waitsOnOwner(record)
      ? [{ question: record, session }]
      : [],
  );
}

/** One question: its words, its material and its answer box. */
export function ChatQuestion({ question, session }: OpenQuestion) {
  return (
    <article aria-label={question.text} className="grid min-w-0 gap-1.5">
      <h3 className="type-card-title leading-6 [overflow-wrap:anywhere]">{question.text}</h3>
      <QuestionAnswerBox question={question} target={session} />
    </article>
  );
}

export function ChatQuestions({ sessionId }: { sessionId: string }) {
  const open = useOpenQuestions(sessionId);
  if (open.length === 0) return null;
  const title = ASKED.title(open.length);
  return (
    <CardFrame
      as="section"
      tone="waiting"
      data-chat-questions=""
      aria-label={title}
      title={title}
      className="max-h-[min(55vh,36rem)] shrink-0 gap-3 overflow-y-auto text-sm"
    >
      {open.map(({ question, session }) => (
        <ChatQuestion key={question.id} question={question} session={session} />
      ))}
    </CardFrame>
  );
}
