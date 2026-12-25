// The notice strip at the top of a session's page and its terminal: the unread warnings about the
// session in the Inbox, newest first, each with Dismiss. It asks for them only when the session's
// card says one is there, so a calm session costs nothing.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { BellRing, X } from 'lucide-react';
import { useDismiss } from '@/api/inbox';
import { boardQuery, inboxQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { orToast } from '@/features/errors/or-toast';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { INBOX, kindLabel } from '@/lib/glossary-inbox';
import { stripNotices } from '@/lib/inbox';
import { cn } from '@/lib/utils';

const SHOWN = 2;

function Notices({ sessionId, className }: { sessionId: string; className?: string }) {
  const now = useNow();
  const list = useQuery(inboxQuery(sessionId)).data?.notifications;
  const dismiss = useDismiss();
  const notices = list ? stripNotices(list, sessionId) : [];
  if (notices.length === 0) return null;
  const more = notices.length - SHOWN;
  return (
    <section
      aria-label={INBOX.strip}
      data-notice-strip=""
      className={cn(
        'grid gap-1 rounded-xl border border-destructive/25 bg-destructive/[0.06] px-3 py-1.5 text-sm',
        className,
      )}
    >
      {notices.slice(0, SHOWN).map((n) => (
        <div key={n.id} className="flex min-w-0 items-center gap-2">
          <BellRing aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          <p className="min-w-0 flex-1 truncate" title={n.title}>
            <span className="sr-only">
              {INBOX.severityWord.warning}, {kindLabel(n.kind)}:{' '}
            </span>
            {n.title}
          </p>
          <span className="shrink-0 text-muted-foreground text-xs max-sm:hidden">
            {ago(n.latestAt, now)}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 pointer-coarse:size-11"
            aria-label={`${INBOX.dismiss}: ${n.title}`}
            title={INBOX.dismiss}
            disabled={dismiss.isPending}
            onClick={() => orToast(dismiss.mutateAsync([n.id]), INBOX.failed)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ))}
      {more > 0 && (
        <Link
          to="/inbox"
          search={{ severity: 'warning' }}
          className="justify-self-start text-link text-xs no-underline hover:underline"
        >
          {INBOX.stripMore(more)}
        </Link>
      )}
    </section>
  );
}

/** The strip for a session the board knows, by its Claude session id; nothing when calm. */
export function NoticeStrip({
  sessionId,
  className,
}: {
  sessionId: string | null | undefined;
  className?: string;
}) {
  const warning = useQuery({
    ...boardQuery,
    select: (board) =>
      sessionId ? board.sessions.find((s) => s.id === sessionId)?.inbox?.warning === true : false,
  }).data;
  if (!sessionId || !warning) return null;
  return <Notices sessionId={sessionId} className={className} />;
}
