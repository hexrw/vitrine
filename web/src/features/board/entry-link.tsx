import { Link } from '@tanstack/react-router';
import type * as React from 'react';
import type { BoardEntry } from '@/lib/board';
import { cardTriggers } from './card-menu-store';

/**
 * A link to what an entry stands for: its session, or its ticket's page. Hover preloads it. A
 * right-click, the menu key, Shift+F10 or a long press opens the card's menu.
 */
export function EntryLink({
  entry,
  className,
  children,
}: {
  entry: BoardEntry;
  className?: string;
  children: React.ReactNode;
}) {
  if (entry.kind === 'ticket') {
    return (
      <Link
        to="/t/$ticket"
        params={{ ticket: entry.ticket }}
        data-entry={entry.key}
        className={`${className ?? ''} [-webkit-touch-callout:none]`}
        {...cardTriggers(entry)}
      >
        {children}
      </Link>
    );
  }
  return (
    <Link
      to="/s/$id"
      params={{ id: entry.session.id }}
      data-entry={entry.key}
      className={`${className ?? ''} [-webkit-touch-callout:none]`}
      {...cardTriggers(entry)}
    >
      {children}
    </Link>
  );
}
