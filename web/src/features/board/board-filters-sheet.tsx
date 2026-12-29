// The board's controls on a phone, behind the Filters button beside its search field: a sheet from
// the bottom with what the wide toolbar holds in one row (board-toolbar.tsx), each through the same
// function and under the same name. Loaded the first time it opens. A choice leaves the sheet open,
// so two take one visit, and the line under its title says what the choices let through.
import type { Density } from '@shared/types';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { BoardSort, ProjectCount } from '@/lib/board';
import type { FilterSwitch } from '@/lib/filter-menu';
import { BOARD_FILTER, FILTERS, GROUP_BY, GROUP_LABEL, LAYOUT_LABEL } from '@/lib/glossary';
import { type BoardSearchInput, type BoardView, layoutOf } from '@/lib/search';
import { ProjectPicker } from './project-picker';
import ViewOptionsForm from './view-options';

const SEGMENTED = 'segmented grid auto-cols-fr grid-flow-col';

export default function BoardFiltersSheet({
  open,
  onOpenChange,
  shown,
  view,
  project,
  projects,
  switches,
  sort,
  density,
  onSort,
  onDensity,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** How many sessions the filters let through, and in how many cards. */
  shown: string;
  view: BoardView;
  project: string;
  projects: readonly ProjectCount[];
  switches: readonly FilterSwitch[];
  sort: BoardSort;
  density: Density;
  onSort: (sort: BoardSort) => void;
  onDensity: (density: Density) => void;
  onChange: (patch: BoardSearchInput) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-board-filters=""
        className="max-h-[85dvh] gap-0 overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <SheetHeader className="pb-3">
          <SheetTitle>{FILTERS.name}</SheetTitle>
          <SheetDescription aria-live="polite">{shown}</SheetDescription>
        </SheetHeader>
        <div className="grid gap-4 px-4">
          <div className="flex flex-wrap gap-x-2 gap-y-3">
            {switches.map((s) => (
              <Toggle
                key={s.label}
                pressed={s.on}
                onPressedChange={s.onChange}
                className="chip h-9 bg-fill px-3.5"
              >
                {s.label}
                {s.count !== undefined && s.count > 0 && (
                  <span className="font-normal tabular-nums opacity-75">{s.count}</span>
                )}
              </Toggle>
            ))}
          </div>
          <div className="grid gap-2">
            <p className="font-semibold text-sm">{BOARD_FILTER.project}</p>
            <ProjectPicker
              projects={projects}
              value={project}
              onChange={(next) => onChange({ project: next })}
              modal
              className="h-11 w-full sm:w-full"
            />
          </div>
          <div className="grid gap-2">
            <p className="font-semibold text-sm">{GROUP_BY}</p>
            <ToggleGroup
              type="single"
              aria-label={GROUP_BY}
              variant="default"
              size="sm"
              spacing={0.5}
              value={view.group}
              onValueChange={(value) => {
                if (value === 'sessions' || value === 'tickets') onChange({ group: value });
              }}
              className={SEGMENTED}
            >
              {(['tickets', 'sessions'] as const).map((value) => (
                <ToggleGroupItem key={value} value={value} className="h-7.5 px-3">
                  {GROUP_LABEL[value]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <div className="grid gap-2">
            <p className="font-semibold text-sm">{BOARD_FILTER.layout}</p>
            <ToggleGroup
              type="single"
              aria-label={BOARD_FILTER.layout}
              variant="default"
              size="sm"
              spacing={0.5}
              value={view.layout}
              onValueChange={(value) => {
                const layout = layoutOf(value);
                if (layout) onChange({ layout });
              }}
              className={SEGMENTED}
            >
              {(['board', 'columns', 'list'] as const).map((value) => (
                <ToggleGroupItem key={value} value={value} className="h-7.5 px-3">
                  {LAYOUT_LABEL[value]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <ViewOptionsForm sort={sort} density={density} onSort={onSort} onDensity={onDensity} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
