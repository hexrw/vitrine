// Over the terminal, the chat's send confirm as a notice (cold-confirm.tsx has the rule's hooks):
// while the session's prompt cache is gone and its context is larger than the owner's threshold, it
// says what the next message costs, with the session's Compact and Dismiss. It never takes the
// focus or the keys: typing in the terminal goes on. It goes once a message is sent (the session
// works), when dismissed, or when the condition ends; dismissed, it stays away for that cache and
// that context, until either changes.
import type { HostedSession } from '@shared/types';
import { FoldVertical, Hourglass } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useColdSend, useCompactAction } from '@/features/chat/cold-confirm';
import { COLD } from '@/lib/glossary-context';
import { cn } from '@/lib/utils';

/** Dismissed notices, by session: the cache and context they were dismissed for. */
const dismissed = new Map<string, string>();

export function ColdNotice({ session, className }: { session: HostedSession; className?: string }) {
  const { ask, words } = useColdSend(session);
  const compact = useCompactAction();
  const key = `${session.cache?.expiresAt ?? 0}:${session.context?.tokens ?? 0}`;
  const [, setShown] = useState(0);
  const working = session.status === 'busy';
  // A message sent (the session works): gone for that cache and context, as if dismissed.
  useEffect(() => {
    if (ask && working) dismissed.set(session.id, key);
  }, [ask, working, session.id, key]);
  if (!ask || working || dismissed.get(session.id) === key) return null;
  return (
    <section
      aria-label={COLD.noticeName}
      data-cold-notice=""
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-waiting-ink/25 bg-waiting-ink/[0.06] px-3 py-1.5 text-sm',
        className,
      )}
    >
      <Hourglass aria-hidden="true" className="size-4 shrink-0 text-waiting-ink" />
      <p role="status" title={COLD.why} className="min-w-0 flex-1 font-medium">
        {words}
      </p>
      {compact && (
        <Button
          variant="outline"
          size="xs"
          className="pointer-coarse:h-11"
          disabled={compact.disabled !== null}
          title={compact.disabled ?? compact.label}
          onClick={compact.run}
        >
          <FoldVertical aria-hidden="true" />
          {compact.label}
        </Button>
      )}
      <Button
        variant="ghost"
        size="xs"
        className="pointer-coarse:h-11"
        onClick={() => {
          dismissed.set(session.id, key);
          setShown((n) => n + 1);
        }}
      >
        {COLD.dismiss}
      </Button>
    </section>
  );
}
