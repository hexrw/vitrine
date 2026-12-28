import type {
  ActivityResponse,
  Item,
  LinkedPullRequest,
  LinkedWorkItem,
  RewoundSession,
  Session,
  SessionCard,
  SessionWork,
  ThreadSession,
  WorkRecord,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Coins, GitBranch, GitPullRequest, ShieldCheck } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { sessionSpendQuery } from '@/api/page-queries';
import { settingsQuery } from '@/api/queries';
import { CacheMark } from '@/components/cache-mark';
import { HeavyMark } from '@/components/heavy-mark';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PullRequestChips, prNumber, RecordTitle } from '@/components/work-chips';
import { PullRequestHover } from '@/components/work-hover';
import { WorkItemBadge } from '@/components/work-line';
import { StatusChips } from '@/components/work-mark';
import { SessionWaitingAnswers } from '@/features/answers/waiting-answers';
import { ChangeIconButton } from '@/features/icons/change-icon-button';
import { useNow } from '@/hooks/use-now';
import { archivedLine } from '@/lib/archived';
import { STATUS_LABEL } from '@/lib/board';
import { ago, stamp } from '@/lib/format';
import { NEEDS_YOU, SUMMARY, SUMMARY_FROM } from '@/lib/glossary';
import { CHECK_LABEL, DID_NOT_PASS, NOTHING_CHECKED, VERIFIED } from '@/lib/glossary-checks';
import { ANSWER } from '@/lib/glossary-story';
import { displayTitle, lastActive } from '@/lib/names';
import {
  heroProof,
  type OverviewSummary,
  overviewGoal,
  overviewSummary,
  summaryParts,
} from '@/lib/overview';
import { criteriaMet } from '@/lib/rows';
import { duration, sessionStart } from '@/lib/timeline';
import { money } from '@/lib/usage-history';
import { cn } from '@/lib/utils';
import { stateLine, verifiedView } from '@/lib/verified';
import { worstChip } from '@/lib/work-status';
import { Tile } from './evidence-strip';
import { NeedsBadge, NeedsDetail } from './needs-panel';
import { useHideSession } from './session-actions';
import { SessionHeading } from './session-heading';
import { type SessionTodo, SessionTodoRows } from './session-todo';
import { ThreadLine } from './thread-line';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Opens a row of the page and takes the reader there (the rows answer the hash). */
const openRow = (key: string) => () => {
  if (window.location.hash === `#${key}`) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else window.location.hash = key;
};

const ROW_LINK =
  'rounded-sm text-link outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50';

/** The one summary, six lines (four on a phone) until asked for the rest, and where it came from. */
function Summary({ summary }: { summary: OverviewSummary }) {
  const [all, setAll] = useState(false);
  const [cut, setCut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Whether those lines hide anything, measured as the width changes.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || all) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [all]);
  const from = SUMMARY_FROM[summary.source];
  const report = summary.source === 'report';
  return (
    <div className="min-w-0">
      <h2 className="mb-1 flex flex-wrap items-baseline gap-x-2 text-muted-foreground text-xs">
        <span>
          {SUMMARY}
          {from && <span> ({from})</span>}
        </span>
        {report ? (
          <button type="button" data-touch="" onClick={openRow('report')} className={ROW_LINK}>
            Read the report
          </button>
        ) : (
          (cut || all) && (
            <button
              type="button"
              data-touch=""
              aria-expanded={all}
              onClick={() => setAll((a) => !a)}
              className={ROW_LINK}
            >
              {all ? 'Show less' : 'Read all'}
            </button>
          )
        )}
      </h2>
      <div
        ref={ref}
        data-answer-summary=""
        className={cn(
          'max-w-[80ch] whitespace-pre-line break-words text-[0.9375rem] leading-6 [&>*+*]:mt-1',
          // Six lines at a desk: its last point says that it works. A phone's first screen has room
          // for four.
          !all && 'line-clamp-6 phone:line-clamp-4',
        )}
      >
        {summaryParts(summary.text).map((part) =>
          part.kind === 'list' ? (
            <ul key={part.lines[0]?.at} className="list-disc pl-5">
              {part.lines.map((line) => (
                <li key={line.at}>{line.text}</li>
              ))}
            </ul>
          ) : (
            <p key={part.lines[0]?.at}>{part.lines.map((line) => line.text).join('\n')}</p>
          ),
        )}
      </div>
    </div>
  );
}

