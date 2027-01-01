import { waitsOnRefusal } from '@shared/refusal';
import type { CheckBrief, Density, SessionCard } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CircleCheck, CircleX, Pin, UserCheck } from 'lucide-react';
import type * as React from 'react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDoing } from '@/api/now';
import { settingsQuery } from '@/api/queries';
import { BrowserBadge } from '@/components/browser-badge';
import { CacheMark } from '@/components/cache-mark';
import { HeavyMark } from '@/components/heavy-mark';
import { KindCounts } from '@/components/kind-counts';
import { LongMark } from '@/components/long-mark';
import { SessionTitle } from '@/components/session-title';
import { StatusDot } from '@/components/status-dot';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PullRequestMark, WorkItemStateChip } from '@/components/work-mark';
import { InboxMark, mergeMarks } from '@/features/inbox/inbox-mark';
import { useMarks } from '@/hooks/use-marks';
import { CARD_SIZE, cardHeight, type RowSize, rem } from '@/lib/app';
import { archivedNote } from '@/lib/archived';
import { type BoardEntry, type CardFace, cardFace } from '@/lib/board';
import { answerOnCard } from '@/lib/board-answer';
import { firstCache } from '@/lib/cache';
import { ago } from '@/lib/format';
import { ANSWERS_WAITING, ARCHIVED, PIN, WAITING_FOR_CHECK } from '@/lib/glossary';
import { topHeavy } from '@/lib/heavy-mark';
import type { MarkOf } from '@/lib/icons';
import { displayTitle, lastActive } from '@/lib/names';
import { NEEDS_TITLE, needsLine, waitedFor } from '@/lib/needs';
import { checkStateWords } from '@/lib/owners-word';
import { cn } from '@/lib/utils';
import { cardTint } from '../terminal/session-card';
import { CardAnswerButton, CardMoreButton } from './card-menu-host';
import { CoverImage, Covers } from './covers';
import { EntryLink } from './entry-link';
import { entryTitle, sessionsLabel } from './entry-title';
import { OwnMark } from './own-mark';

// The mark of a session a routine started: after the board is drawn, with the hosted sessions.
const CardRoutineMark = lazy(() => import('./card-routine-mark'));

const sessionsOf = (entry: BoardEntry) =>
  entry.kind === 'ticket' ? entry.sessions : [entry.session];

const mainPullRequest = (entry: BoardEntry) => {
  for (const s of sessionsOf(entry)) {
    const pr =
      s.pullRequests?.find((p) => p.link.main) ?? s.pullRequests?.find((p) => p.link.created);
    if (pr) return pr;
  }
  return null;
};

/** The card's own ticket, once the provider sync has read where it stands. */
const mainWorkItem = (entry: BoardEntry) => {
  for (const s of sessionsOf(entry)) {
    const item = s.workItems?.find((w) => w.link.main);
    if (item?.state) return item;
  }
  return null;
};

/** The owner's decisions in the card's sessions, and when the latest was made. */
function decisionsOf(entry: BoardEntry): { count: number; lastAt: number | null } {
  let count = 0;
  let lastAt: number | null = null;
  for (const s of sessionsOf(entry)) {
    count += s.decisions?.count ?? 0;
    const at = s.decisions?.lastAt ?? null;
    if (at !== null && (lastAt === null || at > lastAt)) lastAt = at;
  }
  return { count, lastAt };
}

/** The ground of what stands where the pictures would: the card's own colour, a little deeper. */
const FACE = 'bg-black/[0.03] dark:bg-white/[0.04]';

// The parts of a card skip the compiler's memoizing ('use no memo'): the card itself is
// memoized, and they only render when it does.

/**
 * A card without pictures shows its words (its summary, else what it was first asked) and, in
 * a tall row or when it has no words, what it did; with neither, its branch. Nothing more: no
 * sentence stands in for missing words, and with none at all the card has no frame (cardFace).
 */
function Face({ face, tall }: { face: CardFace; tall: boolean }) {
  'use no memo';
  const { text, done, branch } = face;
  return (
    <div
      className={cn(
        'flex min-w-0 flex-1 flex-col justify-center gap-1 px-3.5',
        tall ? 'pt-3 pb-2.5' : 'py-2',
        FACE,
      )}
    >
      {text && (
        <p
          className={cn(
            'break-words text-sm text-muted-foreground leading-[1.15rem]',
            tall ? 'line-clamp-4' : 'line-clamp-2',
          )}
        >
          {text}
        </p>
      )}
      {branch && <p className="truncate text-sm text-muted-foreground">{branch}</p>}
      {done.length > 0 && (
        <p className="flex items-center gap-3 text-xs text-muted-foreground">
          {done.map((part) => (
            <span key={part}>{part}</span>
          ))}
        </p>
      )}
    </div>
  );
}

