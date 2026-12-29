import type { Density } from '@shared/types';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { type BoardSort, isBoardSort, SORT_LABEL } from '@/lib/board';

const SEGMENTED = 'segmented grid auto-cols-fr grid-flow-col';

/** The order of the cards and their density, inside the board's view popover. */
export default function ViewOptionsForm({
  sort,
  density,
  onSort,
  onDensity,
}: {
  sort: BoardSort;
  density: Density;
  onSort: (sort: BoardSort) => void;
  onDensity: (density: Density) => void;
}) {
  return (
    <>
      <div className="grid gap-2">
        <p className="font-semibold text-sm">Order cards by</p>
        <ToggleGroup
          type="single"
          aria-label="Order cards by"
          variant="default"
          size="sm"
          spacing={0.5}
          value={sort}
          onValueChange={(value) => {
            if (isBoardSort(value)) onSort(value);
          }}
          className={SEGMENTED}
        >
          {(['active', 'evidence', 'started'] as const).map((value) => (
            <ToggleGroupItem key={value} value={value} className="h-7.5 px-2.5">
              {SORT_LABEL[value]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="grid gap-2">
        <p className="font-semibold text-sm">Cards</p>
        <ToggleGroup
          type="single"
          aria-label="Card density"
          variant="default"
          size="sm"
          spacing={0.5}
          value={density}
          onValueChange={(value) => {
            if (value === 'comfortable' || value === 'compact') onDensity(value);
          }}
          className={SEGMENTED}
        >
          <ToggleGroupItem value="comfortable" className="h-7.5 px-3">
            Comfortable
          </ToggleGroupItem>
          <ToggleGroupItem value="compact" className="h-7.5 px-3">
            Compact
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </>
  );
}
