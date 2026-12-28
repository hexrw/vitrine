// One linked computer's sessions as plain rows (docs/computers.md): the title, which opens the
// session on its own computer in a new tab, its state, what it waits for, and where it is. While
// that computer cannot be reached the rows are those it had last: dimmed, under "last seen". The
// first few stand; the rest are a press away.
import type { ComputersResponse, LinkedComputer } from '@shared/types';
import { ExternalLink } from 'lucide-react';
import { useId, useState } from 'react';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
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
    <section aria-labelledby={id} className="grid gap-1.5" data-computer-sessions={computer.id}>
      <h3 id={id} className="font-medium text-sm">
        {lastSeenAt === null ? COMPUTERS.sessions : COMPUTERS.sessionsAsOf(when(lastSeenAt))}
      </h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {computer.state === 'live' || lastSeenAt !== null
            ? COMPUTERS.noSessions
            : COMPUTERS.notHeard}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {COMPUTERS.sessionsHint(rows[0]?.computer ?? computer.name)}
          </p>
          <ul className="divide-y">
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
              className="h-auto justify-self-start p-0 text-link text-sm phone:min-h-11"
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
  return (
    <li
      className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm phone:min-h-11"
      data-computer-row={row.id}
      data-state={row.state}
      data-dim={dim || undefined}
    >
      <StatusDot status={dim ? 'ended' : row.dot} />
      <span className="min-w-0 flex-[1_1_14rem]">
        {row.href ? (
          <a
            href={row.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={COMPUTERS.opensOn(row.title, row.computer)}
            className={cn('break-words', dim ? 'text-muted-foreground' : 'text-link')}
          >
            {row.title}
            <ExternalLink aria-hidden="true" className="ml-1.5 inline size-3.5 align-[-0.125em]" />
          </a>
        ) : (
          <span className={cn('break-words', dim && 'text-muted-foreground')}>{row.title}</span>
        )}
        <span className="block break-words text-muted-foreground">
          {[row.computer, project, branch].filter(Boolean).join(' · ')}
        </span>
      </span>
      {/* What it waits for, when Claude Code says it; the badge only where the state does not. */}
      {row.needsYou && row.state !== 'needs' && <Badge variant="outline">{ASKING}</Badge>}
      <span className="text-muted-foreground">
        {row.state === 'needs' && row.waitingFor
          ? `${row.stateWord}: ${row.waitingFor}`
          : row.stateWord}
      </span>
    </li>
  );
}
