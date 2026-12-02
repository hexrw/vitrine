import { type ErrorComponentProps, Outlet } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useLiveUpdates } from '@/api/live';
import { BackLink } from '@/components/back-link';
import { EmptyState } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';

export function RootLayout(): ReactNode {
  useLiveUpdates();
  return (
    <>
      <a
        href="#main"
        className="sr-only z-50 rounded-md border bg-card px-3 py-1.5 text-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Outlet />
    </>
  );
}

export function NotFoundPage(): ReactNode {
  return (
    <PageFrame>
      <BackLink />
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
    <PageFrame>
      <BackLink />
      <EmptyState
        title="This page broke"
        action={
          <Button variant="outline" onClick={() => window.location.reload()}>
            Reload the page
          </Button>
        }
      >
        <p>{message}</p>
      </EmptyState>
    </PageFrame>
  );
}

export function PendingPage(): ReactNode {
  return <PageFrame>{null}</PageFrame>;
}
