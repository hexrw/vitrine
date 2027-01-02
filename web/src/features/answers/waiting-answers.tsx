// Answers the owner gave that have not reached their session yet: "2 answers waiting to be sent
// with the next prompt", Send now (for a session Vitrine runs, with what a wake costs), and each
// answer with Edit and Withdraw while it still waits. On To do, the session's page and, from its
// mark, the terminal bar; the rows show the mark alone.
import type { AnswerTarget } from '@shared/answers';
import type { AnswerGone, TodoItem } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { MessageSquareReply, Pencil, Send, Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { answersQuery, useEditAnswer, useSendAnswer, useWithdrawAnswer } from '@/api/answers';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { VoiceButton } from '@/features/voice/voice-button';
import { useNow } from '@/hooks/use-now';
import { canChange, deliveryWord, sendNowPlan } from '@/lib/answers';
import { enterMeans, escapes } from '@/lib/composing';
import { ANSWER, CHANGE } from '@/lib/glossary-todo';
import { cn } from '@/lib/utils';

function AnswerLine({ item, gone = false }: { item: TodoItem; gone?: boolean }) {
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const r = item.record;
  const [text, setText] = useState(r.kind === 'question' ? (r.answer ?? '') : '');
  const edit = useEditAnswer();
  const withdraw = useWithdrawAnswer();
  if (r.kind !== 'question') return null;
  const changeable = canChange(item);
  const save = () => {
    if (!text.trim() || edit.isPending) return;
    edit.mutateAsync({ question: r.id, text: text.trim() }).then(
      () => setEditing(false),
      (error: Error) => toastFailure(ANSWER.sendFailed, error),
    );
  };
  return (
    <li data-waiting-answer={r.id} className="grid gap-1">
      <p className="text-muted-foreground text-xs">
        <span className="font-medium">{item.ref}</span> {r.text}
      </p>
      {editing ? (
        <div className="grid gap-1.5">
          <Textarea
            ref={field}
            value={text}
            rows={1}
            autoFocus
            aria-label={`${ANSWER.field}: ${r.text}`}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (escapes(event.nativeEvent)) setEditing(false);
              if (enterMeans(event.nativeEvent) !== 'send') return;
              event.preventDefault();
              save();
            }}
            className="max-h-48 min-h-9 resize-none bg-background py-1.5 phone:min-h-11 phone:py-2.5"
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
        <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
          <p className="min-w-0 flex-[1_1_14rem] whitespace-pre-wrap break-words">{r.answer}</p>
          {changeable && (
            <span className="flex shrink-0 gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={() => {
                  setText(r.answer ?? '');
                  setEditing(true);
                }}
              >
                <Pencil aria-hidden="true" />
                {ANSWER.edit}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                disabled={withdraw.isPending}
                onClick={() =>
                  withdraw.mutateAsync(r.id).then(
                    () =>
                      toast.success(r.change ? CHANGE.undoneToast : ANSWER.withdrawnToast, {
                        description: r.text,
                      }),
                    (error: Error) => toastFailure(ANSWER.sendFailed, error),
                  )
                }
              >
                <Undo2 aria-hidden="true" />
                {ANSWER.withdraw}
              </Button>
            </span>
          )}
        </div>
      )}
      {!gone && <p className="text-muted-foreground text-xs">{deliveryWord(r.delivery)}</p>}
      {r.delivery?.failed && r.delivery.state === 'waiting' && (
        <p className="text-waiting-ink text-xs">{ANSWER.failed(r.delivery.failed.reason)}</p>
      )}
    </li>
  );
}

/**
 * Send now: every answer still waiting goes to its session at once (the button here, and Send
 * answers now in a session's menu).
 */
export function sendWaitingNow(
  items: readonly TodoItem[],
  send: (question: string) => Promise<unknown>,
): void {
  for (const item of items) {
    send(item.record.id).catch((error: Error) => toastFailure(ANSWER.sendFailed, error));
  }
  toast.success(ANSWER.sentToast);
}

/**
 * One session's answers on their way, with Send now when Vitrine can type into the session. For
 * a session that is gone (`gone`), why, and no Send now: they wait for no prompt.
 */
export function WaitingAnswers({
  items,
  target,
  gone = null,
  className,
}: {
  items: readonly TodoItem[];
  target: AnswerTarget;
  gone?: AnswerGone | null;
  className?: string;
}) {
  const now = useNow();
  const send = useSendAnswer();
  const waiting = items.filter(canChange);
  const plan = gone ? null : sendNowPlan(target, now);
  const button = plan?.buttons[0];
  if (items.length === 0) return null;
  const heading = gone ? ANSWER.gone[gone] : ANSWER.waiting(items.length);
  return (
    <section
      data-waiting-answers=""
      aria-label={heading}
      className={cn('grid gap-2 text-sm', className)}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="mr-auto inline-flex items-center gap-1.5 font-medium">
          <MessageSquareReply aria-hidden="true" className="size-4 shrink-0" />
          {heading}
        </p>
        {button && waiting.length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            title={button.hint}
            disabled={send.isPending}
            onClick={() => sendWaitingNow(waiting, send.mutateAsync)}
          >
            <Send aria-hidden="true" />
            {button.label}
            <span className="sr-only">. {button.hint}</span>
          </Button>
        )}
      </div>
      {plan?.note && waiting.length > 0 && (
        <p className="text-muted-foreground text-xs">{plan.note}</p>
      )}
      <ul className="grid gap-3">
        {items.map((item) => (
          // By its id alone: a delivery that changes meanwhile must not replace a field being written in.
          <AnswerLine key={item.record.id} item={item} gone={gone !== null} />
        ))}
      </ul>
    </section>
  );
}

/** A session's answers on their way, read for it; nothing while there are none. */
export function SessionWaitingAnswers({
  sessionId,
  className,
}: {
  sessionId: string;
  className?: string;
}) {
  const { data } = useQuery(answersQuery(sessionId));
  if (!data || data.items.length === 0) return null;
  const target = data.session ?? data.items[0]?.session ?? { hostedId: null };
  return <WaitingAnswers items={data.items} target={target} className={className} />;
}

/**
 * The mark of answers waiting on a session's row; on the terminal bar it opens them (`open`).
 * Nothing while none waits.
 */
export function AnswersMark({
  count,
  sessionId,
  className,
}: {
  count: number | undefined;
  /** The Claude session, to open its answers from the mark; without it the mark only counts. */
  sessionId?: string | null;
  className?: string;
}) {
  if (!count) return null;
  const words = ANSWER.waiting(count);
  const mark = (
    <>
      <MessageSquareReply aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{words}</span>
    </>
  );
  const look = 'inline-flex shrink-0 items-center gap-px text-xs text-waiting-ink tabular-nums';
  if (!sessionId) {
    return (
      <span data-answers-mark="" title={words} className={cn(look, className)}>
        {mark}
      </span>
    );
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          data-answers-mark=""
          variant="ghost"
          size="sm"
          title={words}
          className={cn(look, 'h-7 px-1.5', className)}
        >
          {mark}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(26rem,calc(100vw-2rem))]">
        <SessionWaitingAnswers sessionId={sessionId} />
      </PopoverContent>
    </Popover>
  );
}
