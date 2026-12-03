import type { Density, SessionCard } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Pin, UserCheck } from 'lucide-react';
import { KindCounts } from '@/components/kind-counts';
import { SessionTitle } from '@/components/session-title';
import { StatusDot } from '@/components/status-dot';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PullRequestMark, WorkItemStateChip } from '@/components/work-mark';
import { CARD_SIZE } from '@/lib/app';
import type { BoardEntry } from '@/lib/board';
import { ago } from '@/lib/format';
import { displayTitle, lastActive } from '@/lib/names';
import { needsLine } from '@/lib/needs';
import { cn } from '@/lib/utils';
import { CoverImage, Covers } from './covers';
import { EntryLink } from './entry-link';
import { entryTitle, sessionsLabel } from './entry-title';

/** Sessions of a ticket listed on its card before "and N more". */
export const STACKED = 3;
/** The height of one stacked session line, for the grid's estimate. */
export const STACK_LINE = 28;

/** How tall a card is: one size per density, a ticket's card taller by its stacked sessions. */
export function cardHeight(entry: BoardEntry, density: Density): number {
  const base = CARD_SIZE[density].height;
  if (entry.kind !== 'ticket') return base;
  const lines =
    Math.min(entry.sessions.length, STACKED) + (entry.sessions.length > STACKED ? 1 : 0);
  return base + 8 + lines * STACK_LINE;
}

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

/**
 * The words for a card without pictures: its summary, else what it was first asked when that
 * says more than "Start". Null when there is nothing worth reading.
 */
