// One linked computer's sessions as plain rows (docs/computers.md): the title, which opens the
// session on its own computer in a new tab, its state's mark, what it waits for, and where it is.
// While that computer cannot be reached the rows are those it had last: in grey, under "last seen".
// The first few stand; the rest are a press away.
import type { ComputersResponse, LinkedComputer } from '@shared/types';
import { ArrowUpRight } from 'lucide-react';
import { useId, useState } from 'react';
import { Line, lineClass } from '@/components/line';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { type ComputerRow, firstRows, lastSeenOf, rowsOf } from '@/lib/computers';
import { ASKING } from '@/lib/glossary';
import { COMPUTERS } from '@/lib/glossary-computers';
import { cn } from '@/lib/utils';

export function ComputerSessions({
  computer,
  list,
  when,
}: {
  computer: LinkedComputer;
  /** The answer it came in: two computers of one name are told apart by it. */
  list: Pick<ComputersResponse, 'self' | 'computers'>;
  /** A moment in words (whenLabel). */
  when: (ms: number) => string;
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  // It sees this computer and not the reverse: there is nothing to show.
  if (computer.state === 'inward') return null;
  const rows = rowsOf(computer, list);
  const shown = all ? rows : firstRows(rows);
  const lastSeenAt = lastSeenOf(computer);
  return (
    <section
      aria-labelledby={id}
      className="grid min-w-0 gap-1"
      data-computer-sessions={computer.id}
    >
      <h3 id={id} className="font-semibold text-muted-foreground text-xs">
        {lastSeenAt === null ? COMPUTERS.sessions : COMPUTERS.sessionsAsOf(when(lastSeenAt))}
      </h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {computer.state === 'live' || lastSeenAt !== null
            ? COMPUTERS.noSessions
            : COMPUTERS.notHeard}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground text-xs">
            {COMPUTERS.sessionsHint(rows[0]?.computer ?? computer.name)}
          </p>
          <ul className="-mx-1 grid">
            {shown.map((row) => (
              <SessionRow key={row.id} row={row} />
            ))}
          </ul>
          {rows.length > firstRows(rows).length && (
            <Button
              variant="link"
              size="sm"
              aria-expanded={all}
              onClick={() => setAll(!all)}
              className="h-auto justify-self-start p-0 text-link text-xs phone:min-h-11"
            >
              {all ? COMPUTERS.showFewer : COMPUTERS.showAll(rows.length)}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function SessionRow({ row }: { row: ComputerRow }) {
  const dim = row.lastSeenAt !== null;
  const { project, branch } = row.session;
  // What it waits for, when Claude Code says it; "Asking now" too where its state does not say so.
  const says =
    row.state === 'needs' && row.waitingFor
      ? `${row.stateWord}: ${row.waitingFor}`
      : row.needsYou && row.state !== 'needs'
        ? `${ASKING}, ${row.stateWord}`
        : row.stateWord;
  // Two lines for one that asks, as in every list; the others say where they are at the right.
  const asks = row.needsYou && !dim;
  const place = [project, branch].filter(Boolean).join(' · ');
  const line = (
    <Line
      mark={<StatusDot status={dim ? 'ended' : asks ? 'waiting' : row.dot} />}
      second={asks ? [says, place].filter(Boolean).join(' · ') : undefined}
      tone="waiting"
      quiet={says}
      facts={
        <>
          {!asks && place && (
            <span title={place} className="max-w-60 truncate phone:hidden">
              {place}
            </span>
          )}
          {row.href && <ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />}
        </>
      }
    >
      <span title={row.title} className={cn(dim && 'text-muted-foreground')}>
        {row.title}
      </span>
    </Line>
  );
  return (
    <li data-computer-row={row.id} data-state={row.state} data-dim={dim || undefined}>
      {row.href ? (
        <a
          href={row.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={COMPUTERS.opensOn(row.title, row.computer)}
          className={lineClass({ two: asks })}
        >
          {line}
        </a>
      ) : (
        <div className={lineClass({ two: asks })}>{line}</div>
      )}
    </li>
  );
}
