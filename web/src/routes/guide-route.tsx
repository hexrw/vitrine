import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { GuidePage } from '@/features/guide/guide-page';

export function GuideRoute(): ReactNode {
  return <GuidePage {...useSearch({ from: '/guide' })} />;
}
