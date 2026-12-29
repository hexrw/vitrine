import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useLongWrite } from '@/api/long';
import { usePatchSettings } from '@/api/mutations';
import { settingsQuery } from '@/api/queries';
import { toastFailure } from '@/features/errors/toast-failure';
import { LONG } from '@/lib/glossary-terminal';

/** Pause one long-living session, or have it go on, from its menus: at once, from a phone too. */
export function useLongPause(): (ref: string, title: string, paused: boolean) => void {
  const write = useLongWrite();
  return (ref, title, paused) =>
    write.mutate(
      { id: ref, write: { to: 'pause', body: { paused } } },
      {
        onSuccess: () => toast.success(paused ? LONG.paused(title) : LONG.goesOn(title)),
        onError: (error) => toastFailure(LONG.failed, error),
      },
    );
}

/** All of them at once: whether they are paused, and the switch (the setting longPaused). */
export function usePauseAll(): { paused: boolean; set: (paused: boolean) => void } {
  const patch = usePatchSettings();
  const paused = useQuery(settingsQuery).data?.settings.longPaused === true;
  return {
    paused,
    set: (next) =>
      patch.mutate(
        { longPaused: next },
        {
          onSuccess: () => toast.success(next ? LONG.allPaused : LONG.allGoOn),
          onError: (error) => toastFailure(LONG.failed, error),
        },
      ),
  };
}
