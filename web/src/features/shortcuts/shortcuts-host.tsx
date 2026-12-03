import { lazy, Suspense, useState } from 'react';
import { setShortcutsOpen, useShortcutsOpen } from './help-store';

const ShortcutsDialog = lazy(() => import('./shortcuts-dialog'));

/** The ? overlay, loaded the first time it opens. */
export function ShortcutsHost() {
  const open = useShortcutsOpen();
  const [loaded, setLoaded] = useState(false);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <ShortcutsDialog open={open} onOpenChange={setShortcutsOpen} />
    </Suspense>
  );
}
