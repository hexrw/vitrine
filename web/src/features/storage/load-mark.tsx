// This machine's load on the rail's foot, beside the heavy slot's mark (components/app-sidebar.tsx):
// only while it is strained or critical, each with its own drawing and the load as a number. It
// opens the numbers, the busiest programs and the last hour; Storage and backup has the same.
import { loadNumber, loadWords } from '@shared/load-words';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Gauge, OctagonAlert } from 'lucide-react';
import { useState } from 'react';
import { machineLoadQuery } from '@/api/machine-load';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMode } from '@/hooks/use-mode';
import { LOAD } from '@/lib/glossary-load';
import { markLevel } from '@/lib/machine-load';
import { settingsGroupShows } from '@/lib/modes';
import { cn } from '@/lib/utils';
import { MachineLoadView } from './machine-load';

export default function LoadMark({ className }: { className?: string }) {
  const load = useQuery({ ...machineLoadQuery, retry: false }).data?.load;
  const [open, setOpen] = useState(false);
  const settings = settingsGroupShows('load', useMode().ctx);
  const level = markLevel(load);
  // Open, it stays until it is closed, also when the machine is fine again meanwhile.
  if (!load || !(level || open)) return null;
  const name = LOAD.mark(load.level ?? 'fine', loadWords(load));
  const Icon = level === 'critical' ? OctagonAlert : Gauge;
  return (
    <li className="flex">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-load-mark={load.level ?? 'unknown'}
            aria-label={name}
            title={name}
            className={cn(
              className,
              'h-[2.5rem] flex-col gap-0.5',
              level === 'critical' && 'text-destructive',
            )}
          >
            <Icon aria-hidden="true" />
            {load.load1 !== null && (
              <span className="font-mono text-[0.6875rem] leading-none tabular-nums">
                {loadNumber(load.load1)}
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="right"
          align="end"
          collisionPadding={8}
          aria-label={LOAD.title}
          className="grid max-h-[min(36rem,calc(100dvh-1rem))] w-[min(23rem,calc(100vw-1rem))] gap-2 overflow-y-auto p-2"
        >
          <p className="px-1 pt-1 font-medium text-sm">{LOAD.title}</p>
          <MachineLoadView />
          {settings && (
            <Link
              to="/settings"
              search={{ group: 'load' }}
              onClick={() => setOpen(false)}
              className="flex min-h-7 items-center px-1 text-xs pointer-coarse:min-h-11"
            >
              {LOAD.settings}
            </Link>
          )}
        </PopoverContent>
      </Popover>
    </li>
  );
}
