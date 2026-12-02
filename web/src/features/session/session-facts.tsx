import type { Session } from '@shared/types';
import { StatusDot } from '@/components/status-dot';
import { useNow } from '@/hooks/use-now';
import { STATUS_LABEL } from '@/lib/board';
import { isHttpUrl } from '@/lib/files';
import { ago, stamp } from '@/lib/format';
import { lastActive } from '@/lib/names';
import { cn } from '@/lib/utils';

/** Status, project, branch, pull request and times, on one wrapping line. */
export function SessionFacts({
  session,
  started = true,
  className,
}: {
  session: Session;
  started?: boolean;
  className?: string;
}) {
  const now = useNow();
  const waiting = session.status === 'waiting' && Boolean(session.waitingFor);
  return (
    <p
      className={cn(
        'flex flex-wrap items-center gap-x-[18px] gap-y-1 text-muted-foreground',
        className,
      )}
    >
      <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
        <StatusDot status={session.status} />
        {STATUS_LABEL[session.status]}
      </span>
      {waiting && (
        <span className="rounded-sm bg-waiting-wash px-2 text-foreground">
          {session.waitingFor}
        </span>
      )}
      {session.project && <span>{session.project}</span>}
      {session.branch && session.branch !== 'HEAD' && (
        <span className="break-all">{session.branch}</span>
      )}
      {isHttpUrl(session.prUrl) && (
        <a href={session.prUrl} target="_blank" rel="noopener noreferrer">
          Pull request
        </a>
      )}
      {started && session.startedAt ? <span>Started {stamp(session.startedAt, now)}</span> : null}
      <span>Active {ago(lastActive(session), now)}</span>
      {session.archived && <span>Hidden from the board</span>}
    </p>
  );
}
