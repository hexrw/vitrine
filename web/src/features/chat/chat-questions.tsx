// Above the chat's box: the questions this session recorded that are still open (vitrine question,
// ask_owner), each as the one question card with its material and answer box, so the owner
// answers them where they talk to the session. Nothing while none is open.
import { useQuery } from '@tanstack/react-query';
import { MessageCircleQuestion } from 'lucide-react';
import { todoQuery } from '@/api/queries';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { ASKED } from '@/lib/glossary-chat';

export function ChatQuestions({ sessionId }: { sessionId: string }) {
  const { data } = useQuery(todoQuery('open'));
  const open = (data?.items ?? []).filter(
    (item) =>
      item.session.id === sessionId &&
      item.record.kind === 'question' &&
      item.record.state === 'open',
  );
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
      {open.map(({ record: r, session }) =>
        r.kind === 'question' ? (
          <article key={r.id} aria-label={r.text} className="grid min-w-0 gap-1.5">
            <h3 className="font-medium text-[0.9375rem] leading-6 [overflow-wrap:anywhere]">
              {r.text}
            </h3>
            <QuestionAnswerBox question={r} target={session} />
          </article>
        ) : null,
      )}
    </section>
  );
}
