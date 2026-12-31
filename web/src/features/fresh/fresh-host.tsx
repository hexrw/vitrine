import { lazy, Suspense } from 'react';
import { loadFreshDialog, useFresh } from './fresh-store';

const FreshDialog = lazy(() => loadFreshDialog().then((m) => ({ default: m.FreshDialog })));

/** The Start fresh dialog, loaded the first time something opens it. */
export function FreshHost() {
  const { target } = useFresh();
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <FreshDialog />
    </Suspense>
  );
}
