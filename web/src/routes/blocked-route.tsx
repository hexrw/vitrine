import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { BlockedPage } from '@/features/blocked/blocked-page';

export function BlockedRoute(): ReactNode {
  return <BlockedPage {...useSearch({ from: '/blocked' })} />;
}
