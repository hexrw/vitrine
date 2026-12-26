import { useMatches } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { isPairedDevice } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import { MODE } from '@/lib/glossary-mode';
import { macPage, pageShows } from '@/lib/modes';

/**
 * One quiet line under the page's bar when the simple mode hides the page on screen (opened by its
 * address, a link or the back button): the page still works, and the line offers the switch. A
 * phone cannot switch, and says so.
 */
export function HiddenPageLine(): ReactNode {
  const routeId = useMatches({ select: (matches) => matches.at(-1)?.routeId });
  const { ctx, phone, turn } = useMode();
  if (pageShows(routeId, ctx)) return null;
  // The vault's page and Data say themselves that they open only on the Mac.
  if (macPage(routeId) && isPairedDevice()) return null;
  return (
    <p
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
