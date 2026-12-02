import { Link } from '@tanstack/react-router';
import type * as React from 'react';
import { useConnection } from '@/api/live';

/** The top bar: the wordmark, the connection when it is lost, and the page's own controls. */
export function AppHeader({ children }: { children?: React.ReactNode }) {
  const connection = useConnection();
  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b px-4 py-3.5 sm:px-6">
      <div className="flex items-baseline gap-3">
        <Link
          to="/"
          className="font-bold text-[21px] text-foreground leading-none tracking-[-0.01em] no-underline"
        >
          Vitrine
        </Link>
        {connection === 'lost' && (
          <span role="status" className="text-muted-foreground text-sm">
            Lost touch with the server, retrying
          </span>
        )}
      </div>
      {children}
    </header>
  );
}
