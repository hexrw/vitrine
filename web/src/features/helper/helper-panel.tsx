// The helper's panel: its conversation, streamed from the server while the panel is open, and a
// box to write in. It floats at the bottom right over the page and leaves the rest of it usable
// (a sheet across the bottom on a phone). What it found are rows to open; what it changed has
// Undo; sessions it proposes are cards whose buttons open New session, or wake or stop one. The
// conversation belongs to the server, so every tab shows the same one and a reload keeps it.
import type { HelperCard, HelperMessage, HelperState } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import { ArrowUp, BookOpen, History, Square, X } from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  continueHelper,
  followHelper,
  helperState,
  newHelperConversation,
  sendHelper,
  stopHelper,
  undoHelper,
} from '@/api/helper';
import { hostedSessionsQuery, useHostedAction } from '@/api/hosted';
import { boardQuery, settingsQuery } from '@/api/queries';
import { Line, lineClass } from '@/components/line';
import { FLOATING_GROUP } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CardFrame } from '@/features/conversation/card-frame';
import { StepLine } from '@/features/conversation/step-line';
import { VoiceButton } from '@/features/voice/voice-button';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { loadNewSessionDialog } from '@/lazy';
import { enterMeans, escapes } from '@/lib/composing';
import { COLUMN, HELPER } from '@/lib/glossary';
import { HELPER_TEXT } from '@/lib/glossary-helper';
import {
  applyEvent,
  backToInput,
  cannotSend,
  cardWhere,
  clockOf,
  endNote,
  helperItems,
  money,
  releaseOf,
  stepLabel,
  submitOf,
  suggestionsFor,
  undoable,
} from '@/lib/helper';
import type { NewSessionSeed } from '@/lib/new-session';
import { cn } from '@/lib/utils';
import { ChangeList } from './change-list';
import { RowLink } from './helper-rows';
import { helperOnMac, helperOpener } from './helper-store';
import { SectionCard } from './section-card';
import { useAboveMessageBox } from './use-message-box';

const NewSessionDialog = lazy(() =>
  loadNewSessionDialog().then((m) => ({ default: m.NewSessionDialog })),
);

/** Nothing open on another page: no session, no list filter. */
const NO_CONTEXT = { current: null, filterKeys: [] };
/** How long to wait before following the stream again after it broke. */
const RETRY_MS = 2000;

/** The state last seen, so the panel opens on it at once while it asks again. */
let remembered: HelperState | null = null;

/** The conversation: asked for when the panel opens, then followed on the stream while it is open. */
function useHelperState(open: boolean, onNavigate: (message: string, path: string) => void) {
  const [state, setState] = useState<HelperState | null>(remembered);
  const [offline, setOffline] = useState(false);
  // Counts what the stream delivers, so a reply that was in flight meanwhile is known to be older.
  const heard = useRef(0);
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const set = useCallback((next: HelperState | null) => {
    remembered = next;
    setState(next);
  }, []);

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    let timer = 0;
    const follow = async () => {
      try {
        set(await helperState());
        setOffline(false);
        await followHelper((event) => {
          heard.current++;
          if (event.t === 'navigate') navigate.current(event.message, event.path);
          setState((s) => {
            const next = applyEvent(s, event);
            remembered = next;
            return next;
          });
        }, abort.signal);
      } catch {
        if (abort.signal.aborted) return;
        setOffline(true);
      }
      if (!abort.signal.aborted) timer = window.setTimeout(follow, RETRY_MS);
    };
    void follow();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [open, set]);

  return { state, set, offline, heard };
}

