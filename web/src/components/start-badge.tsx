// The badge of a session started with a permission mode that lets Claude act without asking
// (bypassPermissions, dontAsk): on its Sessions row and its page, read from the start options
// kept with it (src/shared/start-options.ts). The rule: lib/start-options.ts.

import { startSummary } from '@shared/start-options';
import type { HostedStartOptions } from '@shared/types';
import { ShieldOff } from 'lucide-react';
import { TERMINAL } from '@/lib/glossary-terminal';
import { sessionStartBadge } from '@/lib/start-options';
import { cn } from '@/lib/utils';

export function StartBadge({
  options,
  className,
}: {
  /** Undefined from an older server or daemon that does not send them. */
  options: HostedStartOptions | null | undefined;
  className?: string;
}) {
  const label = sessionStartBadge({ startOptions: options });
  if (!label) return null;
  return (
    <span
      role="img"
      aria-label={`${label}: ${TERMINAL.startBadgeAbout}`}
      title={TERMINAL.startBadgeAbout}
      data-start-badge=""
      className={cn(
        'inline-flex shrink-0 items-center gap-1 font-medium text-destructive text-xs',
        className,
      )}
    >
      <ShieldOff aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{label}</span>
    </span>
  );
}

/** A session's start options in one line, its badge first: on its page. Nothing when none. */
export function StartOptionsLine({
  options,
  className,
}: {
  options: HostedStartOptions | null | undefined;
  className?: string;
}) {
  if (!options) return null;
  return (
    <p
      className={cn('flex min-w-0 items-center gap-2 text-muted-foreground text-xs', className)}
      data-testid="session-start-options"
    >
      <StartBadge options={options} />
      <span className="truncate">
        {TERMINAL.startOptions}: {startSummary(options)}
      </span>
    </p>
  );
}
