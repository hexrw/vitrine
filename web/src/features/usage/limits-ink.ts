// The ink of a plan limit's figure or word that is near its limit, or at it (docs/usage.md).
import type { PlanLimitSeverity } from '@shared/types';

export const LIMIT_INK: Record<PlanLimitSeverity, string> = {
  normal: '',
  warning: 'text-waiting-ink',
  critical: 'text-destructive',
};
