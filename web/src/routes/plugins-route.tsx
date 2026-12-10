import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { PluginsPage } from '@/features/skills/plugins-page';

export function PluginsRoute(): ReactNode {
  const { plugin } = useParams({ from: '/skills/plugins/{-$plugin}' });
  return <PluginsPage id={plugin ?? null} />;
}
