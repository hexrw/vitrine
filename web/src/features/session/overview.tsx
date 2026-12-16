import type {
  ActionRecord,
  ActivityResponse,
  LinkedPullRequest,
  LinkedWorkItem,
  QuestionRecord,
  Session,
  SessionCard,
  SessionWork,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { GitBranch, GitPullRequest } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { answersQuery } from '@/api/answers';
import { settingsQuery } from '@/api/queries';
import { CacheMark } from '@/components/cache-mark';
import { DraftBlock } from '@/components/draft-block';
import { HeavyMark } from '@/components/heavy-mark';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { PullRequestChips, prNumber, RecordTitle } from '@/components/work-chips';
import { PullRequestHover } from '@/components/work-hover';
import { WorkItemBadge } from '@/components/work-line';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { SessionWaitingAnswers } from '@/features/answers/waiting-answers';
import { ChangeIconButton } from '@/features/icons/change-icon-button';
import { useNow } from '@/hooks/use-now';
import { archivedNote } from '@/lib/archived';
import { STATUS_LABEL } from '@/lib/board';
import { ago, stamp } from '@/lib/format';
import { ARCHIVED, NEEDS_YOU, SUMMARY, SUMMARY_FROM, TODO_PAGE } from '@/lib/glossary';
import { ACTION_KIND } from '@/lib/glossary-todo';
import { displayTitle, lastActive } from '@/lib/names';
import { type OverviewSummary, overviewSummary } from '@/lib/overview';
import { sessionStart } from '@/lib/timeline';
import { cn } from '@/lib/utils';
import { NeedsBadge, NeedsDetail } from './needs-panel';
import { SessionHeading } from './session-heading';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Opens a row of the page and takes the reader there (the rows answer the hash). */
const openRow = (key: string) => () => {
  if (window.location.hash === `#${key}`) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else window.location.hash = key;
};

const ROW_LINK =
  'rounded-sm text-link outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50';

/** The one summary, four lines until asked for the rest, and where it came from. */
function Summary({ summary }: { summary: OverviewSummary }) {
  const [all, setAll] = useState(false);
  const [cut, setCut] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  // Whether four lines hide anything, measured as the width changes.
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
          <button type="button" onClick={openRow('report')} className={ROW_LINK}>
            Read the report
          </button>
        ) : (
          (cut || all) && (
            <button
              type="button"
              aria-expanded={all}
              onClick={() => setAll((a) => !a)}
              className={ROW_LINK}
            >
              {all ? 'Show less' : 'Read all'}
            </button>
          )
        )}
      </h2>
      <p
        ref={ref}
        className={cn(
          'max-w-[80ch] whitespace-pre-line break-words text-[0.9375rem] leading-6',
          !all && 'line-clamp-4',
        )}
      >
        {summary.text}
      </p>
    </div>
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
    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 text-sm">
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
          <PullRequestChips pr={ownPr} className="flex-nowrap" />
        </span>
      )}
      {rest.length > 0 && (
        <button type="button" onClick={openRow('links')} className={cn(ROW_LINK, 'text-sm')}>
          {rest.join(', ')}
        </button>
      )}
    </div>
  );
}

/**
 * The questions the session put to the owner that are still open, with what it does meanwhile,
 * each with its answer box once the page knows how this session can be answered.
 */
function OpenQuestions({
  sessionId,
  questions,
}: {
  sessionId: string;
  questions: readonly QuestionRecord[];
}) {
  const target = useQuery(answersQuery(sessionId)).data?.session;
  return (
    <ul className="grid gap-3">
      {questions.map((q) => (
        <li key={q.id} className="grid gap-0.5">
          <a
            href={`#record-${q.id}`}
            className="font-medium text-inherit no-underline hover:underline"
          >
            {q.text}
          </a>
          {q.defaultAction && (
            <p className="text-xs opacity-85">If nobody answers: {q.defaultAction}</p>
          )}
          {target && (
            <QuestionAnswerBox question={q} target={target} className="mt-1.5 text-foreground" />
          )}
        </li>
      ))}
    </ul>
  );
}

