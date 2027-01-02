// Over the Sessions list while every long-living session is paused (docs/long-living.md): that they
// are, and the way back.
import { Pause } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LONG } from '@/lib/glossary-terminal';

export function PausedAll({
  all,
  shown,
}: {
  all: { paused: boolean; set: (paused: boolean) => void };
  /** There is a long-living session. */
  shown: boolean;
}) {
  if (!shown || !all.paused) return null;
  return (
    <div
      role="status"
      data-long-paused=""
      className="mx-3 my-1 flex items-center gap-2 text-muted-foreground text-xs"
    >
      <Pause aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">{LONG.allPaused}</span>
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-2 pointer-coarse:min-h-11"
        onClick={() => all.set(false)}
      >
        {LONG.goOnShort}
      </Button>
    </div>
  );
}
