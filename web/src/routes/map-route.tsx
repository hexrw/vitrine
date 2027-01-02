import type { ReactNode } from 'react';
import { MapPage } from '@/features/map/map-page';

/** `/map`, in a chunk of its own. */
export function MapRoute(): ReactNode {
  return <MapPage />;
}
