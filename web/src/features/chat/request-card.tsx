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
// sheet's footer. A question's options are lines at every width, chosen with 1 to 9 where the card
// answers its key; no single key answers a permission or a plan.
import type {
  AskedQuestion,
  ChatAnswer,
  ChatAnswerResponse,
  ChatRequest,
  ChatRequestEdit,
  ChatRequestEnd,
} from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  Check,
  Circle,
  CircleDot,
  CircleSlash,
  Maximize2,
  Square,
  SquareCheck,
} from 'lucide-react';
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { answerRequest, chatRequestsQuery, keepRequest } from '@/api/chat';
import { DiffLines } from '@/components/diff-lines';
import { OutLink } from '@/components/out-link';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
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
  type AskedPart,
  answeredWords,
  answersOf,
  autoSecondsLeft,
  type CardKeySays,
  type CarefulStep,
  cardFoot,
  cardHeading,
  cardHint,
  cardNotes,
  cardReason,
  carefulStep,
  changesNothing,
  editLine,
  endedAnswered,
  endWords,
  fallbackName,
  goneWords,
  keysGoTo,
  OTHER,
  offeredSuggestions,
  otherOpen,
  outsideSandbox,
  type PlanMode,
  permissionKey,
  picked,
  pickedIn,
  planAsks,
  planModes,
  refusalLines,
  shellFacts,
  suggestionWords,
  unreadPart,
} from '@/lib/chat-cards';
import { diffLines } from '@/lib/diff-lines';
import { CARD } from '@/lib/glossary-chat';
import { cn } from '@/lib/utils';
import {
  CardKeyed,
  CardKeyHint,
  OptionKeyHint,
  useCardKey,
  useCardKeyName,
  useFocusAfter,
  useKeysAnswer,
  useOptionKeys,
} from './card-keys';
import { ElicitForm } from './elicit-form';

/** A choice on a card: the one taken stands on the tint, with a check. */
const CHOICE =
  'h-auto whitespace-normal data-[state=on]:bg-tint data-[state=on]:text-tint-ink data-[state=on]:hover:bg-tint';

/** A plan's mode; Approve is the card's one filled button. */
const MODE = cn(CHOICE, 'min-h-8 px-2.5 py-1');

/** Where a card's answer goes instead of the request's own endpoint, and a note under its title. */
interface AnswerRoute {
  onAnswer?: ((answer: ChatAnswer) => Promise<void>) | null;
  /** Told what the request's own endpoint said of an answer, in place of a toast (the panel). */
  onAnswered?: ((answer: ChatAnswer, result: ChatAnswerResponse) => void) | null;
  note?: ReactNode;
  /** How many requests wait on the owner, this one included. */
  waiting?: number;
  /** The session's folder: a file in it is named from there. */
  cwd?: string | null;
}
const ROUTE = createContext<AnswerRoute>({});
/** The card came up over other work (carefulStep): how to get to its session. */
const CAREFUL = createContext<(() => void) | null>(null);

/**
 * Whether the sheet a card is drawn in scrolls what it asks, in place of a box inside it. Not where it
 * has to be read to its end first: only its own box knows when that was.
 */
function useSheetScrolls(): boolean {
  const careful = useContext(CAREFUL) !== null;
  return useInCardSheet() && !careful;
}

/** Why Allow is off on such a card, or the way to where it is. */
function CarefulLine({ step, open }: { step: CarefulStep; open: () => void }) {
  if (step === 'allow') return null;
  return (
    <p
      data-card-careful={step}
      className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs"
    >
      {step === 'read' ? CARD.readFirst : CARD.openFirst}
      {step === 'open' && (
        <Button size="xs" variant="outline" onClick={open}>
          {CARD.openSession}
        </Button>
      )}
    </p>
  );
}

