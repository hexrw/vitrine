// The routines as lines, under their headings (lib/routines.ts, routineGroups): the last run's
// outcome in the gutter, the name, what that run did, and at the right when it runs next; 32 px a
// line, and a second one only for what waits on the owner. In a list wide enough the rule has a
// column of its own. Each line opens its detail, and has its menu.
import type { RoutineView } from '@shared/types';
import type { ReactNode } from 'react';
import { LINE_GRID, Line } from '@/components/line';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { StateShape } from '@/components/state-shape';
import { type RoutineFormat, type RoutineGroup, routineRow } from '@/lib/routines';
import { cn } from '@/lib/utils';

/** The line of a routine, to put the focus on. */
export const lineOf = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-routine-line="${CSS.escape(id)}"]`);

export function RoutineList({
  groups,
  current,
  now,
  fmt,
  phone,
  menu,
  onOpen,
  under,
}: {
  groups: readonly RoutineGroup<RoutineView>[];
  /** The routine whose detail shows. */
  current: string | null;
  now: number;
  fmt: RoutineFormat;
  /** What the last run did takes a second line of its own. */
  phone: boolean;
  menu: RowMenuControl<RoutineView>;
  onOpen: (r: RoutineView, by: 'pointer' | 'key') => void;
  /** The open line's detail, where it stands under its line; null where it has its own place. */
  under: ReactNode;
}) {
  return groups.map((group) => (
    <section
      key={group.key}
      aria-labelledby={`routines-${group.key}`}
      data-routine-group={group.key}
    >
      <h2
        id={`routines-${group.key}`}
        className="flex items-center gap-1.5 px-1 pt-2 pb-1 font-semibold text-muted-foreground text-xs"
      >
        {group.label}
        <span className="fact font-normal">{group.routines.length}</span>
      </h2>
      <ul>
        {group.routines.map((r) => (
          <RoutineLine
            key={r.id}
            r={r}
            open={r.id === current}
            now={now}
            fmt={fmt}
            phone={phone}
            menu={menu}
            onOpen={onOpen}
          >
            {r.id === current && under}
          </RoutineLine>
        ))}
      </ul>
    </section>
  ));
}

function RoutineLine({
  r,
  open,
  now,
  fmt,
  phone,
  menu,
  onOpen,
  children,
}: {
  r: RoutineView;
  open: boolean;
  now: number;
  fmt: RoutineFormat;
  phone: boolean;
  menu: RowMenuControl<RoutineView>;
  onOpen: (r: RoutineView, by: 'pointer' | 'key') => void;
  children?: ReactNode;
}) {
  const row = routineRow(r, now, fmt);
  // What the last run did stands beside the name, unless the line says what waits; a phone has no
  // room there, so it goes under it.
  const waits = row.second?.tone === 'waiting';
  const second =
    phone && !waits
      ? { text: [row.said, row.second?.text].filter(Boolean).join(' · '), tone: 'plain' as const }
      : row.second;
  const beside = !phone && !waits;
  return (
    <li data-routine={r.id} data-needs-owner={row.needsOwner ? '' : undefined}>
      <div
        className={cn(
          'group/row relative flex items-center rounded-sm',
          open ? 'bg-fill-strong' : 'hover:bg-fill',
        )}
        {...menu.triggers(r)}
      >
        <button
          type="button"
          data-routine-line={r.id}
          aria-current={open ? 'true' : undefined}
          title={[row.name, row.rule, row.last, row.next].join('\n')}
          // Enter and the space bar click with no detail: the keys go on into the detail.
          onClick={(event) => onOpen(r, event.detail === 0 ? 'key' : 'pointer')}
          className={cn(
            LINE_GRID,
            'flex-1 rounded-sm outline-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:pr-12',
            second ? 'min-h-(--row-two-h)' : 'min-h-8 pointer-coarse:min-h-11',
          )}
        >
          <Line
            mark={<StateShape shape={row.mark.shape} label={row.mark.label} />}
            second={second?.text}
            tone={second?.tone}
            // The next run's place is the menu's on hover and focus: a finger has both.
            facts={
              <span className="flex items-center gap-3">
                <span className="hidden w-48 truncate @2xl/routines:block">{row.rule}</span>
                {row.mode && <span data-routine-mode="">{row.mode}</span>}
                <span
                  data-routine-next=""
                  className="min-w-12 text-right pointer-fine:group-focus-within/row:opacity-0 pointer-fine:group-hover/row:opacity-0 group-has-[[data-row-more][data-state=open]]/row:opacity-0"
                >
                  {row.nextShort}
                </span>
              </span>
            }
          >
            <span className="flex min-w-0 items-baseline gap-2">
              <span
                data-routine-name=""
                className={cn('truncate', beside ? 'w-2/5 shrink-0' : 'min-w-0')}
              >
                {row.name}
              </span>
              {beside && (
                <span
                  data-routine-said=""
                  className="min-w-0 truncate text-muted-foreground text-xs"
                >
                  {row.said}
                </span>
              )}
            </span>
          </Line>
        </button>
        <MoreButton
          name={r.name}
          expanded={menu.isOpenFor(r)}
          onOpen={(button) => menu.openAt(r, button, 'button')}
          className="absolute top-1 right-1 size-6 opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:opacity-100"
        />
      </div>
      {children}
    </li>
  );
}
