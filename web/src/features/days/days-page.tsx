import type { Day, DaySession, LinkedPullRequest, Milestone } from '@shared/types';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { CalendarDays } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { boardQuery, daysQuery } from '@/api/queries';
import { EmptyState } from '@/components/empty-state';
import { KindIcon } from '@/components/kind-icon';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PullRequestChips } from '@/components/work-chips';
import { PullRequestHover } from '@/components/work-hover';
import { SessionWorkLine } from '@/components/work-line';
import { OwnMark } from '@/features/board/own-mark';
import { cardTint } from '@/features/terminal/session-card';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMarks } from '@/hooks/use-marks';
import { useNow } from '@/hooks/use-now';
import { type DayEntry, dayEntries, dayLanes, milestoneAnchor } from '@/lib/day-lanes';
import { addDays, dayTitle, isoDay, olderRange, weeksToReach } from '@/lib/days';
import { decisionVerb } from '@/lib/decisions';
import { fileUrl } from '@/lib/files';
import { clockTime, formatDate } from '@/lib/format';
import { groupOf, KIND_LABEL } from '@/lib/kinds';
import { duration } from '@/lib/timeline';
import { cn } from '@/lib/utils';

const ENTRIES_SHOWN = 6;
/** Weeks before today and yesterday the page loads at most. */
const MAX_WEEKS = 8;

const time = (ms: number) => clockTime(ms);

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One mark on a lane, in the same marks as a session's own timeline. */
function Mark({ milestone, x }: { milestone: Milestone; x: number }) {
  const left = `${x * 100}%`;
  const kind = milestone.kind;
  const label = `${time(milestone.at)} · ${milestoneWords(milestone).what}${milestone.text ? `: ${milestone.text}` : ''}`;
  const base = 'absolute top-1/2 -translate-1/2';
  let shape = 'size-2 rounded-full bg-muted-foreground/40';
  if (kind === 'prompt' || kind === 'start')
    shape = 'size-2.5 rounded-full bg-primary ring-2 ring-card';
  else if (kind === 'commit') shape = 'h-3 w-[3px] rounded-full bg-foreground/70';
  else if (kind === 'pr') shape = 'size-3 rotate-45 rounded-[3px] bg-foreground ring-2 ring-card';
  else if (kind === 'decision') shape = 'size-2.5 rounded-full border-2 border-primary bg-card';
  else if (kind === 'item') shape = 'size-2 rounded-[2px] bg-muted-foreground/60';
  else if (kind === 'record') shape = 'size-2 rotate-45 rounded-[1px] bg-muted-foreground/60';
  else if (milestone.status === 'failed') shape = 'size-1.5 rounded-full bg-destructive';
  else if (milestone.status === 'passed') shape = 'size-1.5 rounded-full bg-busy';
  else shape = 'size-1.5 rounded-full bg-muted-foreground/40';
  return <span title={label} className={cn(base, shape)} style={{ left }} />;
}