export function HelperPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactNode {
  const router = useRouter();
  const now = useNow();
  // Beside a chat it stands over the message box, which stays free to write in and send from.
  const chatPage = useLocation({ select: (l) => /^\/(sessions\/.|master$)/.test(l.pathname) });
  const phone = usePhoneLayout();
  const bottom = useAboveMessageBox(open && chatPage && !phone);
  const go = useCallback((path: string) => void router.history.push(path), [router]);
  // Only the tab that asked follows "take me to...": the others keep their page.
  const mine = useRef(new Set<string>());
  const { state, set, offline, heard } = useHelperState(open, (message, path) => {
    if (mine.current.has(message)) go(path);
  });
  const [text, setText] = useState('');
  const keysId = useId();
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  const close = useCallback(() => {
    onOpenChange(false);
    const back = helperOpener();
    if (back instanceof HTMLElement && back.isConnected) back.focus();
  }, [onOpenChange]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  // Follow the end of the conversation while it grows, unless the owner scrolled up.
  useLayoutEffect(() => {
    const box = list.current;
    if (box && atBottom.current) box.scrollTop = box.scrollHeight;
  });

  /**
   * The state an action replies with, unless the stream said anything while it was in flight: the
   * stream carries the action's own state too, and what came after it (an answer that ended, say),
   * which the older reply would undo.
   */
  const settle = (next: HelperState, sentAt: number) => {
    if (heard.current === sentAt) set(next);
  };

  const run = async (call: () => Promise<HelperState>) => {
    try {
      setError(null);
      const sentAt = heard.current;
      settle(await call(), sentAt);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Sends a message; one that waited leaves what is typed since alone, and comes back on failure. */
  const send = async (words: string, waited = false) => {
    if (cannotSend(state, words, Date.now()) !== null) return;
    try {
      setError(null);
      const sentAt = heard.current;
      const next = await sendHelper({
        text: words,
        page: `${window.location.pathname}${window.location.search}`,
      });
      if (next.answering) mine.current.add(next.answering);
      if (!waited) setText('');
      atBottom.current = true;
      settle(next, sentAt);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      if (waited) setText((typed) => backToInput(typed, words));
    }
  };

  // A message written while an answer was being written: it waits here, on the page, and goes when
  // that answer ends (or comes back to the input when it cannot go).
  const [waiting, setWaiting] = useState<string | null>(null);
  const submit = (words: string) => {
    const next = submitOf(state, words, waiting, Date.now());
    if (next.kind === 'send') void send(next.text);
    else if (next.kind === 'wait') {
      setError(null);
      setWaiting(next.text);
      setText('');
    } else if (next.why) setError(next.why);
  };
  const unwait = () => {
    if (waiting === null) return;
    setText((typed) => backToInput(typed, waiting));
    setWaiting(null);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the answer or the waiting message changes
  useEffect(() => {
    const next = releaseOf(state, waiting, Date.now());
    if (!next) return;
    setWaiting(null);
    if (next.kind === 'send') void send(next.text, true);
    else setText((typed) => backToInput(typed, next.text));
  }, [state?.answering, waiting]);

  /** Stop: the answer stops; a waiting message goes back to the input, unsent. */
  const stop = () => {
    unwait();
    void run(stopHelper);
  };

  const onInputKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (enterMeans(event.nativeEvent) === 'send') {
      event.preventDefault();
      submit(text);
    } else if (event.key === 'ArrowUp' && text === '') {
      const rows = list.current?.querySelectorAll<HTMLElement>('[data-helper-row]');
      const last = rows?.[rows.length - 1];
      if (last) {
        event.preventDefault();
        last.focus();
      }
    }
  };

  const onPanelKey = (event: KeyboardEvent<HTMLElement>) => {
    if (escapes(event.nativeEvent) && !event.defaultPrevented) {
      event.preventDefault();
      // Esc stops an answer being written first; once nothing is, it closes the panel.
      if (state?.answering) stop();
      else close();
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target?.hasAttribute('data-helper-row')) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-helper-row]') ?? [])];
    const at = rows.indexOf(target);
    event.preventDefault();
    if (event.key === 'ArrowDown' && at === rows.length - 1) input.current?.focus();
    else rows[event.key === 'ArrowDown' ? at + 1 : Math.max(0, at - 1)]?.focus();
  };

  const answering = state?.answering ?? null;
  const items = helperItems(state);
  const blocked = cannotSend(state, text || ' ', now);
  const warning =
    state?.limit?.status === 'warning'
      ? HELPER_TEXT.limitWarning
      : blocked && !answering
        ? blocked
        : null;

  return (
    <section
      data-reading=""
      aria-label={HELPER}
      hidden={!open}
      // A page it opens leaves the focus here (src/routes/root.tsx).
      data-keeps-focus=""
      onKeyDown={onPanelKey}
      style={{ '--helper-bottom': `${bottom}px` } as CSSProperties}
      className={cn(
        // What floats: its own surface, one line round it, a shadow. The conversation's shared pieces
        // take the gutter of a list here, as the panel is half a chat's width.
        'fixed z-40 flex flex-col overflow-hidden border border-(--glass-line) bg-popover text-popover-foreground shadow-lg [--chat-gutter:var(--gutter-w)]',
        'right-4 bottom-(--helper-bottom) h-[min(38rem,calc(100dvh-5rem-var(--helper-bottom)))] w-[26rem] rounded-2xl',
        'max-sm:inset-x-0 max-sm:right-0 max-sm:bottom-0 max-sm:h-[82dvh] max-sm:w-full max-sm:rounded-b-none',
      )}
    >
      <header className="flex h-(--bar-h) shrink-0 items-center gap-1 border-(--glass-line) border-b pr-1.5 pl-3">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h2 className="shrink-0 font-semibold text-sm">{HELPER_TEXT.title}</h2>
          {state && (
            <p className="fact min-w-0 truncate">
              {HELPER_TEXT.model(state.model)} ·{' '}
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* Focusable, so the keyboard reaches the tooltip that explains the cap. */}
                  <span
                    // biome-ignore lint/a11y/noNoninteractiveTabindex: a tooltip's trigger.
                    tabIndex={0}
                    className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    {HELPER_TEXT.today(money(state.today.costUsd), money(state.today.capUsd))}
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-72">
                  {HELPER_TEXT.todayHint(money(state.today.capUsd))}
                </TooltipContent>
              </Tooltip>
            </p>
          )}
        </div>
        <EarlierMenu
          state={state}
          now={now}
          onNew={() => void run(newHelperConversation)}
          onContinue={(id) => void run(() => continueHelper({ id }))}
        />
        {/* The guide it answers from, to read by oneself. */}
        <Button asChild variant="ghost" size="icon-sm">
          <Link to="/guide" search={{}} aria-label={COLUMN.guide} title={COLUMN.guide}>
            <BookOpen aria-hidden="true" />
          </Link>
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label={HELPER_TEXT.close} onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </header>

      <div
        ref={list}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
        onScroll={(event) => {
          const box = event.currentTarget;
          atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        }}
      >
        {items.length === 0 ? (
          <Empty onAsk={submit} disabled={Boolean(blocked)} />
        ) : (
          <ol className="grid gap-4">
            {items.map((item) => {
              if (item.kind === 'start') {
                return (
                  <li key="start" className="pl-(--gutter-w) text-muted-foreground text-xs">
                    <span>{item.text}</span>
                    {item.previous && (
                      <>
                        {' · '}
                        <Button
                          variant="link"
                          size="xs"
                          className="h-auto p-0 text-muted-foreground text-xs underline decoration-input underline-offset-2 hover:text-foreground"
                          onClick={() => {
                            const id = item.previous?.id;
                            if (id) void run(() => continueHelper({ id }));
                          }}
                        >
                          {HELPER_TEXT.earlierLink(clockOf(item.previous.lastAt, now))}
                        </Button>
                      </>
                    )}
                  </li>
                );
              }
              if (item.kind === 'fresh') {
                return (
                  <li key="fresh" className="pl-(--gutter-w) text-muted-foreground text-xs">
                    <span>{item.text}</span>{' '}
                    <Button
                      variant="link"
                      size="xs"
                      className="h-auto p-0 text-muted-foreground text-xs underline decoration-input underline-offset-2 hover:text-foreground"
                      onClick={() => void run(() => continueHelper({ id: item.conversation }))}
                    >
                      {HELPER_TEXT.keepThis}
                    </Button>
                  </li>
                );
              }
              return (
                <Message
                  key={item.message.id}
                  message={item.message}
                  answering={item.answering}
                  now={now}
                  go={go}
                  onUndo={() => void run(() => undoHelper({ message: item.message.id }))}
                />
              );
            })}
          </ol>
        )}
      </div>

      <footer className="border-(--glass-line) border-t p-2">
        {(error || warning || offline) && (
          <p role="status" className="mb-2 px-1 text-waiting-ink text-xs">
            {offline ? HELPER_TEXT.offline : (error ?? warning)}
          </p>
        )}
        {/* One row that grows, its buttons inside its edge, as a session's message box. */}
        <div className="message-field flex items-end gap-1 rounded-xl p-1">
          <Textarea
            ref={input}
            rows={1}
            value={text}
            aria-label={HELPER_TEXT.label}
            aria-describedby={keysId}
            aria-keyshortcuts={helperOnMac() ? 'Meta+J' : 'Control+J'}
            placeholder={HELPER_TEXT.placeholder}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onInputKey}
            className="max-h-40 min-h-8 resize-none border-0 bg-transparent px-2 py-1.5 text-base shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
          />
          <VoiceButton field={input} text={text} className="size-8" />
          {answering ? (
            <Button
              size="icon"
              variant="outline"
              className="size-9 shrink-0"
              title={HELPER_TEXT.keysAnswering}
              aria-label={HELPER_TEXT.stop}
              onClick={stop}
            >
              <Square aria-hidden="true" className="fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              className="size-9 shrink-0"
              aria-label={HELPER_TEXT.send}
              disabled={blocked !== null}
              onClick={() => submit(text)}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
          )}
        </div>
        {waiting !== null && (
          <div className="mt-2 flex items-start gap-3 rounded-lg bg-fill px-2.5 py-1.5 text-xs">
            <p className="min-w-0 flex-1">
              <span className="text-muted-foreground">{HELPER_TEXT.waiting}</span>{' '}
              <span className="line-clamp-2 whitespace-pre-wrap break-words">{waiting}</span>
            </p>
            <Button
              variant="link"
              size="xs"
              className="h-auto p-0 text-xs"
              aria-label={HELPER_TEXT.editWaitingLabel}
              onClick={() => {
                unwait();
                input.current?.focus();
              }}
            >
              {HELPER_TEXT.editWaiting}
            </Button>
            <Button
              variant="link"
              size="xs"
              className="h-auto p-0 text-xs"
              aria-label={HELPER_TEXT.withdrawWaitingLabel}
              onClick={() => {
                setWaiting(null);
                input.current?.focus();
              }}
            >
              {HELPER_TEXT.withdrawWaiting}
            </Button>
          </div>
        )}
        <p id={keysId} className="sr-only">
          {answering ? HELPER_TEXT.keysAnswering : HELPER_TEXT.keys}
        </p>
      </footer>
    </section>
  );
}

