// Above the chat's box: the questions this session recorded that are still open (vitrine question,
// ask_owner), each as the one question card with its material and answer box, so the owner
// answers them where they talk to the session. Nothing while none is open. On a phone each is a
// card of its own in the chat's sheet (phone-cards.tsx).
import type { QuestionRecord, TodoSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { MessageCircleQuestion } from 'lucide-react';
import { todoQuery } from '@/api/queries';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { ASKED } from '@/lib/glossary-chat';

interface OpenQuestion {
  question: QuestionRecord;
  session: TodoSession;
}

/** The session's own questions still open, in To do's order. */
export function useOpenQuestions(sessionId: string): OpenQuestion[] {
  const { data } = useQuery(todoQuery('open'));
  return (data?.items ?? []).flatMap(({ record, session }) =>
    session.id === sessionId && record.kind === 'question' && record.state === 'open'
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
    <section
      data-chat-questions=""
      aria-label={title}
      className="grid max-h-[min(55vh,36rem)] shrink-0 gap-3 overflow-y-auto rounded-xl bg-tint px-3.5 py-3 text-sm"
    >
      <p className="inline-flex min-w-0 items-center gap-1.5 font-medium">
        <MessageCircleQuestion aria-hidden="true" className="size-4 shrink-0" />
        {title}
      </p>
      {open.map(({ question, session }) => (
        <ChatQuestion key={question.id} question={question} session={session} />
      ))}
    </section>
  );
}
