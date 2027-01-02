import { toast } from 'sonner';
import { useLongWrite } from '@/api/long';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { LONG } from '@/lib/glossary-terminal';

/** Make short-living, from a session's menus and its type's button: at once, with Undo at the computer that runs it. */
export function useBackToNormal(): (ref: string, title: string) => void {
  const write = useLongWrite();
  return (ref, title) =>
    write.mutate(
      { id: ref, write: { to: 'mode', body: { mode: 'normal' } } },
      {
        onSuccess: () =>
          toast.success(LONG.madeShort(title), {
            description: LONG.keptAll,
            ...(isPairedDevice()
              ? {}
              : {
                  action: {
                    label: LONG.undo,
                    onClick: () =>
                      write.mutate({ id: ref, write: { to: 'mode', body: { mode: 'long' } } }),
                  },
                }),
          }),
        onError: (error) => toastFailure(LONG.failed, error),
      },
    );
}
