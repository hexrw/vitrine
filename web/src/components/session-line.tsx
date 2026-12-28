import type { SessionCard } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { KindCounts } from '@/components/kind-counts';
import { Line, lineClass } from '@/components/line';
import { StatusDot } from '@/components/status-dot';
import { STATUS_LABEL } from '@/lib/board';
import { ago } from '@/lib/format';
import { displayTitle, lastActive } from '@/lib/names';
import { needsLine } from '@/lib/needs';

/**
 * A session as one line of a list (a project's, a ticket's): its state in the gutter, its name,
 * what it showed and when it was last active; a second line only for what it waits on, how far its
 * plan is while it works, and a note on how it relates to the page.
 */
export function SessionLine({
  session,
  now,
  note,
  showProject = true,
  counts = true,
}: {
  session: SessionCard;
  now: number;
  /** Off where its evidence is not this page's business (a session that only mentions a ticket). */
  counts?: boolean;
  /** Off on a project's own page. */
  showProject?: boolean;
  /** A word on how it relates to the page: "mentions it". */
  note?: string | null;
}) {
  const title = displayTitle(session);
  const waiting = session.status === 'waiting';
  const progress = session.progress;
  const second = [
    waiting && needsLine(session.needs, session.waitingFor),
    session.status === 'busy' &&
      progress &&
      progress.total > 0 &&
      `${progress.done}/${progress.total} tasks`,
    note,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <li>
      <Link to="/s/$id" params={{ id: session.id }} className={lineClass({ two: second !== '' })}>
        <Line
          mark={<StatusDot status={session.status} />}
          second={second || null}
          tone={waiting ? 'waiting' : 'plain'}
          quiet={STATUS_LABEL[session.status]}
          facts={
            <>
              {counts && (
                <KindCounts
                  counts={session.counts}
                  limit={2}
                  className="shrink-0 flex-nowrap max-sm:hidden"
                />
              )}
              {showProject && session.project && (
                <span className="max-w-32 truncate max-sm:hidden">{session.project}</span>
              )}
              <time dateTime={new Date(lastActive(session)).toISOString()}>
                {ago(lastActive(session), now)}
              </time>
            </>
          }
        >
          {title.ticket && `${title.ticket} `}
          {title.name}
        </Line>
      </Link>
    </li>
  );
}
