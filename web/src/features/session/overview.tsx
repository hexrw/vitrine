import type {
  ActivityResponse,
  LinkedPullRequest,
  LinkedWorkItem,
  Session,
  SessionCard,
  SessionWork,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { GitBranch, GitPullRequest } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { sessionUsageQuery } from '@/api/queries';
import { PageTitle } from '@/components/page-frame';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useNow } from '@/hooks/use-now';
import { STATUS_LABEL } from '@/lib/board';
import { isHttpUrl } from '@/lib/files';
import { ago, stamp } from '@/lib/format';
import { displayTitle, lastActive } from '@/lib/names';
import { duration, plainText } from '@/lib/timeline';
import { cacheShare, modelName, percent, tokens } from '@/lib/usage';
import { cn } from '@/lib/utils';
import { NeedsYouOverview } from './needs-panel';
import { TimelineStrip } from './timeline-strip';

const PR_STATE: Record<string, string> = {
  open: 'Open',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
};
const CI_STATE: Record<string, string> = {
  pending: 'CI pending',
  running: 'CI running',
  passed: 'CI green',
  failed: 'CI failed',
  canceled: 'CI canceled',
};

/** A block of words that keeps to four lines until asked for the rest. */
function Words({
  label,
  text,
  derived = false,
  onReadAll,
}: {
  label: string;
  text: string;
  /** Taken from the transcript rather than written for the page: said so in the label. */
  derived?: boolean;
  /** "Read all" opens this elsewhere (the report's own row) instead of unfolding here. */
  onReadAll?: () => void;
}) {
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
  return (
    // The transcript's words keep four lines' room, as their placeholder did: nothing moves as they arrive.
    <div className={cn('min-w-0', derived && 'min-h-29')}>
      <h2 className="mb-1 flex items-baseline gap-2 text-muted-foreground text-xs">
        <span>
          {label}
          {derived && <span className="sr-only">, from the transcript</span>}
        </span>
        {onReadAll ? (
          <button
            type="button"
            onClick={onReadAll}
            className="rounded-sm text-link outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            Read all
          </button>
        ) : (
          (cut || all) && (
            <button
              type="button"
              aria-expanded={all}
              onClick={() => setAll((a) => !a)}
              className="rounded-sm text-link outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {all ? 'Show less' : 'Read all'}
            </button>
          )
        )}
      </h2>
      <p
        ref={ref}
        className={cn(
          'whitespace-pre-line break-words text-[15px] leading-6',
          !all && 'line-clamp-4',
        )}
      >
        {text}
      </p>
    </div>
  );
}

function LoadingWords({ label }: { label: string }) {
  return (
    <div
      className="min-h-29 min-w-0"
      role="status"
      aria-label={`Loading the ${label.toLowerCase()}`}
    >
      <p className="mb-1 text-muted-foreground text-xs">{label}</p>
      <div className="grid gap-2 pt-1">
        <Skeleton className="h-4 w-[95%]" />
        <Skeleton className="h-4 w-[88%]" />
        <Skeleton className="h-4 w-[60%]" />
      </div>
    </div>
  );
}

function PullRequestRow({ pr }: { pr: LinkedPullRequest }) {
  const state = pr.state ? PR_STATE[pr.state] : null;
  const ci = pr.ciState ? CI_STATE[pr.ciState] : null;
  return (
    <li className="flex min-w-0 items-baseline gap-2">
      <GitPullRequest
        aria-hidden="true"
        className="size-3.5 shrink-0 translate-y-0.5 text-muted-foreground"
      />
      <a
        href={pr.url}
        target="_blank"
        rel="noopener noreferrer"
        className="min-w-0 truncate text-foreground no-underline hover:underline"
        title={pr.title ?? undefined}
      >
        <span className="font-medium tabular-nums">
          {pr.forge === 'gitlab' ? '!' : '#'}
          {pr.number}
        </span>{' '}
        <span className="text-muted-foreground">{pr.title ?? pr.repoPath}</span>
      </a>
      {(state || ci) && (
        <span className="ml-auto shrink-0 text-muted-foreground text-xs">
          {[state, ci].filter(Boolean).join(', ')}
        </span>
      )}
    </li>
  );
}

