import type { SessionCard } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { KindCounts } from '@/components/kind-counts';
import { LongTitle } from '@/components/long-mark';
import { StatusDot } from '@/components/status-dot';
import { CardFace, cardLink, cardTint } from '@/features/terminal/session-card';
import { useMarks } from '@/hooks/use-marks';
import { STATUS_LABEL } from '@/lib/board';
import { ago } from '@/lib/format';
import { displayTitle, lastActive } from '@/lib/names';
import { needsLine } from '@/lib/needs';

/**
 * A session in a list of another page (a project's, a ticket's): the card it has in the Sessions
 * list, in the same colour, with what it showed and its project before its state; a second line only
 * for what it waits on, how far its plan is while it works, and a note on how it relates to the page.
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
  const mark = useMarks().card(session);
  return (
    <li
      className="session-card"
      style={cardTint(mark)}
      data-needs={waiting || undefined}
      data-long={session.long}
    >
      <Link to="/s/$id" params={{ id: session.id }} className={cardLink(second !== '')}>
        <CardFace
          mark={mark}
          unread={session.unread}
          state={<StatusDot status={session.status} />}
          second={second || null}
          tone={waiting ? 'waiting' : 'plain'}
          quiet={STATUS_LABEL[session.status]}
          warning={
            <span className="flex items-center gap-2 max-sm:hidden">
              {counts && (
                <KindCounts
                  counts={session.counts}
                  limit={2}
                  className="shrink-0 flex-nowrap text-xs"
                />
              )}
              {showProject && session.project && (
                <span className="max-w-32 truncate">{session.project}</span>
              )}
            </span>
          }
          age={
            <time dateTime={new Date(lastActive(session)).toISOString()}>
              {ago(lastActive(session), now)}
            </time>
          }
        >
          <LongTitle long={session.long}>
            {title.ticket && `${title.ticket} `}
            {title.name}
          </LongTitle>
        </CardFace>
      </Link>
    </li>
  );
}
