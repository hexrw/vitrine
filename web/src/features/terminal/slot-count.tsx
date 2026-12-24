// How many heavy commands may run at once: a labelled select (automatic, with what it gives on
// this machine, or a number), how the count came about and what a higher number risks. On the
// heavy slot's panel and in Settings, Heavy commands; it writes the slot's configuration.
import type { SlotCount } from '@shared/types';
import { toast } from 'sonner';
import { usePatchSlotConfig } from '@/api/slot';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { SLOT } from '@/lib/glossary-terminal';
import { countChoices, countSetting, countValue } from '@/lib/slot';

export function SlotCountSelect({ id, count }: { id: string; count: SlotCount | undefined }) {
  const patch = usePatchSlotConfig();
  const choices = countChoices(count);
  return (
    <Select
      value={countValue(count)}
      disabled={patch.isPending || onlyOnMac() !== null}
      onValueChange={(next) => {
        const setting = countSetting(next);
        if (setting === null) return;
        const words = choices.find((c) => c.value === next)?.label ?? next;
        patch.mutate(
          { count: setting },
          {
            onSuccess: () => toast.success(SLOT.countSaved(words), { id: 'slot-count' }),
            onError: (error) => toastFailure(SLOT.countFailed, error, { id: 'slot-count' }),
          },
        );
      }}
    >
      <SelectTrigger
        id={id}
        size="sm"
        data-slot-count=""
        title={onlyOnMac() ?? undefined}
        className="min-w-36 bg-card pointer-coarse:h-11"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((c) => (
          <SelectItem key={c.value} value={c.value}>
            {c.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