function faceText(entry: BoardEntry): string | null {
  const s = entry.kind === 'ticket' ? entry.sessions[0] : entry.session;
  if (!s) return null;
  const prompt = s.activity?.firstPrompt?.trim() ?? '';
  return s.summary ?? (prompt.length >= 24 ? prompt : null);
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A card with no pictures still shows what the session is: its words and what it did. */
function Face({ entry }: { entry: BoardEntry }) {
  const s = entry.kind === 'ticket' ? entry.sessions[0] : entry.session;
  const text = faceText(entry);
  const activity = s?.activity ?? null;
  const done = activity
    ? [
        activity.prompts > 0 && count(activity.prompts, 'prompt', 'prompts'),
        activity.commits > 0 && count(activity.commits, 'commit', 'commits'),
        activity.files > 0 && count(activity.files, 'file', 'files'),
      ].filter((part): part is string => typeof part === 'string')
    : [];
  return (
    <div className="flex h-full flex-col justify-between bg-muted/70 px-3.5 pt-3 pb-2.5 dark:bg-white/[0.04]">
      <p className="line-clamp-3 break-words text-[13px] text-muted-foreground leading-[1.15rem]">
        {text ??
          (activity ? 'No summary yet.' : 'Nothing published, and the transcript is not read yet.')}
      </p>
      {done.length > 0 && (
        <p className="flex items-center gap-3 text-[11px] text-muted-foreground">
          {done.map((part) => (
            <span key={part}>{part}</span>
          ))}
        </p>
      )}
    </div>
  );
}

function PinButton({
  entry,
  onPin,
  className,
}: {
  entry: BoardEntry;
  onPin: (entry: BoardEntry) => void;
  className?: string;
}) {
  const label = entry.pinned ? 'Unpin' : 'Pin to the top';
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
            'press absolute z-10 grid size-7 place-items-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            entry.pinned
              ? 'opacity-100'
              : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100',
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

function Unread({ entry, className }: { entry: BoardEntry; className?: string }) {
  if (!entry.unread) return null;
  return (
    <span className={cn('inline-flex items-center gap-1 font-medium text-[11px]', className)}>
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
      {entry.newItems > 0 ? (
        `${entry.newItems} new`
      ) : (
        <span className="sr-only">Something new</span>
      )}
    </span>
  );
}

/** Claude's own task list as a short bar and "3/7". */
function Progress({ entry }: { entry: BoardEntry }) {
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
          className="block h-full rounded-full bg-primary"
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

/**
 * Project, last activity, the plan, the pull request and the ticket where they
 * stand, the questions waiting and the owner's decisions: one line.
 */
function Meta({ entry, now }: { entry: BoardEntry; now: number }) {
  const pr = mainPullRequest(entry);
  const item = mainWorkItem(entry);
  const decided = decisionsOf(entry);
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 text-muted-foreground text-xs">
      <p className="flex min-w-0 items-center gap-x-2.5 overflow-hidden whitespace-nowrap">
        {entry.project && <span className="min-w-12 truncate">{entry.project}</span>}
        <span className="shrink-0">{ago(entry.lastActive, now)}</span>
        <Progress entry={entry} />
        {pr && <PullRequestMark pr={pr} />}
        {item && <WorkItemStateChip item={item} className="[&>span]:h-[18px] [&>span]:px-1.5" />}
        {entry.openQuestions > 0 && (
          <span className="shrink-0 font-medium text-waiting-ink">
            {entry.openQuestions} {entry.openQuestions === 1 ? 'question' : 'questions'}
          </span>
        )}
        {decided.count > 0 && (
          <span
            className="inline-flex shrink-0 items-center gap-0.5"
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
        {entry.archived && <span className="shrink-0">Hidden</span>}
      </p>
      <KindCounts
        counts={entry.counts}
        limit={2}
        className="shrink-0 flex-nowrap gap-x-2 text-xs"
      />
    </div>
  );
}

/** A ticket's sessions, stacked inside its card. */
function Stack({ sessions, now }: { sessions: readonly SessionCard[]; now: number }) {
  const shown = sessions.slice(0, STACKED);
  const more = sessions.length - shown.length;
  return (
    <ul className="grid border-t px-1.5 py-1">
      {shown.map((s) => (
        <li key={s.id}>
          <Link
            to="/s/$id"
            params={{ id: s.id }}
            className="press flex h-7 items-center gap-2 rounded-full px-2 text-foreground text-xs no-underline outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <StatusDot status={s.status} className="size-2" />
            <span className="min-w-0 flex-1 truncate">{displayTitle(s).name}</span>
            {s.unread && (
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
            )}
            <span className="shrink-0 text-muted-foreground">{ago(lastActive(s), now)}</span>
          </Link>
        </li>
      ))}
      {more > 0 && (
        <li className="flex h-7 items-center px-2 text-muted-foreground text-xs">
          and {more} more
        </li>
      )}
    </ul>
  );
}

/**
 * One session, or one ticket's sessions, on the board. Every card of a density
 * is the same size: a comfortable card has a picture frame of fixed height
 * (its words when it has no picture) over a one-line title and a line of facts;
 * a compact card is one row. A ticket's card lists its sessions under that.
 */
export function EntryCard({
  entry,
  now,
  density,
  onPin,
}: {
  entry: BoardEntry;
  now: number;
  density: Density;
  onPin: (entry: BoardEntry) => void;
}) {
  const waiting = entry.status === 'waiting';
  const frame = cn(
    'group relative overflow-hidden rounded-2xl bg-card text-card-foreground border border-black/[0.06] transition-shadow hover:shadow-lift dark:border-white/[0.08]',
    waiting && 'border-waiting dark:border-waiting/80',
  );
  const link =
    'block text-card-foreground no-underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset rounded-2xl';
  const title = (
    <h3 className="truncate font-semibold text-sm leading-5">
      <SessionTitle title={entryTitle(entry)} ticketClassName="font-bold" />
      {entry.kind === 'ticket' && (
        <span className="ml-1.5 font-normal text-muted-foreground text-xs">
          {sessionsLabel(entry.sessions.length)}
        </span>
      )}
    </h3>
  );

  if (density === 'compact') {
    const [cover] = entry.covers;
    return (
      <div className={frame}>
        <EntryLink
          entry={entry}
          className={cn(link, 'flex h-[60px] items-center gap-3 pr-3 pl-2.5')}
        >
          <div className="grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted">
            {cover ? (
              <CoverImage src={cover} className="size-full" />
            ) : (
              <StatusDot status={entry.status} />
            )}
          </div>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              {entry.unread && (
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
              )}
              {title}
            </div>
            {waiting ? (
              <p className="truncate font-medium text-waiting-ink text-xs">
                {needsLine(entry.needs, entry.waitingFor)}
              </p>
            ) : (
              <Meta entry={entry} now={now} />
            )}
          </div>
        </EntryLink>
        {entry.kind === 'ticket' && <Stack sessions={entry.sessions} now={now} />}
        <PinButton
          entry={entry}
          onPin={onPin}
          className="top-4 right-2 bg-card text-muted-foreground shadow-sm hover:bg-accent"
        />
      </div>
    );
  }

  return (
    <div className={frame}>
      <EntryLink entry={entry} className={link}>
        <div className="relative overflow-hidden" style={{ height: CARD_SIZE.comfortable.cover }}>
          {entry.covers.length > 0 ? (
            <Covers keys={entry.covers} className="h-full" />
          ) : (
            <Face entry={entry} />
          )}
          {entry.unread && (
            <Unread
              entry={entry}
              className="glass-media absolute top-2 left-2 rounded-full px-2 py-0.5"
            />
          )}
          {waiting && (
            <p className="absolute inset-x-2 bottom-2 truncate rounded-full bg-waiting-wash px-2.5 py-0.5 font-medium text-waiting-ink text-xs shadow-sm">
              {needsLine(entry.needs, entry.waitingFor)}
            </p>
          )}
        </div>
        <div className="grid h-[68px] content-center gap-1 px-3.5">
          {title}
          <Meta entry={entry} now={now} />
        </div>
      </EntryLink>
      {entry.kind === 'ticket' && <Stack sessions={entry.sessions} now={now} />}
      <PinButton entry={entry} onPin={onPin} className="glass-media top-2 right-2" />
    </div>
  );
}
