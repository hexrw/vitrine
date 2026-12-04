import type { SessionCard } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { KindCounts } from '@/components/kind-counts';
import { StatusDot } from '@/components/status-dot';
import { STATUS_LABEL } from '@/lib/board';
import { fileUrl } from '@/lib/files';
import { ago } from '@/lib/format';
import { displayTitle, lastActive } from '@/lib/names';
import { needsLine } from '@/lib/needs';

/**
 * A session as one row of a list (a project's, a ticket's): its picture when
 * it has one, its name, what it waits on or its state, its plan, what it
 * showed and when it was last active.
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
  const cover = session.coverKey ?? session.covers[0] ?? null;
  const progress = session.progress;
  return (
    <li>
      <Link
        to="/s/$id"
        params={{ id: session.id }}
        className="flex min-h-14 items-center gap-3 px-4 py-2 text-foreground no-underline outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <span className="grid h-9 w-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted">
          {cover ? (
            <img
              src={fileUrl(cover)}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover object-top"
            />
          ) : (
            <StatusDot status={session.status} />
          )}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium">
            {title.ticket && <span className="mr-1.5 font-semibold">{title.ticket}</span>}
            {title.name}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
            {cover && <StatusDot status={session.status} className="size-2" />}
            <span className="truncate">
              {waiting ? (
                <span className="font-medium text-waiting-ink">
                  {needsLine(session.needs, session.waitingFor)}
                </span>
              ) : (
                STATUS_LABEL[session.status]
              )}
              {progress && progress.total > 0 && ` · ${progress.done}/${progress.total} tasks`}
              {showProject && session.project && ` · ${session.project}`}
              {note && ` · ${note}`}
            </span>
          </span>
        </span>
        {counts && (
          <KindCounts
            counts={session.counts}
            limit={2}
            className="shrink-0 flex-nowrap text-muted-foreground text-xs max-sm:hidden"
          />
        )}
        <span className="w-16 shrink-0 text-right text-muted-foreground text-xs">
          {ago(lastActive(session), now)}
        </span>
      </Link>
    </li>
  );
}
