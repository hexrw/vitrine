import { useEffect, useState } from 'react';
import { setShortcutsOpen, useShortcutsOpen } from './help-store';

type DialogModule = typeof import('./shortcuts-dialog');

let loaded: DialogModule | null = null;
const load = () =>
  import('./shortcuts-dialog').then((m) => {
    loaded = m;
    return m;
  });

/**
 * The ? overlay, loaded the first time it opens. Imported by hand and drawn once here rather
 * than through lazy() and Suspense: React holds a Suspense boundary's content back until 300 ms
 * after its fallback showed, so the dialog came 300 ms after its code had arrived.
 */
export function ShortcutsHost() {
  const open = useShortcutsOpen();
  const [dialog, setDialog] = useState(loaded);
  useEffect(() => {
    if (!open || dialog) return;
    let current = true;
    load().then(
      (m) => {
        if (current) setDialog(m);
      },
      () => setShortcutsOpen(false), // tried again on the next ?
    );
    return () => {
      current = false;
    };
  }, [open, dialog]);
  if (!dialog) return null;
  const ShortcutsDialog = dialog.default;
  return <ShortcutsDialog open={open} onOpenChange={setShortcutsOpen} />;
}
