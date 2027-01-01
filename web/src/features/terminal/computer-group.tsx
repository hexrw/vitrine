// The sessions of another computer in the Sessions list, after this computer's own: a heading per
// computer that folds, then a card each (session-card.tsx) as this computer's own. A card leads to
// the session where it runs, in a new tab: nothing here acts on it, so it has no menu and is never
// chosen or dragged. While that computer cannot be reached its cards are those it had last, their
// titles in grey, and the heading says when that was. Which rows, and in what order:
// lib/computer-rows.ts.
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { LongTitle } from '@/components/long-mark';
import { computerState, type ComputerGroup as Group } from '@/lib/computer-rows';
import { ago } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { GROUPS, TERMINAL } from '@/lib/glossary-terminal';
import { cn } from '@/lib/utils';
import { CardFace, cardLink, cardTint, HEADING } from './session-card';
import { StateMark } from './state-mark';

export function ComputerGroup({
  group,
  now,
  onToggle,
}: {
  group: Group;
  now: number;
  onToggle: () => void;
}) {
  const away = group.lastSeenAt !== null;
  const name = GROUPS.onComputer(group.computer);
  return (
    <section aria-label={name} data-group={group.key} className="mt-3 first:mt-0">
      <h2
        data-group-row=""
        className="sticky top-0 z-[2] flex items-center rounded-(--list-radius) bg-sidebar"
      >
        <button
          type="button"
          aria-expanded={!group.collapsed}
          data-group-heading={group.key}
          onClick={onToggle}
          className={HEADING}
        >
          <span className="min-w-0 truncate font-semibold">{name}</span>
          <span className="shrink-0 tabular-nums">
            <span className="sr-only">, </span>
            {group.rows.length}
            <span className="sr-only"> {group.rows.length === 1 ? 'session' : 'sessions'}</span>
          </span>
          <ChevronRight
            aria-hidden="true"
            className={cn('size-3 shrink-0', !group.collapsed && 'rotate-90')}
          />
          {group.collapsed && group.needs > 0 && (
            <span className="ml-auto shrink-0 text-waiting-ink text-xs">
              <span className="sr-only">, </span>
              {TERMINAL.needCount(group.needs)}
            </span>
          )}
          {group.lastSeenAt !== null && (
            <span
              title={whenLabel(group.lastSeenAt, now)}
              className="ml-auto min-w-0 shrink-[9] truncate text-muted-foreground text-xs"
            >
              <span className="sr-only">, </span>
              {GROUPS.lastSeen(ago(group.lastSeenAt, now))}
            </span>
          )}
        </button>
      </h2>
      {!group.collapsed && (
        <ul aria-label={name} className="grid gap-(--session-gap)">
          {group.rows.map((row) => {
            const state = computerState(row);
            const asks = state === 'needs';
            const word = asks ? TERMINAL.state.needs : (row.word ?? TERMINAL.state[state]);
            // Its icon stays with its own computer: the letter and the colour its key gives.
            const mark = { icon: null, label: row.title, seed: row.key };
            const look = cn('session-card', cardLink(asks));
            const card = (
              <CardFace
                mark={mark}
                state={<StateMark state={state} label={word} />}
                second={asks ? [word, row.waitingFor].filter(Boolean).join(': ') : undefined}
                tone="waiting"
                quiet={word}
                age={
                  row.href && (
                    <>
                      <ArrowUpRight aria-hidden="true" className="ml-auto size-3" />
                      <span className="sr-only">, {GROUPS.newTab}</span>
                    </>
                  )
                }
              >
                <LongTitle long={row.long || null}>
                  <span title={row.title} className={cn(away && 'text-muted-foreground')}>
                    {row.title}
                  </span>
                </LongTitle>
              </CardFace>
            );
            return (
              <li key={row.key} data-computer-row={row.key}>
                {row.href ? (
                  <a
                    href={row.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-computer-link=""
                    data-needs={asks}
                    data-long={row.long}
                    style={cardTint(mark)}
                    className={look}
                  >
                    {card}
                  </a>
                ) : (
                  <div
                    data-needs={asks}
                    data-long={row.long}
                    style={cardTint(mark)}
                    className={look}
                  >
                    {card}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
