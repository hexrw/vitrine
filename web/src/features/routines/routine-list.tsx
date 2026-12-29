// The routines as rows (components/group-list.tsx), under their headings (lib/routines.ts,
// routineGroups): at the left the mark of the project it runs in, then the name and what the last
// run did, at the right that run's outcome and when it runs next; a second line only for what waits
// on the owner. In a list wide enough the rule has a column of its own. Each row opens its detail,
// and has its menu.
import type { RoutineView } from '@shared/types';
import { Repeat } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  GROUP_HEADING,
  GROUP_ROWS,
  GROUP_SECTION,
  KindSign,
  ROW_MORE,
  rowTint,
} from '@/components/group-list';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { StateShape } from '@/components/state-shape';
import { CardFace, cardLink } from '@/features/terminal/session-card';
import { useMarks } from '@/hooks/use-marks';
import type { MarkOf } from '@/lib/icons';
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
  const marks = useMarks();
  return groups.map((group) => (
    <section
      key={group.key}
      aria-labelledby={`routines-${group.key}`}
      data-routine-group={group.key}
      className={GROUP_SECTION}
    >
      <h2 id={`routines-${group.key}`} className={GROUP_HEADING}>
        {group.label}
        <span className="font-normal tabular-nums">{group.routines.length}</span>
      </h2>
      <ul className={GROUP_ROWS}>
        {group.routines.map((r) => (
          <RoutineLine
            key={r.id}
            r={r}
            mark={marks.project(r.projectId)}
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
  mark,
  open,
  now,
  fmt,
  phone,
  menu,
  onOpen,
  children,
}: {
  r: RoutineView;
  /** Its project's; null for one that runs in none. */
  mark: MarkOf | null;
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
        data-active={open}
        style={rowTint(mark)}
        className="group/row group-row flex items-center"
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
            cardLink(!!second?.text),
            'flex-1 [-webkit-touch-callout:none] pointer-coarse:pr-12',
          )}
        >
          <CardFace
            mark={mark}
            picked={mark === null && <KindSign icon={Repeat} />}
            state={<StateShape shape={row.mark.shape} label={row.mark.label} />}
            second={second?.text}
            tone={second?.tone}
            age={
              <span data-routine-next="" className="inline-block min-w-12">
                {row.nextShort}
              </span>
            }
          >
            <span className="flex min-w-0 items-baseline gap-2">
              <span
                data-routine-name=""
                className={cn(
                  'truncate',
                  beside ? 'w-1/2 shrink-0 @2xl/routines:w-2/5' : 'min-w-0 flex-1',
                )}
              >
                {row.name}
              </span>
              {beside && (
                <span
                  data-routine-said=""
                  className="min-w-0 flex-1 truncate font-normal text-muted-foreground text-xs"
                >
                  {row.said}
                </span>
              )}
              <span className="hidden w-48 shrink-0 truncate font-normal text-muted-foreground text-xs @2xl/routines:block">
                {row.rule}
              </span>
              {row.mode && (
                <span
                  data-routine-mode=""
                  className="shrink-0 font-normal text-muted-foreground text-xs"
                >
                  {row.mode}
                </span>
              )}
            </span>
          </CardFace>
        </button>
        <MoreButton
          name={r.name}
          expanded={menu.isOpenFor(r)}
          onOpen={(button) => menu.openAt(r, button, 'button')}
          className={ROW_MORE}
        />
      </div>
      {children}
    </li>
  );
}
