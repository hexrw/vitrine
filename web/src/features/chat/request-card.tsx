// The card for what Claude Code asks the owner (docs/chat.md): a permission (allow once, one of
// Claude Code's own "always" choices with where it is saved, deny with a reason), questions (one
// to four, single or multi-select, with the owner's own words), a plan to approve into a mode or
// send back with what to change, or an MCP server's question (elicit-form.tsx). It answers the
// PermissionRequest hook the server holds; the terminal shows the same dialog meanwhile and the
// first answer counts. One card for the chat, To do and the Activity panel. The Master page shows
// it on an answer card with the master's suggestion as a note, and routes the owner's choice
// through its own press (onAnswer). A request from the Agent SDK (`source`, docs/chat.md) is the
// same card: only pages answer it, so nothing on it speaks of a terminal (lib/chat-cards.ts). On a
// phone the chat draws it in a sheet (card-sheet.tsx): its actions (CardActions) stand in the
// sheet's footer, its options are rows.
import type { AskedQuestion, ChatAnswer, ChatRequest, ChatRequestEnd } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Circle, CircleDot, CircleSlash, Square, SquareCheck } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { answerRequest, chatRequestsQuery, keepRequest } from '@/api/chat';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CardActions, CardFrame, useInCardSheet } from '@/features/conversation/card-frame';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import Markdown from '@/features/session/insights/markdown';
import { VoiceButton } from '@/features/voice/voice-button';
import { usePhoneLayout } from '@/hooks/use-phone';
import {
  type AnswerDraft,
  answersOf,
  autoSecondsLeft,
  cardFoot,
  cardHeading,
  cardNotes,
  endedAnswered,
  endWords,
  goneWords,
  offeredSuggestions,
  type PlanMode,
  planModes,
  suggestionWords,
} from '@/lib/chat-cards';
import { CARD } from '@/lib/glossary-chat';
import { cn } from '@/lib/utils';
import { ElicitForm } from './elicit-form';

/** A choice on a card: the one taken stands out as the action does. */
const CHOICE =
  'h-auto min-h-8 whitespace-normal bg-card px-2.5 py-1 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';

/** Where a card's answer goes instead of the request's own endpoint, and a note under its title. */
interface AnswerRoute {
  onAnswer?: ((answer: ChatAnswer) => Promise<void>) | null;
  note?: ReactNode;
  /** How many requests wait on the owner, this one included. */
  waiting?: number;
}
const ROUTE = createContext<AnswerRoute>({});

function useAnswer(request: ChatRequest) {
  const client = useQueryClient();
  const route = useContext(ROUTE);
  const [pending, setPending] = useState(false);
  const send = async (answer: ChatAnswer) => {
    setPending(true);
    try {
      if (route.onAnswer) {
        await route.onAnswer(answer);
        return;
      }
      const result = await answerRequest(request.id, answer);
      if (result.outcome === 'gone') toast(goneWords(request, result.ended));
    } catch (error) {
      toastFailure(CARD.failed, error);
    } finally {
      setPending(false);
      void client.invalidateQueries({ queryKey: chatRequestsQuery.queryKey });
    }
  };
  return { pending, send };
}

function Frame({
  children,
  request,
  className,
}: {
  children: ReactNode;
  request: ChatRequest;
  className?: string;
}) {
  const { note, waiting } = useContext(ROUTE);
  const title = cardHeading(request);
  const notes = cardNotes(request);
  const foot = cardFoot(request, waiting);
  return (
    <CardFrame
      as="section"
      tone="waiting"
      title={title}
      aria-label={title}
      data-request-card={request.kind}
      data-request={request.id}
      className={cn(
        'max-h-[min(34rem,60dvh)] gap-3 overflow-y-auto text-[0.875rem] text-foreground',
        className,
      )}
    >
      {note && <p className="text-sm">{note}</p>}
      {notes.length > 0 && (
        <div data-request-notes="" className="grid gap-0.5 text-muted-foreground text-xs">
          {notes.map((line) => (
            <p key={line} className="[overflow-wrap:anywhere]">
              {line}
            </p>
          ))}
        </div>
      )}
      {children}
      {foot && (
        <p data-request-foot="" className="text-muted-foreground text-xs">
          {foot}
        </p>
      )}
    </CardFrame>
  );
}

