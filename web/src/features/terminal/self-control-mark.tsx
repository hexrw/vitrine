// The mark of a session that asked to go to sleep or to be archived once its turn has ended
// (docs/sessions.md, "A session ends itself"), on its row and in its bar: a quiet icon and a few
// words; its tooltip and accessible name say it in full, with the why it gave. Nothing when it asked
// for nothing. Cancel is in the session's menu and on its page. The words: lib/self-control.ts.
import type { HostedSession } from '@shared/types';
import { Archive, Moon } from 'lucide-react';
import { selfControlMark } from '@/lib/self-control';
import { cn } from '@/lib/utils';

export function SelfControlMark({
  session,
  className,
}: {
  session: Pick<HostedSession, 'selfControl'>;
  className?: string;
}) {
  const mark = selfControlMark(session);
  if (!mark) return null;
  const Icon = mark.action === 'archive' ? Archive : Moon;
  return (
    <span
      role="img"
      aria-label={mark.label}
      title={mark.label}
      data-self-control={mark.action}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-muted-foreground text-xs',
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{mark.short}</span>
    </span>
  );
}
