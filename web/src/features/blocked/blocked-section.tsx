// "Blocked" on a session's page (docs/blocked.md): everything it tried and was refused, grouped by
// what, newest first. Nothing is drawn for a session that was refused nothing.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { sessionBlockedQuery } from '@/api/blocked';
import { GROUP_HEADING } from '@/components/page-group';
import { useNow } from '@/hooks/use-now';
import { REFUSED } from '@/lib/glossary-blocked';
import { BlockedGroups } from './blocked-groups';

export const BLOCKED_ANCHOR = 'blocked';

export function BlockedSection({ sessionId }: { sessionId: string }) {
  const now = useNow();
  const { data } = useQuery(sessionBlockedQuery(sessionId));
  if (!data || data.total === 0) return null;
  return (
    <section
      id={BLOCKED_ANCHOR}
      aria-labelledby="session-blocked"
      data-blocked-section=""
      className="mt-4 min-w-0 scroll-mt-16"
    >
      <h2 id="session-blocked" className={GROUP_HEADING}>
        <span>{REFUSED.section}</span>
        <span className="fact font-normal">{data.total}</span>
        <Link
          to="/blocked"
          className="ml-auto font-normal text-link text-xs no-underline hover:underline"
        >
          {REFUSED.across}
        </Link>
      </h2>
      <BlockedGroups events={data.events} now={now} />
    </section>
  );
}