function WorkItems({ items }: { items: readonly LinkedWorkItem[] }) {
  const main = items.filter((w) => w.link.main);
  const others = items.filter((w) => !w.link.main);
  const chip = (w: LinkedWorkItem) => {
    const label = (
      <>
        <span className="font-medium">{w.key}</span>
        {w.state && <span className="text-muted-foreground"> · {w.state}</span>}
      </>
    );
    return isHttpUrl(w.url) ? (
      <a
        key={w.id}
        href={w.url}
        target="_blank"
        rel="noopener noreferrer"
        title={w.title ?? undefined}
        className="rounded-full bg-fill px-2 py-0.5 text-foreground text-xs no-underline hover:bg-accent"
      >
        {label}
      </a>
    ) : (
      <span
        key={w.id}
        title={w.title ?? undefined}
        className="rounded-full bg-fill px-2 py-0.5 text-xs"
      >
        {label}
      </span>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {main.map(chip)}
      {others.length > 0 && (
        <span className="text-muted-foreground text-xs" title={others.map((w) => w.key).join(', ')}>
          {main.length > 0 ? 'also mentions ' : 'mentions '}
          {others
            .slice(0, 3)
            .map((w) => w.key)
            .join(', ')}
          {others.length > 3 && ` and ${others.length - 3} more`}
        </span>
      )}
    </div>
  );
}

function Figure({ value, label }: { value: ReactNode; label: string }) {
  return (
    // The term comes first, as a list of terms needs; the figure shows above it.
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="whitespace-nowrap font-semibold text-[15px] tabular-nums leading-6 sm:text-[17px]">
        {value}
      </dd>
    </div>
  );
}

/** Commits, files, prompts and working time: what the transcript counts. */
function Figures({ activity }: { activity: ActivityResponse | undefined }) {
  if (!activity) {
    return (
      <div className="grid grid-cols-4 gap-3" role="status" aria-label="Counting">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-6 w-10" />
            <Skeleton className="mt-1 h-3 w-12" />
          </div>
        ))}
      </div>
    );
  }
  const facts = activity.facts;
  const dash = <span className="text-muted-foreground">–</span>;
  return (
    <dl className="grid grid-cols-4 gap-3">
      <Figure value={facts ? activity.commits.length : dash} label="commits" />
      <Figure value={facts ? activity.filesTotal : dash} label="files" />
      <Figure value={facts ? facts.prompts : dash} label="prompts" />
      <Figure value={facts ? duration(facts.activeMs) : dash} label="active" />
    </dl>
  );
}

/**
 * The top of a session's page, all that shows on first look: its name and
 * ticket, its status, what it is about and where it got to, its pull requests
 * and tickets, what it did in numbers, and a small timeline. Where a session
 * wrote no summary, what it was first asked stands in.
 */
/** Working time, turns and tokens in one line; the Usage row has the rest. */
function UsageLine({ sessionId }: { sessionId: string }) {
  const { data } = useQuery(sessionUsageQuery(sessionId));
  if (!data || data.total.replies === 0) return null;
  const main = data.models[0];
  return (
    <div>
      <h2 className="mb-1 text-muted-foreground text-xs">Usage</h2>
      <p className="text-sm leading-5">
        <span className="font-medium tabular-nums">{duration(data.workMs)}</span>
        <span className="text-muted-foreground"> working over </span>
        <span className="tabular-nums">{data.turns}</span>
        <span className="text-muted-foreground">{data.turns === 1 ? ' turn, ' : ' turns, '}</span>
        <span className="font-medium tabular-nums">{tokens(data.total.output)}</span>
        <span className="text-muted-foreground"> tokens out, </span>
        <span className="tabular-nums">{percent(cacheShare(data.total))}</span>
        <span className="text-muted-foreground"> of input from the cache</span>
        {main && (
          <span className="text-muted-foreground">
            {data.models.length > 1 ? ', mostly ' : ', '}
            {modelName(main.model)}
          </span>
        )}
      </p>
    </div>
  );
}

/** Opens the report's own row and takes the reader there. */
const openReport = () => {
  if (window.location.hash === '#report') window.dispatchEvent(new HashChangeEvent('hashchange'));
  else window.location.hash = 'report';
};