/** What a waiting session asks, where the card's pictures would be: the first thing read. */
function Ask({ entry, tall }: { entry: BoardEntry; tall: boolean }) {
  'use no memo';
  const kind = entry.needs?.kind;
  // Of a model that refused, the line itself says all.
  const plain = kind === 'input' || waitsOnRefusal(entry.waitingFor);
  const heading = kind && !plain ? NEEDS_TITLE[kind] : null;
  return (
    <div
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-0.5 px-3.5 text-waiting-ink',
        FACE,
        tall ? 'py-2.5' : 'justify-center py-2',
      )}
    >
      {tall && heading && <p className="text-xs leading-4">{heading}</p>}
      <p
        className={cn(
          'break-words text-sm leading-[1.15rem]',
          tall ? (heading ? 'line-clamp-4' : 'line-clamp-5') : 'line-clamp-2',
        )}
      >
        {needsLine(entry.needs, entry.waitingFor)}
      </p>
    </div>
  );
}

/** One session of a ticket: its status, its name, and in a tall row how long ago it was active. */
function StackLink({
  session,
  now,
  withTime,
  className,
}: {
  session: SessionCard;
  now: number;
  withTime: boolean;
  className?: string;
}) {
  'use no memo';
  const markOf = useMarks().card;
  return (
    <Link
      to="/s/$id"
      params={{ id: session.id }}
      className={cn(
        'pointer-events-auto flex min-w-0 items-center gap-2 rounded-sm px-2 text-foreground text-xs no-underline outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <StatusDot status={session.status} className="size-2" />
      <OwnMark mark={markOf(session)} className="size-3.5" />
      <span className="min-w-0 flex-1 truncate">{displayTitle(session).name}</span>
      <LongMark long={session.long} />
      {session.unread && (
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-link" />
      )}
      {withTime && (
        <span className="shrink-0 text-muted-foreground">{ago(lastActive(session), now)}</span>
      )}
    </Link>
  );
}

/**
 * A ticket's sessions where its pictures would be, each a link of its own: a list in a tall
 * row (with times when it has the frame's width to itself), two by two in a short one. Laid
 * over the card's link, so the space between them still opens the ticket.
 */
function Stack({
  sessions,
  now,
  tall,
  narrow,
}: {
  sessions: readonly SessionCard[];
  now: number;
  tall: boolean;
  /** The newest picture takes the frame's right. */
  narrow: boolean;
}) {
  'use no memo';
  const room = 4;
  const shown = sessions.length > room ? sessions.slice(0, room - 1) : sessions;
  const more = sessions.length - shown.length;
  const height = tall ? CARD_SIZE.comfortable.media : CARD_SIZE.comfortable.short;
  return (
    <ul
      aria-label={sessionsLabel(sessions.length)}
      className={cn(
        'pointer-events-none absolute top-0 left-0 grid content-center px-1.5',
        tall
          ? 'auto-rows-[26px] py-1.5'
          : 'grid-cols-2 auto-rows-6 gap-x-1 py-1 pr-9 pointer-coarse:pr-1.5',
        narrow ? 'right-[40%]' : 'right-0',
      )}
      style={{ height: rem(height) }}
    >
      {shown.map((s, i) => (
        <li
          key={s.id}
          className={cn('min-w-0', tall && !narrow && i === 0 && 'pr-8 pointer-coarse:pr-0')}
        >
          <StackLink session={s} now={now} withTime={tall && !narrow} className="h-full" />
        </li>
      ))}
      {more > 0 && (
        <li className="flex items-center px-2 text-muted-foreground text-xs">and {more} more</li>
      )}
    </ul>
  );
}

/** A compact ticket card's second line: its sessions by status and name. */
function SessionLine({ sessions }: { sessions: readonly SessionCard[] }) {
  'use no memo';
  const shown = sessions.slice(0, 3);
  const more = sessions.length - shown.length;
  return (
    <p className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap text-muted-foreground text-xs">
      {shown.map((s) => (
        <span key={s.id} className="inline-flex min-w-0 max-w-40 items-center gap-1">
          <StatusDot status={s.status} className="size-2" />
          <span className="truncate">{displayTitle(s).name}</span>
        </span>
      ))}
      {more > 0 && <span className="shrink-0">+{more}</span>}
    </p>
  );
}

/**
 * A card's pin, shown on hover, on focus and while the card is pinned. On a touch screen the card
 * has one button, its menu's, which holds Pin; a pinned card wears the mark in its title instead.
 */
function PinButton({
  entry,
  onPin,
  className,
}: {
  entry: BoardEntry;
  onPin: (entry: BoardEntry) => void;
  className?: string;
}) {
  'use no memo';
  const label = entry.pinned ? PIN.unpin : PIN.pin;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={entry.pinned}
          aria-keyshortcuts="p"
          onClick={() => onPin(entry)}
          className={cn(
            'absolute z-10 grid size-7 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring',
            entry.pinned
              ? 'opacity-100'
              : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100',
            'pointer-coarse:hidden',
            className,
          )}
        >
          <Pin aria-hidden="true" className={cn('size-3.5', entry.pinned && 'fill-current')} />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label} (P)</TooltipContent>
    </Tooltip>
  );
}

