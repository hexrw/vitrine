import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { SettingsPage } from '@/features/settings/settings-page';

export function SettingsRoute(): ReactNode {
  const { q } = useSearch({ from: '/settings' });
  return <SettingsPage query={q ?? ''} />;
}
