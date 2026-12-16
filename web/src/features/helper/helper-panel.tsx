// The helper's panel: its conversation, streamed from the server while the panel is open, and a
// box to write in. It floats at the bottom right over the page and leaves the rest of it usable
// (a sheet across the bottom on a phone). What it found are rows to open; what it changed has
// Undo; sessions it proposes are cards whose buttons open New session, or wake or stop one. The
// conversation belongs to the server, so every tab shows the same one and a reload keeps it.
import { SETTINGS as REGISTRY_WORDS } from '@shared/settings-registry';
import type {
  HelperCard,
  HelperChange,
  HelperMessage,
  HelperRow,
  HelperSessionState,
  HelperState,
  SessionStatus,
} from '@shared/types';
import { useRouter } from '@tanstack/react-router';
import { ArrowUp, History, Square, X } from 'lucide-react';
import {
  type KeyboardEvent,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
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
import { useHostedAction } from '@/api/hosted';
import { StatusDot } from '@/components/status-dot';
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
import { useNow } from '@/hooks/use-now';
import { loadNewSessionDialog } from '@/lazy';
import { ago } from '@/lib/format';
import { HELPER } from '@/lib/glossary';
import { HELPER_STATE, HELPER_TEXT } from '@/lib/glossary-helper';
import { SETTINGS as SETTINGS_WORDS } from '@/lib/glossary-settings';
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
  undoable,
} from '@/lib/helper';
import type { NewSessionSeed } from '@/lib/new-session';
import { valueText } from '@/lib/settings-page';
import { cn } from '@/lib/utils';
import { helperOnMac, helperOpener } from './helper-store';
import { SectionCard } from './section-card';

const NewSessionDialog = lazy(() =>
  loadNewSessionDialog().then((m) => ({ default: m.NewSessionDialog })),
);

/** Nothing open on another page: no session, no list filter. */
const NO_CONTEXT = { current: null, filterKeys: [] };
const VALUE_WORDS = { on: SETTINGS_WORDS.on, off: SETTINGS_WORDS.off, none: '—' };
/** How long to wait before following the stream again after it broke. */
const RETRY_MS = 2000;

/** The state last seen, so the panel opens on it at once while it asks again. */
let remembered: HelperState | null = null;

