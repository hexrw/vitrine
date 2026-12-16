import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback } from 'react';
import { SettingsPage } from '@/features/settings/settings-page';

export function SettingsRoute(): ReactNode {
  const { q, open } = useSearch({ from: '/settings' });
  const navigate = useNavigate();
  // A dialog the address asked for opens once; the address then forgets it, keeping the search.
  const onOpened = useCallback(
    () => void navigate({ to: '/settings', search: q ? { q } : {}, replace: true }),
    [navigate, q],
  );
  return <SettingsPage query={q ?? ''} open={open} onOpened={onOpened} />;
}
