import { useMatches } from '@tanstack/react-router';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { isPairedDevice } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import { MODE } from '@/lib/glossary-mode';
import { macPage, pageShows } from '@/lib/modes-shell';

/**
 * One quiet line under the page's bar when the simple mode hides the page on screen (opened by its
 * address, a link or the back button): the page still works, and the line offers the switch. A
 * phone cannot switch, and says so. Its height is the page's as `--hidden-line` while it shows, so
 * a page as tall as the window leaves it room instead of opening scrolled past it.
 */
export function HiddenPageLine(): ReactNode {
  const routeId = useMatches({ select: (matches) => matches.at(-1)?.routeId });
  const { ctx, phone, turn } = useMode();
  // The vault's page, Data and a project's tickets say themselves that they open only on the Mac.
  const shown = !pageShows(routeId, ctx) && !(macPage(routeId) && isPairedDevice());
  const line = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = line.current;
    if (!shown || !el) return;
    const root = document.documentElement;
    const tell = () => root.style.setProperty('--hidden-line', `${el.offsetHeight}px`);
    tell();
    // Its words wrap as the window narrows.
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => {
      watch.disconnect();
      root.style.removeProperty('--hidden-line');
    };
  }, [shown]);
  if (!shown) return null;
  return (
    <p
      ref={line}
      data-hidden-page=""
      className="page-column flex max-w-(--page-list) flex-wrap items-center gap-x-2 pt-2 text-muted-foreground text-sm"
    >
      <span>{MODE.partOf}</span>
      {phone ? (
        <span>{isPairedDevice() ? MODE.device : MODE.phone}</span>
      ) : (
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => turn(true)}>
          {MODE.showAll}
        </Button>
      )}
    </p>
  );
}
