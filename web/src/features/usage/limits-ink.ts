// The ink of a plan limit's figure or word that is near its limit, or at it (docs/usage.md). Near is
// the text's own, not orange: nothing waits on the owner there. Its word, its mark and its full bar
// say it.
import type { PlanLimitSeverity } from '@shared/types';

export const LIMIT_INK: Record<PlanLimitSeverity, string> = {
  normal: '',
  warning: 'text-foreground',
  critical: 'text-destructive',
};
