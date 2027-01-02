// The answer box: the owner answers a session's question where it shows (To do, the session's
// page, the chat, a board card's Answer). A field that grows with the text, Enter to send with the
// default way, Shift+Enter for a new line, the session's suggested answers as buttons that fill
// the field, and the ways of sending this session allows (lib/answers.ts). QuestionAnswerBox is the
// one question card around it: the longer description, attachments, each option's tooltip and
// explanation, several picks or options only, the wait and the default meanwhile
// (lib/question-card.ts); its rich parts load with the first card that has any.

import type { AnswerTarget } from '@shared/answers';
import type { QuestionRecord } from '@shared/types';
import { ChevronDown, CornerDownLeft } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Kbd } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CardActions, useInCardSheet } from '@/features/conversation/card-frame';
import { VoiceButton } from '@/features/voice/voice-button';
import { useNow } from '@/hooks/use-now';
import { phoneNow } from '@/hooks/use-phone';
import { loadQuestionRich } from '@/lazy';
import { type AnswerButton, type AnswerPlan, answerPlan } from '@/lib/answers';
import { enterMeans } from '@/lib/composing';
import { ANSWER, DEFAULTS, QUESTION_CARD } from '@/lib/glossary-todo';
import {
  type ChoiceView,
  clock,
  composeAnswer,
  folds,
  questionView,
  secondsLeft,
} from '@/lib/question-card';
import { keyHint } from '@/lib/row-menu';
import { defaultAnswer, defaultOf, defaultWay } from '@/lib/todo-default';
import { cn } from '@/lib/utils';
import { draftOf, keepDraft } from './answer-drafts';
import { OwnNotes, Standing } from './session-notes';
import { useAnswerQuestion } from './use-answer-question';

const QuestionRich = lazy(loadQuestionRich);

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
  /** Per option, in the order of `options`: its tooltip and whether it has more to open. */
  choices?: readonly ChoiceView[];
  /** Several options may be picked: checkboxes, and the answer names each. */
  multiple?: boolean;
  /** The owner may write their own answer; false hides the field (options only). */
  freeText?: boolean;
  /** An option's explanation and attachments, drawn under it once opened. */
  explain?: (choice: ChoiceView) => ReactNode;
  /** What is written and picked is kept under this name when the box goes (answer-drafts.ts). */
  draftKey?: string;
  /** What else can be done with the question, in the row of its buttons (To do's detail). */
  more?: ReactNode;
  /** What it holds when it opens and no draft was kept: the answer being changed. */
  initial?: { text: string; picked: readonly string[] };
  /** The answer that stands: the same words again are not sent. */
  same?: string | null;
  /** Drawn between the field and the buttons (why an answer is changed). */
  extra?: ReactNode;
}

// On a phone an option is a row the width of the card, its words wrapped.
const OPTION_BUTTON =
  'h-auto min-h-8 whitespace-normal py-1 text-left aria-pressed:border-ring aria-pressed:bg-tint aria-pressed:text-tint-ink phone:w-full phone:shrink phone:justify-start phone:py-2.5 phone:[overflow-wrap:anywhere]';

/** The digit that chooses an option, where the page answers it (To do's detail). */
function Digit({ n, keyed }: { n: number; keyed: boolean }) {
  if (!keyed || n > 8) return null;
  return (
    <Kbd aria-hidden="true" className="-ml-1 bg-fill pointer-coarse:hidden">
      {n + 1}
    </Kbd>
  );
}

