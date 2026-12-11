// The answer box: the owner answers a session's question where it shows (To do, the session's
// page, the Activity panel's Waiting group). A field that grows with the text, Enter to send with
// the default way, Shift+Enter for a new line, the session's suggested answers as buttons that
// fill the field, and the ways of sending this session allows (lib/answers.ts).

import type { AnswerTarget } from '@shared/answers';
import type { QuestionRecord } from '@shared/types';
import { CornerDownLeft } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useGiveAnswer, useWithdrawAnswer } from '@/api/answers';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useNow } from '@/hooks/use-now';
import { type AnswerButton, type AnswerPlan, answerPlan, enterMeans } from '@/lib/answers';
import { ANSWER } from '@/lib/glossary-todo';
import { cn } from '@/lib/utils';

export interface AnswerComposerProps {
  /** What the field answers, for screen readers: the question's text. */
  question: string;
  /** Suggested answers: each fills the field. */
  options?: readonly string[];
  plan: AnswerPlan;
  pending?: boolean;
  /** Sends the text the way the button says; resolves when the server took it. */
  onSend: (text: string, button: AnswerButton) => void;
  /** A note under the buttons from the caller (a warning of its own), after the plan's. */
  extraNote?: string | null;
  className?: string;
}

/** The field, the suggested answers and the buttons; what sending does is the caller's. */
export function AnswerComposer({
  question,
  options = [],
  plan,
  pending = false,
  onSend,
  extraNote = null,
  className,
}: AnswerComposerProps) {
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const noteId = useId();
  const keysId = useId();
  const ready = text.trim() !== '' && !pending;
  const primary = plan.buttons.find((b) => b.primary) ?? plan.buttons[0];
  const send = (button: AnswerButton | undefined) => {
    if (!button || !ready) return;
    onSend(text.trim(), button);
  };
  const notes = [plan.note, extraNote].filter(Boolean);
  return (
    <div data-answer-box="" className={cn('grid gap-2', className)}>
      {options.length > 0 && (
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="sr-only">{ANSWER.options}</legend>
          {options.map((option) => (
            <Button
              key={option}
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={text.trim() === option}
              disabled={pending}
              onClick={() => {
                setText(option);
                field.current?.focus();
              }}
              className="h-auto min-h-8 whitespace-normal py-1 text-left aria-pressed:border-primary aria-pressed:bg-primary/10"
            >
              {option}
            </Button>
          ))}
        </fieldset>
      )}
      <Textarea
        ref={field}
        value={text}
        rows={1}
        placeholder={ANSWER.placeholder}
        aria-label={`${ANSWER.field}: ${question}`}
        aria-describedby={[notes.length > 0 ? noteId : null, keysId].filter(Boolean).join(' ')}
        disabled={pending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (enterMeans(event.nativeEvent) !== 'send') return;
          event.preventDefault();
          send(primary);
        }}
        className="max-h-60 min-h-9 resize-none bg-background py-1.5"
      />
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
        <p id={keysId} className="mr-auto text-muted-foreground text-xs pointer-coarse:sr-only">
          {ANSWER.keys}
        </p>
        {plan.buttons.map((button) => (
          <Button
            key={button.action}
            type="button"
            size="sm"
            variant={button.primary ? 'default' : 'outline'}
            title={button.hint}
            disabled={!ready}
            onClick={() => send(button)}
          >
            {button.primary && <CornerDownLeft aria-hidden="true" />}
            {button.label}
            <span className="sr-only">. {button.hint}</span>
          </Button>
        ))}
      </div>
      {notes.length > 0 && (
        <p id={noteId} className="text-waiting-ink text-xs">
          {notes.join(' ')}
        </p>
      )}
    </div>
  );
}

/**
 * The answer box for a question a session recorded: the answer closes the question and goes to
 * the session now or with its next prompt; one kept for the next prompt can be undone from the
 * toast.
 */
export function QuestionAnswerBox({
  question,
  target,
  className,
}: {
  question: QuestionRecord;
  target: AnswerTarget;
  className?: string;
}) {
  const now = useNow();
  const give = useGiveAnswer();
  const withdraw = useWithdrawAnswer();
  return (
    <AnswerComposer
      question={question.text}
      options={question.options}
      plan={answerPlan(target, now)}
      pending={give.isPending}
      className={className}
      onSend={(text, button) =>
        // mutateAsync: the box goes once the question leaves the list, and its toasts with it
        // would not show with mutate's callbacks.
        give.mutateAsync({ question: question.id, text, via: button.via }).then(
          () =>
            button.via === 'next'
              ? toast.success(ANSWER.keptToast, {
                  description: question.text,
                  action: {
                    label: ANSWER.undo,
                    onClick: () =>
                      withdraw.mutateAsync(question.id).then(
                        () => toast.success(ANSWER.withdrawnToast),
                        (error: Error) =>
                          toast.error(ANSWER.sendFailed, { description: error.message }),
                      ),
                  },
                })
              : toast.success(ANSWER.sentToast, { description: question.text }),
          (error: Error) => toast.error(ANSWER.sendFailed, { description: error.message }),
        )
      }
    />
  );
}
