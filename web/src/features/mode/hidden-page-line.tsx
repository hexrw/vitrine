import { useMatches } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useMode } from '@/hooks/use-mode';
import { MODE } from '@/lib/glossary-mode';
import { pageShows } from '@/lib/modes';

/**
 * One quiet line under the page's bar when the simple mode hides the page on screen (opened by its
 * address, a link or the back button): the page still works, and the line offers the switch. A
 * phone cannot switch, and says so.
 */
export function HiddenPageLine(): ReactNode {
  const routeId = useMatches({ select: (matches) => matches.at(-1)?.routeId });
  const { ctx, phone, turn } = useMode();
  if (pageShows(routeId, ctx)) return null;
  return (
    <p
      data-hidden-page=""
      className="mx-auto flex w-full max-w-[120rem] flex-wrap items-center gap-x-2 px-4 pt-2 text-muted-foreground text-sm sm:px-6"
    >
      <span>{MODE.partOf}</span>
      {phone ? (
        <span>{MODE.phone}</span>
      ) : (
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => turn(true)}>
          {MODE.showAll}
        </Button>
      )}
    </p>
  );
}
