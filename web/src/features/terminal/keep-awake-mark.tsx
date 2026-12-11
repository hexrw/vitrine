// The mark of a session kept awake (Keep awake, in its menu): on its row and its terminal's bar,
// saying what it means in its tooltip and to a screen reader. Nothing when it is not.
import { Coffee } from 'lucide-react';
import { cn } from '@/lib/utils';

export function KeepAwakeMark({ label, className }: { label: string | null; className?: string }) {
  if (!label) return null;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-keep-awake-mark=""
      className={cn('inline-flex shrink-0 items-center text-muted-foreground', className)}
    >
      <Coffee aria-hidden="true" className="size-3.5 shrink-0" />
    </span>
  );
}
