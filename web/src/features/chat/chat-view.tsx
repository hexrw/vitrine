// The chat view of a session (docs/chat.md): its conversation read from the transcript, the lines
// Claude Code draws while it writes, what it waits on, and a prompt box that types into the
// session's terminal. The terminal stays the one process; this is a second view of it. Loaded on
// demand (web/src/lazy.ts): the board's first load does not carry it.
//
// Long conversations stay smooth: a window of rows is drawn (anchored on a row's key, so pages read
// from further back slip in above without moving it), and more come in as the top is reached.
// The view follows the end while it is there.
import type {
  ChatRequest,
  ChatRequestEnd,
  HostedRewindResponse,
  HostedSession,
  LiveWhere,
  SdkQueued,
  Session,
} from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Bot, ChevronDown, ChevronUp, Hourglass, SquareTerminal, Target } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useSessionCalls } from '@/api/calls';
import {
  chatHooksQuery,
  interruptSession,
  readDraft,
  readOlder,
  rereadConversation,
  screenKey,
  sendPrompt,
  takeDraft,
  useChatLive,
  useConversation,
  useTerminalScreen,
  withdrawQueued,
} from '@/api/chat';
import { ApiError } from '@/api/client';
import { settingsQuery } from '@/api/queries';
import { sendWithImages } from '@/api/sdk';
import { oneTabStop } from '@/components/one-tab-stop';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { SessionDialogBox } from '@/features/answers/dialog-box';
import { CardFrame } from '@/features/conversation/card-frame';
import { ConversationColumn } from '@/features/conversation/column';
import { EmptyState } from '@/features/conversation/empty-state';
import { JumpToEnd, useFollowEnd } from '@/features/conversation/follow-end';
import { PromptBox, putInDraft } from '@/features/conversation/prompt-box';
import { ReplyBlock } from '@/features/conversation/reply-block';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { useShortcuts } from '@/features/shortcuts/registry';
import { usePhoneLayout } from '@/hooks/use-phone';
import { withImages } from '@/lib/attachments';
import { type DrawnRow, foldCalls, lastCopied, rowHolds, withOpened } from '@/lib/call-fold';
import { requestWaits } from '@/lib/card-sheet';
import {
  type CardKeySays,
  cardKeyLine,
  cardState,
  NOTE_MS,
  noteSince,
  noteStays,
  refusedPrompt,
} from '@/lib/chat-cards';
import { withLines } from '@/lib/chat-lines';
import { loginRefusedAt } from '@/lib/chat-login';
import { outsideQueue, queueView, type Withdrawal, withoutWithdrawn } from '@/lib/chat-queue';
import { chatStrips } from '@/lib/chat-strips';
import {
  boxState,
  canSend,
  chatRows,
  growWindow,
  holdsStart,
  needsOlder,
  promptHistory,
  restoredPrompts,
  type SentPrompt,
  waitingPrompts,
  windowStart,
} from '@/lib/conversation';
import { firstSent, transcriptHasFirst } from '@/lib/first-prompt';
import { BOX, CARD, CARD_SHEET, CHAT } from '@/lib/glossary-chat';
import { LIFECYCLE, REWIND, RUNS_IN, TERMINAL } from '@/lib/glossary-terminal';
import { hooksNote, lastTextAt, ownSince, SILENT_AFTER_MS } from '@/lib/hooks-note';
import { startProblem } from '@/lib/hosted';
import { archivedChat, DEFAULT_LIMITS } from '@/lib/lifecycle';
import { phoneStateLine } from '@/lib/phone-box';
import { boxFacts, sessionBox } from '@/lib/prompt-box';
import { promptStep } from '@/lib/prompt-step';
import { commandOf, FROM_HERE_MS, screenNotice } from '@/lib/screen-notice';
import { InFlight, newSendId, promptSendKey } from '@/lib/send-once';
import { asleepLine, kindOffer } from '@/lib/session-kind';
import { cn } from '@/lib/utils';
import { BranchedHere } from './branched-here';
import { CannotType } from './cannot-type';
import { cardKeyShown } from './card-keys';
import { ChatFind } from './chat-find';
import { CallsFold, ItemRow, SentBubble, SystemLine } from './chat-items';
import { ChatQuestions } from './chat-questions';
import { ChatSystemAsks } from './chat-system-asks';
import { firstPromptOf, forgetFirstPrompt } from './first-prompts';
import { HooksNote } from './hooks-note';
import { LoginNeeded } from './login-needed';
import { hasMenu, MessageMenu, MessageMore, messageTriggers, useMessageMenu } from './message-menu';
import { NextPrompt } from './next-prompt';
import { PhoneCards } from './phone-cards';
import { QueuedMessages } from './queued-messages';
import { RecentPrompts } from './recent-prompts';
import { EndedNote, RequestCard } from './request-card';
import { ScreenNoticeCard } from './screen-notice';
import { TrustNote } from './trust-note';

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
  /**
   * Shows the terminal (the Sessions page's switch), for a dialog only it can answer now. With
   * `screen`, for a screen of Claude Code's own Claude waits on: the page shows the terminal until
   * it closes, then the chat again (`command`: what opened it, or its name; `at`: when it was
   * asked for, so the page acts once).
   */
  onTerminal?: (screen?: { name: string | null; at: number; auto: boolean }) => void;
  /** A new number each time Find in the conversation is asked for from outside (a menu, a key). */
  find?: number;
  /**
   * Archived: Bring back beside why, the same function the Terminal view's bar or the session's
   * page calls; null when it is not archived or the page offers none.
   */
  bringBack?: (() => void) | null;
  /**
   * A tab opened on it from outside Vitrine, which wakes nothing: said above the box, with Wake,
   * which calls this. Null for any other.
   */
  leftAsleep?: (() => void) | null;
  /** Wakes it: Wake beside why its last wake started nothing (no Claude Code found). */
  wake?: (() => void) | null;
  /** The Claude session and where it runs, on its own page: what is said when it is not hosted. */
  session?: Session | null;
  liveWhere?: LiveWhere | null;
  className?: string;
}