export function Overview({
  session,
  card,
  work,
  activity,
}: {
  session: Session;
  /** The session's board card: what it waits on and its plan progress. */
  card: SessionCard | undefined;
  work: SessionWork | undefined;
  activity: ActivityResponse | undefined;
}) {
  const now = useNow();
  const title = displayTitle(session);
  const facts = activity?.facts ?? null;
  const waiting = session.status === 'waiting';
  const prs = work?.pullRequests ?? [];
  const items = work?.workItems ?? [];
  const branch =
    session.branch && session.branch !== 'HEAD'
      ? session.branch
      : (activity?.branches.at(-1)?.name ?? null);

  // The two blocks of words: the best of the session's summary, what it was first asked (when
  // that says more than "Start"), Claude Code's recap of where it stands, and its last report.
  const firstPrompt = facts?.firstPrompt?.trim() ?? '';
  const candidates = [
    session.summary
      ? { label: 'Summary', text: session.summary, derived: false, report: false }
      : null,
    firstPrompt.length >= 24
      ? { label: 'First prompt', text: firstPrompt, derived: true, report: false }
      : null,
    facts?.recap
      ? { label: 'Where it stands', text: facts.recap, derived: true, report: false }
      : null,
    facts?.lastMessage
      ? { label: 'Latest report', text: plainText(facts.lastMessage), derived: true, report: true }
      : null,
  ].filter((c) => c !== null);
  const [about, latest] = candidates;
  const loading = !activity;

  return (
    <section
      aria-labelledby="overview-title"
      className="rounded-2xl bg-card p-5 border border-black/[0.06] dark:border-white/[0.08] sm:px-6"
    >
      <PageTitle>
        <span id="overview-title">
          {title.ticket && <span className="mr-2 text-muted-foreground">{title.ticket}</span>}
          {title.name}
        </span>
      </PageTitle>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-sm">
        {waiting ? (
          <NeedsYouOverview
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
        {session.startedAt ? <span>Started {stamp(session.startedAt, now)}</span> : null}
        <span>Active {ago(lastActive(session), now)}</span>
        {session.archived && <Badge variant="secondary">Hidden from the board</Badge>}
        {/* Last: the branch may come from the transcript, and arriving later it moves nothing. */}
        {branch && (
          <span className="inline-flex min-w-0 items-center gap-1 break-all">
            <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
            {branch}
          </span>
        )}
      </div>

      <div className="mt-4 grid items-start gap-x-10 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(20rem,26rem)]">
        {/* Each block has its place: words, then the facts beside them; three across on a wide screen. */}
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {about ? (
            <Words
              key={about.label}
              label={about.label}
              text={about.text}
              derived={about.derived}
              onReadAll={about.report ? openReport : undefined}
            />
          ) : loading ? (
            <LoadingWords label="Summary" />
          ) : (
            <p className="text-muted-foreground">
              No summary yet, and the transcript says nothing it was asked.
            </p>
          )}
        </div>
        <div className="min-w-0 lg:col-start-2 lg:row-[1/span_2] 2xl:col-start-3 2xl:row-[1/span_1]">
          <div className="grid gap-4">
            <Figures activity={activity} />
            {facts && <UsageLine sessionId={session.id} />}
            {prs.length > 0 && (
              <div>
                <h2 className="mb-1 text-muted-foreground text-xs">
                  {prs.length === 1 ? 'Pull request' : 'Pull requests'}
                </h2>
                <ul className="grid gap-1 text-sm">
                  {prs.slice(0, 3).map((pr) => (
                    <PullRequestRow key={pr.id} pr={pr} />
                  ))}
                  {prs.length > 3 && (
                    <li className="text-muted-foreground text-xs">
                      and {prs.length - 3} more in Activity
                    </li>
                  )}
                </ul>
              </div>
            )}
            {items.length > 0 && (
              <div>
                <h2 className="mb-1 text-muted-foreground text-xs">Tickets</h2>
                <WorkItems items={items} />
              </div>
            )}
          </div>
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-2 2xl:col-start-2 2xl:row-start-1">
          {latest ? (
            <Words
              key={latest.label}
              label={latest.label}
              text={latest.text}
              derived={latest.derived}
              onReadAll={latest.report ? openReport : undefined}
            />
          ) : loading ? (
            <LoadingWords label="Latest report" />
          ) : null}
        </div>
      </div>

      <TimelineStrip activity={activity} />
    </section>
  );
}