/** Claude's own task list as a short bar and "3/7". */
function Progress({ entry }: { entry: BoardEntry }) {
  'use no memo';
  const progress = entry.progress;
  if (!progress || progress.total === 0) return null;
  const share = progress.done / progress.total;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5"
      title={`${progress.done} of ${progress.total} tasks done`}
    >
      <span aria-hidden="true" className="h-1 w-8 overflow-hidden rounded-full bg-fill">
        <span
          className="block h-full rounded-full bg-mark-quiet"
          style={{ width: `${share * 100}%` }}
        />
      </span>
      <span className="tabular-nums">
        {progress.done}/{progress.total}
        <span className="sr-only"> tasks done</span>
      </span>
    </span>
  );
}

/** The items of a line that wrapped out of sight (past its `rows` rows of 18 px), by their words. */
function useHidden(ref: React.RefObject<HTMLElement | null>, rows: number): string[] {
  const [hidden, setHidden] = useState<string[]>([]);
  const measure = () => {
    const items = [...(ref.current?.children ?? [])].filter(
      (c): c is HTMLElement => c instanceof HTMLElement,
    );
    const top = items[0]?.offsetTop ?? 0;
    const gone = items
      .filter((c) => c.offsetTop > top + 4 + (rows - 1) * 18)
      .map((c) => c.textContent?.trim() ?? '');
    setHidden((old) => (old.join('|') === gone.join('|') ? old : gone));
  };
  // Again after every render (what the line holds changes) and whenever its width does.
  useLayoutEffect(measure);
  // biome-ignore lint/correctness/useExhaustiveDependencies: observes the one element for good
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return hidden;
}

/**
 * The Archived mark: why and when (its newest session's, for a ticket), in a tooltip on hover and
 * while the card has keyboard focus (the mark sits in the card's link, so it takes no focus of
 * its own); the words are in the link's name too.
 */
function ArchivedMark({ entry, now }: { entry: BoardEntry; now: number }) {
  'use no memo';
  const ref = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const days = useQuery(settingsQuery).data?.settings.sessionArchiveAfterDays ?? 30;
  const session = sessionsOf(entry)[0];
  const note = session ? archivedNote(session, days, now) : null;
  useEffect(() => {
    const link = ref.current?.closest('a');
    if (!link) return;
    const focus = () => setFocused(link.matches(':focus-visible'));
    const blur = () => setFocused(false);
    link.addEventListener('focus', focus);
    link.addEventListener('blur', blur);
    return () => {
      link.removeEventListener('focus', focus);
      link.removeEventListener('blur', blur);
    };
  }, []);
  return (
    <Tooltip open={hovered || focused} onOpenChange={setHovered}>
      <TooltipTrigger asChild>
        <span ref={ref} data-archived="">
          {note ? (
            <>
              <span className="sr-only">{note}</span>
              <span aria-hidden="true">{ARCHIVED.mark}</span>
            </>
          ) : (
            ARCHIVED.mark
          )}
        </span>
      </TooltipTrigger>
      {note && <TooltipContent>{note}</TooltipContent>}
    </Tooltip>
  );
}

