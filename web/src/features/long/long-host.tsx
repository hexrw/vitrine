import { lazy, Suspense } from 'react';
import { loadLongDialog, useLong } from './long-store';

const LongDialog = lazy(() => loadLongDialog().then((m) => ({ default: m.LongDialog })));

/** The dialog that makes a session long-living, loaded the first time something opens it. */
export function LongHost() {
  const { target } = useLong();
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <LongDialog />
    </Suspense>
  );
}
