// This machine's load in full, on Storage and backup and in the panel of the rail's mark: the level
// with its numbers, whether starts are held, the busiest programs that sessions started, and the
// last hour (docs/machine.md, "Its load").
import { loadNumbers } from '@shared/load-words';
import type { LoadProcess } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { machineLoadDetailQuery } from '@/api/machine-load';
import { LINE_GRID, Line } from '@/components/line';
import { GROUP } from '@/components/page-group';
import { StateShape } from '@/components/state-shape';
import { Skeleton } from '@/components/ui/skeleton';
import { clockTime } from '@/lib/format';
import { LOAD } from '@/lib/glossary-load';
import { hourWords } from '@/lib/machine-load';
import type { Shape } from '@/lib/state-shape';
import { cn } from '@/lib/utils';

const SHAPE = { fine: 'done', strained: 'working', critical: 'failed' } as const satisfies Record<
  string,
  Shape
>;

const TEXT = 'px-3 py-2 text-sm [overflow-wrap:anywhere]';

function Busy({ process }: { process: LoadProcess }) {
  const link = 'truncate text-muted-foreground underline-offset-2 hover:underline';
  return (
    <li className={cn(LINE_GRID, 'min-h-(--row-h) pointer-coarse:min-h-11')}>
      <Line facts={<span className="tabular-nums">{Math.round(process.cpu)} %</span>}>
        <span className="font-mono text-xs">{process.command}</span>{' '}
        {process.hosted ? (
          <Link to="/sessions/{-$id}" params={{ id: process.hosted }} className={link}>
            {process.name}
          </Link>
        ) : (
          <Link to="/s/$id" params={{ id: process.session }} className={link}>
            {process.name}
          </Link>
        )}
      </Line>
    </li>
  );
}

export function MachineLoadView() {
  const { data, error } = useQuery(machineLoadDetailQuery);
  if (error) return <p className={TEXT}>{LOAD.failed}</p>;
  if (!data) return <Skeleton role="status" aria-label={LOAD.title} className="h-20 rounded-xl" />;
  const { load, history = [], top } = data;
  return (
    <div className={GROUP} data-machine-load={load.level ?? 'unknown'}>
      <div className={TEXT}>
        {load.level === null ? (
          <p>{LOAD.unknown}</p>
        ) : (
          <>
            <p className="flex items-center gap-2 font-medium">
              <StateShape shape={SHAPE[load.level]} />
              {load.since === null
                ? LOAD.level[load.level]
                : LOAD.since(load.level, clockTime(load.since))}
            </p>
            <p className="text-muted-foreground">{loadNumbers(load)}</p>
          </>
        )}
        {load.heldSince !== null && <p className="mt-1">{LOAD.held(clockTime(load.heldSince))}</p>}
      </div>
      <div className="py-1.5">
        <p className="px-3 text-muted-foreground text-xs">{LOAD.busiest}</p>
        {top?.length ? (
          <ul aria-label={LOAD.busiest} className="px-1">
            {top.map((p, i) => (
              // Two of one program in one session are two lines.
              // biome-ignore lint/suspicious/noArrayIndexKey: a list of three, read anew each time
              <Busy key={i} process={p} />
            ))}
          </ul>
        ) : (
          <p className="px-3 text-sm">{top === null ? LOAD.notRead : LOAD.noneBusy}</p>
        )}
      </div>
      <p className={TEXT} data-load-hour="">
        <span className="text-muted-foreground">{LOAD.hour}:</span>{' '}
        {hourWords(history, (at) => clockTime(at))}
      </p>
    </div>
  );
}