/** Every session of the day on one clock: what ran in parallel, and in what order. */
function Lanes({ day }: { day: Day }) {
  const layout = dayLanes(day);
  if (layout.lanes.length === 0) return null;
  return (
    <figure
      aria-label={`The day's sessions on one clock, from ${time(layout.start)} to ${time(layout.end)}`}
      className="card mt-1 hidden px-4 pt-3 pb-2 md:block"
    >
      <div className="grid grid-cols-[minmax(9rem,14rem)_minmax(0,1fr)] gap-x-4">
        <div />
        <div className="relative h-5 text-muted-foreground text-xs tabular-nums" aria-hidden="true">
          {layout.ticks
            .filter((t) => t.label)
            .map((t) => (
              <span
                key={t.at}
                className={cn(
                  'absolute top-0 whitespace-nowrap',
                  t.x === 0 ? '' : t.x === 1 ? '-translate-x-full' : '-translate-x-1/2',
                )}
                style={{ left: `${t.x * 100}%` }}
              >
                {time(t.at)}
              </span>
            ))}
        </div>
        {layout.lanes.map((lane) => (
          <div key={lane.session.sessionId} className="contents">
            <Link
              to="/s/$id"
              params={{ id: lane.session.sessionId }}
              className="flex h-8 min-w-0 items-center gap-2 text-foreground text-sm no-underline hover:underline"
            >
              <StatusDot status={lane.session.status} className="size-2" />
              <span className="truncate">{sessionLabel(lane.session)}</span>
            </Link>
            <div className="relative h-8" aria-hidden="true">
              {layout.ticks.map((t) => (
                <span
                  key={t.at}
                  className="absolute inset-y-0 w-px bg-border/70"
                  style={{ left: `${t.x * 100}%` }}
                />
              ))}
              <span
                className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-fill"
                style={{
                  left: `${lane.from * 100}%`,
                  width: `max(0.375rem, ${(lane.to - lane.from) * 100}%)`,
                }}
              />
              {lane.marks.map((mark, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: marks never reorder; several share a moment
                <Mark key={i} milestone={mark.milestone} x={mark.x} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
        <Key className="size-2 rounded-full bg-primary" label="your prompts" />
        <Key className="size-2 rounded-full border-2 border-primary" label="your decisions" />
        <Key className="h-2.5 w-[3px] rounded-full bg-foreground/70" label="commits" />
        <Key className="size-2 rotate-45 rounded-[2px] bg-foreground" label="pull requests" />
        <Key className="size-1.5 rounded-full bg-busy" label="checks passed" />
        <Key className="size-1.5 rounded-full bg-destructive" label="failed" />
        <Key className="size-2 rounded-[2px] bg-muted-foreground/60" label="published" />
      </figcaption>
    </figure>
  );
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn('inline-block', className)} />
      {label}
    </span>
  );
}

/** The one rule's title (src/shared/session-title.ts), then what it was asked first. */
const sessionLabel = (s: DaySession) =>
  s.givenTitle?.trim() || s.name?.trim() || s.firstPrompt?.trim() || s.sessionId.slice(0, 8);

function milestoneWords(m: Milestone): { what: string; tone?: string } {
  switch (m.kind) {
    case 'start':
      return { what: 'Started', tone: 'text-link' };
    case 'prompt':
      return { what: 'You asked', tone: 'text-link' };
    case 'commit':
      return { what: 'Commit' };
    case 'pr':
      return { what: 'Pull request' };
    case 'decision':
      return {
        what: m.decision ? decisionVerb(m.decision) : 'Decided',
        tone: 'text-link',
      };
    case 'record':
      return { what: m.recordKind ? `Recorded ${m.recordKind}` : 'Recorded' };
    case 'item':
      return {
        what: m.itemKind ? `Published a ${KIND_LABEL[m.itemKind].toLowerCase()}` : 'Published',
      };
    default:
      return { what: (m.kind[0] ?? '').toUpperCase() + m.kind.slice(1) };
  }
}

/** Published items in a row: each one's picture (from the day itself), else its kind's icon. */
function ItemStrip({ sessionId, items }: { sessionId: string; items: Milestone[] }) {
  return (
    <ul className="flex flex-wrap gap-2 pt-1">
      {items.slice(0, 8).map((m) => {
        const thumb = m.thumb ?? null;
        return (
          <li key={`${m.ref}-${m.at}`}>
            <Link
              to="/s/$id"
              params={{ id: sessionId }}
              hash={m.ref ? `item-${m.ref}` : undefined}
              title={m.text ?? undefined}
              aria-label={`${KIND_LABEL[m.itemKind ?? 'file']}: ${m.text?.trim() || 'untitled'}`}
              className="press grid h-14 w-22 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground no-underline ring-1 ring-card-edge outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {thumb ? (
                <img
                  src={fileUrl(thumb.key)}
                  alt=""
                  width={thumb.width ?? undefined}
                  height={thumb.height ?? undefined}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover object-top"
                />
              ) : (
                <KindIcon group={groupOf(m.itemKind ?? 'file')} className="size-4" />
              )}
            </Link>
          </li>
        );
      })}
      {items.length > 8 && (
        <li className="grid h-14 place-items-center px-2 text-muted-foreground text-xs">
          and {items.length - 8} more
        </li>
      )}
    </ul>
  );
}

function EntryLine({
  entry,
  sessionId,
  pullRequests,
}: {
  entry: DayEntry;
  sessionId: string;
  /** The session's pull requests, to say where the one a milestone names stands. */
  pullRequests: readonly LinkedPullRequest[];
}) {
  const when = (
    <span className="w-[4.5rem] shrink-0 whitespace-nowrap text-muted-foreground text-xs tabular-nums">
      {time(entry.at)}
    </span>
  );
  if (entry.type === 'checks') {
    const last = entry.milestones[entry.milestones.length - 1];
    return (
      <li className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-baseline gap-x-3 py-1 text-sm sm:grid-cols-[4.5rem_8rem_minmax(0,1fr)]">
        {when}
        <span
          className={cn('text-xs', entry.failed > 0 ? 'text-destructive' : 'text-muted-foreground')}
        >
          {count(entry.count, 'check', 'checks')}
          {entry.failed > 0 ? `, ${entry.failed} failed` : entry.passed > 0 ? ', passed' : ''}
        </span>
        <Link
          to="/s/$id"
          params={{ id: sessionId }}
          hash="activity"
          className="col-start-2 min-w-0 truncate font-mono text-muted-foreground text-xs no-underline hover:underline phone:py-3 sm:col-start-auto"
        >
          {last?.text}
        </Link>
      </li>
    );
  }
  if (entry.type === 'items') {
    return (
      <li className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-3 py-1 text-sm">
        {when}
        <div className="min-w-0 flex-1">
          <span className="text-muted-foreground text-xs">
            Published {count(entry.items.length, 'item', 'items')}
          </span>
          <ItemStrip sessionId={sessionId} items={entry.items} />
        </div>
      </li>
    );
  }
  const m = entry.milestone;
  const words = milestoneWords(m);
  const anchor = milestoneAnchor(m);
  const text = m.text ?? (m.kind === 'commit' ? m.ref : null) ?? '';
  return (
    <li className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-baseline gap-x-3 py-1 text-sm sm:grid-cols-[4.5rem_8rem_minmax(0,1fr)]">
      {when}
      <span className={cn('text-xs', words.tone ?? 'text-muted-foreground')}>
        {words.what}
        {m.recordState ? `, ${m.recordState}` : ''}
      </span>
      {m.kind === 'pr' && m.ref ? (
        <PullRequestMilestone url={m.ref} text={text} pullRequests={pullRequests} />
      ) : (
        <Link
          to="/s/$id"
          params={{ id: m.sessionId }}
          hash={anchor ?? undefined}
          className="col-start-2 min-w-0 truncate text-foreground no-underline hover:underline phone:py-3 sm:col-start-auto"
        >
          {/* An interrupt has no words of its own: the link still says where it goes. */}
          {text || <span className="text-muted-foreground">Open in the session</span>}
        </Link>
      )}
    </li>
  );
}

/** A pull request the session opened or named that day, and where it stands now. */
function PullRequestMilestone({
  url,
  text,
  pullRequests,
}: {
  url: string;
  text: string;
  pullRequests: readonly LinkedPullRequest[];
}) {
  const pr = pullRequests.find((p) => p.url === url);
  const link = (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="min-w-0 truncate text-foreground no-underline hover:underline phone:py-3"
    >
      {text || pr?.title || url}
    </a>
  );
  return (
    <span className="col-start-2 flex min-w-0 items-center gap-2 sm:col-start-auto">
      {pr ? <PullRequestHover pr={pr}>{link}</PullRequestHover> : link}
      {pr && <PullRequestChips pr={pr} className="flex-nowrap" />}
    </span>
  );
}

const NO_PULL_REQUESTS: readonly LinkedPullRequest[] = [];

/** One session's day: its figures, then what it did in order (checks folded, items as pictures). */
function SessionDay({ session, milestones }: { session: DaySession; milestones: Milestone[] }) {
  const [all, setAll] = useState(false);
  // The board's card says where the session's ticket and pull requests stand.
  const card = useQuery(boardQuery).data?.sessions.find((s) => s.id === session.sessionId);
  const markOf = useMarks().card;
  const mark = card && markOf(card);
  const entries = dayEntries(milestones);
  const shown = all ? entries : entries.slice(0, ENTRIES_SHOWN);
  const figures = [
    session.workMs > 0 ? `${duration(session.workMs)} working time` : null,
    (session.agentMs ?? 0) > session.workMs
      ? `${duration(session.agentMs ?? 0)} including subagents`
      : null,
    session.prompts > 0 ? count(session.prompts, 'prompt', 'prompts') : null,
    session.commits > 0 ? count(session.commits, 'commit', 'commits') : null,
    session.items > 0 ? count(session.items, 'item', 'items') : null,
  ].filter((f) => f !== null);
  return (
    <li className="entry-card min-w-0 card-pad-compact" style={mark && cardTint(mark)}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <Link
          to="/s/$id"
          params={{ id: session.sessionId }}
          className="flex min-w-0 max-w-full items-center gap-2 font-[500] text-foreground no-underline hover:underline phone:min-h-11"
        >
          {mark && <OwnMark mark={mark} className="size-[1.125rem]" />}
          <span className="truncate text-base">{sessionLabel(session)}</span>
          <StatusDot status={session.status} className="size-2" />
        </Link>
        {session.project && (
          <span className="text-muted-foreground text-xs">{session.project}</span>
        )}
        <span className="ml-auto text-muted-foreground text-xs tabular-nums">
          {session.firstAt && session.lastAt
            ? `${time(session.firstAt)} – ${time(session.lastAt)}`
            : ''}
          {figures.length > 0 && ` · ${figures.join(', ')}`}
        </span>
      </div>
      <SessionWorkLine card={card} className="mt-1" />
      {entries.length > 0 && (
        <ol className="mt-1.5 grid">
          {shown.map((entry) => (
            <EntryLine
              key={`${entry.type}-${entry.at}`}
              entry={entry}
              sessionId={session.sessionId}
              pullRequests={card?.pullRequests ?? NO_PULL_REQUESTS}
            />
          ))}
        </ol>
      )}
      {entries.length > ENTRIES_SHOWN && (
        <Button variant="ghost" size="sm" className="-ml-2 mt-1" onClick={() => setAll((a) => !a)}>
          {all ? 'Show less' : `Show all ${entries.length}`}
        </Button>
      )}
    </li>
  );
}

function DaySection({ day, today }: { day: Day; today: string }) {
  const title = dayTitle(day.day, today);
  const long = formatDate(new Date(`${day.day}T12:00:00`).getTime(), {
    weekday: true,
    long: true,
    year: 'never',
  });
  const bySession = new Map<string, Milestone[]>();
  for (const m of day.milestones) {
    const list = bySession.get(m.sessionId);
    if (list) list.push(m);
    else bySession.set(m.sessionId, [m]);
  }
  const commits = day.sessions.reduce((sum, s) => sum + s.commits, 0);
  const sessions = [...day.sessions].sort(
    (a, b) => (a.firstAt ?? Number.MAX_SAFE_INTEGER) - (b.firstAt ?? Number.MAX_SAFE_INTEGER),
  );
  return (
    <section aria-labelledby={`day-${day.day}`} className="mt-6">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2
          id={`day-${day.day}`}
          tabIndex={-1}
          className={cn(GROUP_HEADING, 'scroll-mt-20 pr-0 outline-none')}
        >
          {title}
        </h2>
        {title !== long && <span className="text-muted-foreground text-xs">{long}</span>}
        {day.sessions.length > 0 && (
          <span className="fact ml-auto pr-3 phone:ml-0 phone:pl-3">
            {count(day.sessions.length, 'session', 'sessions')}
            {day.workMs > 0 && ` · ${duration(day.workMs)} working time`}
            {(day.agentMs ?? 0) > day.workMs &&
              ` (${duration(day.agentMs ?? 0)} including subagents)`}
            {day.activeMs > 0 && ` · ${duration(day.activeMs)} active`}
            {commits > 0 && ` · ${count(commits, 'commit', 'commits')}`}
          </span>
        )}
      </header>
      {day.sessions.length === 0 ? (
        <p className="card mt-1 px-3 py-2.5 text-muted-foreground">No session worked this day.</p>
      ) : (
        <>
          <Lanes day={day} />
          {day.omitted > 0 && (
            <p className={cn(GROUP_NOTE, 'mt-2')}>
              A busy day: {day.omitted} smaller moments are left out; each session's page has them
              all.
            </p>
          )}
          <ol className="mt-2 grid gap-2">
            {sessions.map((s) => (
              <SessionDay
                key={s.sessionId}
                session={s}
                milestones={bySession.get(s.sessionId) ?? []}
              />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/**
 * What every session did, day by day, newest first: each day's sessions on one
 * clock (desktop), then each session's prompts, commits, pull requests, checks,
 * published evidence and decisions in order, each leading to its row. Today and
 * yesterday load first; older weeks load on request.
 */
export function DaysPage() {
  useDocumentTitle('Day by day');
  const now = useNow();
  const today = isoDay(now);
  // A link to a day (from the usage page) loads the weeks back to it and scrolls there.
  const wanted = useSearch({ from: '/days' }).day ?? null;
  const [weeks, setWeeks] = useState(() =>
    wanted ? Math.min(MAX_WEEKS, weeksToReach(wanted, today)) : 0,
  );
  const ranges = [{ from: addDays(today, -1), to: today }];
  for (let i = 0; i < weeks; i++) {
    const oldest = ranges[ranges.length - 1]?.from ?? today;
    ranges.push(olderRange(oldest));
  }
  const results = useQueries({ queries: ranges.map((r) => daysQuery(r.from, r.to)) });
  const days = results.flatMap((r) => (r.data ? [...r.data.days].reverse() : []));
  const first = results[0];
  const loadingMore = results.slice(1).some((r) => r.isPending);
  const reached = useRef(false);
  useEffect(() => {
    if (reached.current || !wanted || loadingMore) return;
    const heading = document.getElementById(`day-${wanted}`);
    if (!heading) return;
    reached.current = true;
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
  });

  return (
    <PageFrame crumb="Day by day" underBoard={false} ground="grouped">
      <PageTitle>Day by day</PageTitle>
      <p className={GROUP_NOTE}>What every session did, in order, across projects.</p>
      {!first?.data ? (
        first?.error ? (
          <EmptyState icon={CalendarDays} title="The days could not be loaded">
            <p>The server said: {first.error.message}</p>
          </EmptyState>
        ) : (
          <div role="status" aria-label="Loading the days" className="mt-6 grid gap-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-40 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
        )
      ) : (
        <>
          {days.map((day) => (
            <DaySection key={day.day} day={day} today={today} />
          ))}
          <div className="mt-8 flex items-center gap-3">
            {/* Busy rather than disabled while it loads, so the focus stays on it. */}
            <Button
              variant="outline"
              size="sm"
              aria-disabled={loadingMore || weeks >= MAX_WEEKS}
              aria-busy={loadingMore}
              onClick={() => {
                if (!loadingMore && weeks < MAX_WEEKS) setWeeks((w) => w + 1);
              }}
              className="aria-disabled:opacity-50"
            >
              {loadingMore ? 'Loading the week before' : 'Show the week before'}
            </Button>
            {weeks >= MAX_WEEKS && (
              <span className="text-muted-foreground text-sm">Older days: open a session.</span>
            )}
          </div>
        </>
      )}
    </PageFrame>
  );
}