let sentCounter = 0;
/** After an interrupt, how long Claude Code takes to put the prompt back in its box, about. */
const RESTORE_MS = 700;
const LOG_MAX = 10;
const LOG_MS = 15 * 60_000;
/** A session through the Agent SDK that has not said its commands. */
const NO_COMMANDS: readonly string[] = [];
const NO_ANCHOR = { key: null, owed: 0 };
const NONE_OPENED: ReadonlySet<string> = new Set();

/**
 * The rows are one Tab stop (docs/web.md, "Where an action lives"): Tab enters at the row last
 * read with the keys, else the newest; ↑ ↓ Home End move between rows; Tab walks the row's own
 * controls (a call's line, Copy, Show all) and then leaves for the prompt box.
 */
const ROWS = oneTabStop({
  items: ':scope > li > article',
  current: [':scope > li > article[data-chat-current]', ':scope > li:last-child > article'],
  // → reaches a message's "more" button, as in a list.
  across: { row: '[data-chat-rows] > li', right: '[data-row-more]' },
  keepTab: '[data-chat-rows] > li',
  itemsTakeFocus: true,
});
const CURRENT = 'data-chat-current';

/**
 * How the last request ended, while the line over the box still says so (noteStays in
 * lib/chat-cards.ts); null once it has said it.
 */
