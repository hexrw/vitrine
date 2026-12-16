import { lazy, Suspense } from 'react';
import { loadRemindDialog, useRemind } from './remind-store';

const RemindDialog = lazy(() => loadRemindDialog().then((m) => ({ default: m.RemindDialog })));

/** The Remind me dialog, loaded the first time something opens it. */
export function RemindHost() {
  const { loaded } = useRemind();
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <RemindDialog />
    </Suspense>
  );
}