/** An option with its tooltip (hover and focus), its explanation one press away. */
function ChoiceRow({
  choice,
  control,
  explain,
}: {
  choice: ChoiceView;
  /** The option's own control, given the id of its tip for its description. */
  control: (tipId: string | undefined) => ReactNode;
  explain?: (choice: ChoiceView) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const panelId = useId();
  const tip = choice.tip ? tipId : undefined;
  return (
    <li data-choice={choice.label} className="grid min-w-0 gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {choice.tip ? (
          <Tooltip>
            <TooltipTrigger asChild>{control(tip)}</TooltipTrigger>
            <TooltipContent className="max-w-xs">{choice.tip}</TooltipContent>
          </Tooltip>
        ) : (
          control(tip)
        )}
        {choice.more && explain && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={QUESTION_CARD.moreAbout(choice.label)}
            onClick={() => setOpen(!open)}
            className="text-muted-foreground"
          >
            <ChevronDown
              aria-hidden="true"
              className={cn('transition-transform', !open && '-rotate-90')}
            />
            {QUESTION_CARD.more}
          </Button>
        )}
      </div>
      {choice.tip && (
        // Read with the option; shown under it where nothing hovers (a touch screen).
        <span
          id={tipId}
          className="sr-only text-muted-foreground text-xs pointer-coarse:not-sr-only"
        >
          {choice.tip}
        </span>
      )}
      {open && explain && (
        <div id={panelId} className="ml-1 grid min-w-0 gap-2 border-l-2 py-0.5 pl-3">
          {explain(choice)}
        </div>
      )}
    </li>
  );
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
  choices,
  multiple = false,
  freeText = true,
  explain,
  draftKey,
  more,
  initial,
  same = null,
  extra,
}: AnswerComposerProps) {
  const [text, setText] = useState(() => (draftOf(draftKey) ?? initial)?.text ?? '');
  const [picked, setPicked] = useState<string[]>(() => [
    ...((draftOf(draftKey) ?? initial)?.picked ?? []),
  ]);
  useEffect(() => {
    if (draftKey !== undefined) keepDraft(draftKey, { text, picked });
  }, [draftKey, text, picked]);
  const field = useRef<HTMLTextAreaElement>(null);
  const noteId = useId();
  const keysId = useId();
  // One option with a field: the option fills the field, as the plain row does. Several, or
  // options only: the picks and the field's words make the answer.
  const fills = !multiple && freeText;
  const answer = fills ? text.trim() : composeAnswer(options, picked, freeText ? text : '');
  const ready = answer !== '' && answer !== same && !pending;
  const primary = plan.buttons.find((b) => b.primary) ?? plan.buttons[0];
  const send = (button: AnswerButton | undefined) => {
    if (!button || !ready) return;
    onSend(answer, button);
  };
  // An option goes into the field, which takes the focus to add to it; not on a phone, where that
  // would bring the keyboard up over the card.
  const fill = (option: string) => {
    setText(option);
    if (!phoneNow()) field.current?.focus();
  };
  const notes = [plan.note, extraNote].filter(Boolean);
  const rows = choices && choices.length === options.length ? choices : null;
  return (
    <div data-answer-box="" className={cn('grid gap-2', className)}>
      {rows && (
        <fieldset className="grid min-w-0 gap-1.5">
          <legend className={cn('mb-1 text-muted-foreground text-xs', !multiple && 'sr-only')}>
            {multiple ? QUESTION_CARD.pickSeveral : fills ? ANSWER.options : QUESTION_CARD.pickOne}
          </legend>
          <ul className="grid min-w-0 gap-1.5">
            {rows.map((choice, n) => (
              <ChoiceRow
                key={choice.label}
                choice={choice}
                explain={explain}
                control={(tip) =>
                  multiple ? (
                    <Label className="min-h-8 w-fit max-w-full cursor-pointer gap-2 font-normal leading-5 phone:min-h-11 phone:w-full phone:rounded-lg phone:border phone:px-3 phone:py-2">
                      <Checkbox
                        data-option=""
                        checked={picked.includes(choice.label)}
                        disabled={pending}
                        aria-describedby={tip}
                        onCheckedChange={(on) =>
                          setPicked((now) =>
                            on === true
                              ? [...now, choice.label]
                              : now.filter((p) => p !== choice.label),
                          )
                        }
                      />
                      <Digit n={n} keyed={more !== undefined} />
                      {choice.label}
                    </Label>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-option=""
                      aria-pressed={
                        fills ? text.trim() === choice.label : picked[0] === choice.label
                      }
                      aria-describedby={tip}
                      disabled={pending}
                      onClick={() => {
                        if (fills) fill(choice.label);
                        else setPicked([choice.label]);
                      }}
                      className={OPTION_BUTTON}
                    >
                      <Digit n={n} keyed={more !== undefined} />
                      {choice.label}
                    </Button>
                  )
                }
              />
            ))}
          </ul>
        </fieldset>
      )}
      {!rows && options.length > 0 && (
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="sr-only">{ANSWER.options}</legend>
          {options.map((option, n) => (
            <Button
              key={option}
              type="button"
              variant="outline"
              size="sm"
              data-option=""
              aria-pressed={text.trim() === option}
              disabled={pending}
              onClick={() => fill(option)}
              className={OPTION_BUTTON}
            >
              <Digit n={n} keyed={more !== undefined} />
              {option}
            </Button>
          ))}
        </fieldset>
      )}
      {freeText && (
        <Textarea
          ref={field}
          value={text}
          rows={1}
          placeholder={fills ? ANSWER.placeholder : QUESTION_CARD.addOwn}
          aria-label={`${ANSWER.field}: ${question}`}
          aria-describedby={[notes.length > 0 ? noteId : null, keysId].filter(Boolean).join(' ')}
          disabled={pending}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (enterMeans(event.nativeEvent) !== 'send') return;
            event.preventDefault();
            send(primary);
          }}
          className="max-h-60 min-h-9 resize-none bg-background py-1.5 phone:min-h-11 phone:py-2.5"
        />
      )}
      {extra}
      <CardActions
        className={cn(
          'flex flex-wrap items-center gap-y-1.5',
          more ? 'gap-x-1.5' : 'justify-end gap-x-3',
        )}
      >
        {freeText && (
          <p
            id={keysId}
            className={cn(
              'mr-auto text-muted-foreground text-xs pointer-coarse:sr-only',
              more && 'sr-only',
            )}
          >
            {ANSWER.keys}
          </p>
        )}
        {freeText && (
          <VoiceButton
            field={field}
            text={text}
            disabled={pending}
            className="size-8 phone:size-11"
          />
        )}
        {plan.buttons.map((button) => (
          <Button
            key={button.action}
            type="button"
            size="sm"
            // Filled once there is an answer to send, so a list of questions holds one filled
            // button at most: the one being answered.
            variant={button.primary && answer !== '' && answer !== same ? 'default' : 'outline'}
            title={button.hint}
            disabled={!ready}
            onClick={() => send(button)}
          >
            {button.primary && <CornerDownLeft aria-hidden="true" />}
            {button.label}
            <span className="sr-only">. {button.hint}</span>
          </Button>
        ))}
        {more}
      </CardActions>
      {notes.length > 0 && (
        <p id={noteId} className="text-muted-foreground text-xs">
          {notes.join(' ')}
        </p>
      )}
    </div>
  );
}

