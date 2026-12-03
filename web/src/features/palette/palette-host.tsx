import { lazy, Suspense, useEffect } from 'react';
import { loadPalette, setPaletteOpen, usePalette } from './palette-store';

const CommandPalette = lazy(loadPalette);

/** ⌘K anywhere opens the palette; it loads the first time it is wanted. */
export function PaletteHost() {
  const { open, loaded } = usePalette();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setPaletteOpen((o) => !o);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <CommandPalette open={open} onOpenChange={setPaletteOpen} />
    </Suspense>
  );
}
