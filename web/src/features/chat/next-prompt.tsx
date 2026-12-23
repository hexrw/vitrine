// Above the chat's box: the owner's answers that wait for the session's next prompt (lib/
// next-prompt.ts), each question and answer in full (folded when long), where it came from, and
// Edit, Withdraw and Send now (with the cost of a cold cache or a wake, as To do says it); the line
// above says what the next prompt carries and how. Nothing while none waits.
import type { AnswerTarget } from '@shared/answers';
import type { TodoItem } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, MessageSquareReply, Pencil, Send, Undo2 } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { toast } from 'sonner';
import { answersQuery, useEditAnswer, useSendAnswer, useWithdrawAnswer } from '@/api/answers';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { VoiceButton } from '@/features/voice/voice-button';
import { useNow } from '@/hooks/use-now';
import { type AnswerButton, canChange, deliveryWord, sendNowPlan } from '@/lib/answers';
import { enterMeans, escapes } from '@/lib/composing';
import { stamp } from '@/lib/format';
import { NEXT } from '@/lib/glossary-chat';
import { ANSWER } from '@/lib/glossary-todo';
import { isLong, nextPromptAnswers } from '@/lib/next-prompt';
import { cn } from '@/lib/utils';

/** A text shown whole when short, folded to a few lines with Show all when long. */
function Folded({ text, className }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const long = isLong(text);
  return (
    <div className="grid min-w-0 justify-items-start gap-0.5">
      <p
        className={cn(
          'min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]',
          long && !open && 'line-clamp-3',
          className,
        )}
      >
        {text}
      </p>
      {long && (
        <Button
          size="xs"
          variant="link"
          className="h-5 px-0"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? NEXT.showLess : NEXT.showAll}
        </Button>
      )}
    </div>
  );
}

function Line({
  item,
  send,
  others,
  now,
}: {
  item: TodoItem;
  /** Send now for this answer, with its cost; null when it cannot go now. */
  send: AnswerButton | null;
  /** How many other answers wait: the prompt Send now types carries them too. */
  others: number;
  now: number;
}) {
  const r = item.record;
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(r.kind === 'question' ? (r.answer ?? '') : '');
  const edit = useEditAnswer();
  const withdraw = useWithdrawAnswer();
  const sending = useSendAnswer();
  if (r.kind !== 'question') return null;
  const changeable = canChange(item);
  const save = () => {
    if (!text.trim() || edit.isPending) return;
    edit.mutateAsync({ question: r.id, text: text.trim() }).then(
      () => setEditing(false),
      (error: Error) => toastFailure(ANSWER.sendFailed, error),
    );
  };
  const action = (
    label: ReactNode,
    icon: ReactNode,
    run: () => void,
    busy: boolean,
    hint?: string,
  ) => (
    <Button size="xs" variant="ghost" title={hint} disabled={busy} onClick={run}>
      {icon}
      {label}
    </Button>
  );
  return (
    <li
      data-next-answer={r.id}
      className="grid gap-1.5 border-border/60 border-t pt-2 first:border-0 first:pt-0"
    >
      <p className="text-foreground/70 text-xs">
        {NEXT.from(item.ref, stamp(r.createdAt, now), stamp(r.delivery?.at ?? r.updatedAt, now))}
        {r.delivery?.state === 'sending' && ` · ${deliveryWord(r.delivery)}`}
      </p>
      <Folded text={r.text} className="text-foreground/70" />
      {editing ? (
        <div className="grid gap-1.5">
          <Textarea
            ref={field}
            value={text}
            rows={2}
            autoFocus
            aria-label={`${ANSWER.field}: ${r.text}`}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (escapes(event.nativeEvent)) {
                event.stopPropagation();
                setEditing(false);
              }
              if (enterMeans(event.nativeEvent) !== 'send') return;
              event.preventDefault();
              save();
            }}
            className="max-h-40 min-h-9 resize-none bg-background py-1.5"
          />
          <div className="flex justify-end gap-1.5">
            <VoiceButton field={field} text={text} className="size-8" />
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {ANSWER.cancel}
            </Button>
            <Button size="sm" disabled={!text.trim() || edit.isPending} onClick={save}>
              {ANSWER.save}
            </Button>
          </div>
        </div>
      ) : (
        <Folded text={r.answer ?? ''} className="font-medium" />
      )}
      {r.delivery?.failed && r.delivery.state === 'waiting' && (
        <p className="text-waiting-ink text-xs">{ANSWER.failed(r.delivery.failed.reason)}</p>
      )}
      {changeable && !editing && (
        <div className="flex flex-wrap gap-1">
          {action(
            ANSWER.edit,
            <Pencil aria-hidden="true" />,
            () => {
              setText(r.answer ?? '');
              setEditing(true);
            },
            false,
          )}
          {action(
            ANSWER.withdraw,
            <Undo2 aria-hidden="true" />,
            () =>
              withdraw.mutateAsync(r.id).then(
                () => toast.success(ANSWER.withdrawnToast, { description: r.text }),
                (error: Error) => toastFailure(ANSWER.sendFailed, error),
              ),
            withdraw.isPending,
          )}
          {send &&
            action(
              send.label,
              <Send aria-hidden="true" />,
              () =>
                sending.mutateAsync(r.id).then(
                  () => toast.success(ANSWER.sentToast),
                  (error: Error) => toastFailure(ANSWER.sendFailed, error),
                ),
              sending.isPending,
              others > 0 ? `${send.hint} ${NEXT.withOthers(others)}` : send.hint,
            )}
        </div>
      )}
    </li>
  );
}

/** The answers the session's next prompt carries, above the chat's box. */
export function NextPrompt({ sessionId }: { sessionId: string }) {
  const { data } = useQuery(answersQuery(sessionId));
  const now = useNow();
  const [open, setOpen] = useState(true);
  const items = data ? nextPromptAnswers(data.items) : [];
  if (!data || items.length === 0) return null;
  const target: AnswerTarget = data.session ?? items[0]?.session ?? { hostedId: null };
  const plan = sendNowPlan(target, now);
  const title = NEXT.carries(items.length);
  return (
    <section
      data-next-prompt=""
      aria-label={title}
      className="flex max-h-[min(40vh,22rem)] flex-col gap-2 rounded-xl bg-tint px-3.5 py-3 text-sm"
    >
      <div className="flex shrink-0 items-center gap-2">
        <p className="mr-auto inline-flex min-w-0 items-center gap-1.5 font-medium">
          <MessageSquareReply aria-hidden="true" className="size-4 shrink-0" />
          {title}
        </p>
        <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown
            aria-hidden="true"
            className={cn('transition-transform', !open && '-rotate-90')}
          />
          {open ? NEXT.hide : NEXT.show}
        </Button>
      </div>
      {open && (
        <>
          <p className="shrink-0 text-foreground/70 text-xs">{NEXT.how}</p>
          {plan?.note && <p className="shrink-0 text-waiting-ink text-xs">{plan.note}</p>}
          {/* The answers scroll; what the prompt carries stays in view above them. */}
          <ul className="-mx-1 grid min-h-0 gap-2 overflow-y-auto px-1">
            {items.map((item) => (
              // By its id alone: a delivery that changes meanwhile must not replace a field being written in.
              <Line
                key={item.record.id}
                item={item}
                send={plan?.buttons[0] ?? null}
                others={items.filter(canChange).length - (canChange(item) ? 1 : 0)}
                now={now}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
