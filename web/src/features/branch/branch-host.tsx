import { lazy, Suspense } from 'react';
import { loadBranchDialog, useBranch } from './branch-store';

const BranchDialog = lazy(() => loadBranchDialog().then((m) => ({ default: m.BranchDialog })));

/** The Branch dialog, loaded the first time something opens it. */
export function BranchHost() {
  const { target } = useBranch();
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <BranchDialog />
    </Suspense>
  );
}
