import { useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback } from 'react';
import { SettingsPage } from '@/features/settings/settings-page';
import { phoneNow } from '@/hooks/use-phone';
import { groupAsked } from '@/lib/settings-page';

export function SettingsRoute(): ReactNode {
  const { q, open, group } = useSearch({ from: '/settings' });
  const hash = useLocation({ select: (l) => l.hash });
  const asked = groupAsked(group, hash);
  const navigate = useNavigate();
  // A dialog the address asked for opens once; the address then forgets it, keeping the rest.
  const onOpened = useCallback(
    () =>
      void navigate({
        to: '/settings',
        search: { ...(q ? { q } : {}), ...(asked ? { group: asked } : {}) },
        replace: true,
      }),
    [navigate, q, asked],
  );
  // On a phone a group is a page of its own, so Back leads to the list; at a desk it is not.
  const onGroup = useCallback(
    (id: string | null) =>
      void navigate({
        to: '/settings',
        search: id ? { group: id } : {},
        replace: !phoneNow(),
        viewTransition: false,
      }),
    [navigate],
  );
  return (
    <SettingsPage query={q ?? ''} group={asked} onGroup={onGroup} open={open} onOpened={onOpened} />
  );
}
