import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { askNotices, hasNotices, noticesState } from '@/lib/desktop-app';
import { DESKTOP_NOTICES } from '@/lib/glossary-settings';

const KEY = ['desktop-notices'];

/**
 * In the desktop app: whether the system lets it notify, with Turn on while it has not asked. The
 * system asks only on that press. Read again whenever the window gets the focus, as the answer is
 * changed in the system's own settings. Nothing in a browser, whose own row is another's
 * (notifications-section.tsx).
 */
export function DesktopNoticesLine() {
  const client = useQueryClient();
  const { data: state } = useQuery({
    queryKey: KEY,
    queryFn: () => noticesState(window),
    enabled: hasNotices(window),
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  });
  const turnOn = useMutation({
    mutationFn: () => askNotices(window),
    onSuccess: (now) => client.setQueryData(KEY, now),
  });
  if (!state) return null;
  return (
    <div
      className="flex min-h-(--group-row-h) flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-1.5"
      data-desktop-notices={state}
    >
      <p className="text-muted-foreground text-xs" role="status">
        {DESKTOP_NOTICES[state]}
      </p>
      {state === 'not-asked' && (
        <Button size="sm" disabled={turnOn.isPending} onClick={() => turnOn.mutate()}>
          {turnOn.isPending ? DESKTOP_NOTICES.asking : DESKTOP_NOTICES.turnOn}
        </Button>
      )}
    </div>
  );
}
