import { type ErrorComponentProps, Outlet, useNavigate } from '@tanstack/react-router';
import type { CSSProperties, ReactNode } from 'react';
import { useLiveUpdates } from '@/api/live';
import { EmptyState } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { lastBoardSearch } from '@/features/board/last-search';
import { setShortcutsOpen } from '@/features/shortcuts/help-store';
import { useShortcuts } from '@/features/shortcuts/registry';
import { ShortcutsHost } from '@/features/shortcuts/shortcuts-host';

export function RootLayout(): ReactNode {
  useLiveUpdates();
  const navigate = useNavigate();
  useShortcuts('everywhere', {
    help: () => setShortcutsOpen(true),
    goBoard: () => void navigate({ to: '/', search: lastBoardSearch() }),
  });
  return (
    <>
      <a
        href="#main"
        className="sr-only z-50 rounded-md border bg-background px-3 py-1.5 text-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Outlet />
      <ShortcutsHost />
    </>
  );
}

export function NotFoundPage(): ReactNode {
  return (
    <PageFrame crumb="Not found">
      <EmptyState title="There is nothing at this address">
        <p>Sessions live at /s/ and their id; tickets at /t/ and the ticket.</p>
      </EmptyState>
    </PageFrame>
  );
}

export function RouteError({ error }: ErrorComponentProps): ReactNode {
  // A loader or component can throw anything, not only an Error.
  const message = error instanceof Error ? error.message : String(error);
  return (
    <PageFrame crumb="Error">
      <EmptyState
        title="This page broke"
        action={
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
            Reload the page
          </Button>
        }
      >
        <p>{message}</p>
      </EmptyState>
    </PageFrame>
  );
}

/** A session or ticket page while it loads: its header and a first row of exhibits. */
export function PendingPage(): ReactNode {
  return (
    <PageFrame crumb={<Skeleton className="inline-block h-4 w-40 align-middle" />}>
      <PageSkeleton />
    </PageFrame>
  );
}

export function PageSkeleton(): ReactNode {
  return (
    <div role="status" aria-label="Loading">
      <Skeleton className="h-7 w-[min(36rem,80%)]" />
      <Skeleton className="mt-3 h-4 w-[min(28rem,60%)]" />
      <Skeleton className="mt-6 h-4 w-[min(44rem,90%)]" />
      <Skeleton className="mt-2 h-4 w-[min(38rem,80%)]" />
      <div className="mt-10 flex flex-wrap gap-5">
        {[1.6, 0.8, 1.6, 1.2].map((ratio, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
            key={i}
            className="grow basis-[calc(15rem*var(--r))]"
            style={{ '--r': ratio } as CSSProperties}
          >
            <Skeleton className="w-full rounded-lg" style={{ aspectRatio: ratio }} />
            <Skeleton className="mt-3 h-4 w-3/4" />
          </div>
        ))}
      </div>
    </div>
  );
}