/** What the session needs the owner to do outside the chat, with the text to use. */
function OpenActions({ actions }: { actions: readonly ActionRecord[] }) {
  return (
    <ul className="grid gap-3" aria-label="Open action items">
      {actions.map((a) => (
        <li key={a.id} className="grid gap-1">
          <p className="text-xs opacity-85">
            {ACTION_KIND[a.actionKind] ?? a.actionKind}
            {a.to && `, to ${a.to}`}
          </p>
          <a
            href={`#record-${a.id}`}
            className="font-medium text-inherit no-underline hover:underline"
          >
            {a.text}
          </a>
          {a.where &&
            (/^https?:\/\/\S+$/i.test(a.where.trim()) ? (
              <a
                href={a.where.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="w-fit break-all text-inherit text-xs underline-offset-2 hover:underline"
              >
                {a.where.trim()}
              </a>
            ) : (
              <p className="break-words text-xs opacity-85">{a.where}</p>
            ))}
          {a.draft && <DraftBlock text={a.draft} className="mt-1 bg-background/60" />}
        </li>
      ))}
    </ul>
  );
}

/**
 * The top of a session's page, all that shows on first look and the same blocks in the same
 * order for every session: its name and ticket, its state, its own ticket and pull request,
 * what waits on the owner (what a waiting session asks and its open questions), and one
 * summary. Everything else is in the collapsed rows below.
 */
export function Overview({
  session,
  card,
  work,
  activity,
  renaming,
  onRenaming,
}: {
  session: Session;
  /** The session's board card: what it waits on. */
  card: SessionCard | undefined;
  work: SessionWork | undefined;
  activity: ActivityResponse | undefined;
  /** Its title is being renamed in place (SessionHeading). */
  renaming: boolean;
  onRenaming: (on: boolean) => void;
}) {
  const now = useNow();
  const waiting = session.status === 'waiting';
  const started = sessionStart(session.startedAt, activity);
  const branch =
    session.branch && session.branch !== 'HEAD'
      ? session.branch
      : (activity?.branches.at(-1)?.name ?? null);
  const questions = (work?.records ?? []).filter(
    (r): r is QuestionRecord => r.kind === 'question' && r.state === 'open',
  );
  const actions = (work?.records ?? []).filter(
    (r): r is ActionRecord => r.kind === 'action' && r.state === 'open',
  );
  const summary = overviewSummary(session.summary, activity?.facts ?? null);
  const archiveAfterDays = useQuery(settingsQuery).data?.settings.sessionArchiveAfterDays ?? 30;
  const archived = archivedNote(session, archiveAfterDays, now);

  return (
    <section
      aria-labelledby="overview-title"
      className="rounded-2xl border border-black/[0.06] bg-card p-5 sm:px-6 dark:border-white/[0.08]"
    >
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
        {started ? <span>Started {stamp(started, now)}</span> : null}
        <span>Active {ago(lastActive(session), now)}</span>
        <CacheMark cache={session.cache} words />
        <HeavyMark heavy={session.heavy} />
        {session.archived && <Badge variant="secondary">{ARCHIVED.mark}</Badge>}
        {branch && (
          <span className="inline-flex min-w-0 items-center gap-1 break-all">
            <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
            {branch}
          </span>
        )}
      </div>
      {archived && <p className="mt-1.5 text-muted-foreground text-sm">{archived}</p>}
      <WorkChips items={work?.workItems ?? []} prs={work?.pullRequests ?? []} />

      {(waiting || questions.length > 0 || actions.length > 0) && (
        <WaitingBlock
          sessionId={session.id}
          waiting={waiting}
          questions={questions}
          actions={actions}
        />
      )}

      <SessionWaitingAnswers
        sessionId={session.id}
        className="mt-4 rounded-xl bg-waiting-wash px-4 py-3 text-waiting-ink"
      />

      <div className="mt-4">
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
      </div>
    </section>
  );
}

/**
 * What waits on the owner, first after the state: the request, the open questions and the
 * open action items.
 */
function WaitingBlock({
  sessionId,
  waiting,
  questions,
  actions,
}: {
  sessionId: string;
  waiting: boolean;
  questions: readonly QuestionRecord[];
  actions: readonly ActionRecord[];
}) {
  const counts = [
    questions.length > 0 ? count(questions.length, 'open question', 'open questions') : null,
    actions.length > 0 ? count(actions.length, 'action item', 'action items') : null,
  ].filter((c) => c !== null);
  return (
    <section
      aria-labelledby="waiting-title"
      className="mt-4 grid gap-2.5 rounded-xl bg-waiting-wash px-4 py-3 text-sm text-waiting-ink"
    >
      <h2 id="waiting-title" className="font-semibold">
        {NEEDS_YOU}
        {counts.length > 0 && <span className="font-normal"> · {counts.join(', ')}</span>}
      </h2>
      {waiting && <NeedsDetail sessionId={sessionId} />}
      {questions.length > 0 && <OpenQuestions sessionId={sessionId} questions={questions} />}
      {actions.length > 0 && <OpenActions actions={actions} />}
      {actions.length > 0 && (
        <Link to="/todo" className="w-fit text-xs text-inherit underline-offset-2 hover:underline">
          Close them in {TODO_PAGE}
        </Link>
      )}
    </section>
  );
}
