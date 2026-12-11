// The mark of a session whose permission prompts are accepted by themselves (Settings, Permission
// prompts; docs/chat.md): on its row and its terminal's bar, with how many were. Nothing when off.
import type { HostedAutoAccept } from '@shared/types';
import { ShieldCheck } from 'lucide-react';
import { AUTO } from '@/lib/glossary-terminal';
import { cn } from '@/lib/utils';

export function AutoAcceptMark({
  auto,
  className,
}: {
  auto: HostedAutoAccept | null | undefined;
  className?: string;
}) {
  if (!auto?.on) return null;
  const label = AUTO.mark(auto.count);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-auto-accept-mark={auto.count}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-waiting-ink text-xs tabular-nums',
        className,
      )}
    >
      <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" />
      {auto.count > 0 && <span aria-hidden="true">{auto.count}</span>}
    </span>
  );
}
