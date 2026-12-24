// In the prompt box's place for a session that cannot be typed into here: why, and the way on
// (lib/session-can.ts). One that ended elsewhere offers Continue in Vitrine with what its first
// message costs; one that still runs there shows it disabled, since it is closed there first.
import type { HostedSession, LiveWhere, Session } from '@shared/types';
import { ContinueButton } from '@/features/session/continue-button';
import { useSessionCan } from '@/features/session/use-continue-here';
import { sessionCan } from '@/lib/session-can';

export function CannotType({
  hosted,
  session,
  liveWhere = null,
}: {
  /** Vitrine's record, whose Claude session runs elsewhere; null when it has none. */
  hosted: HostedSession | null;
  /** The Claude session, where the page has it (its own page). */
  session: Session | null;
  liveWhere?: LiveWhere | null;
}) {
  const known = useSessionCan(hosted ? null : session, liveWhere);
  const can = hosted ? sessionCan({ hosted }) : known.can;
  if (!can?.type) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1" data-cannot-type={can.place}>
      <p role="status" className="min-w-0 flex-[1_1_14rem] text-muted-foreground text-xs leading-5">
        {can.type}
        {known.cost && <span className="text-waiting-ink"> {known.cost}</span>}
      </p>
      {session && <ContinueButton session={session} can={can} />}
    </div>
  );
}
