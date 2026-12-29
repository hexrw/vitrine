// A card's Answer (docs/sessions.md, "Answering questions from the board"): the answer box for
// what the session asks, in a popover over its card. The questions it recorded that are still
// open and hold it up, each with its box; else the question dialog Claude Code shows in its terminal; else a way
// to the session. Loaded the first time one opens; the board carries only the button.
import { waitsOnOwner } from '@shared/late-answer';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import { todoQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { SessionDialogBox } from '@/features/answers/dialog-box';
import { ANSWER } from '@/lib/glossary-todo';

export default function CardAnswer({ sessionId }: { sessionId: string }) {
  const todo = useQuery(todoQuery('open'));
  const open = (todo.data?.items ?? []).filter(
    (item) =>
      item.session.id === sessionId &&
      item.record.kind === 'question' &&
      item.record.state === 'open' &&
      waitsOnOwner(item.record),
  );
  if (todo.isPending) return <Spinner className="m-2" />;
  const elsewhere = (
    <Button asChild size="sm" variant="outline" className="w-fit">
      <Link to="/s/$id" params={{ id: sessionId }}>
        <ExternalLink aria-hidden="true" />
        {ANSWER.openSession}
      </Link>
    </Button>
  );
  if (open.length === 0) {
    return <SessionDialogBox sessionId={sessionId} fallback={elsewhere} />;
  }
  return (
    <div className="grid gap-4">
      {open.map(({ record: r, session }) =>
        r.kind === 'question' ? (
          <section key={r.id} aria-label={r.text} className="grid gap-2">
            <p className="font-semibold text-sm">{r.text}</p>
            <QuestionAnswerBox question={r} target={session} />
          </section>
        ) : null,
      )}
    </div>
  );
}
