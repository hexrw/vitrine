import { waitsOnOwner } from '@shared/late-answer';
import type {
  ActivityResponse,
  ContinuedSession,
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
import { Link } from '@tanstack/react-router';
import { GitPullRequest, Ticket } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { diffQuery, sessionSpendQuery } from '@/api/page-queries';
import { settingsQuery } from '@/api/queries';
import { CacheMark } from '@/components/cache-mark';
import { HeavyMark } from '@/components/heavy-mark';
import { StateShape } from '@/components/state-shape';
import { StatusDot } from '@/components/status-dot';
import { TextParts } from '@/components/text-parts';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { prNumber, RecordTitle } from '@/components/work-chips';
import { PullRequestHover, WorkItemHover } from '@/components/work-hover';
import { SessionAnswered } from '@/features/answers/answered-list';
import { SessionWaitingAnswers } from '@/features/answers/waiting-answers';
import { CardFrame } from '@/features/conversation/card-frame';
import { ChangeIconButton } from '@/features/icons/change-icon-button';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { archivedLine } from '@/lib/archived';
import { STATUS_LABEL } from '@/lib/board';
import { splitPath } from '@/lib/diff';
import { ago, stamp } from '@/lib/format';
import { EVIDENCE, NEEDS_YOU, SUMMARY, SUMMARY_FROM } from '@/lib/glossary';
import { CHECK_LABEL, DID_NOT_PASS, NOTHING_CHECKED, VERIFIED } from '@/lib/glossary-checks';
import { ANSWER } from '@/lib/glossary-story';
import { LATE } from '@/lib/glossary-todo';
import { displayTitle, lastActive } from '@/lib/names';
import {
  type CriterionLine,
  changedFiles,
  criterionLines,
  type OverviewSummary,
  overviewGoal,
  overviewSummary,
  proofTiles,
  summaryParts,
  tileColumns,
} from '@/lib/overview';
import { criteriaMet } from '@/lib/rows';
import { duration, sessionStart } from '@/lib/timeline';
import { costWords } from '@/lib/usage-history';
import { cn } from '@/lib/utils';
import { stateLine, verifiedView } from '@/lib/verified';
import { pullRequestChips, type StatusChip, workItemChips, worstChip } from '@/lib/work-status';
import { Tile } from './evidence-strip';
import { NeedsBadge, NeedsDetail } from './needs-panel';
import { GROUP_NAME } from './row-look';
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
  'rounded-sm text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';

/** A row of the answer block: its icon, the words, the facts at one right edge. */
const LINE =
  'grid min-h-(--group-row-h) min-w-0 grid-cols-[var(--gutter-w)_minmax(0,1fr)_auto] items-center gap-x-2 px-(--group-pad) text-sm';
/** The last row of a group, which leads to all of it. */
const MORE_ROW =
  'flex h-(--group-row-h) w-full items-center px-(--group-pad) text-left text-link text-xs outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/**
 * The one summary, six lines (four on a phone) until asked for the rest, and where it came from.
 * `beside`: the criteria stand beside it where there is room, which makes its lines shorter.
 */
function Summary({ summary, beside }: { summary: OverviewSummary; beside: boolean }) {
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
          'max-w-(--chat-prose) whitespace-pre-line break-words text-base [&>*+*]:mt-1',
          // Six lines at a desk: its last point says that it works. Beside the criteria that takes
          // eight, and their column is as tall. A phone's first screen has room for four.
          !all && cn('line-clamp-6 phone:line-clamp-4', beside && '@2xl:line-clamp-8'),
        )}
      >
        <TextParts parts={summaryParts(summary.text)} />
      </div>
    </div>
  );
}

/**
 * What the session is for, in one line over its summary, two on a phone; its goal and criteria are a
 * press away.
 */
