// An answer the owner gave and can still change (docs/questions.md, "Changing an answer"): the
// answers before it, then Change answer, which opens the question's own form filled with the answer
// that stands and a line for why. On To do's Closed view, in the list on a session's page and under
// the answered cards of the chat. The session is told; the words never say the answer is taken back.
import type { AnswerTarget } from '@shared/answers';
import type { AnswerFixed, QuestionRecord } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { givenQuery, useChangeAnswer } from '@/api/answers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toastFailure } from '@/features/errors/toast-failure';
import { useNow } from '@/hooks/use-now';
import type { AnswerButton } from '@/lib/answers';
import { changePlan, firstValues } from '@/lib/change-answer';
import { ago } from '@/lib/format';
import { CHANGE } from '@/lib/glossary-todo';
import { questionView } from '@/lib/question-card';
import { newSendId } from '@/lib/send-once';
import { cn } from '@/lib/utils';
import { AnswerComposer, explainChoice } from './answer-box';
import { dropDraft } from './answer-drafts';
import { changeTaken, useWantedChange } from './change-wanted';
import { OwnNotes, Standing } from './session-notes';

/** The answers before the one that stands, newest first, and why the owner changed it. */
function Before({ question }: { question: QuestionRecord }) {
  const now = useNow();
  const earlier = [...(question.earlier ?? [])].reverse();
  if (earlier.length === 0) return null;
  return (
    <dl data-earlier-answers="" className="grid gap-0.5 text-muted-foreground text-xs">
      {question.change?.why && (
        <div>
          <dt className="inline font-medium">{CHANGE.because}: </dt>
          <dd className="inline [overflow-wrap:anywhere]">{question.change.why}</dd>
        </div>
      )}
      {earlier.map((e) => (
        <div key={e.at}>
          <dt className="inline font-medium">{CHANGE.before}: </dt>
          <dd className="inline [overflow-wrap:anywhere]">
            {e.answer ?? CHANGE.noWords}, {ago(e.at, now)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ChangeForm({
  question,
  target,
  onClose,
}: {
  question: QuestionRecord;
  target: AnswerTarget;
  onClose: () => void;
}) {
  const now = useNow();
  const change = useChangeAnswer();
  const [why, setWhy] = useState('');
  const whyId = useId();
  // One id for this change: a press repeated after a lost answer is the same change.
  const press = useRef({ key: '', id: '' });
  const view = questionView(question);
  const draftKey = `change:${question.id}`;
  const send = (text: string, button: AnswerButton) => {
    const key = [text, why.trim(), button.via].join('\n');
    if (press.current.key !== key) press.current = { key, id: newSendId() };
    change
      .mutateAsync({
        question: question.id,
        text,
        why: why.trim() || null,
        via: button.via,
        id: press.current.id,
      })
      .then(
        () => {
          dropDraft(draftKey);
          toast.success(button.via === 'now' ? CHANGE.toldToast : CHANGE.keptToast, {
            description: question.text,
          });
          onClose();
        },
        (error: Error) => toastFailure(CHANGE.failed, error),
      );
  };
  return (
    <div data-change-answer={question.id} className="grid min-w-0 gap-2">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-muted-foreground text-xs">{CHANGE.about}</p>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => {
            dropDraft(draftKey);
            onClose();
          }}
          className="shrink-0 phone:h-11"
        >
          {CHANGE.cancel}
        </Button>
      </div>
      <Standing question={question} target={target} />
      <AnswerComposer
        question={question.text}
        options={question.options}
        plan={changePlan(target, now)}
        pending={change.isPending}
        choices={view.plainOptions ? undefined : view.choices}
        multiple={view.multiple}
        freeText={view.freeText}
        explain={explainChoice}
        draftKey={draftKey}
        initial={firstValues(question)}
        same={question.answer}
        onSend={send}
        extra={
          <div className="grid gap-1">
            <Label htmlFor={whyId} className="font-normal text-muted-foreground text-xs">
              {CHANGE.why}
            </Label>
            <Input
              id={whyId}
              value={why}
              maxLength={500}
              placeholder={CHANGE.whyPlaceholder}
              disabled={change.isPending}
              onChange={(event) => setWhy(event.target.value)}
              className="h-8 bg-background phone:h-11"
            />
          </div>
        }
      />
    </div>
  );
}

/**
 * The answers before this one, and Change answer or why there is none. `fixed` undefined (an older
 * server): nothing is offered. An answer still waiting says nothing here: Edit and Withdraw stand
 * where it waits.
 */
export function ChangeAnswer({
  question,
  target,
  fixed,
  className,
}: {
  question: QuestionRecord;
  target: AnswerTarget;
  fixed: AnswerFixed | null | undefined;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const wanted = useWantedChange() === question.id;
  useEffect(() => {
    if (!wanted) return;
    changeTaken();
    if (fixed !== null) return;
    setOpen(true);
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'nearest' }));
  }, [wanted, fixed]);
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  };
  return (
    <div ref={box} className={cn('grid min-w-0 gap-1.5 empty:hidden', className)}>
      <Before question={question} />
      <OwnNotes question={question} />
      {fixed === null &&
        (open ? (
          <ChangeForm question={question} target={target} onClose={close} />
        ) : (
          <Button
            ref={button}
            type="button"
            size="xs"
            variant="outline"
            data-act="change"
            aria-label={`${CHANGE.name}: ${question.text}`}
            // Says it opens something: a chat that follows its end then keeps this row in place.
            aria-expanded={false}
            onClick={() => setOpen(true)}
            className="justify-self-start phone:h-11"
          >
            <Pencil aria-hidden="true" />
            {CHANGE.name}
          </Button>
        ))}
      {fixed && <p className="text-muted-foreground text-xs">{CHANGE.fixed[fixed]}</p>}
    </div>
  );
}

/** Under the answer of a question of Claude Code's own card in the chat (its call, its place). */
export function ChangeAsked({
  sessionId,
  call,
  n,
}: {
  sessionId: string;
  call: string;
  n: number;
}) {
  const { data } = useQuery(givenQuery(sessionId));
  const given = data?.items.find((g) => g.call?.id === call && g.call.n === n);
  if (given?.kind !== 'dialog') return null;
  return (
    <div className="grid gap-1 pt-1">
      {given.question.change && (
        <p>
          <span className="text-muted-foreground">{CHANGE.changed}: </span>
          {given.question.answer}
        </p>
      )}
      <ChangeAnswer
        question={given.question}
        target={data?.session ?? { hostedId: null }}
        fixed={given.fixed}
      />
    </div>
  );
}

/** Under a call of ask_owner in the chat: the answers its questions have now. */
export function ChangeRecorded({ sessionId, ids }: { sessionId: string; ids: readonly string[] }) {
  const { data } = useQuery({ ...givenQuery(sessionId), enabled: ids.length > 0 });
  const given = ids.flatMap((id) => data?.items.find((g) => g.id === id) ?? []);
  if (given.length === 0) return null;
  return (
    <ul className="grid gap-2 text-sm">
      {given.map(({ id, question, fixed }) => (
        <li key={id} className="grid gap-0.5">
          <p className="font-semibold">{question.text}</p>
          {question.answer && <p>{question.answer}</p>}
          <ChangeAnswer
            question={question}
            target={data?.session ?? { hostedId: null }}
            fixed={fixed}
          />
        </li>
      ))}
    </ul>
  );
}