function EarlierMenu({
  state,
  now,
  onNew,
  onContinue,
}: {
  state: HelperState | null;
  now: number;
  onNew: () => void;
  onContinue: (id: string) => void;
}) {
  const busy = Boolean(state?.answering);
  const keepDays = useQuery(settingsQuery).data?.settings.helperKeepDays;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={HELPER_TEXT.earlier} disabled={!state}>
          <History aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem disabled={busy || !state?.conversation?.messages.length} onSelect={onNew}>
          {HELPER_TEXT.newConversation}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-muted-foreground text-xs">
          {HELPER_TEXT.earlier}
        </DropdownMenuLabel>
        {state?.earlier.length ? (
          state.earlier.map((e) => (
            <DropdownMenuItem key={e.id} disabled={busy} onSelect={() => onContinue(e.id)}>
              <span className="truncate">
                {HELPER_TEXT.earlierItem(e.title, clockOf(e.lastAt, now))}
              </span>
            </DropdownMenuItem>
          ))
        ) : (
          <p className="px-2 py-1.5 text-muted-foreground text-xs">{HELPER_TEXT.noEarlier}</p>
        )}
        {keepDays !== undefined && (
          <p className="px-2 py-1.5 text-muted-foreground text-xs">
            {HELPER_TEXT.earlierKept(keepDays)}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Empty({ onAsk, disabled }: { onAsk: (words: string) => void; disabled: boolean }) {
  const known = useQuery({ ...boardQuery, select: (board) => board.sessions.length }).data;
  const hosted = useQuery({ ...hostedSessionsQuery, select: (r) => r.sessions.length }).data;
  return (
    <div className="grid h-full content-end gap-3 pb-1">
      <p className="pl-[calc(var(--gutter-w)+0.5rem)] text-muted-foreground">{HELPER_TEXT.empty}</p>
      <ul className={FLOATING_GROUP}>
        {suggestionsFor(known, hosted).map((s) => (
          <li key={s}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onAsk(s)}
              className={cn(lineClass(), 'disabled:opacity-50')}
            >
              <Line>{s}</Line>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Message({
  message,
  answering,
  now,
  go,
  onUndo,
}: {
  message: HelperMessage;
  answering: boolean;
  now: number;
  go: (path: string) => void;
  onUndo: () => void;
}) {
  if (message.role === 'owner') {
    return (
      <li className="grid grid-cols-[var(--gutter-w)_minmax(0,1fr)] rounded-xl bg-fill py-2 pr-3 text-base leading-(--chat-leading)">
        <span aria-hidden="true" className="text-center font-mono text-muted-foreground">
          ›
        </span>
        <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</span>
      </li>
    );
  }
  const note = endNote(message);
  return (
    <li className="grid gap-2" aria-busy={answering || undefined}>
      {message.steps.length > 0 && (
        <ul className="grid text-muted-foreground text-xs">
          {message.steps.map((step, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps only ever grow at the end
            <li key={i}>
              <StepLine verb={stepLabel(step)} />
            </li>
          ))}
        </ul>
      )}
      {message.text ? (
        <p className="whitespace-pre-wrap pl-(--gutter-w) text-base leading-(--chat-leading) [overflow-wrap:anywhere]">
          {message.text}
        </p>
      ) : (
        answering && (
          <p className="flex items-center gap-2 pl-(--gutter-w) text-muted-foreground">
            <Spinner className="size-3.5" aria-label={HELPER_TEXT.thinking} />
            {HELPER_TEXT.thinking}
          </p>
        )
      )}
      {(message.rows.length > 0 || message.links.length > 0) && (
        <ul className={FLOATING_GROUP}>
          {[...message.rows, ...message.links].map((row) => (
            <RowLink key={`${row.id}-${row.path}`} row={row} now={now} go={go} />
          ))}
        </ul>
      )}
      {message.cards.map((card, i) =>
        card.kind === 'project-section' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: an answer's cards never move
          <SectionCard key={i} card={card} go={go} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: an answer's cards never move
          <Card key={i} card={card} go={go} />
        ),
      )}
      {message.changes.length > 0 && (
        <div className="pl-(--gutter-w)">
          <ChangeList changes={message.changes} undo={undoable(message) ? onUndo : null} />
        </div>
      )}
      {note && (
        <p
          className={cn(
            'pl-(--gutter-w) text-xs',
            note.kind === 'failed' ? 'text-waiting-ink' : 'text-muted-foreground',
          )}
        >
          {note.text}
        </p>
      )}
    </li>
  );
}

function Card({
  card,
  go,
}: {
  card: Exclude<HelperCard, { kind: 'project-section' }>;
  go: (path: string) => void;
}) {
  const [seed, setSeed] = useState<NewSessionSeed | null>(null);
  const [wanted, setWanted] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const action = useHostedAction();
  const preload = () => void loadNewSessionDialog();

  let title: string;
  let lines: [string, string][] = [];
  let label: string;
  let press: () => void;
  if (card.kind === 'new-session') {
    title = HELPER_TEXT.card.newSession;
    lines = [
      [HELPER_TEXT.card.project, card.projectName ?? ''],
      [HELPER_TEXT.card.folder, cardWhere(card.where, card.folder)],
      [HELPER_TEXT.card.ticket, card.ticket ?? ''],
      [HELPER_TEXT.card.titleField, card.title ?? ''],
      [HELPER_TEXT.card.prompt, card.prompt ?? ''],
    ];
    label = HELPER_TEXT.card.newSessionButton;
    press = () => {
      setWanted(true);
      setSeed({
        project: card.project,
        folder: card.folder,
        ticket: card.ticket,
        title: card.title,
        prompt: card.prompt,
      });
    };
  } else if (card.kind === 'resume') {
    title = `${HELPER_TEXT.card.resume}: ${card.title}`;
    lines = [[HELPER_TEXT.card.project, card.project ?? '']];
    label = HELPER_TEXT.card.resumeButton;
    press = () => {
      setWanted(true);
      setSeed({ resume: card.session });
    };
  } else {
    const kind = card.kind;
    const hosted = card.hosted;
    title = `${kind === 'wake' ? HELPER_TEXT.card.wake : HELPER_TEXT.card.stop}: ${card.title}`;
    lines = [[HELPER_TEXT.card.project, card.project ?? '']];
    label = kind === 'wake' ? HELPER_TEXT.card.wakeButton : HELPER_TEXT.card.stopButton;
    press = () =>
      action.mutate(
        { id: hosted, action: kind },
        { onSuccess: () => kind === 'wake' && go(`/sessions/${hosted}`) },
      );
  }
  const done =
    (card.kind === 'wake' || card.kind === 'stop') && action.isSuccess
      ? HELPER_TEXT.card.done[card.kind]
      : action.isError
        ? HELPER_TEXT.card.failed
        : null;

  return (
    <CardFrame tone={done === null || action.isError ? 'waiting' : 'plain'} title={title}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {lines
          .filter(([, value]) => value)
          .map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="line-clamp-3 min-w-0 whitespace-pre-wrap break-words">{value}</dd>
            </div>
          ))}
      </dl>
      <div className="flex items-center gap-3">
        <Button
          ref={button}
          size="sm"
          aria-haspopup={
            card.kind === 'new-session' || card.kind === 'resume' ? 'dialog' : undefined
          }
          disabled={action.isPending || action.isSuccess}
          onPointerEnter={preload}
          onFocus={preload}
          onClick={press}
        >
          {action.isPending && <Spinner className="size-3.5" />}
          {label}
        </Button>
        <span className="text-muted-foreground text-xs">{done ?? HELPER_TEXT.card.nothingYet}</span>
      </div>
      {wanted && (
        <Suspense fallback={null}>
          <NewSessionDialog
            open={seed !== null}
            onOpenChange={(open) => {
              if (!open) setSeed(null);
            }}
            seed={seed ?? {}}
            context={NO_CONTEXT}
            returnFocus={() => button.current}
            onStarted={(session) => {
              setSeed(null);
              go(`/sessions/${session.id}`);
            }}
          />
        </Suspense>
      )}
    </CardFrame>
  );
}
