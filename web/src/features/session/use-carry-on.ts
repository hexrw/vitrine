// Carry on for a carry-on held after the Mac slept (docs/scheduling.md, "After the Mac slept"):
// the one function behind the session page's Scheduled block's button, the row's and the page's
// menus and the palette. It types the prompt once, whatever the cache and the caps, and says so.
import { toast } from 'sonner';
import { useCarryOn } from '@/api/lifecycle';
import { AFTER_SLEEP } from '@/lib/glossary-terminal';

export function useCarryOnAction() {
  const carry = useCarryOn();
  return {
    pending: carry.isPending,
    /** `id`: the held carry-on's (CarryOnView.id). */
    run: (id: string) =>
      carry.mutate(id, {
        onSuccess: () => toast.success(AFTER_SLEEP.carriedOn),
        onError: (error) => toast.error(`${AFTER_SLEEP.failed}: ${error.message}`),
      }),
  };
}
