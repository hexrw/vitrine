import type { SessionStatus } from '@shared/types';
import { cn } from '@/lib/utils';

const COLOR: Record<SessionStatus, string> = {
  busy: 'bg-busy',
  waiting: 'bg-waiting',
  idle: 'bg-idle',
  ended: 'bg-ended',
};

export function StatusDot({ status, className }: { status: SessionStatus; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-[9px] shrink-0 rounded-full', COLOR[status], className)}
    />
  );
}
