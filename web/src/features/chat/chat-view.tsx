// The chat view of a session (docs/chat.md): its conversation read from the transcript, the lines
// Claude Code draws while it writes, what it waits on, and a prompt box that types into the
// session's terminal. The terminal stays the one process; this is a second view of it. Loaded on
// demand (web/src/lazy.ts): the board's first load does not carry it.
//
// Long conversations stay smooth: a window of rows is drawn (anchored on a row's key, so pages read
// from further back slip in above without moving it), and more come in as the top is reached.
// The view follows the end while it is there.
import type { ChatRequest, HostedSession } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, SquareTerminal } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  interruptSession,
  readDraft,
  readOlder,
  rereadConversation,
  sendPrompt,
  takeDraft,
  useChatLive,
  useConversation,
} from '@/api/chat';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { SessionDialogBox } from '@/features/answers/dialog-box';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { cardState } from '@/lib/chat-cards';
import {
  boxState,
  type ChatRow,
  chatRows,
  growWindow,
  needsOlder,
  promptHistory,
  restoredPrompts,
  type SentPrompt,
  waitingPrompts,
  windowStart,
} from '@/lib/conversation';
import { BOX, CARD, CHAT } from '@/lib/glossary-chat';
import { cn } from '@/lib/utils';
import { ItemRow, LiveBlock, SentBubble } from './chat-items';
import { PromptBox } from './prompt-box';
import { EndedNote, RequestCard } from './request-card';

export interface ChatViewProps {
  /** The Claude session whose conversation shows. */
  sessionId: string | null;
  /** The session as Vitrine runs it, when it does: the prompt box types into it. */
  hosted: HostedSession | null;
  /** The session daemon answers. */
  daemon?: boolean;
  /** Claude's status: busy, waiting, idle; null when it does not run. */
  status: string | null;
  cwd: string | null;
  /** What Claude does now, in words (the Activity panel's "now" line). */
  doing?: string | null;
  /** The view is the one shown: its reads and its stream stop while the terminal is on top. */
  active?: boolean;
  /** The prompt box's field, for the page's keys. */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Names itself a region (the Sessions page); in a section that names it already, not. */
  labelled?: boolean;
  /** Shows the terminal (the Sessions page's switch), for a dialog only it can answer now. */
  onTerminal?: () => void;
  className?: string;
}

interface Reading {
  row: Element;
  /** How far below the view's top the row starts. */
  top: number;
  /** The view's scroll position then. */
  scrollTop: number;
}

/**
 * The row being read: the first that starts inside the view, or the one cut by its top when that
 * one fills the view. Not a row cut by the top that ends inside it: such a row may never have been
 * drawn (rows just drawn above), and drawing it changes its height.
 */
function rowAtTop(box: HTMLElement): Reading | null {
  const rows = box.querySelector('[data-chat-rows]')?.children;
  if (!rows || rows.length === 0) return null;
  const view = box.getBoundingClientRect();
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((rows[mid]?.getBoundingClientRect().bottom ?? 0) > view.top) high = mid;
    else low = mid + 1;
  }
  const cut = rows[low];
  const next = rows[low + 1];
  const row =
    cut && cut.getBoundingClientRect().top < view.top && next
      ? next.getBoundingClientRect().top < view.bottom
        ? next
        : cut
      : cut;
  return row
    ? { row, top: row.getBoundingClientRect().top - view.top, scrollTop: box.scrollTop }
    : null;
}

let sentCounter = 0;
const AT_END_PX = 48;
/** After an interrupt, how long Claude Code takes to put the prompt back in its box, about. */
const RESTORE_MS = 700;
const LOG_MAX = 10;
const LOG_MS = 15 * 60_000;
const NO_ANCHOR = { key: null, owed: 0 };

