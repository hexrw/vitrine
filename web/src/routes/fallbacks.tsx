import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';
import { Compass, RotateCw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { EmptyState, Phrase } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';

export function NotFound(): ReactNode {
  return (
    <PageFrame crumb="Not found">
      <EmptyState
        icon={Compass}
        title="There is nothing at this address"
        action={
          <Button asChild variant="outline" size="sm">
            <a href="/">Go to the board</a>
          </Button>
        }
      >
        <p>
          Sessions live at <Phrase>/s/</Phrase> and their id, tickets at <Phrase>/t/</Phrase> and
          the ticket. The link may be cut short; ⌘K finds any session by name.
        </p>
      </EmptyState>
    </PageFrame>
  );
}

export function RouteErrorPage({ error, reset }: ErrorComponentProps): ReactNode {
  const router = useRouter();
  // A loader or component can throw anything, not only an Error.
  const message = error instanceof Error ? error.message : String(error);
  return (
    <PageFrame crumb="Error">
      <EmptyState
        icon={TriangleAlert}
        title="This page broke"
        action={
          <>
            <Button
              size="sm"
              onClick={() => {
                reset();
                void router.invalidate();
              }}
            >
              <RotateCw aria-hidden="true" />
              Try again
            </Button>
            <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
              Reload the page
            </Button>
          </>
        }
      >
        <p>{message}</p>
      </EmptyState>
    </PageFrame>
  );
}
