// In a branch's conversation, the line under the last message copied from its original (lastCopied
// in lib/call-fold.ts): where its own messages start, and the way to the session it came from.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { hostedSessionsQuery } from '@/api/hosted';
import { sessionQuery } from '@/api/queries';
import { CHAT } from '@/lib/glossary-chat';
import { THREADS } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';
import { type ThreadLink, threadLinks } from '@/lib/threads';

const NAME =
  'min-w-0 truncate text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-current pointer-coarse:py-3.5';

export function BranchedHere({
  sessionId,
  hosted,
}: {
  sessionId: string;
  hosted: HostedSession | null;
}) {
  // Both as their pages read them already: the sessions Vitrine runs, and the session's own page.
  const sessions = useQuery({ ...hostedSessionsQuery, enabled: false }).data?.sessions ?? [];
  const page = useQuery({ ...sessionQuery(sessionId), enabled: false }).data;
  const of = page?.branchOf;
  const from: ThreadLink | null = hosted
    ? threadLinks(hosted, sessions, hostedTitle).from
    : of
      ? { ...of, hosted: null }
      : null;
  if (!from) return null;
  return (
    <div
      data-branched-here=""
      className="mt-5 flex min-w-0 items-center gap-3 text-muted-foreground text-xs pointer-coarse:mt-2"
    >
      <span aria-hidden="true" className="h-px min-w-3 flex-1 bg-border" />
      <p className="flex min-w-0 max-w-[88%] items-center gap-1">
        <span className="shrink-0">{from.by === 'wake' ? CHAT.wokenHere : CHAT.branchedHere}</span>{' '}
        {from.title === null ? (
          <span className="min-w-0 truncate">{THREADS.unknown}</span>
        ) : from.hosted ? (
          <Link
            to="/sessions/{-$id}"
            params={{ id: from.hosted }}
            title={from.title}
            className={NAME}
          >
            {from.title}
          </Link>
        ) : (
          <Link to="/s/$id" params={{ id: from.id }} title={from.title} className={NAME}>
            {from.title}
          </Link>
        )}
      </p>
      <span aria-hidden="true" className="h-px min-w-3 flex-1 bg-border" />
    </div>
  );
}