/** What the session is for, in one line over its summary; its goal and criteria are a press away. */
function Goal({ text }: { text: string }) {
  return (
    <p
      data-answer-goal=""
      className="mb-2 flex min-w-0 max-w-[80ch] items-baseline gap-x-1.5 text-sm"
    >
      <span className="shrink-0 text-muted-foreground">{ANSWER.goal}:</span>
      <button
        type="button"
        data-touch=""
        title={text}
        onClick={openRow('goal')}
        className={cn(ROW_LINK, 'min-w-0 font-medium')}
      >
        <span className="block truncate">{text}</span>
      </button>
    </p>
  );
}

/** The session's own tickets and pull requests in one line; the rest are counted, in their row. */
function WorkChips({
  items,
  prs,
}: {
  items: readonly LinkedWorkItem[];
  prs: readonly LinkedPullRequest[];
}) {
  const ownItems = items.filter((w) => w.link.main);
  const ownPr = prs.find((p) => p.link.main) ?? prs.find((p) => p.link.created);
  const shown = [...ownItems.slice(0, 2)];
  const moreItems = items.length - shown.length;
  const morePrs = prs.length - (ownPr ? 1 : 0);
  if (items.length + prs.length === 0) return null;
  const rest = [
    moreItems > 0
      ? count(
          moreItems,
          ownItems.length > 0 ? 'more ticket' : 'ticket',
          ownItems.length > 0 ? 'more tickets' : 'tickets',
        )
      : null,
    morePrs > 0
      ? count(
          morePrs,
          ownPr ? 'more pull request' : 'pull request',
          ownPr ? 'more pull requests' : 'pull requests',
        )
      : null,
  ].filter((p) => p !== null);
  return (
    <>
      {shown.map((w) => (
        <WorkItemBadge key={w.id} item={w} />
      ))}
      {ownPr && (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
          <GitPullRequest aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <PullRequestHover pr={ownPr}>
            <a
              href={ownPr.url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 max-w-[28rem] truncate text-foreground no-underline hover:underline"
            >
              <span className="font-medium tabular-nums">{prNumber(ownPr)}</span>{' '}
              <RecordTitle title={ownPr.title} className="text-muted-foreground" />
            </a>
          </PullRequestHover>
          <PullRequestChips pr={ownPr} className="flex-nowrap phone:hidden" />
          {/* A phone's line has room for the title and one: the worst. Its row has all of them. */}
          <StatusChips chips={worstChip(ownPr)} className="hidden shrink-0 phone:inline-flex" />
        </span>
      )}
      {rest.length > 0 && (
        <button
          type="button"
          data-touch=""
          onClick={openRow('links')}
          className={cn(ROW_LINK, 'text-sm')}
        >
          {rest.join(', ')}
        </button>
      )}
    </>
  );
}

/**
 * The answer block's one line: the verdict (the Verified block's own line), the tickets and the
 * pull request with its state, and what the session cost so far.
 */
function AnswerLine({
  session,
  work,
  activity,
}: {
  session: Session;
  work: SessionWork | undefined;
  activity: ActivityResponse | undefined;
}) {
  const view = verifiedView(work?.records ?? [], activity?.checks ?? []);
  const verdict = view
    ? stateLine(view, { label: CHECK_LABEL, didNotPass: DID_NOT_PASS, none: NOTHING_CHECKED })
    : NOTHING_CHECKED;
  const criteria = criteriaMet(work?.records ?? []);
  const spend = useQuery({ ...sessionSpendQuery(session.id), retry: false }).data;
  const showCost =
    useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true;
  const workMs = spend?.total.workMs ?? activity?.facts?.workMs ?? 0;
  const cost =
    spend || workMs > 0
      ? ANSWER.cost(spend && showCost ? money(spend.total.cost) : null, duration(workMs))
      : null;
  return (
    <div
      data-answer-line=""
      className="mt-3 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 text-sm"
    >
      <span
        data-answer-verdict=""
        className={cn(
          'inline-flex items-center gap-1.5',
          view && view.open > 0 ? 'text-waiting-ink' : 'text-foreground',
        )}
      >
        <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="text-muted-foreground">{VERIFIED}:</span> {verdict}
      </span>
      {criteria && (
        <button
          type="button"
          data-answer-criteria=""
          data-touch=""
          onClick={openRow('goal')}
          className={ROW_LINK}
        >
          {criteria}
        </button>
      )}
      <WorkChips items={work?.workItems ?? []} prs={work?.pullRequests ?? []} />
      {cost && (
        <span
          data-answer-cost=""
          title={ANSWER.costTitle}
          className="inline-flex items-center gap-1.5 tabular-nums"
        >
          <Coins aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          {cost}
        </span>
      )}
    </div>
  );
}

/** Beside the summary: the newest video, else the newest picture, opened as on its row. */
function HeroProof({ item }: { item: Item }) {
  return (
    <div data-hero-proof="" className="min-w-0">
      <Tile item={item} />
    </div>
  );
}

/**
 * The top of a session's Overview, the same blocks in the same order for every session: its name
 * and ticket with the three views, its state, then the answer block: its goal, one summary, one
 * line with the verdict, how many criteria are met, the tickets and pull request and the cost, and
 * what waits on the owner (what a waiting session asks, its open questions and action items);
 * beside it the newest video, else the newest picture. The story and the index follow
 * (session-rows.tsx).
 */
export function Overview({
  session,
  card,
  work,
  activity,
  items = [],
  renaming,
  onRenaming,
  views = null,
  todo = null,
  branchOf = null,
  branches = [],
  rewoundFrom = [],
  rewoundTo = null,
}: {
  session: Session;
  /** Its thread: what it was branched from, and its branches (SessionResponse). */
  branchOf?: ThreadSession | null;
  branches?: readonly ThreadSession[];
  /** What a rewind left of it, and the session that went on in its place. */
  rewoundFrom?: readonly RewoundSession[];
  rewoundTo?: RewoundSession | null;
  /**
   * What it asks of the owner as To do has it (useSessionTodo): its rows answered and acted on
   * here. Null shows the request alone.
   */
  todo?: SessionTodo | null;
  /** Its items: the newest video or picture shows beside the summary. */
  items?: readonly Item[];
  /** The session's board card: what it waits on. */
  card: SessionCard | undefined;
  work: SessionWork | undefined;
  activity: ActivityResponse | undefined;
  /** Its title is being renamed in place (SessionHeading). */
  renaming: boolean;
  onRenaming: (on: boolean) => void;
  /** The session's three views (Overview, Chat, Terminal), beside its title. */
  views?: ReactNode;
}) {
  const now = useNow();
  const waiting = session.status === 'waiting';
  const started = sessionStart(session.startedAt, activity);
  const branch =
    session.branch && session.branch !== 'HEAD'
      ? session.branch
      : (activity?.branches.at(-1)?.name ?? null);
  // Counted from To do's list once it is here (the rows shown), from the records before.
  const open: readonly WorkRecord[] = todo?.loaded
    ? todo.items.map((i) => i.record)
    : (work?.records ?? []).filter((r) => r.state === 'open');
  const questions = open.filter((r) => r.kind === 'question').length;
  const actions = open.filter((r) => r.kind === 'action').length;
  const reminders = todo?.reminders.length ?? 0;
  const summary = overviewSummary(session.summary, activity?.facts ?? null);
  const goal = overviewGoal(work?.records ?? []);
  const hero = heroProof(items);
  const archiveAfterDays = useQuery(settingsQuery).data?.settings.sessionArchiveAfterDays ?? 30;
  // Archived: a quiet line with Bring back. Opening the page leaves it archived.
  const archived = archivedLine(session, archiveAfterDays, now);
  const hide = useHideSession(session);

  return (
    <section aria-labelledby="overview-title" className="card card-pad">
      <div className="flex items-center gap-3">
        <ChangeIconButton
          target={{
            kind: 'session',
            id: session.id,
            label: displayTitle(session).name,
            seed: session.id,
            icon: session.icon,
          }}
        />
        <div className="min-w-0 flex-1">
          <SessionHeading
            session={session}
            renaming={renaming}
            onRenaming={onRenaming}
            labelId="overview-title"
          />
        </div>
        {views}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-sm">
        {waiting ? (
          <NeedsBadge
            sessionId={session.id}
            brief={card?.needs ?? null}
            waitingFor={session.waitingFor}
          />
        ) : (
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <StatusDot status={session.status} />
            {STATUS_LABEL[session.status]}
          </span>
        )}
        {session.taskType && <Badge variant="secondary">{session.taskType}</Badge>}
        {session.project && <span>{session.project}</span>}
        {/* A phone's first screen is for what it asks: when it started is the story's first step,
            and the cache is on its row in Sessions. */}
        {started ? <span className="phone:hidden">Started {stamp(started, now)}</span> : null}
        <span>Active {ago(lastActive(session), now)}</span>
        <CacheMark cache={session.cache} words className="phone:hidden" />
        <HeavyMark heavy={session.heavy} />
        {branch && (
          <span className="inline-flex min-w-0 items-center gap-1 break-all">
            <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
            {/* Not to be taken for a branch of the session, under this line. */}
            <span className="sr-only">Git branch </span>
            {branch}
          </span>
        )}
      </div>
      <ThreadLine
        branchOf={branchOf}
        branches={branches}
        rewoundFrom={rewoundFrom}
        rewoundTo={rewoundTo}
      />
      {archived && (
        <p
          data-archived-line
          className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-sm"
        >
          <span>{archived.text}</span>
          <Button variant="outline" size="xs" disabled={hide.pending} onClick={hide.bringBack}>
            {archived.action}
          </Button>
        </p>
      )}

      {/* The answer block: what it did, where it stands, what it asks; its proof beside it. */}
      <div
        className={cn(
          'mt-4 grid gap-5',
          hero && 'md:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)]',
        )}
      >
        <div className="min-w-0">
          {goal && <Goal text={goal} />}
          {summary ? (
            <Summary key={summary.source} summary={summary} />
          ) : !activity ? (
            <div role="status" aria-label="Loading the summary" className="grid gap-2">
              <p className="text-muted-foreground text-xs">{SUMMARY}</p>
              <Skeleton className="h-4 w-[min(44rem,95%)]" />
              <Skeleton className="h-4 w-[min(30rem,60%)]" />
            </div>
          ) : (
            <p className="text-muted-foreground">
              No summary yet, and the transcript says nothing it was asked.
            </p>
          )}
          <AnswerLine session={session} work={work} activity={activity} />

          {(waiting || questions > 0 || actions > 0 || reminders > 0) && (
            <WaitingBlock
              sessionId={session.id}
              waiting={waiting}
              questions={questions}
              actions={actions}
              todo={todo}
            />
          )}

          <SessionWaitingAnswers
            sessionId={session.id}
            className="mt-4 rounded-xl bg-waiting-wash px-4 py-3 text-waiting-ink"
          />
        </div>
        {hero && <HeroProof item={hero} />}
      </div>
    </section>
  );
}

/**
 * What waits on the owner, first after the state: the request with its control, the open
 * questions and action items as To do's rows, the reminders that came due; each answered or
 * acted on here, the same way as on To do.
 */
function WaitingBlock({
  sessionId,
  waiting,
  questions,
  actions,
  todo,
}: {
  sessionId: string;
  waiting: boolean;
  questions: number;
  actions: number;
  todo: SessionTodo | null;
}) {
  const counts = [
    questions > 0 ? count(questions, 'open question', 'open questions') : null,
    actions > 0 ? count(actions, 'action item', 'action items') : null,
  ].filter((c) => c !== null);
  return (
    <section
      aria-labelledby="waiting-title"
      className="mt-4 grid gap-2.5 rounded-xl bg-waiting-wash px-4 py-3 text-sm text-waiting-ink"
    >
      <h2 id="waiting-title" className="type-section">
        {NEEDS_YOU}
        {counts.length > 0 && <span className="font-normal"> · {counts.join(', ')}</span>}
      </h2>
      {waiting && (
        <NeedsDetail
          sessionId={sessionId}
          dialog={todo?.dialog ?? null}
          hostedId={todo?.hostedId}
        />
      )}
      {todo && <SessionTodoRows todo={todo} />}
    </section>
  );
}