function Goal({ text }: { text: string }) {
  return (
    <p data-answer-goal="" className="mb-2 flex min-w-0 items-baseline gap-x-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{ANSWER.goal}:</span>
      <button
        type="button"
        data-touch=""
        title={text}
        onClick={openRow('goal')}
        className={cn(ROW_LINK, 'min-w-0 text-left font-semibold')}
      >
        <span className="block truncate phone:line-clamp-2 phone:whitespace-normal">{text}</span>
      </button>
    </p>
  );
}

const FACT_INK: Partial<Record<StatusChip['tone'], string>> = {
  bad: 'text-destructive',
  accent: 'text-foreground',
};

/** What the provider says of a ticket or a pull request, as facts at its line's end. */
function StatusFacts({ chips, className }: { chips: StatusChip[]; className?: string }) {
  return (
    <span className={cn('fact flex shrink-0 items-center gap-2', className)}>
      {chips.map((chip) => (
        <span key={chip.key} className={FACT_INK[chip.tone]}>
          {chip.label}
        </span>
      ))}
    </span>
  );
}

/** The session's own tickets and pull request, a line each; the rest are counted, in their row. */
function WorkLines({
  items,
  prs,
}: {
  items: readonly LinkedWorkItem[];
  prs: readonly LinkedPullRequest[];
}) {
  const ownItems = items.filter((w) => w.link.main);
  const ownPr = prs.find((p) => p.link.main) ?? prs.find((p) => p.link.created);
  const shown = ownItems.slice(0, 2);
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
    <div data-answer-work="" className="grouped-rows min-w-0">
      {ownPr && (
        <div className={LINE}>
          <GitPullRequest
            aria-hidden="true"
            className="size-3.5 justify-self-center text-muted-foreground"
          />
          <PullRequestHover pr={ownPr}>
            <a
              href={ownPr.url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 truncate rounded-sm text-foreground no-underline outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="fact text-foreground">{prNumber(ownPr)}</span>{' '}
              <RecordTitle title={ownPr.title} />
            </a>
          </PullRequestHover>
          <StatusFacts chips={pullRequestChips(ownPr)} className="phone:hidden" />
          {/* A phone's line has room for the title and one: the worst. Its row has all of them. */}
          <StatusFacts chips={worstChip(ownPr)} className="hidden phone:flex" />
        </div>
      )}
      {shown.map((w) => (
        <div key={w.id} className={LINE}>
          <Ticket
            aria-hidden="true"
            className="size-3.5 justify-self-center text-muted-foreground"
          />
          <WorkItemHover item={w}>
            <Link
              to="/w/$id"
              params={{ id: w.id }}
              className="min-w-0 truncate rounded-sm text-foreground no-underline outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="fact text-foreground">{w.key}</span> <RecordTitle title={w.title} />
            </Link>
          </WorkItemHover>
          <StatusFacts chips={workItemChips(w)} />
        </div>
      ))}
      {rest.length > 0 && (
        <button
          type="button"
          data-touch=""
          onClick={openRow('links')}
          className={cn(MORE_ROW, 'pl-[calc(var(--group-pad)+var(--gutter-w)+0.5rem)]')}
        >
          {rest.join(', ')}
        </button>
      )}
    </div>
  );
}

const CRITERION_SHAPE = { met: 'done', failed: 'failed', open: 'idle' } as const;

