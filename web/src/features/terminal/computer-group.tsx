// The sessions of another computer in the Sessions list, after this computer's own: a heading per
// computer that folds, then a line each (components/line.tsx) with its state's mark and its title. A
// line leads to the session where it runs, in a new tab: nothing here acts on it, so it has no menu
// and is never chosen or dragged. Which rows, and in what order: lib/computer-rows.ts.
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { Line, lineClass } from '@/components/line';
import { computerState, type ComputerGroup as Group } from '@/lib/computer-rows';
import { GROUPS, TERMINAL } from '@/lib/glossary-terminal';
import { cn } from '@/lib/utils';
import { StateMark } from './state-mark';

export function ComputerGroup({ group, onToggle }: { group: Group; onToggle: () => void }) {
  const name = GROUPS.onComputer(group.computer);
  return (
    <section aria-label={name} data-group={group.key} className="mt-2 first:mt-0">
      <h2
        data-group-row=""
        className="sticky top-0 z-[2] flex items-center rounded-(--list-radius) bg-sidebar phone:bg-background"
      >
        <button
          type="button"
          aria-expanded={!group.collapsed}
          data-group-heading={group.key}
          onClick={onToggle}
          className="flex h-(--row-h) min-w-0 flex-1 items-center gap-1 rounded-(--list-radius) pr-2 pl-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11"
        >
          <span aria-hidden="true" className="grid w-(--gutter-w) shrink-0 place-items-center">
            <ChevronRight
              className={cn('size-3 text-muted-foreground', !group.collapsed && 'rotate-90')}
            />
          </span>
          <span className="min-w-0 truncate font-semibold">{name}</span>
          <span className="fact ml-0.5 shrink-0">
            <span className="sr-only">, </span>
            {group.rows.length}
            <span className="sr-only"> {group.rows.length === 1 ? 'session' : 'sessions'}</span>
          </span>
          {group.collapsed && group.needs > 0 && (
            <span className="ml-auto shrink-0 text-waiting-ink text-xs">
              <span className="sr-only">, </span>
              {TERMINAL.needCount(group.needs)}
            </span>
          )}
        </button>
      </h2>
      {!group.collapsed && (
        <ul aria-label={name} className="grid">
          {group.rows.map((row) => {
            const state = computerState(row);
            const word = TERMINAL.state[state];
            const asks = state === 'needs';
            return (
              <li key={row.key} data-computer-row={row.key}>
                <a
                  href={row.href}
                  target="_blank"
                  rel="noreferrer"
                  data-computer-link=""
                  className={lineClass({ two: asks })}
                >
                  <Line
                    mark={<StateMark state={state} label={word} />}
                    second={asks ? word : undefined}
                    tone="waiting"
                    quiet={word}
                    facts={
                      <>
                        <ArrowUpRight aria-hidden="true" className="size-3" />
                        <span className="sr-only">, {GROUPS.newTab}</span>
                      </>
                    }
                  >
                    <span title={row.title}>{row.title}</span>
                  </Line>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
