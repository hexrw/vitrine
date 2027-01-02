// What the notice strip holds (notice-strip.tsx): the session's unread warnings in the Inbox, newest
// first, each with Dismiss.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { useDismiss } from '@/api/inbox';
import { inboxQuery } from '@/api/queries';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { orToast } from '@/features/errors/or-toast';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { INBOX, kindLabel } from '@/lib/glossary-inbox';
import { noticeMark, stripNotices } from '@/lib/inbox';
import { cn } from '@/lib/utils';

const SHOWN = 2;

export default function Notices({
  sessionId,
  className,
}: {
  sessionId: string;
  className?: string;
}) {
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
      className={cn('grid gap-1 rounded-md border bg-card px-3 py-1.5 text-sm', className)}
    >
      {notices.slice(0, SHOWN).map((n) => (
        <div key={n.id} className="flex min-w-0 items-center gap-2">
          <StateShape shape={noticeMark(n)} />
          <p className="min-w-0 flex-1 truncate" title={n.title}>
            <span className="sr-only">
              {INBOX.severityWord.warning}, {kindLabel(n.kind)}:{' '}
            </span>
            {n.title}
          </p>
          <span className="fact shrink-0 max-sm:hidden">{ago(n.latestAt, now)}</span>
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
          search={{ session: sessionId }}
          className="justify-self-start text-link text-xs no-underline hover:underline"
        >
          {INBOX.stripMore(more)}
        </Link>
      )}
    </section>
  );
}
