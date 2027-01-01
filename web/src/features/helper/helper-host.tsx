import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { settingsQuery } from '@/api/queries';
import { PartBoundary } from '@/features/errors/error-host';
import { HELPER_PART } from '@/lib/glossary-shell';
import { loadHelperPanel, setHelperOpen, useHelperOpen } from './helper-store';

const HelperPanel = lazy(() => loadHelperPanel().then((m) => ({ default: m.HelperPanel })));

/**
 * ⌘J or Ctrl+J anywhere opens or closes the helper; its panel loads the first time it is
 * wanted. Ctrl+J in a terminal stays there: it is a new line for Claude Code. With the
 * helper off (Settings, Helper) there is no key and no panel.
 */
export function HelperHost() {
  const on = useQuery(settingsQuery).data?.settings.helper !== false;
  const { open, loaded } = useHelperOpen();

  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'j' || event.altKey || event.shiftKey) return;
      if (!event.metaKey && !event.ctrlKey) return;
      // Ctrl+J in a terminal is a new line for Claude Code: it stays there.
      const target = event.target instanceof Element ? event.target : null;
      if (!event.metaKey && target?.closest('.xterm')) return;
      event.preventDefault();
      setHelperOpen((o) => !o);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);

  useEffect(() => {
    if (!on) setHelperOpen(false);
  }, [on]);

  if (!on || !loaded) return null;
  // A panel that breaks says so in a box where it opens; closing it (⌘J) clears the box.
  return (
    <PartBoundary
      name={HELPER_PART}
      resetKey={open}
      className="fixed right-4 bottom-4 z-50 w-[min(26rem,calc(100vw-2rem))] shadow-lg"
    >
      <Suspense fallback={null}>
        <HelperPanel open={open} onOpenChange={setHelperOpen} />
      </Suspense>
    </PartBoundary>
  );
}