export default function ChatView({
  sessionId,
  hosted,
  daemon = true,
  status,
  cwd,
  doing = null,
  active = true,
  inputRef,
  labelled = true,
  onTerminal,
  className,
}: ChatViewProps) {
  const client = useQueryClient();
  const busy = status === 'busy' || status === 'waiting';
  const conversation = useConversation(sessionId, { busy, enabled: active });
  const live = useChatLive(sessionId, active);
  const [sent, setSent] = useState<SentPrompt[]>([]);
  /** The prompts sent from here lately, for what an interrupt puts back (the prompt box's part). */
  const sentLog = useRef<SentPrompt[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const held = conversation.data;

  // A clock for running calls and for letting drawn lines go: every second while Claude works.
  useEffect(() => {
    if (!busy && !live?.working) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [busy, live?.working]);

  // A drawn message ended, or Claude's status changed: the transcript has (or will have) it now.
  const lastFinal = live?.messages.filter((m) => m.final).at(-1)?.id ?? null;
  useEffect(() => {
    if (!sessionId || !active) return;
    void lastFinal;
    void status;
    const first = window.setTimeout(() => void rereadConversation(client, sessionId), 250);
    const again = window.setTimeout(() => void rereadConversation(client, sessionId), 1500);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(again);
    };
  }, [lastFinal, status, sessionId, active, client]);

  // Prompts sent from here go once the transcript shows them.
  const items = held?.items ?? [];
  useEffect(() => {
    if (sent.length === 0) return;
    const waiting = new Set(waitingPrompts(sent, items).map((s) => s.id));
    if (sent.some((s) => !waiting.has(s.id) && s.state === 'sent')) {
      setSent((list) => list.filter((s) => waiting.has(s.id) || s.state === 'sending'));
    }
  }, [sent, items]);

  const rows = chatRows(held, live?.messages ?? [], sent, { now, busy });

  // What Claude asks the owner: the held request, one lost to a restart while Claude still waits
  // (answer it in the terminal), or how the last one ended.
  const [shownRequest, setShownRequest] = useState<ChatRequest | null>(null);
  const liveRequest = live?.request ?? null;
  if (liveRequest && liveRequest.id !== shownRequest?.id) setShownRequest(liveRequest);
  if (!liveRequest && shownRequest && status !== 'waiting') setShownRequest(null);
  const card = cardState(shownRequest, live, status === 'waiting');

  // ----------------------------------------------------------- the window

  const scroller = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [showJump, setShowJump] = useState(false);
  // The window's first row, by key, and the rows a grow at the top could not draw yet (owed):
  // they are drawn the moment the older page being read brings them.
  const [anchor, setAnchor] = useState<{ key: string | null; owed: number }>(NO_ANCHOR);
  const [older, setOlder] = useState<'idle' | 'reading' | 'failed'>('idle');
  // The row being read while the view does not follow the end, and how far below the top it is.
  const reading = useRef<Reading | null>(null);
  const found = anchor.key === null ? -1 : rows.findIndex((r) => r.key === anchor.key);
  const start = windowStart(found < 0 ? null : found, rows.length, {
    atEnd: atEnd.current,
    owed: anchor.owed,
  });
  const shown = rows.slice(start);
  const startKey = rows[start]?.key ?? null;
  if (rows.length > 0 && (found < 0 || start !== found)) {
    const paid = found > start ? found - start : 0;
    const owed = atEnd.current ? 0 : Math.max(0, anchor.owed - paid);
    if (startKey !== anchor.key || owed !== anchor.owed) setAnchor({ key: startKey, owed });
  }

  // A new session: start again at its end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the session changes
  useEffect(() => {
    setAnchor(NO_ANCHOR);
    setSent([]);
    sentLog.current = [];
    atEnd.current = true;
    reading.current = null;
    setOlder('idle');
  }, [sessionId]);

  const grow = () => {
    const box = scroller.current;
    if (!box || rows.length === 0) return;
    const { start: next, owed } = growWindow(start);
    if (next !== start || owed !== anchor.owed) {
      setAnchor({ key: rows[next]?.key ?? null, owed });
    }
    if (sessionId && older === 'idle' && needsOlder(next, held)) {
      setOlder('reading');
      readOlder(client, sessionId).then(
        () => setOlder('idle'),
        () => setOlder('failed'),
      );
    }
  };
  const growRef = useRef(grow);
  growRef.current = grow;

  // The top reached: draw more (and read older pages).
  useEffect(() => {
    const box = scroller.current;
    const sentinel = top.current;
    if (!box || !sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !atEnd.current) growRef.current();
      },
      { root: box, rootMargin: '600px 0px 0px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  // At the end, the end stays in view. Elsewhere the row being read stays where it is, whatever
  // changes above it: rows drawn above (a grow, an older page), a row drawn for the first time at
  // its real height in place of `contain-intrinsic-size`'s guess, a status line. The page does this
  // itself because the browser's scroll anchoring is off here (`overflow-anchor: none`), and off
  // at the very top anyway.
  const hold = () => {
    const box = scroller.current;
    if (!box) return;
    if (atEnd.current) {
      box.scrollTop = box.scrollHeight;
      return;
    }
    const at = reading.current;
    // Scrolled since (its event not handled yet): what is read now is another row.
    if (!at?.row.isConnected || Math.abs(box.scrollTop - at.scrollTop) >= 1) {
      reading.current = rowAtTop(box);
      return;
    }
    const moved = at.row.getBoundingClientRect().top - box.getBoundingClientRect().top - at.top;
    if (Math.abs(moved) < 1) return;
    box.scrollTop += moved;
    reading.current = { ...at, scrollTop: box.scrollTop };
  };
  const holdRef = useRef(hold);
  holdRef.current = hold;
  useLayoutEffect(() => hold());

  // Content that grows or shrinks after drawing (Markdown, images, a diff, rows drawn at last).
  useEffect(() => {
    const box = scroller.current;
    const list = box?.firstElementChild;
    if (!box || !list) return;
    const observer = new ResizeObserver(() => holdRef.current());
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  const onScroll = () => {
    const box = scroller.current;
    if (!box) return;
    const end = box.scrollHeight - box.scrollTop - box.clientHeight < AT_END_PX;
    atEnd.current = end;
    setShowJump(!end);
    reading.current = end ? null : rowAtTop(box);
  };

  const jump = () => {
    const box = scroller.current;
    atEnd.current = true;
    setShowJump(false);
    setAnchor(NO_ANCHOR);
    if (box) box.scrollTop = box.scrollHeight;
  };

  // ------------------------------------------------------- the prompt box

  const state = boxState(hosted, daemon);
  const history = promptHistory(items, sent);
  const send = (text: string, again?: SentPrompt) => {
    if (!hosted) return;
    const id = again?.id ?? ++sentCounter;
    const entry: SentPrompt = { id, text, at: Date.now(), queued: busy, state: 'sending' };
    setSent((list) => [...list.filter((s) => s.id !== id), entry]);
    atEnd.current = true;
    sendPrompt(hosted.id, text).then(
      () => {
        setSent((list) => list.map((s) => (s.id === id ? { ...s, state: 'sent' } : s)));
        sentLog.current = [...sentLog.current.slice(-(LOG_MAX - 1)), { ...entry, state: 'sent' }];
        if (sessionId) void rereadConversation(client, sessionId);
      },
      (error: Error) =>
        setSent((list) =>
          list.map((s) => (s.id === id ? { ...s, state: 'failed', error: error.message } : s)),
        ),
    );
  };

  // Interrupted before it answered, Claude Code puts the prompt back in its own input box, where
  // the next one sent would be added to it: the prompts sent from here come back to this box, as
  // they do in the terminal. After an Interrupt here, and when Claude stops working (an interrupt
  // from a menu or the terminal).
  const [restore, setRestore] = useState<{ text: string; key: number } | null>(null);
  const taking = useRef(false);
  const takeBack = () => {
    const id = hosted?.id;
    const recent = sentLog.current.filter((s) => s.at > Date.now() - LOG_MS);
    if (!id || taking.current || recent.length === 0) return;
    taking.current = true;
    readDraft(id)
      .then(async ({ draft }) => {
        // Sent from here, whether or not the transcript shows it (Claude Code may write it first).
        const back = draft ? restoredPrompts(draft, recent) : [];
        if (back.length === 0) return;
        const taken = await takeDraft(id);
        if (!taken.draft || !taken.cleared) return;
        const gone = (s: SentPrompt) => back.some((b) => b.id === s.id);
        sentLog.current = sentLog.current.filter((s) => !gone(s));
        setSent((list) => list.filter((s) => !gone(s)));
        setRestore({ text: taken.draft, key: Date.now() });
      })
      .catch(() => {})
      .finally(() => {
        taking.current = false;
      });
  };
  const takeBackNow = useRef(takeBack);
  takeBackNow.current = takeBack;
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      return;
    }
    if (!wasBusy.current) return;
    wasBusy.current = false;
    const timer = window.setTimeout(() => takeBackNow.current(), RESTORE_MS);
    return () => window.clearTimeout(timer);
  }, [busy]);
  const interrupt = () => {
    if (!hosted) return;
    interruptSession(hosted.id).then(
      () => window.setTimeout(() => takeBack(), RESTORE_MS),
      (error: Error) => toastFailure(BOX.interruptFailed, error),
    );
  };

  // ----------------------------------------------------------------- draw

  const drawing = rows.some((r) => r.kind === 'live' && !r.message.final);
  const working = busy && status === 'busy' && !drawing;
  const spacing = (row: ChatRow, prev: ChatRow | undefined) => {
    const call = (r: ChatRow | undefined) => r?.kind === 'item' && r.item.kind === 'call';
    if (!prev) return '';
    if (call(row) && call(prev)) return 'mt-0.5';
    if (call(row) || call(prev)) return 'mt-2.5';
    return 'mt-5';
  };

  return (
    <section
      aria-label={labelled ? CHAT.conversation : undefined}
      data-chat-view=""
      className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col bg-card', className)}
    >
      <div
        ref={scroller}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
      >
        <div className="mx-auto w-full max-w-[var(--chat-width)] px-4 pt-4 pb-6 sm:px-6">
          <div ref={top} aria-hidden="true" />
          {older === 'reading' && (
            <p role="status" className="flex items-center gap-2 pb-3 text-muted-foreground text-xs">
              <Spinner className="size-3" aria-hidden="true" /> {CHAT.readingEarlier}
            </p>
          )}
          {older === 'failed' && (
            <Button
              variant="link"
              size="xs"
              className="mb-3 h-auto p-0 text-xs"
              onClick={() => {
                setOlder('idle');
                growRef.current();
              }}
            >
              {CHAT.earlier}
            </Button>
          )}
          {held && held.from === null && start === 0 && held.items.length > 0 && (
            <p className="pb-4 text-center text-muted-foreground text-xs">{CHAT.start}</p>
          )}
          {conversation.isPending && sessionId ? (
            <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner className="size-3.5" aria-hidden="true" /> {CHAT.reading}
            </p>
          ) : conversation.isError && !held ? (
            <InlineError
              error={conversation.error}
              title={CHAT.readFailed}
              onTryAgain={() => void conversation.refetch()}
              retrying={conversation.isFetching}
            />
          ) : held?.missing || !sessionId ? (
            <p className="text-muted-foreground text-sm">{CHAT.missing}</p>
          ) : rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">{CHAT.empty}</p>
          ) : null}
          <ol className="grid min-w-0" data-chat-rows="">
            {shown.map((row, i) => (
              <li
                key={row.key}
                className={cn(
                  'min-w-0 [contain-intrinsic-size:auto_4rem] [content-visibility:auto]',
                  spacing(row, shown[i - 1]),
                )}
              >
                {row.kind === 'item' && sessionId ? (
                  <ItemRow item={row.item} sessionId={sessionId} cwd={cwd} now={now} />
                ) : row.kind === 'live' ? (
                  <LiveBlock message={row.message} />
                ) : row.kind === 'sent' ? (
                  <SentBubble
                    sent={row.sent}
                    onRetry={() => send(row.sent.text, row.sent)}
                    onDismiss={() => setSent((list) => list.filter((s) => s.id !== row.sent.id))}
                  />
                ) : null}
              </li>
            ))}
          </ol>
          {working && (
            <p
              role="status"
              data-chat-working=""
              className="mt-4 flex min-w-0 items-center gap-2 text-muted-foreground text-sm"
            >
              <Spinner className="size-3.5 shrink-0 text-mark-busy" aria-hidden="true" />
              <span className="min-w-0 truncate">
                {doing ? CHAT.workingOn(doing) : CHAT.working}
              </span>
            </p>
          )}
          {busy && live && live.heardAt === null && held && !held.missing && (
            <p className="mt-2 text-muted-foreground text-xs leading-5">{CHAT.noLines}</p>
          )}
        </div>
      </div>
      {showJump && (
        <Button
          variant="secondary"
          size="icon"
          aria-label={CHAT.jumpToEnd}
          title={CHAT.jumpToEnd}
          onClick={jump}
          className="absolute right-4 bottom-28 size-9 rounded-full shadow-md"
        >
          <ArrowDown aria-hidden="true" />
        </Button>
      )}
      <div className="border-t bg-card px-3 pt-2.5 pb-3 sm:px-4">
        <div className="mx-auto grid w-full max-w-[var(--chat-width)] gap-2.5">
          {card?.kind === 'request' && <RequestCard request={card.request} />}
          {card?.kind === 'lost' && (
            <div
              role="status"
              data-request-lost=""
              className="grid gap-2 rounded-xl bg-waiting-wash px-3.5 py-3 text-sm"
            >
              <p className="text-waiting-ink">{CARD.lost}</p>
              {card.request.kind === 'question' && hosted && sessionId && (
                <SessionDialogBox sessionId={sessionId} className="text-[0.8125rem]" />
              )}
              {onTerminal && (
                <Button variant="outline" size="sm" className="w-fit" onClick={onTerminal}>
                  <SquareTerminal aria-hidden="true" /> {CARD.openTerminal}
                </Button>
              )}
            </div>
          )}
          {card?.kind === 'ended' && <EndedNote ended={card.ended} />}
          <PromptBox
            state={state}
            hostedId={hosted?.id ?? null}
            history={history}
            onSend={(text) => send(text)}
            onInterrupt={interrupt}
            inputRef={inputRef}
            restore={restore}
          />
        </div>
      </div>
    </section>
  );
}
