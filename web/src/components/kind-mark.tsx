// What a session runs in, where it is not a terminal (docs/web.md, "A session's page by kind"): a
// quiet icon on its Sessions row and its board card, and a line under its folder on its page.
// Nothing for a session in a terminal. The rule and the words: lib/session-kind.ts.
import type { HostedSession } from '@shared/types';
import { MessageSquareCode } from 'lucide-react';
import { kindMark, runsInLine } from '@/lib/session-kind';
import { cn } from '@/lib/utils';

type OfKind = Partial<Pick<HostedSession, 'backing'>>;

export function KindMark({ session, className }: { session: OfKind; className?: string }) {
  const label = kindMark(session);
  if (!label) return null;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-kind-mark=""
      className={cn('inline-flex shrink-0 items-center text-muted-foreground', className)}
    >
      <MessageSquareCode aria-hidden="true" className="size-3.5 shrink-0" />
    </span>
  );
}

export function KindLine({ session, className }: { session: OfKind; className?: string }) {
  const line = runsInLine(session);
  if (!line) return null;
  return (
    <p
      className={cn('flex min-w-0 items-center gap-2 text-muted-foreground text-xs', className)}
      data-testid="session-runs-in"
    >
      <MessageSquareCode aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{line}</span>
    </p>
  );
}
