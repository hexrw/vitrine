import type { Session } from '@shared/types';
import { GitBranch, GitPullRequest } from 'lucide-react';
import { useDoing, useNowPoller } from '@/api/now';
import { BrowserBadge } from '@/components/browser-badge';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
import { useNow } from '@/hooks/use-now';
import { STATUS_LABEL } from '@/lib/board';
import { isHttpUrl } from '@/lib/files';
import { ago, stamp } from '@/lib/format';
import { ARCHIVED, NEEDS_YOU } from '@/lib/glossary';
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
  const waiting = session.status === 'waiting';
  // While it works: what it does now, and the browser mark while it drives one (api/now.ts).
  const busy = session.status === 'busy';
  useNowPoller(busy);
  const doing = useDoing(busy ? session.id : null);
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-sm',
        className,
      )}
    >
      {waiting ? (
        <Badge variant="waiting" className="gap-1.5 whitespace-normal text-left">
          <StatusDot status="waiting" className="size-2" />
          {session.waitingFor ? `${NEEDS_YOU}: ${session.waitingFor}` : STATUS_LABEL.waiting}
        </Badge>
      ) : (
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <StatusDot status={session.status} />
          {STATUS_LABEL[session.status]}
          {doing.words && (
            <span data-doing="" className="font-normal text-muted-foreground">
              · {doing.words}
            </span>
          )}
        </span>
      )}
      {doing.browser && <BrowserBadge />}
      {session.project && <span>{session.project}</span>}
      {session.branch && session.branch !== 'HEAD' && (
        <span className="inline-flex min-w-0 items-center gap-1 break-all">
          <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
          {session.branch}
        </span>
      )}
      {isHttpUrl(session.prUrl) && (
        <a
          href={session.prUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 no-underline hover:underline"
        >
          <GitPullRequest aria-hidden="true" className="size-3.5" />
          Pull request
        </a>
      )}
      {started && session.startedAt ? <span>Started {stamp(session.startedAt, now)}</span> : null}
      <span>Active {ago(lastActive(session), now)}</span>
      {session.archived && <Badge variant="secondary">{ARCHIVED.mark}</Badge>}
    </div>
  );
}