/**
 * The card's facts, the most telling first: how the work was confirmed (always shown), last
 * activity (or how long it has waited), the project, open questions, what is new, the pull
 * request and the ticket where they stand, the plan, the owner's decisions. They wrap onto a
 * second row on a comfortable card; what does not fit drops out whole and is counted as "+N",
 * its words in the tooltip. The counts of what the session published stay at the right.
 */
function Meta({ entry, now, rows }: { entry: BoardEntry; now: number; rows: 1 | 2 }) {
  'use no memo';
  const line = useRef<HTMLParagraphElement>(null);
  const hidden = useHidden(line, rows);
  const pr = mainPullRequest(entry);
  const item = mainWorkItem(entry);
  const decided = decisionsOf(entry);
  const waited = entry.status === 'waiting' ? waitedFor(entry.needs?.since, now) : null;
  // A working session says what it does now, and wears the browser mark while it drives one.
  const doing = useDoing(
    entry.kind === 'session' && entry.status === 'busy' ? entry.session.id : null,
  );
  return (
    <div className="flex min-w-0 items-start gap-2.5 text-muted-foreground text-xs">
      <p
        ref={line}
        className={cn(
          'flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 overflow-hidden whitespace-nowrap leading-[1.125rem]',
          rows === 2 ? 'h-9' : 'h-[1.125rem]',
        )}
      >
        {/* First, so a busy card never counts it into its "+N". */}
        {entry.checks && <CheckMark brief={entry.checks} />}
        {doing.browser && <BrowserBadge />}
        {/* A ticket's card: of its sessions' caches, the one closest to expiring. */}
        <CacheMark
          cache={firstCache(
            sessionsOf(entry).map((s) => s.cache),
            now,
          )}
        />
        <HeavyMark heavy={topHeavy(sessionsOf(entry).map((s) => s.heavy))} />
        {waited ? (
          <span className="font-semibold text-waiting-ink">waiting {waited}</span>
        ) : doing.words ? (
          <span
            data-doing=""
            title={doing.words}
            className="max-w-full truncate font-medium text-foreground"
          >
            {doing.words}
          </span>
        ) : (
          <span>{ago(entry.lastActive, now)}</span>
        )}
        {entry.archived && <ArchivedMark entry={entry} now={now} />}
        {/* The routine that started it: its own chunk, with the hosted sessions' query. */}
        <Suspense fallback={null}>
          <CardRoutineMark sessionIds={sessionsOf(entry).map((s) => s.id)} />
        </Suspense>
        {entry.project && <span className="max-w-[50%] truncate">{entry.project}</span>}
        {entry.openQuestions > 0 && (
          <span className="font-semibold text-waiting-ink">
            {entry.openQuestions} {entry.openQuestions === 1 ? 'question' : 'questions'}
          </span>
        )}
        {entry.openActions > 0 && (
          <span className="font-semibold text-waiting-ink">
            {entry.openActions} {entry.openActions === 1 ? 'action item' : 'action items'}
          </span>
        )}
        {entry.answersWaiting > 0 && (
          <span title={ANSWERS_WAITING.hint}>{ANSWERS_WAITING.count(entry.answersWaiting)}</span>
        )}
        {entry.newItems > 0 && (
          <span className="font-medium text-tint-ink">{entry.newItems} new</span>
        )}
        {pr && <PullRequestMark pr={pr} />}
        {item && (
          <WorkItemStateChip item={item} className="[&>span]:h-[1.125rem] [&>span]:px-1.5" />
        )}
        <Progress entry={entry} />
        {decided.count > 0 && (
          <span
            className="inline-flex items-center gap-0.5"
            title={`${decided.count} ${decided.count === 1 ? 'decision' : 'decisions'} you made${decided.lastAt ? `, the last ${ago(decided.lastAt, now)}` : ''}`}
          >
            <UserCheck aria-hidden="true" className="size-3" />
            {decided.count}
            <span className="sr-only">
              {' '}
              {decided.count === 1 ? 'decision' : 'decisions'} you made
            </span>
          </span>
        )}
      </p>
      {hidden.length > 0 && (
        <span aria-hidden="true" title={hidden.join(', ')} className="shrink-0 font-medium">
          +{hidden.length}
        </span>
      )}
      <KindCounts
        counts={entry.counts}
        limit={2}
        className="h-[1.125rem] shrink-0 flex-nowrap gap-x-2 text-xs"
      />
    </div>
  );
}

