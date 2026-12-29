// Claude Code's own question dialog, answered from the board (To do, the Activity panel's Waiting
// group): the question and its options, the answer box, and why it is refused when only the
// session can answer it. The server checks the screen before it presses anything.
import type { AnswerTarget } from '@shared/answers';
import type { SessionAsking } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { SquareTerminal } from 'lucide-react';
import { createContext, type ReactNode, useContext } from 'react';
import { toast } from 'sonner';
import { answersQuery, dialogQuery, useAnswerDialog } from '@/api/answers';
import { Button } from '@/components/ui/button';
import { useNow } from '@/hooks/use-now';
import { dialogPlan } from '@/lib/answers';
import { ANSWER } from '@/lib/glossary-todo';
import { cn } from '@/lib/utils';
import { AnswerComposer } from './answer-box';
import { dropDraft } from './answer-drafts';

/** The tab a way to a session opens in, where the page itself must stay (the needs-you panel). */
export const SessionTab = createContext<string | undefined>(undefined);

/** "Open the session": its terminal on the Sessions page. */
export function OpenSession({ hostedId }: { hostedId: string | null | undefined }) {
  const tab = useContext(SessionTab);
  if (!hostedId) return null;
  return (
    <Button asChild size="sm" variant="outline" className="w-fit">
      <Link to="/sessions/{-$id}" params={{ id: hostedId }} target={tab}>
        <SquareTerminal aria-hidden="true" />
        {ANSWER.openSession}
      </Link>
    </Button>
  );
}

export function DialogAnswerBox({
  sessionId,
  asking,
  target,
  className,
  onAnswered,
}: {
  /** The Claude session. */
  sessionId: string;
  asking: SessionAsking;
  target: AnswerTarget;
  className?: string;
  /** Told once the answer is in the session, in place of the toast (the needs-you panel). */
  onAnswered?: () => void;
}) {
  const now = useNow();
  const answer = useAnswerDialog();
  const plan = dialogPlan(target, asking, now);
  return (
    <div data-dialog-box={asking.callId} className={cn('grid gap-2', className)}>
      {asking.questions.map((q) => (
        <div key={q.question} className="grid gap-1">
          {q.header && <p className="text-muted-foreground text-xs">{q.header}</p>}
          <p className="font-medium">{q.question}</p>
          {'refused' in plan && q.options.length > 0 && (
            <ul className="grid list-disc gap-0.5 pl-5 text-sm marker:text-muted-foreground">
              {q.options.map((o) => (
                <li key={o.label}>
                  {o.label}
                  {o.description && (
                    <span className="text-muted-foreground"> ({o.description})</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {'refused' in plan ? (
        <div className="grid gap-2">
          <p className="text-muted-foreground text-xs">{plan.refused}</p>
          <OpenSession hostedId={target.hostedId} />
        </div>
      ) : (
        <AnswerComposer
          question={asking.questions[0]?.question ?? ''}
          options={asking.questions[0]?.options.map((o) => o.label) ?? []}
          plan={plan}
          pending={answer.isPending}
          draftKey={asking.callId}
          onSend={(text) =>
            answer.mutateAsync({ session: sessionId, call: asking.callId, answer: text }).then(
              () => {
                dropDraft(asking.callId);
                if (onAnswered) return onAnswered();
                toast.success(ANSWER.dialogSent, { description: asking.questions[0]?.question });
              },
              (error: Error) => {
                toast.error(ANSWER.dialogFailed, {
                  description: error.message,
                  action: target.hostedId
                    ? {
                        label: ANSWER.openSession,
                        onClick: () => window.location.assign(`/sessions/${target.hostedId}`),
                      }
                    : undefined,
                });
              },
            )
          }
        />
      )}
    </div>
  );
}

/**
 * The question dialog a session waits on, read from its screen, with its box once the page knows
 * how the session can be answered; `fallback` while it shows none.
 */
export function SessionDialogBox({
  sessionId,
  fallback = null,
  className,
  onAnswered,
}: {
  sessionId: string;
  fallback?: ReactNode;
  className?: string;
  onAnswered?: () => void;
}) {
  const target = useQuery(answersQuery(sessionId)).data?.session;
  const dialog = useQuery({ ...dialogQuery(sessionId), retry: false });
  const asking = dialog.data?.asking;
  if (!target || !asking) return dialog.isPending ? null : fallback;
  return (
    <DialogAnswerBox
      sessionId={sessionId}
      asking={asking}
      target={target}
      className={className}
      onAnswered={onAnswered}
    />
  );
}