const DOT: Record<HelperSessionState, SessionStatus> = {
  running: 'busy',
  'needs-you': 'waiting',
  sleeping: 'ended',
  ended: 'ended',
};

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
  const go = useCallback((path: string) => void router.history.push(path), [router]);
  // Only the tab that asked follows "take me to...": the others keep their page.
  const mine = useRef(new Set<string>());
  const { state, set, offline, heard } = useHelperState(open, (message, path) => {
    if (mine.current.has(message)) go(path);
  });
  const [text, setText] = useState('');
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
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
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
    if (event.key === 'Escape' && !event.defaultPrevented) {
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
      aria-label={HELPER}
      hidden={!open}
      // A page it opens leaves the focus here (src/routes/root.tsx).
      data-keeps-focus=""
      onKeyDown={onPanelKey}
      className={cn(
        'glass fixed z-40 flex flex-col overflow-hidden',
        'right-4 bottom-4 h-[min(38rem,calc(100dvh-6rem))] w-[26rem] rounded-2xl',
        'max-sm:inset-x-0 max-sm:right-0 max-sm:bottom-0 max-sm:h-[82dvh] max-sm:w-full max-sm:rounded-b-none',
      )}
    >
      <header className="flex items-center gap-2 border-glass-ink/10 border-b py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-sm leading-5">{HELPER_TEXT.title}</h2>
          {state && (
            <p className="truncate text-muted-foreground text-xs">
              {HELPER_TEXT.model(state.model)} ·{' '}
              {HELPER_TEXT.today(money(state.today.costUsd), money(state.today.capUsd))}
            </p>
          )}
        </div>
        <EarlierMenu
          state={state}
          now={now}
          onNew={() => void run(newHelperConversation)}
          onContinue={(id) => void run(() => continueHelper({ id }))}
        />
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={HELPER_TEXT.close}
          onClick={close}
        >
          <X aria-hidden="true" />
        </Button>
      </header>

      <div
        ref={list}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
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
                  <li key="start" className="text-center text-muted-foreground text-xs">
                    <span>{item.text}</span>
                    {item.previous && (
                      <>
                        {' · '}
                        <Button
                          variant="link"
                          size="xs"
                          className="h-auto p-0 text-muted-foreground text-xs underline decoration-glass-ink/30 underline-offset-2 hover:text-foreground"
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
                  <li key="fresh" className="text-center text-muted-foreground text-xs">
                    <span>{item.text}</span>{' '}
                    <Button
                      variant="link"
                      size="xs"
                      className="h-auto p-0 text-muted-foreground text-xs underline decoration-glass-ink/30 underline-offset-2 hover:text-foreground"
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

      <footer className="border-glass-ink/10 border-t p-3">
        {(error || warning || offline) && (
          <p role="status" className="mb-2 text-waiting-ink text-xs">
            {offline ? HELPER_TEXT.offline : (error ?? warning)}
          </p>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            ref={input}
            rows={1}
            value={text}
            aria-label={HELPER_TEXT.label}
            aria-keyshortcuts={helperOnMac() ? 'Meta+J' : 'Control+J'}
            placeholder={HELPER_TEXT.placeholder}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onInputKey}
            className="max-h-40 min-h-9 resize-none bg-card py-2"
          />
          {answering ? (
            <Button
              size="icon"
              variant="outline"
              className="size-9 shrink-0"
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
          <div className="mt-2 flex items-start gap-3 rounded-lg bg-foreground/[0.05] px-2.5 py-1.5 text-xs">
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
        <p className="mt-1.5 text-muted-foreground text-xs max-sm:sr-only">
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={HELPER_TEXT.earlier}
          disabled={!state}
        >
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Empty({ onAsk, disabled }: { onAsk: (words: string) => void; disabled: boolean }) {
  return (
    <div className="grid h-full content-end gap-3 pb-1">
      <p className="text-muted-foreground">{HELPER_TEXT.empty}</p>
      <div className="flex flex-wrap gap-1.5">
        {HELPER_TEXT.suggestions.map((s) => (
          <Button
            key={s}
            variant="outline"
            size="sm"
            className="h-7 rounded-full bg-card"
            disabled={disabled}
            onClick={() => onAsk(s)}
          >
            {s}
          </Button>
        ))}
      </div>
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
      <li className="ml-10 justify-self-end whitespace-pre-wrap rounded-2xl rounded-br-md bg-foreground/[0.07] px-3 py-2">
        {message.text}
      </li>
    );
  }
  const note = endNote(message);
  return (
    <li className="grid gap-2" aria-busy={answering || undefined}>
      {message.steps.length > 0 && (
        <ul className="grid gap-0.5 text-muted-foreground text-xs">
          {message.steps.map((step, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps only ever grow at the end
            <li key={i} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-1 rounded-full bg-current opacity-60" />
              {stepLabel(step)}
            </li>
          ))}
        </ul>
      )}
      {message.text ? (
        <p className="whitespace-pre-wrap">{message.text}</p>
      ) : (
        answering && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner className="size-3.5" aria-label={HELPER_TEXT.thinking} />
            {HELPER_TEXT.thinking}
          </p>
        )
      )}
      {(message.rows.length > 0 || message.links.length > 0) && (
        <ul className="grid gap-px overflow-hidden rounded-xl bg-card shadow-card">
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
        <Changes changes={message.changes} undo={undoable(message) ? onUndo : null} />
      )}
      {note && (
        <p
          className={cn(
            'text-xs',
            note.kind === 'failed' ? 'text-waiting-ink' : 'text-muted-foreground',
          )}
        >
          {note.text}
        </p>
      )}
    </li>
  );
}

function RowLink({ row, now, go }: { row: HelperRow; now: number; go: (path: string) => void }) {
  const state = row.state ?? null;
  return (
    <li>
      <a
        href={row.path}
        data-helper-row=""
        aria-label={HELPER_TEXT.openRow(row.title)}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          go(row.path);
        }}
        className="flex items-start gap-2.5 bg-card px-3 py-2 outline-none hover:bg-tint/60 focus-visible:bg-tint focus-visible:text-tint-ink"
      >
        {state && <StatusDot status={DOT[state]} className="mt-1.5" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {row.ticket && !row.title.startsWith(row.ticket) && (
              <span className="mr-1 font-semibold">{row.ticket}</span>
            )}
            {row.title}
          </span>
          <span className="block truncate text-muted-foreground text-xs">
            {[state ? HELPER_STATE[state] : null, row.detail, row.at ? ago(row.at, now) : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {row.match && (
            <span className="mt-0.5 line-clamp-2 block text-muted-foreground text-xs">
              {row.match}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}

function Changes({ changes, undo }: { changes: HelperChange[]; undo: (() => void) | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-card px-3 py-2 text-xs shadow-card">
      <ul className="min-w-0 flex-1">
        {changes.map((c) => {
          const def = REGISTRY_WORDS.find((d) => d.key === c.key);
          const before = def ? valueText(def, c.before, VALUE_WORDS) : c.beforeText;
          const after = def ? valueText(def, c.after, VALUE_WORDS) : c.afterText;
          return (
            <li
              key={`${c.key}-${c.revert ? 'r' : 'c'}`}
              className={cn(c.undone && 'text-muted-foreground line-through')}
            >
              {HELPER_TEXT.changed(def?.label ?? c.label, before, after)}
            </li>
          );
        })}
      </ul>
      {undo ? (
        <Button variant="outline" size="sm" className="h-7" onClick={undo}>
          {HELPER_TEXT.undo}
        </Button>
      ) : (
        changes.some((c) => c.undone) && (
          <span className="text-muted-foreground">{HELPER_TEXT.undone}</span>
        )
      )}
    </div>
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
    <div className="grid gap-2 rounded-xl bg-card p-3 shadow-card">
      <p className="font-medium">{title}</p>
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
          className="h-7"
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
    </div>
  );
}