/** One acceptance criterion: whether it is met, and how that was confirmed. */
function CriterionRow({ line }: { line: CriterionLine }) {
  return (
    <li
      data-answer-criterion={line.state}
      className="grid min-w-0 grid-cols-[var(--gutter-w)_minmax(0,1fr)] gap-x-1 py-0.5 text-sm"
    >
      <span className="grid h-5 place-items-center">
        <StateShape shape={CRITERION_SHAPE[line.state]} label={ANSWER.criterion[line.state]} />
        <span className="sr-only">{ANSWER.criterion[line.state]}</span>
      </span>
      <span className="min-w-0">
        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={line.text}>
          {line.text}
        </span>
        {line.how && (
          <span
            title={line.how}
            className={cn(
              'block truncate text-xs',
              line.state === 'failed' ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {line.how}
          </span>
        )}
      </span>
    </li>
  );
}

/** How many criteria stand in the answer block; the rest are in their row. */
const CRITERIA_SHOWN = 4;

/**
 * Beside the summary, what stands behind it: how many criteria are met and each with how, and the
 * verdict (the Verified block's own line).
 */
function Proof({
  records,
  checksLinked,
  activity,
}: {
  records: readonly WorkRecord[];
  checksLinked: boolean;
  activity: ActivityResponse | undefined;
}) {
  const view = verifiedView(records, activity?.checks ?? []);
  const verdict = view
    ? stateLine(view, { label: CHECK_LABEL, didNotPass: DID_NOT_PASS, none: NOTHING_CHECKED })
    : NOTHING_CHECKED;
  const met = criteriaMet(records);
  const lines = criterionLines(records, checksLinked);
  return (
    <div data-answer-proof="" className="grid min-w-0 content-start gap-1.5">
      {met && (
        <button
          type="button"
          data-answer-criteria=""
          data-touch=""
          onClick={openRow('goal')}
          className={cn(ROW_LINK, 'w-fit font-semibold text-sm')}
        >
          {met}
        </button>
      )}
      {lines.length > 0 && (
        <ul className="grid min-w-0">
          {lines.slice(0, CRITERIA_SHOWN).map((line) => (
            <CriterionRow key={line.id} line={line} />
          ))}
        </ul>
      )}
      {lines.length > CRITERIA_SHOWN && (
        <button
          type="button"
          data-touch=""
          onClick={openRow('goal')}
          className={cn(ROW_LINK, 'ml-[calc(var(--gutter-w)+0.25rem)] w-fit text-xs')}
        >
          {ANSWER.moreCriteria(lines.length - CRITERIA_SHOWN)}
        </button>
      )}
      <p
        data-answer-verdict=""
        className={cn('text-sm', view && view.open > 0 ? 'text-waiting-ink' : 'text-foreground')}
      >
        <span className="text-muted-foreground">{VERIFIED}:</span> {verdict}
      </p>
    </div>
  );
}

const TILE_COLUMNS = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' } as const;

/**
 * The newest evidence as tiles, a video first; the rest a press away. On a phone two beside each
 * other, the first as wide as both where their number is odd.
 */
function EvidenceTiles({ items }: { items: readonly Item[] }) {
  const tiles = proofTiles(items);
  if (tiles.length === 0) return null;
  return (
    <div className="min-w-0">
      <div className={cn(GROUP_NAME, 'flex items-baseline gap-2')}>
        <h2>{EVIDENCE}</h2>
        {items.length > tiles.length && (
          <button
            type="button"
            data-touch=""
            onClick={openRow('evidence')}
            className={cn(ROW_LINK, 'font-normal text-xs')}
          >
            {ANSWER.showAll(items.length)}
          </button>
        )}
      </div>
      <div className="grouped grouped-rows min-w-0 p-(--group-pad)">
        <div
          data-hero-proof=""
          className={cn(
            'grid min-w-0 gap-3 phone:grid-cols-2',
            TILE_COLUMNS[tileColumns(tiles.length)],
            tiles.length % 2 === 1 && 'phone:*:first:col-span-2',
          )}
        >
          {tiles.map((item) => (
            <Tile key={item.id} item={item} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** The files its branch or its commits changed, the most changed first, their counts lined up. */
function FilesChanged({
  sessionId,
  activity,
}: {
  sessionId: string;
  activity: ActivityResponse | undefined;
}) {
  const commits = activity?.commits.length ?? 0;
  const touched = commits > 0 || (activity?.filesTotal ?? 0) > 0;
  const diff = useQuery({ ...diffQuery(sessionId, commits), enabled: touched, retry: false }).data;
  const { files, more } = changedFiles(diff);
  if (files.length === 0) return null;
  return (
    <div data-answer-files="" className="min-w-0">
      <h2 className={GROUP_NAME}>{ANSWER.files}</h2>
      <div className="grouped grouped-rows min-w-0">
        <ul className="grouped-rows min-w-0">
          {files.map((file) => {
            const { dir, name } = splitPath(file.path);
            return (
              <li
                key={file.path}
                className="grid min-h-(--group-row-h) min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-(--group-pad)"
              >
                <span title={file.path} className="flex min-w-0 font-mono text-xs">
                  <span className="min-w-0 truncate text-muted-foreground">{dir}</span>
                  <span className="shrink-0">{name}</span>
                </span>
                <span className="fact grid grid-cols-[repeat(2,minmax(5ch,auto))] gap-1 text-right">
                  <span className="text-(--code-inserted)">
                    {file.added === null ? '' : `+${file.added}`}
                  </span>
                  <span className="text-(--code-deleted)">
                    {file.removed === null ? '' : `−${file.removed}`}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        <button type="button" data-touch="" onClick={openRow('changes')} className={MORE_ROW}>
          {more > 0 ? ANSWER.moreFiles(more) : ANSWER.changes}
        </button>
      </div>
    </div>
  );
}

/**
 * The top of a session's Overview, "is it done, and may I believe it?", the same blocks in the same
 * order for every session: its title and its facts on one line; what waits on the owner (what a
 * waiting session asks, its open questions and action items); its goal and one summary, and beside
 * them the criteria with how each was met and the verdict; its pull request and tickets; the newest
 * evidence and the files it changed. The story and the index follow (session-rows.tsx).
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
  continuedIn,
  continuedFrom,
}: {
  session: Session;
  /** Its thread: what it was branched from, and its branches (SessionResponse). */
  branchOf?: ThreadSession | null;
  branches?: readonly ThreadSession[];
  /** What a rewind left of it, and the session that went on in its place. */
  rewoundFrom?: readonly RewoundSession[];
  rewoundTo?: RewoundSession | null;
  /** The other session of a fresh start from a handoff. */
  continuedIn?: ContinuedSession | undefined;
  continuedFrom?: ContinuedSession | undefined;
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
  const questions = open.filter((r) => r.kind === 'question' && waitsOnOwner(r)).length;
  const wentOn = open.some((r) => !waitsOnOwner(r));
  const actions = open.filter((r) => r.kind === 'action').length;
  const reminders = todo?.reminders.length ?? 0;
  const summary = overviewSummary(session.summary, activity?.facts ?? null);
  const records = work?.records ?? [];
  const goal = overviewGoal(records);
  const proved = criteriaMet(records) !== null;
  const spend = useQuery({ ...sessionSpendQuery(session.id), retry: false }).data;
  const showCost =
    useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true;
  const workMs = spend?.total.workMs ?? activity?.facts?.workMs ?? 0;
  const cost =
    spend || workMs > 0
      ? ANSWER.cost(spend && showCost ? costWords(spend.total) : null, duration(workMs))
      : null;
  const archiveAfterDays = useQuery(settingsQuery).data?.settings.sessionArchiveAfterDays ?? 30;
  // Archived: a quiet line with Bring back. Opening the page leaves it archived.
  const archived = archivedLine(session, archiveAfterDays, now);
  const hide = useHideSession(session);
  const proof = (
    <Proof records={records} checksLinked={work?.checksLinked === true} activity={activity} />
  );
  // One under the other on a phone: whether it is done comes before what it says of itself.
  const proofFirst = usePhoneLayout() && proved;

  return (
    <section aria-labelledby="overview-title" className="grid min-w-0 gap-5">
      <div className="min-w-0 px-1">
        <div className="flex items-center gap-2">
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
        {/* What it is, said by a machine: one line, wrapped where it does not fit. */}
        <div
          data-answer-facts=""
          className="fact mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
        >
          {waiting ? (
            <NeedsBadge
              sessionId={session.id}
              brief={card?.needs ?? null}
              waitingFor={session.waitingFor}
            />
          ) : (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 font-sans text-foreground',
                // Idle is what the ring says.
                session.status === 'idle' && 'sr-only',
              )}
            >
              <StatusDot status={session.status} />
              {STATUS_LABEL[session.status]}
            </span>
          )}
          {session.taskType && <span>{session.taskType}</span>}
          {session.project && <span>{session.project}</span>}
          {branch && (
            <span className="min-w-0 break-all">
              {/* Not to be taken for a branch of the session, under this line. */}
              <span className="sr-only">Git branch </span>
              {branch}
            </span>
          )}
          {/* A phone's first screen is for what it asks: when it started is the story's first
              step, and the cache is on its row in Sessions. */}
          {started ? <span className="phone:hidden">Started {stamp(started, now)}</span> : null}
          <span>Active {ago(lastActive(session), now)}</span>
          {cost && (
            <span data-answer-cost="" title={ANSWER.costTitle}>
              {cost}
            </span>
          )}
          <CacheMark cache={session.cache} className="phone:hidden" />
          <HeavyMark heavy={session.heavy} />
        </div>
        <ThreadLine
          branchOf={branchOf}
          branches={branches}
          rewoundFrom={rewoundFrom}
          rewoundTo={rewoundTo}
          continuedIn={continuedIn}
          continuedFrom={continuedFrom}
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
      </div>

      {(waiting || questions > 0 || actions > 0 || reminders > 0) && (
        <WaitingBlock
          sessionId={session.id}
          waiting={waiting}
          questions={questions}
          actions={actions}
          todo={todo}
        />
      )}
      {wentOn && todo && (
        <section aria-labelledby="went-on-title" className="card card-pad-compact text-sm">
          <h2 id="went-on-title" className="type-section">
            {LATE.section}
          </h2>
          <SessionTodoRows todo={todo} quiet />
        </section>
      )}
      <SessionWaitingAnswers sessionId={session.id} className="card card-pad-compact" />

      {/* One group: the claim, and beside it what stands behind it, over it on a phone; then where
          the work is. */}
      <div data-answer-line="" className="grouped grouped-rows @container min-w-0">
        <div
          className={cn(
            'grid min-w-0 gap-x-8 gap-y-3 p-(--group-pad)',
            proved && '@2xl:grid-cols-[minmax(0,1fr)_17rem]',
          )}
        >
          {proofFirst && proof}
          <div className="min-w-0">
            {goal && <Goal text={goal} />}
            {summary ? (
              <Summary key={summary.source} summary={summary} beside={proved} />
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
          </div>
          {!proofFirst && proof}
        </div>
        <WorkLines items={work?.workItems ?? []} prs={work?.pullRequests ?? []} />
      </div>
      {/* What was asked and settled comes after what the session is for. */}
      <SessionAnswered sessionId={session.id} />
      <EvidenceTiles items={items} />
      <FilesChanged sessionId={session.id} activity={activity} />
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
    <CardFrame
      as="section"
      tone="waiting"
      aria-labelledby="waiting-title"
      className="rounded-(--card-radius) py-3 text-sm"
    >
      <h2 id="waiting-title" className="type-section">
        {NEEDS_YOU}
        {counts.length > 0 && (
          <span className="font-normal text-muted-foreground"> · {counts.join(', ')}</span>
        )}
      </h2>
      {waiting && (
        <NeedsDetail
          sessionId={sessionId}
          dialog={todo?.dialog ?? null}
          hostedId={todo?.hostedId}
        />
      )}
      {todo && <SessionTodoRows todo={todo} below={waiting} />}
    </CardFrame>
  );
}