function useEndedNote(
  ended: ChatRequestEnd | null,
  prompts: { sentAt: number | null; promptAt: number | null },
): ChatRequestEnd | null {
  const [heard, setHeard] = useState<{ id: string; since: number } | null>(null);
  if (ended && heard?.id !== ended.id) {
    setHeard({ id: ended.id, since: noteSince(ended, Date.now()) });
  }
  // Drawn again once its time is up.
  const [, setOver] = useState<string | null>(null);
  useEffect(() => {
    if (!heard) return;
    const left = heard.since + NOTE_MS - Date.now();
    if (left <= 0) return;
    const timer = window.setTimeout(() => setOver(heard.id), left + 20);
    return () => window.clearTimeout(timer);
  }, [heard]);
  if (!ended || heard?.id !== ended.id) return null;
  return noteStays(ended, { since: heard.since, now: Date.now(), ...prompts }) ? ended : null;
}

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
  find = 0,
  bringBack = null,
  leftAsleep = null,
  wake = null,
  session = null,
  liveWhere = null,
  className,
}: ChatViewProps) {
  const client = useQueryClient();
  const busy = status === 'busy' || status === 'waiting';
  // What it runs in: through the Agent SDK no hook brings its replies and there is no terminal to
  // read a screen or an input box from (lib/session-kind.ts).
  const kind = kindOffer(hosted);
  const conversation = useConversation(sessionId, { busy, enabled: active });
  const live = useChatLive(sessionId, active, busy);
  const [sent, setSent] = useState<SentPrompt[]>([]);
  const flights = useRef(new InFlight<boolean>());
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

  const items = held?.items ?? [];

  // Why replies would come a block at a time, from what the server knows of the hooks
  // (lib/hooks-note.ts); nothing until both it and the session's live state are read.
  const hooksRead = useQuery({ ...chatHooksQuery, enabled: active && kind.hooks }).data;
  const textAt = lastTextAt(items);
  const heardAt = live?.heardAt ?? null;
  const hookNote = hooksNote({
    hooks: live && kind.hooks ? hooksRead : undefined,
    heardAt,
    lastTextAt: textAt,
    since: ownSince(hosted),
    busy,
    now,
  });
  // A reply that came without a call is told once the call had time to come.
  useEffect(() => {
    if (textAt === null || heardAt !== null) return;
    const wait = textAt + SILENT_AFTER_MS - Date.now();
    if (wait <= 0) {
      setNow(Date.now());
      return;
    }
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(timer);
  }, [textAt, heardAt]);

  // Prompts sent from here go once the transcript shows them.
  useEffect(() => {
    if (sent.length === 0) return;
    const waiting = new Set(waitingPrompts(sent, items).map((s) => s.id));
    if (sent.some((s) => !waiting.has(s.id) && s.state === 'sent')) {
      setSent((list) => list.filter((s) => waiting.has(s.id) || s.state === 'sending'));
    }
  }, [sent, items]);

  // Through the Agent SDK, what waits for Claude to read it: above the box, not here too.
  const [withdrawals, setWithdrawals] = useState<Record<string, Withdrawal>>({});
  const queue = kind.sendNow && hosted ? queueView(live?.sdk, withdrawals) : null;
  // The prompt New session started it with stays in view until the transcript shows it.
  const hostedId = hosted?.id ?? null;
  const landed = transcriptHasFirst(held);
  const first =
    hostedId && !landed
      ? firstSent(firstPromptOf(hostedId), {
          running: hosted?.state === 'running',
          busy,
          read: sessionId === null || held !== undefined,
          now,
          stopped: BOX.stopped,
        })
      : null;
  useEffect(() => {
    if (hostedId && landed) forgetFirstPrompt(hostedId);
  }, [hostedId, landed]);
  const mine = first ? [first, ...sent] : sent;
  // Finished calls in a row are one line (lib/call-fold.ts), open while one of them is in `opened`:
  // its line was pressed, or the person was in one of its calls before it folded.
  const [opened, setOpened] = useState<ReadonlySet<string>>(NONE_OPENED);
  const foldKeys = useRef(new Map<string, string>());
  const rows = foldCalls(
    withLines(
      chatRows(held, live?.messages ?? [], outsideQueue(mine, queue), { now, busy }),
      live?.sdk?.lines,
    ),
    opened,
    foldKeys.current,
  );
  // In a branch, the row its own messages start under.
  const copyEnd = lastCopied(rows, {
    branchedAt: hosted?.branchedAt ?? null,
    rewound: (hosted?.rewoundFrom?.length ?? 0) > 0,
  });
  /** The person is in this row: a call there does not fold away from under them. */
  const touched = (target: EventTarget) => {
    const key = (target as Element).closest<HTMLElement>('[data-chat-rows] > li')?.dataset.rowKey;
    const row = key ? rows.find((r) => r.key === key) : undefined;
    if (row?.kind !== 'item' || row.item.kind !== 'call') return;
    const id = row.item.id;
    setOpened((all) => withOpened(all, [id], true));
  };
  // What runs for the session now (the Activity panel's State, the same query): above the box.
  const calls = useSessionCalls(active ? sessionId : null);
  const strips = chatStrips(calls.data?.state ?? null);
  // On a phone the subagents' line joins the state line above the box's row (lib/phone-box.ts),
  // and the Working line at the conversation's end gives way to it.
  const phone = usePhoneLayout();
  const messageMenu = useMessageMenu();
  const navigate = useNavigate();
  const shownStrips = phone ? strips.filter((s) => s.kind !== 'subagents') : strips;

  // What Claude asks the owner: the held request, one lost to a restart while Claude still waits
  // (answer it in the terminal), or how the last one ended.
  const [shownRequest, setShownRequest] = useState<ChatRequest | null>(null);
  const liveRequest = live?.request ?? null;
  if (liveRequest && liveRequest.id !== shownRequest?.id) setShownRequest(liveRequest);
  if (!liveRequest && shownRequest && status !== 'waiting') setShownRequest(null);
  const card = cardState(shownRequest, live, status === 'waiting');
  const endedNote = useEndedNote(card?.kind === 'ended' ? card.ended : null, {
    sentAt: sent.at(-1)?.at ?? null,
    promptAt: items.findLast((i) => i.kind === 'prompt')?.at ?? null,
  });
  /** What ⌘Enter presses on the card now, from the message box too while nothing is written. */
  const [cardKey, setCardKey] = useState<CardKeySays | null>(null);

  // A screen of Claude Code's own in the terminal, which the chat cannot draw (a slash command's
  // panel, /login, a dialog no card holds): told by Claude's status and read from the screen.
  const [sentCommand, setSentCommand] = useState<{ command: string; at: number } | null>(null);
  const running = hosted?.state === 'running' ? hosted : null;
  const cardHolds = card?.kind === 'request' || card?.kind === 'lost';
  const screen = useTerminalScreen(active && kind.screen ? (running?.id ?? null) : null, {
    // A card answers what Claude waits on: the screen is not read for it.
    waiting: status === 'waiting' && !cardHolds,
    sentAt: sentCommand?.at ?? null,
    now,
  });
  const notice =
    running && kind.screen
      ? screenNotice({
          status,
          waitingFor: running.waitingFor ?? null,
          statusAt: running.statusAt ?? null,
          card: cardHolds,
          dialog: screen,
          sent: sentCommand,
          now,
        })
      : null;
  // A command sent from this box opened it: the Sessions page shows the terminal by itself, and
  // the chat again once it closes.
  const autoShown = useRef<number | null>(null);
  useEffect(() => {
    if (!notice?.fromHere || !sentCommand || !onTerminal) return;
    if (autoShown.current === sentCommand.at) return;
    autoShown.current = sentCommand.at;
    onTerminal({ name: notice.command, at: sentCommand.at, auto: true });
  }, [notice?.fromHere, notice?.command, sentCommand, onTerminal]);
  // The command's moment passes: the screen is read no more unless Claude waits.
  useEffect(() => {
    if (!sentCommand) return;
    const timer = window.setTimeout(() => setNow(Date.now()), FROM_HERE_MS + 500);
    return () => window.clearTimeout(timer);
  }, [sentCommand]);
  const [closing, setClosing] = useState(false);
  const closeScreen = () => {
    if (!running) return;
    setClosing(true);
    interruptSession(running.id)
      .then(
        () => {
          window.setTimeout(
            () => void client.invalidateQueries({ queryKey: screenKey(running.id) }),
            300,
          );
        },
        (error: Error) => toastFailure(CHAT.screen.closeFailed, error),
      )
      .finally(() => setClosing(false));
  };

  // ----------------------------------------------------------- the window

  const scroller = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // The window's first row, by key, and the rows a grow at the top could not draw yet (owed):
  // they are drawn the moment the older page being read brings them.
  const [anchor, setAnchor] = useState<{ key: string | null; owed: number }>(NO_ANCHOR);
  const [older, setOlder] = useState<'idle' | 'reading' | 'failed'>('idle');
  const { atEnd, reading, showJump, jump, onClickCapture } = useFollowEnd({
    box: scroller,
    list,
    onJump: () => setAnchor(NO_ANCHOR),
  });
  const from = anchor.key;
  const found = from === null ? -1 : rows.findIndex((r) => rowHolds(r, from));
  const start = windowStart(found < 0 ? null : found, rows.length, {
    atEnd: atEnd.current,
    owed: anchor.owed,
  });
  const shown = rows.slice(start);
  const startKey = rows[start]?.key ?? null;
  if (rows.length > 0 && holdsStart(held) && (found < 0 || start !== found)) {
    const paid = found > start ? found - start : 0;
    const owed = atEnd.current ? 0 : Math.max(0, anchor.owed - paid);
    if (startKey !== anchor.key || owed !== anchor.owed) setAnchor({ key: startKey, owed });
  }

  // A new session: start again at its end. Without a terminal, the first message is what names
  // its Claude session: what was sent before that stays.
  const wasUnnamed = useRef(sessionId === null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the session changes
  useEffect(() => {
    setAnchor(NO_ANCHOR);
    setOpened(NONE_OPENED);
    if (kind.terminal || !wasUnnamed.current) {
      setSent([]);
      sentLog.current = [];
    }
    wasUnnamed.current = sessionId === null;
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: atEnd is a ref (the end followed)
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

  // The observer tells of a top that comes near, not of one that never was far: rows read that are
  // shorter than the view or little more (folded calls, a few with long outputs), an older page that
  // came into a fold, a scroll in the moment the rows were drawn. So it is looked at again here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: atEnd is a ref; again as a page comes (held)
  useEffect(() => {
    const box = scroller.current;
    const whole = start === 0 && (held?.from ?? null) === null;
    if (!box || !active || whole || older !== 'idle') return;
    let timer: number | undefined;
    const look = () => {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        if (box.clientHeight === 0) return;
        const short = box.scrollHeight - box.clientHeight < 1;
        if (short || (!atEnd.current && box.scrollTop < 600)) growRef.current();
      }, 150);
    };
    look();
    box.addEventListener('scroll', look, { passive: true });
    return () => {
      window.clearTimeout(timer);
      box.removeEventListener('scroll', look);
    };
  }, [active, start, older, held]);

  // ------------------------------------------------------------------ find

  // Open while it has a number: a new one each time it is asked for (the field takes the focus).
  const [findAsk, setFindAsk] = useState<number | null>(null);
  const [findSeen, setFindSeen] = useState(find);
  if (find !== findSeen) {
    setFindSeen(find);
    if (find > 0) setFindAsk(find);
  }
  /** The row to bring into view once it is drawn; `top`: to the top of the view, as a turn starts. */
  const showing = useRef<{ id: string; top?: boolean } | null>(null);
  /** A found item among the rows held: the window takes it in, the view goes to it. */
  const showFound = (id: string): boolean => {
    const at = rows.findIndex((r) => rowHolds(r, id));
    if (at < 0) return false;
    // In a folded run: it opens, and the call is a row of its own.
    if (rows[at]?.kind === 'fold') setOpened((all) => withOpened(all, [id], true));
    atEnd.current = false;
    reading.current = null;
    if (at < start) setAnchor({ key: rows[Math.max(0, at - 3)]?.key ?? null, owed: 0 });
    showing.current = { id };
    setNow(Date.now());
    return true;
  };
  useLayoutEffect(() => {
    const wanted = showing.current;
    const box = scroller.current;
    if (!wanted || !box) return;
    const { id, top: toTop } = wanted;
    const row = [...box.querySelectorAll<HTMLElement>('[data-chat-rows] > li')].find(
      (li) => li.dataset.rowKey === id,
    );
    const article = row?.querySelector<HTMLElement>(':scope > article');
    if (!article) return;
    showing.current = null;
    article.scrollIntoView({ block: toTop ? 'start' : 'center' });
    article.focus({ preventScroll: true });
    if (toTop) return;
    article.setAttribute('data-flash', '');
    window.setTimeout(() => article.removeAttribute('data-flash'), 1600);
  });

  // ------------------------------------------------------- [ and ]: from prompt to prompt

  /**
   * To the prompt before or after the row the focus is in, else the one at the top of the view; at
   * the end, back from there. Before the first one held, earlier messages are read; after the last
   * one the end shows again.
   */
  const stepPrompt = (by: 1 | -1): boolean => {
    const box = scroller.current;
    if (!box || rows.length === 0) return false;
    const isPrompt = (r: DrawnRow) => r.kind === 'item' && r.item.kind === 'prompt';
    const holder = document.activeElement?.closest<HTMLElement>('[data-chat-rows] > li');
    const { top: view, bottom: foot } = box.getBoundingClientRect();
    // A row left behind by scrolling is not where the person is any more.
    const at = holder && box.contains(holder) ? holder.getBoundingClientRect() : null;
    const inView = at !== null && at.bottom > view && at.top < foot;
    const inRow = inView ? rows.findIndex((r) => r.key === holder?.dataset.rowKey) : -1;
    const byRow = inRow >= 0 || atEnd.current;
    const topOf = new Map<string, number>();
    if (!byRow) {
      for (const li of box.querySelectorAll<HTMLElement>('[data-chat-rows] > li')) {
        topOf.set(li.dataset.rowKey ?? '', li.getBoundingClientRect().top - view);
      }
    }
    const prompts = rows.flatMap((r, i) =>
      isPrompt(r)
        ? [{ key: r.key, at: byRow ? i : (topOf.get(r.key) ?? Number.NEGATIVE_INFINITY) }]
        : [],
    );
    // By place, the prompt already at the top is the one the person is at: a few px either way.
    const from = !byRow ? (by > 0 ? 16 : -2) : inRow >= 0 ? inRow : rows.length;
    const key = promptStep(prompts, from, by);
    if (key === null) {
      if (by > 0) jump();
      else if ((held?.from ?? null) === null) return false;
      else {
        atEnd.current = false;
        box.scrollTop = 0;
        growRef.current();
      }
      return true;
    }
    atEnd.current = false;
    reading.current = null;
    const found = rows.findIndex((r) => r.key === key);
    if (found < start) setAnchor({ key: rows[Math.max(0, found - 3)]?.key ?? null, owed: 0 });
    showing.current = { id: key, top: true };
    setNow(Date.now());
    return true;
  };
  // On the Sessions page, whose keys these are; never under the terminal.
  useShortcuts(active && labelled ? 'terminals' : null, {
    'terminals.prevPrompt': () => stepPrompt(-1),
    'terminals.nextPrompt': () => stepPrompt(1),
  });

  // ------------------------------------------------------- the prompt box

  const state = boxState(hosted, daemon);
  // Archived: said above the box with Bring back, and the box says sending brings it back.
  const archiveAfterDays =
    useQuery({
      ...settingsQuery,
      select: (r) => r.settings.sessionArchiveAfterDays ?? DEFAULT_LIMITS.archiveAfterDays,
      enabled: hosted?.archivedAt != null,
    }).data ?? DEFAULT_LIMITS.archiveAfterDays;
  const archived = archivedChat(hosted, { ...DEFAULT_LIMITS, archiveAfterDays });
  const asleep = asleepLine(hosted, state === 'asleep', leftAsleep !== null);
  const wakeIt = leftAsleep ?? (hosted && startProblem(hosted) ? wake : null);
  // Without a terminal its Claude session is known only once the first message went.
  const canType = (Boolean(sessionId) || !kind.terminal) && canSend(state);
  const history = promptHistory(items, mine);
  /**
   * Sends a prompt (a failed one shows with Send again). Says false only when the server answered
   * with a refusal: an answer lost on the way (the page left, the network dropped) may have gone.
   * The same words sent again while they are in flight start nothing: the first send's answer.
   * Each press has a one-time id; Send again keeps the failed one's, so a prompt that went with
   * its answer lost is not typed twice.
   */
  const send = (
    text: string,
    again?: SentPrompt,
    asNow = again?.now === true,
  ): Promise<boolean> => {
    if (!hosted) return Promise.resolve(false);
    const hostedId = hosted.id;
    const key = promptSendKey(hostedId, text);
    return flights.current.run(asNow ? `${key}:now` : key, () =>
      sendOnce(hostedId, text, asNow, again),
    );
  };
  const sendOnce = (
    hostedId: string,
    text: string,
    asNow: boolean,
    again?: SentPrompt,
  ): Promise<boolean> => {
    // Through the Agent SDK the images attached go as images, the rest of the message as text.
    const said = kind.images ? withImages(text, hostedId) : { text, images: [] };
    const command = commandOf(text);
    if (command) setSentCommand({ command, at: Date.now() });
    const id = again?.id ?? ++sentCounter;
    const sendId = again?.sendId ?? newSendId();
    const entry: SentPrompt = {
      id,
      text,
      at: Date.now(),
      queued: busy && !asNow,
      state: 'sending',
      sendId,
      ...(asNow ? { now: true } : {}),
      ...(said.images.length > 0 ? { says: said.text } : {}),
    };
    setSent((list) => [...list.filter((s) => s.id !== id), entry]);
    atEnd.current = true;
    const going =
      said.images.length > 0
        ? sendWithImages(hostedId, said.text, said.images, sendId, asNow)
        : sendPrompt(hostedId, text, sendId, asNow);
    return going.then(
      ({ uuid }) => {
        setSent((list) =>
          list.map((s) => (s.id === id ? { ...s, state: 'sent', ...(uuid ? { uuid } : {}) } : s)),
        );
        sentLog.current = [...sentLog.current.slice(-(LOG_MAX - 1)), { ...entry, state: 'sent' }];
        if (sessionId) void rereadConversation(client, sessionId);
        return true;
      },
      (error: Error) => {
        setSent((list) =>
          list.map((s) => (s.id === id ? { ...s, state: 'failed', error: error.message } : s)),
        );
        return !(error instanceof ApiError && error.status > 0);
      },
    );
  };

  // Interrupted before it answered, Claude Code puts the prompt back in its own input box, where
  // the next one sent would be added to it: the prompts sent from here come back to this box, as
  // they do in the terminal. After an Interrupt here, and when Claude stops working (an interrupt
  // from a menu or the terminal).
  const [restore, setRestore] = useState<{ text: string; key: number; note?: string } | null>(null);
  // The model refused, and its turn was ended to change the prompt: it comes back to the box, in a
  // page that showed the card.
  const refusal = useRef<string | null>(null);
  if (liveRequest?.kind === 'refusal') refusal.current = liveRequest.id;
  const ended = live?.ended ?? null;
  const toChange =
    ended?.answer?.kind === 'refusal' && ended.answer.choice === 'edit' ? ended.id : null;
  const refused = useRef<() => string | null>(() => null);
  refused.current = () => refusedPrompt(items, sentLog.current);
  useEffect(() => {
    if (!toChange || refusal.current !== toChange) return;
    refusal.current = null;
    const text = refused.current();
    if (text) setRestore({ text, key: Date.now(), note: CARD.refusal.back });
  }, [toChange]);
  const taking = useRef(false);
  const takeBack = () => {
    const id = hosted?.id;
    const recent = sentLog.current.filter((s) => s.at > Date.now() - LOG_MS);
    if (!id || !kind.screen || taking.current || recent.length === 0) return;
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
  // Rewind to before this: the prompt comes back to the box. On a session's own page that conversation is
  // the one before now, so the session opens on the Sessions page, the prompt in its box's draft.
  const rewound = (done: HostedRewindResponse) => {
    const note = done.images > 0 ? REWIND.backImages : REWIND.back;
    if (labelled) setRestore({ text: done.prompt, key: Date.now(), note });
    else {
      putInDraft(done.session.id, done.prompt);
      void navigate({
        to: '/sessions/{-$id}',
        params: { id: done.session.id },
        search: { pane: 'chat' },
      });
    }
    toast.success(REWIND.done, {
      action: {
        label: REWIND.openBefore,
        onClick: () => void navigate({ to: '/s/$id', params: { id: done.parentId } }),
      },
    });
  };
  const showRestore = () => {
    if (onTerminal) onTerminal();
    else if (hosted) {
      void navigate({
        to: '/sessions/{-$id}',
        params: { id: hosted.id },
        search: { pane: 'terminal' },
      });
    }
  };
  /** A message that waits its turn, taken back into the box; too late, its row says so. */
  const withdraw = ({ uuid, text }: SdkQueued) => {
    if (!hosted) return;
    const say = (said: Withdrawal) => setWithdrawals((all) => ({ ...all, [uuid]: said }));
    say({ state: 'asking' });
    withdrawQueued(hosted.id, uuid).then(
      () => {
        say({ state: 'withdrawn' });
        setSent((list) => withoutWithdrawn(list, text));
        setRestore({ text, key: Date.now(), note: BOX.withdrawn });
      },
      (error: Error) => say({ state: 'refused', why: error.message }),
    );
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
  // No transcript yet. Without a terminal what is said comes ahead of it: with rows to show, no note.
  const unwritten = held?.missing === true && (kind.terminal || rows.length === 0);
  const working = busy && status === 'busy' && !drawing;
  // On a touch screen a reply's more button stands in the gap under it, but for the last one's.
  const lastReply = rows.findLast((r) => r.kind === 'item' && r.item.kind === 'text')?.key;
  const gapHolds = (row: DrawnRow | undefined): boolean =>
    row?.kind === 'item' && row.item.kind === 'text' && row.key !== lastReply && hasMenu(row.item);
  const spacing = (row: DrawnRow, prev: DrawnRow | undefined) => {
    const call = (r: DrawnRow | undefined) =>
      r?.kind === 'fold' || (r?.kind === 'item' && r.item.kind === 'call');
    // Calls touch: a run of them is one block, with 10 px around it. A prompt starts a turn.
    if (!prev || (call(row) && call(prev))) return '';
    const starts = row.kind === 'sent' || (row.kind === 'item' && row.item.kind === 'prompt');
    return starts ? 'mt-4' : 'mt-2.5';
  };

  // What waits on the owner: cards above the box; on a phone they wait in a sheet over the
  // conversation instead (phone-cards.tsx), whatever they ask. A screen of Claude Code's own with
  // nothing to answer here stays a note above the box.
  const inSheet = phone && sessionId !== null;
  const lostCard = card?.kind === 'lost' && (
    <CardFrame tone="waiting" role="status" data-request-lost="" className="text-sm">
      <p>{CARD.lost}</p>
      {card.request.kind === 'question' && hosted && sessionId && (
        <SessionDialogBox sessionId={sessionId} />
      )}
      {onTerminal && (
        <Button variant="outline" size="sm" className="w-fit" onClick={() => onTerminal()}>
          <SquareTerminal aria-hidden="true" /> {CARD.openTerminal}
        </Button>
      )}
    </CardFrame>
  );
  // Claude Code's folder trust dialog: nothing is said before it is answered, in the terminal.
  const trustNote = state === 'trust' && hosted && (
    <TrustNote hostedId={hosted.id} onTerminal={onTerminal ? () => onTerminal() : undefined} />
  );
  const noticeCard = notice && (
    <ScreenNoticeCard
      notice={notice}
      sessionId={sessionId}
      hostedId={hosted?.id ?? null}
      onTerminal={
        onTerminal
          ? () =>
              onTerminal(
                status === 'waiting'
                  ? {
                      name: notice.command ?? (notice.name ? `“${notice.name}”` : null),
                      at: Date.now(),
                      auto: false,
                    }
                  : undefined,
              )
          : undefined
      }
      onClose={closeScreen}
      closing={closing}
    />
  );

  return (
    <section
      aria-label={labelled ? CHAT.conversation : undefined}
      data-chat-view=""
      data-reading=""
      className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col bg-card', className)}
      onKeyDown={(event) => {
        // Find open: Esc closes it from anywhere in the chat but the box (where Esc interrupts).
        if (event.key === 'Escape' && findAsk !== null) {
          if ((event.target as Element).closest('[data-chat-input]')) return;
          event.preventDefault();
          setFindAsk(null);
          return;
        }
        // The browser's find sees only the rows drawn: inside the chat, the whole transcript.
        if (event.key.toLowerCase() !== 'f' || event.altKey || event.shiftKey) return;
        if (!(event.metaKey || event.ctrlKey) || !sessionId) return;
        event.preventDefault();
        setFindAsk(Date.now());
      }}
    >
      {findAsk !== null && sessionId && (
        <ChatFind
          sessionId={sessionId}
          cwd={cwd}
          now={now}
          ask={findAsk}
          onClose={() => {
            setFindAsk(null);
            // From its field: back to the row read last (else the newest).
            const rows = scroller.current?.querySelector('[data-chat-rows]');
            const to =
              rows?.querySelector<HTMLElement>(':scope > li > article[data-chat-current]') ??
              rows?.querySelector<HTMLElement>(':scope > li:last-child > article');
            to?.focus({ preventScroll: true });
          }}
          onShow={showFound}
        />
      )}
      <div
        ref={scroller}
        onClickCapture={(event) => {
          onClickCapture(event);
          touched(event.target);
        }}
        data-code-root=""
        // Room for a scrollbar at both sides: the column stays in the middle, over the box's own.
        // In a page of its own (a session's), a scroll past its end goes on in the page: on a phone
        // it takes most of the window, and a finger would find no way out of it.
        className={cn(
          'min-h-0 flex-1 overflow-y-auto px-3 [overflow-anchor:none] sm:px-6 sm:[scrollbar-gutter:stable_both-edges] sm:@max-xl/pane:px-3',
          labelled && 'overscroll-contain',
        )}
      >
        <ConversationColumn
          className={cn(
            'pt-3 pb-4',
            // Nothing said yet: at a desk where to write is said just over the box, not a screen away.
            !phone &&
              'has-[[data-chat-empty]]:flex has-[[data-chat-empty]]:min-h-full has-[[data-chat-empty]]:flex-col has-[[data-chat-empty]]:justify-end',
          )}
        >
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
            <p className="pb-3 pl-(--chat-gutter) text-muted-foreground text-xs">{CHAT.start}</p>
          )}
          {conversation.isPending && sessionId && !first ? (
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
          ) : trustNote && rows.length === 0 ? (
            trustNote
          ) : first ? null : (unwritten || rows.length === 0) && canType ? (
            // A new session: nothing written yet, and where to write.
            <EmptyState
              data-chat-empty=""
              text={CHAT.emptyHere}
              className="gap-1.5 [&>p]:pl-(--chat-gutter)"
            >
              {hosted?.project && (
                <RecentPrompts
                  project={hosted.project.id}
                  onTake={(text) => setRestore({ text, key: Date.now(), note: BOX.taken })}
                />
              )}
            </EmptyState>
          ) : unwritten || (!sessionId && (kind.terminal || rows.length === 0)) ? (
            <EmptyState text={CHAT.missing} />
          ) : rows.length === 0 ? (
            <EmptyState text={CHAT.empty} />
          ) : null}
          {/* The feed pattern (WAI-ARIA): each message an article that takes the focus. */}
          <ol
            ref={list}
            className="grid min-w-0"
            data-chat-rows=""
            role="feed"
            aria-label={CHAT.rows}
            aria-busy={older === 'reading'}
            onKeyDown={(event) => {
              // A code block's own scroller keeps its arrows.
              if ((event.target as Element).closest('.code-scroll')) return;
              ROWS.onKeyDown(event);
            }}
            onFocusCapture={ROWS.onFocusCapture}
            onFocus={(event) => {
              // The row read with the keys is where Tab comes back in.
              const row = (event.target as Element).closest('[data-chat-rows] > li > article');
              touched(event.target);
              if (!row || row.hasAttribute(CURRENT)) return;
              event.currentTarget
                .querySelector(`:scope > li > article[${CURRENT}]`)
                ?.removeAttribute(CURRENT);
              row.setAttribute(CURRENT, '');
            }}
          >
            {shown.map((row, i) => (
              <li
                key={row.key}
                data-row-key={row.key}
                // In the feed only the article counts.
                role="none"
                className={cn(
                  'min-w-0 [contain-intrinsic-size:auto_4rem] [content-visibility:auto]',
                  spacing(row, shown[i - 1]),
                  gapHolds(shown[i - 1]) && 'pointer-coarse:mt-0',
                )}
              >
                <article
                  // The newest message is the way in by Tab, the others are reached by the arrows.
                  tabIndex={i === shown.length - 1 ? 0 : -1}
                  {...(row.kind === 'item' && hasMenu(row.item)
                    ? messageTriggers(messageMenu, row.item)
                    : {})}
                  className={cn(
                    // The ring is drawn inside: the row clips what leaves it, and calls touch.
                    'group/message relative min-w-0 scroll-mt-2 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                    // The gap is this alone, not the last paragraph's margin over it too.
                    gapHolds(row) &&
                      'pointer-coarse:pb-6 pointer-coarse:[&_.chat-prose>:last-child]:mb-0!',
                  )}
                >
                  {row.kind === 'item' && sessionId ? (
                    <ItemRow
                      item={row.item}
                      sessionId={sessionId}
                      cwd={cwd}
                      now={now}
                      last={row.key === lastReply}
                      more={
                        hasMenu(row.item) && (
                          <MessageMore
                            menu={messageMenu}
                            item={row.item}
                            // On the chat's ground, its hover fill over that: in a narrow pane it
                            // stands over the end of the first line.
                            className="size-7 bg-card opacity-0 hover:bg-card hover:[background-image:linear-gradient(var(--fill),var(--fill))] dark:hover:bg-card focus-visible:opacity-100 group-focus-within/message:opacity-100 group-hover/message:opacity-100 data-[state=open]:opacity-100 pointer-coarse:size-11 pointer-coarse:bg-transparent pointer-coarse:opacity-100"
                          />
                        )
                      }
                    />
                  ) : row.kind === 'fold' ? (
                    <CallsFold
                      fold={row}
                      onToggle={() => {
                        const ids = row.calls.map((c) => c.id);
                        // Opened by its first call, closed by all of them.
                        setOpened((all) =>
                          withOpened(all, row.open ? ids : ids.slice(0, 1), !row.open),
                        );
                      }}
                    />
                  ) : row.kind === 'live' ? (
                    <ReplyBlock
                      text={row.message.text}
                      speaker={CHAT.claude}
                      writing={row.message.final ? null : CHAT.writing}
                      data-chat-live={row.message.final ? 'final' : 'writing'}
                    />
                  ) : row.kind === 'sent' ? (
                    <SentBubble
                      sent={row.sent}
                      onRetry={() => {
                        if (hostedId && row.sent === first) forgetFirstPrompt(hostedId);
                        void send(row.sent.text, row.sent);
                      }}
                      onDismiss={() => {
                        if (hostedId && row.sent === first) forgetFirstPrompt(hostedId);
                        setSent((list) => list.filter((s) => s.id !== row.sent.id));
                      }}
                    />
                  ) : row.kind === 'line' ? (
                    <SystemLine line={row.line} now={now} />
                  ) : null}
                </article>
                {row.key === copyEnd && sessionId && (
                  <BranchedHere sessionId={sessionId} hosted={hosted} />
                )}
              </li>
            ))}
          </ol>
          {sessionId && (
            <MessageMenu
              menu={messageMenu}
              sessionId={sessionId}
              hosted={hosted}
              daemon={daemon}
              onRewound={rewound}
              onRestore={showRestore}
            />
          )}
          {working && !phone && (
            <p
              role="status"
              data-chat-working=""
              className="mt-2.5 grid min-h-6 min-w-0 grid-cols-[var(--chat-gutter)_minmax(0,1fr)] items-center text-muted-foreground text-sm"
            >
              <StateShape shape="working" className="justify-self-center" />
              <span className="min-w-0 truncate">
                {doing ? CHAT.workingOn(doing) : CHAT.working}
              </span>
            </p>
          )}
          {hookNote && held && !held.missing && <HooksNote note={hookNote} />}
          {/* On a phone, room for what the card sheet covers of the conversation (card-sheet.tsx). */}
          {phone && <div aria-hidden="true" className="h-[var(--card-room,0px)]" />}
        </ConversationColumn>
      </div>
      <div
        data-chat-foot=""
        className="relative bg-card px-3 pt-2 pb-3 sm:px-6 sm:@max-xl/pane:px-3"
      >
        {/* The way back to the end floats above what stands at the box, out of its row: at a desk
            over the middle of the box, clear of the calls' durations, on a phone at the right. */}
        {showJump &&
          (phone ? (
            <JumpToEnd onJump={jump} className="absolute right-3 -top-14 size-11" />
          ) : (
            <div
              data-chat-jumps=""
              className="absolute inset-x-0 -top-10 mx-auto flex w-fit rounded-md border bg-popover shadow-md max-sm:hidden"
            >
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={CHAT.prevPrompt}
                title={`${CHAT.prevPrompt} ([)`}
                aria-keyshortcuts="["
                // The focus stays in the row it is in, from which the next step counts.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => stepPrompt(-1)}
              >
                <ChevronUp aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={CHAT.nextPrompt}
                title={`${CHAT.nextPrompt} (])`}
                aria-keyshortcuts="]"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => stepPrompt(1)}
              >
                <ChevronDown aria-hidden="true" />
              </Button>
              <JumpToEnd onJump={jump} className="size-8 bg-transparent shadow-none" />
            </div>
          ))}
        <ConversationColumn className="grid gap-2">
          {shownStrips.length > 0 && (
            <ul aria-label={CHAT.strips.label} className="grid" data-chat-strips="">
              {shownStrips.map((strip) => {
                const what = strip.labels.join(', ');
                const words =
                  strip.kind === 'background'
                    ? CHAT.strips.background(strip.count, what)
                    : strip.kind === 'subagents'
                      ? CHAT.strips.subagents(strip.count, what)
                      : CHAT.strips.goal(what);
                const Icon =
                  strip.kind === 'background'
                    ? Hourglass
                    : strip.kind === 'subagents'
                      ? Bot
                      : Target;
                return (
                  <li
                    key={strip.kind}
                    data-chat-strip={strip.kind}
                    title={words}
                    className="grid min-w-0 grid-cols-[var(--chat-gutter)_minmax(0,1fr)] items-center text-muted-foreground text-xs leading-5"
                  >
                    <Icon aria-hidden="true" className="size-3.5 justify-self-center" />
                    <span className="min-w-0 truncate">{words}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {!inSheet && card?.kind === 'request' && (
            <RequestCard
              request={card.request}
              waiting={live?.sdk?.pending}
              cwd={cwd}
              // On the Sessions page, whose keys these are; never under the terminal.
              keyed={active && labelled ? setCardKey : null}
            />
          )}
          {!inSheet && lostCard}
          {endedNote && <EndedNote ended={endedNote} />}
          {!(inSheet && notice?.question) && noticeCard}
          {rows.length > 0 && trustNote}
          {sessionId && !inSheet && <ChatSystemAsks sessionId={sessionId} />}
          {sessionId && !inSheet && <ChatQuestions sessionId={sessionId} />}
          {sessionId && <NextPrompt sessionId={sessionId} />}
          {archived && (
            <p
              className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-(--chat-gutter) text-muted-foreground text-sm"
              data-chat-archived=""
            >
              <span>{archived.why}</span>
              {bringBack && (
                <Button variant="outline" size="xs" onClick={bringBack} data-chat-bring-back="">
                  {archived.action}
                </Button>
              )}
            </p>
          )}
          {asleep && (
            <p
              className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-(--chat-gutter) text-muted-foreground text-xs"
              data-chat-asleep=""
            >
              <span>{asleep}</span>
              {wakeIt && (
                <Button variant="outline" size="xs" onClick={wakeIt}>
                  {TERMINAL.wake}
                </Button>
              )}
            </p>
          )}
          {hosted && loginRefusedAt(hosted, live?.sdk) !== null && <LoginNeeded session={hosted} />}
          <QueuedMessages view={queue} onWithdraw={withdraw} />
          {inSheet && (
            <PhoneCards
              sessionId={sessionId}
              cwd={cwd}
              active={active}
              request={card?.kind === 'request' ? card.request : null}
              pending={live?.sdk?.pending ?? 0}
              endedId={live?.ended?.id ?? null}
              more={[
                ...(card?.kind === 'lost'
                  ? [
                      {
                        // The same request, as far as the owner is concerned: put away, it stays so.
                        ...requestWaits(card.request),
                        what: CARD_SHEET.lost,
                        ends: null,
                        card: lostCard,
                      },
                    ]
                  : []),
                ...(notice?.question
                  ? [
                      {
                        id: `screen:${running?.statusAt ?? 0}`,
                        what: CARD_SHEET.questions(1),
                        at: running?.statusAt ?? null,
                        card: noticeCard,
                      },
                    ]
                  : []),
              ]}
            />
          )}
          {state === 'not-hosted' && (
            <CannotType hosted={hosted} session={session} liveWhere={liveWhere} />
          )}
          <PromptBox
            // Its draft is the hosted session's (read as it is drawn).
            key={hosted?.id ?? ''}
            box={sessionBox(hosted?.id ?? null, kind)}
            held={notice !== null}
            onCloseScreen={notice?.escCloses ? closeScreen : null}
            state={state}
            facts={kind.terminal ? boxFacts(calls.data?.state?.modes ?? null) : null}
            carded={!inSheet && cardHolds}
            words={{
              ...(archived?.placeholder
                ? {
                    placeholder: archived.placeholder,
                    phonePlaceholder: LIFECYCLE.archivedSendShort,
                  }
                : {}),
              ...(kind.terminal ? {} : { stopHint: RUNS_IN.interruptHint }),
              ...(cardKey ? { keysEmpty: cardKeyLine(cardKeyShown(), cardKey) } : {}),
            }}
            hostedId={hosted?.id ?? null}
            history={history}
            onSend={(text) => {
              void send(text);
            }}
            onSendNow={
              kind.sendNow
                ? (text) => {
                    void send(text, undefined, true);
                  }
                : null
            }
            onSendPrepared={(text) => send(text)}
            onInterrupt={interrupt}
            inputRef={inputRef}
            restore={restore}
            // On a phone the column takes the width: the way to the end sits beside the box, over
            // no text.
            jump={showJump && !phone ? jump : null}
            phoneLine={
              phone
                ? phoneStateLine({
                    working: state === 'busy',
                    doing,
                    subagents: strips.find((s) => s.kind === 'subagents') ?? null,
                  })
                : null
            }
            cwd={cwd}
            commands={kind.ownCommands ? (live?.sdk?.commands ?? NO_COMMANDS) : null}
            // Its saved prompts come first in the picker; Save offers "This project".
            project={hosted?.project ?? null}
          />
        </ConversationColumn>
      </div>
    </section>
  );
}
