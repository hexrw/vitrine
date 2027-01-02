// The quiet line that names the models whose price Vitrine does not know, wherever a cost is shown:
// their tokens are counted and their cost is not, so the figure beside it is too low by that much.
// Nothing with cost turned off in Settings, and nothing where every model has a price.
import type { SpendGroup, UsageHistoryResponse } from '@shared/types';
import { USAGE } from '@/lib/glossary-usage';
import { priced, unpricedModels } from '@/lib/usage-history';
import { cn } from '@/lib/utils';

export function UnpricedNote({
  byModel,
  cost,
  className,
}: {
  byModel: readonly SpendGroup[];
  cost: boolean;
  className?: string;
}) {
  const models = cost ? unpricedModels(byModel) : [];
  if (models.length === 0) return null;
  return (
    <p
      data-usage-unpriced=""
      className={cn('text-pretty break-words text-muted-foreground text-xs', className)}
    >
      {USAGE.noPriceFor(models)}
    </p>
  );
}

/** Where a range has no cost to draw: nothing was used, or no model it ran on has a price. */
export function NothingDrawn({
  data,
  cost,
  className,
}: {
  data: UsageHistoryResponse;
  cost: boolean;
  className?: string;
}) {
  return cost && !priced(data.total) ? (
    <UnpricedNote byModel={data.byModel} cost className={cn('text-sm', className)} />
  ) : (
    <p className={cn('text-muted-foreground text-sm', className)}>{USAGE.nothing}</p>
  );
}