/**
 * How the work was confirmed: verified by the session (it ran or saw it), only read from the
 * code, checked by the owner, or not right in the owner's view.
 */
export function CheckMark({ brief }: { brief: CheckBrief }) {
  const counts = [
    [brief.ran, 'ran'],
    [brief.seen, 'seen'],
    [brief.read, 'read only'],
    [brief.notChecked, 'not checked'],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, what]) => `${n} ${what}`)
    .join(', ');
  const Icon = brief.state === 'wrong' ? CircleX : CircleCheck;
  return (
    <span
      data-check-state={brief.recorded ? 'recorded' : brief.state}
      title={[counts, brief.waiting ? WAITING_FOR_CHECK : ''].filter(Boolean).join('. ')}
      className={cn(
        'inline-flex items-center gap-0.5',
        brief.state === 'wrong' && 'text-destructive',
      )}
    >
      {/* The mark has the state's colour; its words stay in the ink of the facts beside them. */}
      <Icon
        aria-hidden="true"
        className={cn(
          'size-3',
          (brief.state === 'verified' || (brief.state === 'checked' && !brief.recorded)) &&
            'text-mark-busy',
        )}
      />
      {checkStateWords(brief)}
    </span>
  );
}

/** The card's title: a dot when something is new, the ticket in bold, the name, its sessions. */
function Title({ entry, mark }: { entry: BoardEntry; mark: MarkOf | null }) {
  'use no memo';
  return (
    <h3
      className={cn(
        'flex min-w-0 items-center gap-2 text-base leading-5',
        entry.unread ? 'font-bold' : 'font-[500]',
      )}
    >
      {entry.unread && (
        <span className="size-2 shrink-0 rounded-full bg-link">
          <span className="sr-only">Something new: </span>
        </span>
      )}
      {mark && <OwnMark mark={mark} className="size-[1.125rem]" />}
      <span className="min-w-0 truncate">
        <SessionTitle title={entryTitle(entry)} ticketClassName="font-bold" />
        {entry.kind === 'ticket' && (
          <span className="ml-1.5 font-normal text-muted-foreground text-xs">
            {sessionsLabel(entry.sessions.length)}
          </span>
        )}
      </span>
      {entry.kind === 'session' && <LongMark long={entry.session.long} />}
      <InboxMark mark={mergeMarks(entry.kind === 'ticket' ? entry.sessions : [entry.session])} />
      {entry.pinned && (
        <span data-card-pinned="" className="hidden shrink-0 pointer-coarse:inline">
          <Pin aria-hidden="true" className="size-3 fill-current text-muted-foreground" />
          <span className="sr-only">{PIN.mark}</span>
        </span>
      )}
    </h3>
  );
}

const FRAME = 'entry-card group relative overflow-hidden text-card-foreground';
const LINK =
  'block rounded-xl text-card-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/**
 * One session, or one ticket's sessions, on the board. Cards fill their grid column, and every
 * card in a row is one height. A comfortable card is a frame over its title and a line of facts:
 * in a tall row (one where a card has pictures) the frame holds the pictures, in a short row it
 * is a strip of words, in a bare row there is none. What fills it: what a waiting session asks;
 * a ticket's sessions; the pictures; or the words. A compact card is one row with a thumbnail.
 */