/** The session's call waits for the answer right now: how long it still waits, by the second. */
function WaitLine({ until }: { until: number | null | undefined }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until == null || until <= Date.now()) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  const left = secondsLeft(until, now);
  // The phone's sheet counts down in its head.
  const counted = useInCardSheet();
  if (left === null) return null;
  return (
    <p data-question-wait="" className="font-medium text-waiting-ink text-xs">
      {QUESTION_CARD.waiting}
      {!counted && ` · ${QUESTION_CARD.left(clock(left))}`}
    </p>
  );
}

/** The description as plain text until the rich parts arrive. */
function PlainDetail({ text }: { text: string }) {
  return (
    <p
      className={cn(
        'min-w-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]',
        folds(text) && 'line-clamp-4',
      )}
    >
      {text}
    </p>
  );
}

export const explainChoice = (choice: ChoiceView) => (
  <Suspense fallback={choice.detail ? <PlainDetail text={choice.detail} /> : null}>
    <QuestionRich detail={choice.detail} attachments={choice.attachments} />
  </Suspense>
);

/**
 * The one card for a question a session recorded, under its title (the caller's): the longer
 * description, its attachments, the wait and the default meanwhile, how it stands when its answer
 * comes late and what the session noted for itself, then the answer box. The
 * answer closes the question and goes to the session now or with its next prompt; one kept for
 * the next prompt can be undone from the toast. Without a target (not answerable here, or not
 * known yet) it shows the material without the box.
 */
export function QuestionAnswerBox({
  question,
  target,
  className,
  more,
}: {
  question: QuestionRecord;
  target?: AnswerTarget | null;
  className?: string;
  /** What else can be done with it, in the row of the answer's buttons. */
  more?: ReactNode;
}) {
  const view = questionView(question);
  return (
    <div data-question-card="" className={cn('grid min-w-0 gap-2', className)}>
      {(view.detail || view.attachments.length > 0) && (
        <Suspense fallback={view.detail ? <PlainDetail text={view.detail} /> : null}>
          <QuestionRich detail={view.detail} attachments={view.attachments} fold />
        </Suspense>
      )}
      <WaitLine until={question.waitingUntil} />
      {view.meanwhile && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 text-muted-foreground text-xs [overflow-wrap:anywhere]">
            {QUESTION_CARD.meanwhile}: {view.meanwhile}
          </p>
          {target && question.state === 'open' && (
            <GoWithDefault question={question} target={target} keyed={more !== undefined} />
          )}
        </div>
      )}
      <Standing question={question} target={target} />
      <OwnNotes question={question} />
      {target && question.state === 'open' && (
        <QuestionAnswer question={question} target={target} view={view} more={more} />
      )}
    </div>
  );
}

/** One press agrees to the default, whose words stand beside it. */
function GoWithDefault({
  question,
  target,
  keyed,
}: {
  question: QuestionRecord;
  target: AnswerTarget;
  /** The page answers its key (To do's detail). */
  keyed: boolean;
}) {
  const { answer, pending } = useAnswerQuestion();
  const words = defaultOf(question);
  if (words === null) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      data-act="default"
      disabled={pending}
      aria-keyshortcuts={keyed ? 'y' : undefined}
      onClick={() => {
        const { via, atOnce } = defaultWay(question, target, Date.now());
        void answer(question, defaultAnswer(words), via, atOnce);
      }}
    >
      {DEFAULTS.go}
      {keyed && (
        <Kbd aria-hidden="true" className="-mr-1 bg-fill pointer-coarse:hidden">
          {keyHint({ shortcut: 'todo.default' })}
        </Kbd>
      )}
    </Button>
  );
}

function QuestionAnswer({
  question,
  target,
  view,
  more,
}: {
  question: QuestionRecord;
  target: AnswerTarget;
  view: ReturnType<typeof questionView>;
  more?: ReactNode;
}) {
  const now = useNow();
  const { answer, pending } = useAnswerQuestion();
  return (
    <AnswerComposer
      question={question.text}
      options={question.options}
      plan={answerPlan(target, now)}
      pending={pending}
      choices={view.plainOptions ? undefined : view.choices}
      multiple={view.multiple}
      freeText={view.freeText}
      explain={explainChoice}
      draftKey={question.id}
      more={more}
      onSend={(text, button) => void answer(question, text, button.via)}
    />
  );
}