function useAnswer(request: ChatRequest) {
  const client = useQueryClient();
  const route = useContext(ROUTE);
  const [pending, setPending] = useState(false);
  const send = async (answer: ChatAnswer) => {
    setPending(true);
    const pressed = document.activeElement;
    try {
      if (route.onAnswer) {
        await route.onAnswer(answer);
        return;
      }
      const result = await answerRequest(request.id, answer);
      if (route.onAnswered) route.onAnswered(answer, result);
      else if (result.outcome === 'gone') toast(goneWords(request, result.ended));
    } catch (error) {
      toastFailure(CARD.failed, error);
      // The button switched off as the answer went has lost the focus: back to it.
      window.setTimeout(() => {
        const lost = document.activeElement === null || document.activeElement === document.body;
        if (lost && pressed instanceof HTMLElement && pressed.isConnected) pressed.focus();
      }, 50);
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
  reason = null,
  className,
}: {
  children: ReactNode;
  request: ChatRequest;
  /** Why it asks, after the title, in grey. */
  reason?: string | null;
  className?: string;
}) {
  const { note, waiting } = useContext(ROUTE);
  const focusAfter = useFocusAfter(useInCardSheet());
  const title = cardHeading(request);
  const notes = cardNotes(request);
  const foot = cardFoot(request, waiting);
  return (
    <CardFrame
      as="section"
      tone="waiting"
      title={
        <>
          <span title={cardHint(request)}>{title}</span>
          {reason && (
            <span
              data-request-reason=""
              className="font-normal text-muted-foreground [overflow-wrap:anywhere]"
            >
              {' '}
              {reason}
            </span>
          )}
        </>
      }
      aria-label={title}
      data-request-card={request.kind}
      data-request={request.id}
      {...focusAfter}
      className={cn(
        'overflow-y-auto text-sm',
        // A plan or a diff is read before it is answered: its card takes most of the window.
        request.kind === 'plan' || request.edit
          ? 'max-h-[min(52rem,76dvh)]'
          : 'max-h-[min(34rem,60dvh)]',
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
  field: fieldLabel = CARD.reasonLabel,
  placeholder = CARD.reason,
  confirm = CARD.deny,
  tone = 'destructive',
  words,
}: {
  pending: boolean;
  onDeny: (message: string) => void;
  label?: string;
  required?: boolean;
  /** The field's label. */
  field?: string;
  placeholder?: string;
  confirm?: string;
  /** How the button that sends it is drawn. */
  tone?: 'default' | 'destructive' | 'secondary';
  /** What is written, held by the caller, where the box is drawn in two places. */
  words?: [string, (text: string) => void];
}) {
  const [open, setOpen] = useState(false);
  const own = useState('');
  const [text, setText]: [string, (text: string) => void] = words ?? own;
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
        {fieldLabel}
      </Label>
      <Textarea
        ref={box}
        id={field}
        autoFocus
        rows={2}
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        className="min-h-16"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={tone}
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
  /** Null: not from this card. */
  onAccept: (() => void) | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [kept, setKept] = useState(false);
  // The head of the chat's sheet counts down already; that of the map's has no room for it.
  const counted = useSheetScrolls();
  const counting = Boolean(request.auto);
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [counting]);
  const left = autoSecondsLeft(request, now);
  if (request.autoNever) {
    return (
      <p data-auto-never="" className="text-muted-foreground text-xs">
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
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs"
    >
      <span className="min-w-0 flex-1">
        {!counted && (
          <>
            <span className="font-semibold tabular-nums">{CARD.auto.in(left)}</span>
            <span className="text-muted-foreground"> · </span>
          </>
        )}
        <span className="text-muted-foreground">{CARD.auto.rule[request.auto.rule]}</span>
      </span>
      {onAccept && (
        <Button size="xs" disabled={pending} onClick={onAccept}>
          {CARD.auto.now}
        </Button>
      )}
      <Button size="xs" variant="outline" disabled={pending} onClick={() => void keep()}>
        {CARD.auto.keep}
      </Button>
    </div>
  );
}

/**
 * A box of text that scrolls. `cut`: it holds more than it shows; `more`: some of that is below;
 * `read`: its end was in view once, all of it drawn (`drawn`). `on` brings the next part.
 */
function useReading(drawn = true) {
  const box = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const [more, setMore] = useState(false);
  const [read, setRead] = useState(false);
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const below = el.scrollHeight - el.clientHeight - el.scrollTop;
    setCut(el.scrollHeight - el.clientHeight > 1);
    setMore(below > 1);
    if (drawn && below <= 1 && el.clientHeight > 0) setRead(true);
  }, [drawn]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // The box as the window changes, its text as code in it is coloured and pictures load.
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    measure();
    return () => watch.disconnect();
  }, [measure]);
  const on = () => {
    const el = box.current;
    // Two lines of what was read stay in view.
    el?.scrollBy({ top: Math.max(el.clientHeight - 36, 36) });
  };
  return { box, measure, cut, more, read, on };
}

/** Over a box's last lines while there is more below. */
function Fade({ className, ...props }: { 'data-plan-more'?: string; className?: string }) {
  return (
    <div
      aria-hidden="true"
      {...props}
      className={cn(
        'pointer-events-none absolute inset-x-px bottom-px h-8 rounded-b-md bg-linear-to-t from-(--code-bg) to-transparent',
        className,
      )}
    />
  );
}

/** Under a box with more below: the button that brings the next part of it. */
function ReadOn({ reading, keyed }: { reading: ReturnType<typeof useReading>; keyed: boolean }) {
  const { box, more, on } = reading;
  const careful = useContext(CAREFUL) !== null;
  if (!more) return null;
  return (
    <p className="flex items-center gap-1.5 text-xs">
      <Button
        variant="link"
        size="xs"
        data-read-on=""
        className="h-6 p-0 text-xs"
        onClick={() => {
          // The button goes at the end: the text has the focus from here.
          box.current?.focus({ preventScroll: true });
          on();
        }}
      >
        <ArrowDown aria-hidden="true" /> {CARD.readOn}
        {keyed && <CardKeyHint plain />}
      </Button>
      <span className="text-muted-foreground">{careful ? CARD.readFirst : CARD.moreBelow}</span>
    </p>
  );
}