export function EntryCard({
  entry,
  now,
  density,
  row,
  onPin,
}: {
  entry: BoardEntry;
  now: number;
  density: Density;
  /** How tall the card's row is (comfortable only). */
  row: RowSize;
  onPin: (entry: BoardEntry) => void;
}) {
  const waiting = entry.status === 'waiting';
  const ticket = entry.kind === 'ticket' ? entry : null;
  // A session's card takes its icon's colour; a ticket's, which holds several, none.
  const markOf = useMarks().card;
  const mark = entry.kind === 'session' ? markOf(entry.session) : null;
  const frame = {
    className: FRAME,
    'data-needs': waiting || undefined,
    'data-long': entry.kind === 'session' ? entry.session.long : undefined,
  };
  const look = (height: number) => ({ ...(mark && cardTint(mark)), height: rem(height) });
  const [cover] = entry.covers;
  // On a touch screen the card's buttons are always there, so they stand beside the title and the
  // facts, which keep clear of them: the menu's 44 px, and Answer's before it on a card that asks.
  const beside =
    answerOnCard(entry) === null ? 'pointer-coarse:pr-12' : 'pointer-coarse:pr-[9.25rem]';

  if (density === 'compact') {
    return (
      <div {...frame} style={look(cardHeight('compact', row))}>
        <EntryLink
          entry={entry}
          className={cn(LINK, 'flex h-full items-center gap-3 pr-3 pl-2.5', beside)}
        >
          <div className="grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-sm bg-fill">
            {cover ? (
              <CoverImage src={cover} className="size-full" />
            ) : (
              <StatusDot status={entry.status} />
            )}
          </div>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <Title entry={entry} mark={mark} />
            {waiting ? (
              <p className="truncate font-semibold text-waiting-ink text-xs">
                {needsLine(entry.needs, entry.waitingFor)}
              </p>
            ) : ticket ? (
              <SessionLine sessions={ticket.sessions} />
            ) : (
              <Meta entry={entry} now={now} rows={1} />
            )}
          </div>
        </EntryLink>
        <CardAnswerButton
          entry={entry}
          className="top-1/2 right-[4.5rem] -translate-y-1/2 pointer-coarse:right-13"
        />
        <CardMoreButton
          entry={entry}
          className="top-1/2 right-10 -translate-y-1/2 bg-(--session-card) text-muted-foreground hover:bg-accent pointer-coarse:right-1 pointer-coarse:bg-transparent pointer-coarse:shadow-none"
        />
        <PinButton
          entry={entry}
          onPin={onPin}
          className="top-1/2 right-2 -translate-y-1/2 bg-(--session-card) text-muted-foreground hover:bg-accent"
        />
      </div>
    );
  }

  const size = CARD_SIZE.comfortable;
  const tall = row === 'tall';
  const pictures = tall && cover !== undefined;
  // Words that matter more than the pictures (an ask, a ticket's sessions) keep the frame's
  // left, the newest picture its right.
  const split = pictures && (waiting || ticket !== null);
  let face: React.ReactNode;
  if (waiting) face = <Ask entry={entry} tall={tall} />;
  else if (ticket) face = <div aria-hidden="true" className={cn('min-w-0 flex-1', FACE)} />;
  else if (pictures) face = <Covers keys={entry.covers} className="h-full min-w-0 flex-1" />;
  else {
    const words = cardFace(entry, tall);
    face = words ? <Face face={words} tall={tall} /> : null;
  }

  return (
    <div {...frame} style={look(cardHeight('comfortable', row))}>
      <EntryLink entry={entry} className={cn(LINK, 'flex h-full flex-col')}>
        {/* Nothing to say in the frame: none, and the title and its facts take the card's middle. */}
        {row !== 'bare' && face && (
          <div
            data-card-frame=""
            className="relative flex shrink-0 overflow-hidden"
            style={{ height: rem(tall ? size.media : size.short) }}
          >
            {face}
            {split && cover && <CoverImage src={cover} className="w-2/5 shrink-0" />}
          </div>
        )}
        <div className={cn('grid min-h-0 flex-1 content-center gap-1 px-3.5', beside)}>
          <Title entry={entry} mark={mark} />
          {/* At a desk Answer stands over the facts' right end; on touch the whole block keeps clear. */}
          <div className={cn(answerOnCard(entry) !== null && 'pointer-fine:pr-20')}>
            <Meta entry={entry} now={now} rows={2} />
          </div>
        </div>
      </EntryLink>
      {ticket && !waiting && row !== 'bare' && (
        <Stack sessions={ticket.sessions} now={now} tall={tall} narrow={split} />
      )}
      <CardAnswerButton
        entry={entry}
        className="right-2 bottom-2 pointer-coarse:right-13 pointer-coarse:bottom-4.5"
      />
      {/* Glass over the picture at a desk; on touch a plain button in the title's row. */}
      <CardMoreButton
        entry={entry}
        className={cn(
          'glass-media top-2 right-10',
          'pointer-coarse:top-auto pointer-coarse:right-1 pointer-coarse:bg-transparent! pointer-coarse:text-muted-foreground pointer-coarse:shadow-none pointer-coarse:backdrop-filter-none!',
          answerOnCard(entry) === null ? 'pointer-coarse:bottom-9' : 'pointer-coarse:bottom-4.5',
        )}
      />
      <PinButton entry={entry} onPin={onPin} className="glass-media top-2 right-2" />
    </div>
  );
}
