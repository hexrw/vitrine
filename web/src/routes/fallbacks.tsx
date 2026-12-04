import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router';
import { Compass, RotateCw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { EmptyState } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/use-document-title';

export function NotFound(): ReactNode {
  useDocumentTitle('Page not found');
  return (
    <PageFrame crumb="Not found">
      <EmptyState
        page
        icon={Compass}
        title="This page does not exist"
        action={
          <>
            <Button asChild size="sm">
              <Link to="/search">Search Vitrine</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/">Go to the board</Link>
            </Button>
          </>
        }
      >
        <p>The link may be cut short or out of date. Search finds any session, ticket or file.</p>
      </EmptyState>
    </PageFrame>
  );
}

export function RouteErrorPage({ error, reset }: ErrorComponentProps): ReactNode {
  const router = useRouter();
  useDocumentTitle('Something went wrong');
  // A loader or component can throw anything, not only an Error.
  const message = error instanceof Error ? error.message : String(error);
  return (
    <PageFrame crumb="Error">
      <EmptyState
        page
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