/**
 * What a call would do, in the card: a command, or the rest of a tool's input. Longer than its box,
 * it fades and Read on brings the next part; until its end was in view the card's key does that
 * too (`keyed`), and allows nothing.
 */
function Asked({
  reading,
  keyed,
  code = false,
  children,
}: {
  reading: ReturnType<typeof useReading>;
  keyed: boolean;
  /** A command or an address: in a box of its own, as code. */
  code?: boolean;
  children: string;
}) {
  const Text = code ? 'pre' : 'p';
  const sheetScrolls = useSheetScrolls();
  const { box, measure, cut, more } = reading;
  return (
    <div className="grid min-w-0 gap-1">
      <div className="relative min-w-0">
        <div
          ref={box}
          data-asked=""
          // Reached by the keyboard while it scrolls, so the arrows read it.
          tabIndex={cut ? 0 : -1}
          onScroll={measure}
          className={cn(
            'min-w-0 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring',
            code
              ? 'max-h-[max(10rem,24dvh)] rounded-md border bg-(--code-bg) px-2.5 py-1 text-(--code-plain)'
              : 'max-h-32 text-muted-foreground',
            // The sheet scrolls, not a box inside it.
            sheetScrolls && 'max-h-none',
          )}
        >
          <Text
            className={cn(
              'whitespace-pre-wrap [overflow-wrap:anywhere]',
              code ? 'font-mono text-sm' : 'text-xs',
            )}
          >
            {children}
          </Text>
        </div>
        {more && code && <Fade />}
      </div>
      <ReadOn reading={reading} keyed={keyed} />
    </div>
  );
}

/**
 * The change a file edit asks to make, drawn as the chat draws an edit, its long lines wrapped so
 * that none goes on out of view. It is read as a long command is: to its end, before the card's key
 * allows it.
 */
function AskedEdit({
  edit,
  path,
  reading,
  keyed,
  onDrawn,
}: {
  edit: ChatRequestEdit;
  path: string;
  reading: ReturnType<typeof useReading>;
  keyed: boolean;
  onDrawn: () => void;
}) {
  const sheetScrolls = useSheetScrolls();
  const { cwd } = useContext(ROUTE);
  const { box, measure, cut, more } = reading;
  const inside = cwd ? `${cwd.replace(/\/+$/, '')}/` : null;
  return (
    <div className="grid min-w-0 gap-1">
      <figure className="code-block" data-code-block="" data-diff="">
        <figcaption className="code-head items-baseline">
          {/* The file, whole: from the session's folder, or its full path outside it. */}
          <span
            data-asked-path=""
            title={path}
            className="whitespace-normal! font-mono text-foreground [overflow-wrap:anywhere]"
          >
            {inside && path.startsWith(inside) ? path.slice(inside.length) : path}
          </span>
          <span className="shrink-0 pr-2">{editLine(edit)}</span>
        </figcaption>
        <div className="relative min-w-0">
          <div
            ref={box}
            data-asked="edit"
            tabIndex={cut ? 0 : -1}
            onScroll={measure}
            className={cn(
              // At most 40% of the window, less in a low one: the buttons stay in view under it.
              'max-h-[max(6rem,min(40dvh,calc(76dvh-17rem)))] min-w-0 overflow-auto rounded-b-md outline-none focus-visible:ring-2 focus-visible:ring-ring',
              // The sheet scrolls, not a box inside it.
              sheetScrolls && 'max-h-none',
            )}
          >
            <div>
              {/* Only a file written whole knows its line numbers before it is asked. */}
              <DiffLines
                lines={diffLines(edit.diff)}
                path={path}
                wrap
                numbers={edit.whole === true}
                onDrawn={onDrawn}
              />
            </div>
          </div>
          {more && <Fade />}
        </div>
      </figure>
      <ReadOn reading={reading} keyed={keyed} />
    </div>
  );
}

/** The card holds only the start of what is asked: said where it is answered. */
function CutLine() {
  return (
    <p data-request-cut="" className="font-semibold text-waiting-ink text-xs">
      {CARD.cut}
    </p>
  );
}

function PermissionCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  const suggestions = offeredSuggestions(request.suggestions, isPairedDevice());
  // The Agent SDK asks for a card that leads with Deny.
  const no = request.defaultToNo === true;
  // Nor does a key allow what the card does not hold whole, what was not in view to its end (it
  // reads on until then) or a command outside the sandbox.
  const [drawn, setDrawn] = useState(false);
  // A frame after the diff stands on the page, so its box has its height.
  const onDrawn = useCallback(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true)));
  }, []);
  const target = useReading();
  const edit = useReading(drawn);
  const detail = useReading();
  const parts: Record<AskedPart, typeof target> = { target, edit, detail };
  const inSheet = useInCardSheet();
  // Said after the title, it wraps there and is whole: nothing of it is left to scroll to.
  const reason = inSheet ? null : cardReason(request);
  // An edit's file is the head of its diff, whole.
  const diff = request.edit && !changesNothing(request.edit) ? request.edit : null;
  const part = unreadPart(request, {
    target: diff !== null || target.read,
    edit: edit.read,
    detail: reason !== null || detail.read,
  });
  const unread = part && parts[part];
  const key = permissionKey(request, unread !== null);
  const openInstead = useContext(CAREFUL);
  const step = openInstead ? carefulStep(request, unread !== null) : 'allow';
  const reads = key === 'read';
  const byKey = key === 'allow';
  const keyName = useCardKeyName();
  const facts = shellFacts(request);
  useCardKey(
    () => (unread ? unread.on() : void send({ kind: 'allow' })),
    !pending && key !== 'none',
    reads ? CARD.readOn : CARD.allowOnce,
    key === 'click',
  );
  const allow = step !== 'open' && (
    <Button
      size="sm"
      variant={no ? 'outline' : 'default'}
      disabled={pending || step === 'read'}
      aria-keyshortcuts={byKey ? keyName : undefined}
      onClick={() => void send({ kind: 'allow' })}
    >
      {pending && <Spinner className="size-3" aria-hidden="true" />}
      {CARD.allowOnce}
      {byKey && <CardKeyHint />}
    </Button>
  );
  const deny = (
    <DenyBox
      pending={pending}
      onDeny={(message) => void send({ kind: 'deny', message: message || null })}
    />
  );
  const always =
    !inSheet &&
    step !== 'open' &&
    suggestions.map((s) => (
      <AlwaysButton key={s.index} suggestion={s} pending={pending || step === 'read'} send={send} />
    ));
  return (
    <Frame request={request} reason={reason}>
      <AutoLine
        request={request}
        pending={pending}
        onAccept={step === 'allow' ? () => void send({ kind: 'allow' }) : null}
      />
      {request.target && diff === null && (
        <Asked code reading={target} keyed={reads && unread === target}>
          {request.target}
        </Asked>
      )}
      {facts.length > 0 && (
        <p data-shell-facts="" className="text-muted-foreground text-xs">
          {facts.join(' · ')}
        </p>
      )}
      {request.edit && changesNothing(request.edit) && (
        <p data-edit-none="" className="text-muted-foreground text-xs">
          {CARD.edit.none}
        </p>
      )}
      {diff && (
        <AskedEdit
          edit={diff}
          path={request.target ?? ''}
          reading={edit}
          keyed={reads && unread === edit}
          onDrawn={onDrawn}
        />
      )}
      {diff?.all && (
        <p data-edit-all="" className="text-muted-foreground text-xs">
          {CARD.edit.all}
        </p>
      )}
      {request.detail && reason === null && (
        <Asked reading={detail} keyed={reads && unread === detail}>
          {request.detail}
        </Asked>
      )}
      {request.cut && <CutLine />}
      {outsideSandbox(request) && (
        <p data-outside-sandbox="" className="font-semibold text-waiting-ink text-xs">
          {CARD.shell.unsandboxed}
        </p>
      )}
      {/* That it is read first stands beside Read on. */}
      {openInstead && step === 'open' && <CarefulLine step={step} open={openInstead} />}
      <CardActions className="flex flex-wrap items-start gap-2">
        {no ? (
          <>
            {deny}
            {allow}
            {always}
          </>
        ) : (
          <>
            {allow}
            {always}
            {deny}
          </>
        )}
      </CardActions>
      {/* The sheet's footer holds the two answers; what is kept for later scrolls with the card. */}
      {inSheet && step !== 'open' && suggestions.length > 0 && (
        <ul className="grid gap-1.5">
          {suggestions.map((s) => (
            <li key={s.index}>
              <AlwaysButton suggestion={s} pending={pending || step === 'read'} send={send} where />
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

/**
 * One of Claude Code's own "always" choices: the whole rule on the button, and where it is saved in
 * its tooltip and its description (`where`: under the rule, where there is no pointer).
 */
function AlwaysButton({
  suggestion: s,
  pending,
  send,
  where = false,
}: {
  suggestion: ReturnType<typeof offeredSuggestions>[number];
  pending: boolean;
  send: (answer: ChatAnswer) => Promise<void>;
  where?: boolean;
}) {
  const id = useId();
  const words = suggestionWords(s);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      title={[words.label, words.where].filter(Boolean).join(', ')}
      aria-describedby={words.where ? id : undefined}
      className="h-auto min-h-8 max-w-full justify-start whitespace-normal py-0.5 text-left phone:w-full phone:justify-center phone:py-1 phone:text-center"
      onClick={() => void send({ kind: 'always', suggestion: s.index })}
    >
      <span className="grid min-w-0">
        <span className="[overflow-wrap:anywhere]">{words.label}</span>
        {words.where && (
          <span id={id} className={where ? 'font-normal text-muted-foreground text-xs' : 'sr-only'}>
            {words.where}
          </span>
        )}
      </span>
    </Button>
  );
}

/** An option's description, when it says more than its label. */
const described = (o: { label: string; description: string | null }) =>
  Boolean(o.description && o.description.trim().toLowerCase() !== o.label.trim().toLowerCase());

/**
 * An option: a line the width of the card with its key (a mark where no key answers), its label and
 * what it means, and a check on the one taken. Of a question that takes several each has its box
 * there, the sign that more than one may be taken, and its key at the row's end. On a phone the meaning stands beneath the label; in a
 * wide card beside it, the meanings in one column.
 */
const ROW = 'min-h-11 w-full items-start justify-start gap-2.5 rounded-sm px-2 py-3 text-left';
// The key and the check stand on the label's first line, however many lines its meaning takes.
const DESK_ROW = 'w-full items-start justify-start gap-2.5 rounded-sm px-2 py-1.5 text-left';
function OptionRow({
  n,
  label,
  description,
  chosen,
  several,
  columns,
  answers,
}: {
  /** Its place, which is its key. */
  n: number;
  label: string;
  description: string | null;
  chosen: boolean;
  several: boolean;
  /** Labels in one column and meanings in the next, where the card is wide enough. */
  columns: boolean;
  /** The keys choose among this question's options now. */
  answers: boolean;
}) {
  const keyed = useContext(CardKeyed) !== null;
  const Mark = several ? (chosen ? SquareCheck : Square) : chosen ? CircleDot : Circle;
  return (
    <>
      {/* One width with the key and without: nothing moves as the keys go to another question, and
          the labels of all of them share an edge. */}
      <span className={cn('grid shrink-0 place-items-center self-start', keyed && 'w-5')}>
        {keyed && answers && !several ? (
          <OptionKeyHint n={n} />
        ) : (
          <Mark aria-hidden="true" className="mt-0.5 size-4" />
        )}
      </span>
      <span
        className={cn(
          'grid min-w-0 flex-1 gap-0.5',
          columns &&
            '@lg:grid-cols-[minmax(0,var(--option-w))_minmax(0,1fr)] @lg:items-baseline @lg:gap-x-4',
        )}
      >
        <span
          className={cn(
            // The question is the heading, in bold; its options read as what one chooses from.
            'font-normal [overflow-wrap:anywhere]',
            columns && !description && '@lg:col-span-2',
          )}
        >
          {label}
        </span>
        {description && (
          <span
            className={cn(
              'font-normal [overflow-wrap:anywhere]',
              chosen ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {description}
          </span>
        )}
      </span>
      {keyed && chosen && !several && (
        <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      )}
      {keyed && several && (
        <span className={cn('shrink-0 self-start', !answers && 'invisible')}>
          <OptionKeyHint n={n} />
        </span>
      )}
    </>
  );
}

/** An answer to one of the questions in the person's own words, typed or spoken. */
function OwnAnswer({
  question,
  text,
  disabled,
  autoFocus = false,
  onText,
}: {
  question: string;
  text: string;
  disabled: boolean;
  /** It was just asked for: the caret goes into it. */
  autoFocus?: boolean;
  onText: (text: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-1.5">
      <Input
        ref={field}
        autoFocus={autoFocus}
        value={text}
        aria-label={CARD.otherLabel(question)}
        placeholder={CARD.otherPlaceholder}
        onChange={(event) => onText(event.target.value)}
        className="h-8 phone:h-11"
      />
      <VoiceButton field={field} text={text} disabled={disabled} className="size-8 phone:size-11" />
    </div>
  );
}

/**
 * One question: its options as rows. The person's own words are a last row, Something else, which
 * opens their field.
 */
function Question({
  question: q,
  draft,
  pending,
  answers,
  apart,
  onDraft,
  onFocused,
}: {
  question: AskedQuestion;
  draft: AnswerDraft;
  /** The keys choose among its options now. */
  answers: boolean;
  /** Another question stands over it: a line between the two. */
  apart: boolean;
  pending: boolean;
  onDraft: (next: AnswerDraft) => void;
  /** The focus came into it, or left it. */
  onFocused: (on: boolean) => void;
}) {
  const phone = usePhoneLayout();
  const keyed = useContext(CardKeyed) !== null;
  const several = q.multiSelect;
  const columns = !phone && q.options.some((o) => described(o));
  const item = (
    n: number,
    value: string,
    label: string,
    description: string | null,
    chosen: boolean,
  ) => (
    <ToggleGroupItem
      key={value}
      value={value}
      data-option={n}
      aria-keyshortcuts={keyed && answers && n <= 9 ? String(n) : undefined}
      className={cn(CHOICE, phone ? ROW : DESK_ROW)}
    >
      <OptionRow
        n={n}
        label={label}
        description={description}
        chosen={chosen}
        several={several}
        columns={columns}
        answers={answers}
      />
    </ToggleGroupItem>
  );
  const items = (
    <>
      {q.options.map((o, i) =>
        item(
          i + 1,
          o.label,
          o.label,
          described(o) ? o.description : null,
          draft.chosen.includes(o.label),
        ),
      )}
      {item(q.options.length + 1, OTHER, CARD.other, null, otherOpen(draft))}
    </>
  );
  const pick = (values: string[]) => onDraft(picked(q, draft, values));
  const longest = Math.min(
    Math.max(CARD.other.length, ...q.options.map((o) => o.label.length)),
    36,
  );
  const group = {
    size: 'sm',
    spacing: 1,
    'aria-label': q.question,
    // The options' own padding stands outside the words' edge, so key and question line up.
    className: '-mx-2 flex w-[calc(100%+1rem)] flex-wrap justify-start gap-0',
    // The labels' column is as wide as the longest of them (letters are about 0.86 of a figure), up
    // to 36 letters; the meanings take the rest.
    style: { '--option-w': `${Math.ceil(longest * 0.86)}ch` } as CSSProperties,
  } as const;
  const values = pickedIn(draft);
  return (
    // Around the fieldset, not in it: Chrome drew no options once the field came under them.
    <div className={cn('@container', apart && 'mt-1 border-t pt-3')}>
      <fieldset
        className="grid min-w-0 gap-1.5"
        data-question={q.question}
        onFocus={() => onFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) onFocused(false);
        }}
      >
        <legend className="mb-1 font-semibold">
          {q.header && (
            <span className="mr-2 font-normal text-muted-foreground text-xs">{q.header}</span>
          )}
          {q.question}
          {/* A space and no margin: on a line of its own it starts where the question does. */}
          {several && (
            <>
              {' '}
              <span className="font-normal text-muted-foreground text-xs">{CARD.multi}</span>
            </>
          )}
        </legend>
        {several ? (
          <ToggleGroup type="multiple" {...group} value={values} onValueChange={pick}>
            {items}
          </ToggleGroup>
        ) : (
          <ToggleGroup
            type="single"
            {...group}
            value={values[0] ?? ''}
            onValueChange={(value) => pick(value ? [value] : [])}
          >
            {items}
          </ToggleGroup>
        )}
        {otherOpen(draft) && (
          <OwnAnswer
            question={q.question}
            text={draft.own}
            disabled={pending}
            autoFocus
            onText={(own) => onDraft({ ...draft, own, ...(several ? {} : { chosen: [] }) })}
          />
        )}
      </fieldset>
    </div>
  );
}

function QuestionCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  const questions = request.questions ?? [];
  const [drafts, setDrafts] = useState<AnswerDraft[]>(() =>
    questions.map(() => ({ chosen: [], own: '' })),
  );
  const answers = answersOf(questions, drafts);
  const progress = answeredWords(questions, drafts);
  const progressId = useId();
  const keyName = useCardKeyName();
  const submit = () => {
    if (answers) void send({ kind: 'answers', answers });
  };
  useCardKey(submit, !pending && answers !== null, CARD.send);
  // 1 to 9: an option of one question, which shows its keys while they answer.
  const keysAnswer = useKeysAnswer();
  const [focused, setFocused] = useState(-1);
  const [last, setLast] = useState(-1);
  const at = keysGoTo(questions, drafts, focused, last);
  useOptionKeys((n) => {
    const q = questions[at];
    const draft = drafts[at];
    const value = q && (n === q.options.length + 1 ? OTHER : q.options[n - 1]?.label);
    if (!q || !draft || value === undefined) return false;
    const now = pickedIn(draft);
    const next = !q.multiSelect
      ? [value]
      : now.includes(value)
        ? now.filter((v) => v !== value)
        : [...now, value];
    setDrafts((all) => all.map((d, i) => (i === at ? picked(q, draft, next) : d)));
    setLast(at);
    return true;
  }, !pending);
  return (
    <Frame request={request}>
      {questions.map((q, i) => (
        <Question
          key={q.question}
          question={q}
          draft={drafts[i] ?? { chosen: [], own: '' }}
          pending={pending}
          answers={keysAnswer && i === at}
          apart={i > 0}
          onDraft={(next) => setDrafts((all) => all.map((d, j) => (j === i ? next : d)))}
          onFocused={(on) => setFocused((now) => (on ? i : now === i ? -1 : now))}
        />
      ))}
      <CardActions className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={pending || answers === null}
          aria-describedby={progress ? progressId : undefined}
          aria-keyshortcuts={keyName}
          onClick={submit}
        >
          {pending && <Spinner className="size-3" aria-hidden="true" />}
          {CARD.send}
          <CardKeyHint />
        </Button>
        {progress && (
          <span
            id={progressId}
            data-request-answered=""
            className="text-muted-foreground text-xs tabular-nums"
          >
            {progress}
          </span>
        )}
        <DenyBox
          pending={pending}
          label={CARD.skipWith(questions.length)}
          field={CARD.skipLabel}
          confirm={CARD.skip}
          tone="secondary"
          onDeny={(message) => void send({ kind: 'deny', message: message || null })}
        />
      </CardActions>
    </Frame>
  );
}

/**
 * A plan's text in the card: as much of it as the window has room for, its last lines fading while
 * there is more to scroll to, and then a button that opens the whole of it (`onWhole`).
 */
function PlanText({
  plan,
  onWhole,
  onRead,
}: {
  plan: string;
  onWhole: () => void;
  /** Its end was in view. */
  onRead: () => void;
}) {
  const { box, measure, cut, more, read } = useReading();
  useEffect(() => {
    if (read) onRead();
  }, [read, onRead]);
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="relative min-w-0">
        <div
          ref={box}
          data-plan-text=""
          className="max-h-[min(34rem,52dvh)] min-w-0 overflow-auto rounded-md border bg-(--code-bg) px-3 py-2"
          onScroll={measure}
        >
          <div>
            <Markdown text={plan} />
          </div>
        </div>
        {more && <Fade data-plan-more="" />}
      </div>
      {cut && (
        <Button
          variant="link"
          size="xs"
          className="h-auto w-fit p-0 text-xs"
          aria-haspopup="dialog"
          onClick={onWhole}
        >
          <Maximize2 aria-hidden="true" /> {CARD.wholePlan}
        </Button>
      )}
    </div>
  );
}

function PlanCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  const away = isPairedDevice();
  const modes = planModes(away);
  const [mode, setMode] = useState<PlanMode>(modes[0] ?? 'default');
  const sheetScrolls = useSheetScrolls();
  const [whole, setWhole] = useState(false);
  const [read, setRead] = useState(false);
  const onRead = useCallback(() => setRead(true), []);
  const openInstead = useContext(CAREFUL);
  const step = openInstead ? carefulStep(request, !!request.plan && !read) : 'allow';
  // What to change, the same on the card and in the whole plan's dialog.
  const change = useState('');
  const keyName = useCardKeyName();
  const approve = () => void send({ kind: 'approve', mode });
  const asks = planAsks(request);
  const byKey = !request.cut;
  useCardKey(approve, !pending && byKey, CARD.approve);
  const actions = (
    <>
      {/* With the actions, so it is under the plan on the card and in its dialog. */}
      {asks.length > 0 && (
        <div data-plan-asks="" className="grid gap-0.5 text-xs">
          <p className="font-semibold">{CARD.planAsks}</p>
          <ul className="max-h-32 list-disc overflow-auto pl-4">
            {[...new Set(asks)].map((line) => (
              <li key={line} className="[overflow-wrap:anywhere]">
                {line}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">{CARD.planAsksHint}</p>
        </div>
      )}
      {request.cut && <CutLine />}
      {openInstead && <CarefulLine step={step} open={openInstead} />}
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
            <ToggleGroupItem key={m} value={m} className={MODE}>
              {m === mode && <Check aria-hidden="true" />}
              {CARD.approveInto(m).replace(/^Approve, then /, '')}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {away && <span className="text-muted-foreground text-xs">{CARD.modesAtMac}</span>}
      </CardActions>
      <CardActions className="flex flex-wrap items-start gap-2">
        <Button
          size="sm"
          disabled={pending || step !== 'allow'}
          aria-keyshortcuts={byKey ? keyName : undefined}
          onClick={approve}
        >
          {pending ? (
            <Spinner className="size-3" aria-hidden="true" />
          ) : (
            <Check aria-hidden="true" />
          )}
          {CARD.approve}
          {byKey && <CardKeyHint />}
        </Button>
        <DenyBox
          pending={pending}
          label={CARD.keepPlanning}
          required
          tone="default"
          field={CARD.change}
          placeholder={CARD.changePlaceholder}
          confirm={CARD.sendBack}
          words={change}
          onDeny={(message) => void send({ kind: 'keep-planning', message })}
        />
      </CardActions>
    </>
  );
  return (
    <Frame request={request}>
      {request.plan &&
        (sheetScrolls ? (
          // The sheet scrolls, not a box inside it.
          <div className="min-w-0 overflow-auto rounded-md border bg-(--code-bg) px-3 py-2">
            <Markdown text={request.plan} />
          </div>
        ) : (
          <PlanText plan={request.plan} onWhole={() => setWhole(true)} onRead={onRead} />
        ))}
      {actions}
      {request.plan && !sheetScrolls && (
        <Dialog open={whole} onOpenChange={setWhole}>
          <DialogContent
            data-plan-dialog=""
            aria-describedby={undefined}
            className="flex max-h-[92dvh] flex-col sm:max-w-4xl"
          >
            <DialogHeader>
              <DialogTitle>{cardHeading(request)}</DialogTitle>
            </DialogHeader>
            <div className="min-h-0 min-w-0 overflow-auto pb-8 text-base [mask-image:linear-gradient(to_bottom,black_calc(100%-2rem),transparent)]">
              <Markdown text={request.plan} />
            </div>
            <div className="grid gap-3 text-sm">{actions}</div>
          </DialogContent>
        </Dialog>
      )}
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

/** The model refused: another one answers, the prompt is changed, or the turn ends. */
function RefusalCard({ request }: { request: ChatRequest }) {
  const { pending, send } = useAnswer(request);
  const { refusal } = request;
  const another = CARD.refusal.fallback(fallbackName(refusal));
  const choose = (choice: Extract<ChatAnswer, { kind: 'refusal' }>['choice']) =>
    void send({ kind: 'refusal', choice });
  useCardKey(() => choose('fallback'), !pending, another);
  return (
    <Frame request={request}>
      {refusal && refusalLines(refusal).length > 0 && (
        <div className="grid gap-1">
          {refusalLines(refusal).map((line) => (
            <p key={line} className="[overflow-wrap:anywhere]">
              {line}
            </p>
          ))}
        </div>
      )}
      <p className="text-muted-foreground text-xs">{CARD.refusal.explain}</p>
      {refusal?.learnMore && (
        <p className="text-xs">
          <OutLink
            url={refusal.learnMore}
            linkClassName="text-primary underline underline-offset-4"
          >
            {CARD.refusal.learnMore}
          </OutLink>
        </p>
      )}
      <CardActions className="flex flex-wrap items-start gap-2">
        <Button
          size="sm"
          title={CARD.refusal.fallbackHint}
          disabled={pending}
          onClick={() => choose('fallback')}
        >
          {pending && <Spinner className="size-3" aria-hidden="true" />}
          {another}
          <CardKeyHint />
        </Button>
        <Button
          size="sm"
          variant="outline"
          title={CARD.refusal.editHint}
          disabled={pending}
          onClick={() => choose('edit')}
        >
          {CARD.refusal.edit}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          title={CARD.refusal.leaveHint}
          disabled={pending}
          onClick={() => choose('leave')}
        >
          {CARD.refusal.leave}
        </Button>
      </CardActions>
    </Frame>
  );
}

export function RequestCard({
  request,
  className,
  onAnswer,
  onAnswered,
  note,
  waiting,
  cwd,
  keyed = null,
  careful = null,
}: {
  request: ChatRequest;
  /** It came up over other work (carefulStep, lib/chat-cards.ts); opens the session itself. */
  careful?: (() => void) | null;
  className?: string;
  /** The session's folder, where the caller knows it. */
  cwd?: string | null;
  /** ⌘Enter presses its main button, which shows the key (the chat in view); told what it does. */
  keyed?: ((says: CardKeySays | null) => void) | null;
  /** How many requests of its session wait, this one included: past one the card says 1 of N. */
  waiting?: number;
  /** Answers through the caller (the Master page's press) instead of the request's endpoint. */
  onAnswer?: (answer: ChatAnswer) => Promise<void>;
  /** Told what became of an answer sent to that endpoint, in place of the toast (the panel). */
  onAnswered?: (answer: ChatAnswer, result: ChatAnswerResponse) => void;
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
    ) : request.kind === 'refusal' ? (
      <RefusalCard key={request.id} request={request} />
    ) : (
      <PermissionCard key={request.id} request={request} />
    );
  const card =
    onAnswer || onAnswered || note || waiting || cwd ? (
      <ROUTE.Provider
        value={{ onAnswer: onAnswer ?? null, onAnswered: onAnswered ?? null, note, waiting, cwd }}
      >
        {inner}
      </ROUTE.Provider>
    ) : (
      inner
    );
  const known = keyed ? <CardKeyed.Provider value={keyed}>{card}</CardKeyed.Provider> : card;
  const drawn = careful ? <CAREFUL.Provider value={careful}>{known}</CAREFUL.Provider> : known;
  return className ? <div className={className}>{drawn}</div> : drawn;
}

/** What became of the last request, for a while after it ended. */
export function EndedNote({ ended }: { ended: ChatRequestEnd }) {
  const Icon = endedAnswered(ended) ? Check : CircleSlash;
  return (
    <p
      role="status"
      data-request-ended={ended.how}
      className="grid min-w-0 grid-cols-[var(--chat-gutter)_minmax(0,1fr)] items-center text-muted-foreground text-xs"
    >
      <Icon aria-hidden="true" className="size-3 justify-self-center" />
      <span className="min-w-0 truncate">{endWords(ended)}</span>
    </p>
  );
}
