import { Link } from '@tanstack/react-router';
import type * as React from 'react';
import type { BoardEntry } from '@/lib/board';

/** A link to what an entry stands for: its session, or its ticket's page. Hover preloads it. */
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
        className={className}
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
      className={className}
    >
      {children}
    </Link>
  );
}