function DenyBox({
  pending,
  onDeny,
  label = CARD.denyWith,
  required = false,
  placeholder = CARD.reason,
  confirm = CARD.deny,
}: {
  pending: boolean;
  onDeny: (message: string) => void;
  label?: string;
  required?: boolean;
  placeholder?: string;
  confirm?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const field = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  if (!open) {
    return (
      <Button variant="outline" size="sm" disabled={pending} onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return (
    <div className="grid w-full gap-2">
      <Label htmlFor={field} className="font-normal text-xs">
        {required ? CARD.change : CARD.reasonLabel}
      </Label>
      <Textarea
        ref={box}
        id={field}
        autoFocus
        rows={2}
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        className="min-h-16 bg-card"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={required ? 'default' : 'destructive'}
          disabled={pending || (required && !text.trim())}
          onClick={() => onDeny(text.trim())}
        >
          {confirm}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {CARD.cancel}
        </Button>
        <VoiceButton field={box} text={text} disabled={pending} className="ml-auto size-8" />
      </div>
    </div>
  );
}

/**
 * The countdown of a prompt the setting accepts by itself (Settings, Permission prompts), with
 * Accept now and Don't accept for this one; or why the setting keeps it for a person.
 */
function AutoLine({
  request,
  pending,
  onAccept,
}: {
  request: ChatRequest;
  pending: boolean;
  onAccept: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [kept, setKept] = useState(false);
  // The sheet's head counts down already.
  const counted = useInCardSheet();
  const counting = Boolean(request.auto);
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [counting]);
  const left = autoSecondsLeft(request, now);
  if (request.autoNever) {
    return (
      <p data-auto-never="" className="text-waiting-ink text-xs">
        {CARD.auto.never(request.autoNever)}
      </p>
    );
  }
  if (kept && left === null) {
    return <p className="text-muted-foreground text-xs">{CARD.auto.kept}</p>;
  }
  if (left === null || !request.auto) return null;
  const keep = () =>
    keepRequest(request.id).then(
      () => setKept(true),
      (error: Error) => toastFailure(CARD.failed, error),
    );
  return (
    <div
      data-auto-countdown={left}
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-card px-2.5 py-1.5 text-xs"
    >
      <span className="min-w-0 flex-1">
        {!counted && (
          <>
            <span className="font-medium tabular-nums">{CARD.auto.in(left)}</span>
            <span className="text-muted-foreground"> · </span>
          </>
        )}
        <span className="text-muted-foreground">{CARD.auto.rule[request.auto.rule]}</span>
      </span>
      <Button size="xs" disabled={pending} onClick={onAccept}>
        {CARD.auto.now}
      </Button>
      <Button size="xs" variant="outline" disabled={pending} onClick={() => void keep()}>
        {CARD.auto.keep}
      </Button>
    </div>
  );
}

function PermissionCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  const suggestions = offeredSuggestions(request.suggestions, isPairedDevice());
  const inSheet = useInCardSheet();
  // The Agent SDK asks for a card that leads with Deny.
  const no = request.defaultToNo === true;
  const allow = (
    <Button
      size="sm"
      variant={no ? 'outline' : 'default'}
      disabled={pending}
      onClick={() => void send({ kind: 'allow' })}
    >
      {pending && <Spinner className="size-3" aria-hidden="true" />}
      {CARD.allowOnce}
    </Button>
  );
  const deny = (
    <DenyBox
      pending={pending}
      onDeny={(message) => void send({ kind: 'deny', message: message || null })}
    />
  );
  return (
    <Frame request={request}>
      <AutoLine request={request} pending={pending} onAccept={() => void send({ kind: 'allow' })} />
      {request.target && (
        <pre
          className={cn(
            'max-h-40 min-w-0 overflow-auto whitespace-pre-wrap rounded-lg bg-card px-2.5 py-2 font-mono text-[0.75rem] leading-[1.45] [overflow-wrap:anywhere]',
            // The sheet scrolls, not a box inside it.
            inSheet && 'max-h-none',
          )}
        >
          {request.target}
        </pre>
      )}
      {request.detail && (
        <p className="whitespace-pre-wrap text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {request.detail}
        </p>
      )}
      <CardActions className="flex flex-wrap items-start gap-2">
        {no ? (
          <>
            {deny}
            {allow}
          </>
        ) : (
          <>
            {allow}
            {deny}
          </>
        )}
      </CardActions>
      {suggestions.length > 0 && (
        <ul className="grid gap-1.5">
          {suggestions.map((s) => {
            const words = suggestionWords(s);
            return (
              <li key={s.index}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={pending}
                  className="h-auto min-h-8 max-w-full justify-start whitespace-normal py-1.5 text-left phone:w-full"
                  onClick={() => void send({ kind: 'always', suggestion: s.index })}
                >
                  <span className="grid min-w-0 text-left">
                    <span className="[overflow-wrap:anywhere]">{words.label}</span>
                    {words.where && (
                      <span className="font-normal text-muted-foreground text-xs">
                        {words.where}
                      </span>
                    )}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Frame>
  );
}

/** An option's description, when it says more than its label. */
const described = (o: { label: string; description: string | null }) =>
  Boolean(o.description && o.description.trim().toLowerCase() !== o.label.trim().toLowerCase());

/**
 * An option on a phone: a row the width of the card with its mark, its label and what it means
 * beneath it, since nothing hovers there.
 */
const ROW = 'min-h-11 w-full justify-start gap-2.5 px-3 py-2.5 text-left';
function OptionRow({
  option: o,
  chosen,
  several,
}: {
  option: AskedQuestion['options'][number];
  chosen: boolean;
  several: boolean;
}) {
  const Mark = several ? (chosen ? SquareCheck : Square) : chosen ? CircleDot : Circle;
  return (
    <>
      <Mark aria-hidden="true" className="mt-0.5 size-4 shrink-0 self-start" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="[overflow-wrap:anywhere]">{o.label}</span>
        {described(o) && (
          <span className="font-normal text-xs opacity-80 [overflow-wrap:anywhere]">
            {o.description}
          </span>
        )}
      </span>
    </>
  );
}

/** An answer to one of the questions in the person's own words, typed or spoken. */
function OwnAnswer({
  question,
  text,
  disabled,
  onText,
}: {
  question: string;
  text: string;
  disabled: boolean;
  onText: (text: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-1.5">
      <Input
        ref={field}
        value={text}
        aria-label={CARD.otherLabel(question)}
        placeholder={CARD.otherPlaceholder}
        onChange={(event) => onText(event.target.value)}
        className="h-8 bg-card"
      />
      <VoiceButton field={field} text={text} disabled={disabled} className="size-8" />
    </div>
  );
}

function QuestionCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  const phone = usePhoneLayout();
  const questions = request.questions ?? [];
  const [drafts, setDrafts] = useState<AnswerDraft[]>(() =>
    questions.map(() => ({ chosen: [], own: '' })),
  );
  const answers = answersOf(questions, drafts);
  const set = (i: number, next: Partial<AnswerDraft>) =>
    setDrafts((all) => all.map((d, j) => (j === i ? { ...d, ...next } : d)));
  return (
    <Frame request={request}>
      {questions.map((q, i) => {
        const draft = drafts[i] ?? { chosen: [], own: '' };
        const labels = q.options.map((o) => o.label);
        return (
          <fieldset key={q.question} className="grid min-w-0 gap-1.5">
            <legend className="mb-1.5 font-medium">
              {q.header && <span className="mr-2 text-muted-foreground text-xs">{q.header}</span>}
              {q.question}
              {q.multiSelect && (
                <span className="ml-2 font-normal text-muted-foreground text-xs">{CARD.multi}</span>
              )}
            </legend>
            {q.multiSelect ? (
              <ToggleGroup
                type="multiple"
                variant="outline"
                size="sm"
                spacing={1}
                aria-label={q.question}
                value={draft.chosen}
                onValueChange={(value) =>
                  set(i, { chosen: value.filter((v) => labels.includes(v)) })
                }
                className={cn('flex flex-wrap justify-start', phone && 'w-full')}
              >
                {q.options.map((o) => (
                  <ToggleGroupItem
                    key={o.label}
                    value={o.label}
                    title={o.description ?? undefined}
                    className={cn(CHOICE, phone && ROW)}
                  >
                    {phone ? (
                      <OptionRow
                        option={o}
                        chosen={draft.chosen.includes(o.label)}
                        several={true}
                      />
                    ) : (
                      o.label
                    )}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : (
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={1}
                aria-label={q.question}
                value={draft.chosen[0] ?? ''}
                onValueChange={(value) => set(i, { chosen: value ? [value] : [], own: '' })}
                className={cn('flex flex-wrap justify-start', phone && 'w-full')}
              >
                {q.options.map((o) => (
                  <ToggleGroupItem
                    key={o.label}
                    value={o.label}
                    title={o.description ?? undefined}
                    className={cn(CHOICE, phone && ROW)}
                  >
                    {phone ? (
                      <OptionRow option={o} chosen={draft.chosen[0] === o.label} several={false} />
                    ) : (
                      o.label
                    )}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
            {!phone && q.options.some((o) => described(o)) && (
              <ul className="grid gap-0.5 text-muted-foreground text-xs">
                {q.options
                  .filter((o) => described(o))
                  .map((o) => (
                    <li key={o.label}>
                      {o.label}: {o.description}
                    </li>
                  ))}
              </ul>
            )}
            <OwnAnswer
              question={q.question}
              text={draft.own}
              disabled={pending}
              onText={(own) => set(i, { own, ...(q.multiSelect ? {} : { chosen: [] }) })}
            />
          </fieldset>
        );
      })}
      <CardActions className="flex flex-wrap items-start gap-2">
        <Button
          size="sm"
          disabled={pending || answers === null}
          onClick={() => answers && void send({ kind: 'answers', answers })}
        >
          {pending && <Spinner className="size-3" aria-hidden="true" />}
          {CARD.send}
        </Button>
        <DenyBox
          pending={pending}
          onDeny={(message) => void send({ kind: 'deny', message: message || null })}
        />
      </CardActions>
    </Frame>
  );
}

function PlanCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  const away = isPairedDevice();
  const modes = planModes(away);
  const [mode, setMode] = useState<PlanMode>(modes[0] ?? 'default');
  const inSheet = useInCardSheet();
  return (
    <Frame request={request}>
      {request.plan && (
        <div
          className={cn(
            'max-h-72 min-w-0 overflow-auto rounded-lg bg-card px-3 py-2',
            inSheet && 'max-h-none',
          )}
        >
          <Markdown text={request.plan} />
        </div>
      )}
      {/* With the actions, so what Approve leads to is in view beside it. */}
      <CardActions className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">{CARD.thenMode}</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={1}
          aria-label={CARD.thenMode}
          value={mode}
          onValueChange={(value) => {
            const next = modes.find((m) => m === value);
            if (next) setMode(next);
          }}
          className="flex flex-wrap justify-start"
        >
          {modes.map((m) => (
            <ToggleGroupItem key={m} value={m} className={cn(CHOICE, 'h-8')}>
              {CARD.approveInto(m).replace(/^Approve, then /, '')}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {away && <span className="text-muted-foreground text-xs">{CARD.modesAtMac}</span>}
      </CardActions>
      <CardActions className="flex flex-wrap items-start gap-2">
        <Button size="sm" disabled={pending} onClick={() => void send({ kind: 'approve', mode })}>
          {pending ? (
            <Spinner className="size-3" aria-hidden="true" />
          ) : (
            <Check aria-hidden="true" />
          )}
          {CARD.approve}
        </Button>
        <DenyBox
          pending={pending}
          label={CARD.keepPlanning}
          required
          placeholder={CARD.changePlaceholder}
          confirm={CARD.sendBack}
          onDeny={(message) => void send({ kind: 'keep-planning', message })}
        />
      </CardActions>
    </Frame>
  );
}

function ElicitationCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  return (
    <Frame request={request}>
      {request.elicitation && (
        <ElicitForm
          asked={request.elicitation}
          until={request.until}
          pending={pending}
          onAnswer={(answer) => void send(answer)}
        />
      )}
    </Frame>
  );
}

export function RequestCard({
  request,
  className,
  onAnswer,
  note,
  waiting,
}: {
  request: ChatRequest;
  className?: string;
  /** How many requests of its session wait, this one included: past one the card says 1 of N. */
  waiting?: number;
  /** Answers through the caller (the Master page's press) instead of the request's endpoint. */
  onAnswer?: (answer: ChatAnswer) => Promise<void>;
  /** A line under the card's title (the master's suggestion and reason). */
  note?: ReactNode;
}) {
  const inner =
    request.kind === 'question' ? (
      <QuestionCard key={request.id} request={request} />
    ) : request.kind === 'plan' ? (
      <PlanCard key={request.id} request={request} />
    ) : request.kind === 'elicitation' ? (
      <ElicitationCard key={request.id} request={request} />
    ) : (
      <PermissionCard key={request.id} request={request} />
    );
  const card =
    onAnswer || note || waiting ? (
      <ROUTE.Provider value={{ onAnswer: onAnswer ?? null, note, waiting }}>{inner}</ROUTE.Provider>
    ) : (
      inner
    );
  return className ? <div className={className}>{card}</div> : card;
}

/** What became of the last request, for a while after it ended. */
export function EndedNote({ ended }: { ended: ChatRequestEnd }) {
  const Icon = endedAnswered(ended) ? Check : CircleSlash;
  return (
    <p
      role="status"
      data-request-ended={ended.how}
      className="flex min-w-0 items-center gap-1.5 px-1 text-muted-foreground text-xs"
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{endWords(ended)}</span>
    </p>
  );
}
