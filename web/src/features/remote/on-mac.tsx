// What only the Mac may do (src/server/mac-only.ts), where a page offers it: on a paired device its
// place says so, so nothing is offered that the server would refuse. A menu's entry is disabled with
// the same words (lib/*-menu.ts, `away`), and a whole page or palette entry is left out by the mode
// table (lib/modes.ts, 'mac').
import type { ReactNode } from 'react';
import { onlyOnMac } from './caller';

/**
 * Its children at the Mac; on a paired device "Only on the Mac." in their place, or nothing with
 * `quiet`, for a control beside one that says it already.
 */
export function OnMac({
  children,
  quiet = false,
}: {
  children: ReactNode;
  quiet?: boolean;
}): ReactNode {
  const why = onlyOnMac();
  if (why === null) return children;
  if (quiet) return null;
  return (
    <span data-only-on-mac="" className="text-muted-foreground text-sm">
      {why}
    </span>
  );
}
