// The error surfaces' chunk, as error-host.tsx draws them: the error page of a route (and of the
// root, outside every provider), of the whole app, "not found" and the server-away note.
import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { PageFrame } from '@/components/page-frame';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { thingOfRoute } from '@/lib/errors';
import { ERRORS } from '@/lib/glossary-errors';
import { AwayNote } from './away-note';
import { DetailsDialog } from './details-dialog';
import { ErrorBox } from './error-box';

export { InlineError } from './error-box';

import type { Caught } from './error-host';
import { ErrorPage, GoneCard } from './error-page';
import { GoneWays } from './gone-ways';
import { errorView } from './view';

/** What every page has once the page is idle: the server-away note, a failed action's details. */
export function LateHosts(): ReactNode {
  return (
    <>
      <AwayNote />
      <DetailsDialog />
    </>
  );
}

/** A part that failed, in its own space (error-host.tsx's PartBoundary). */
export function PartError({
  caught,
  name,
  className,
  onTryAgain,
}: {
  caught: Caught;
  name: string;
  className?: string;
  onTryAgain: () => void;
}): ReactNode {
  const view = errorView(caught.error, {
    surface: 'part',
    name,
    componentStack: caught.componentStack,
    at: caught.at,
  });
  return <ErrorBox view={view} className={className} onTryAgain={onTryAgain} />;
}

/**
 * A route's error page. `root`: RootLayout or its loader broke, so nothing of the app is drawn
 * around it and it goes nowhere through the router; below the root the sidebar stays beside it
 * and Go to the board and Back stay in the app.
 */
export function RouteErrorPage({
  error,
  info,
  reset,
  root = false,
}: ErrorComponentProps & { root?: boolean }): ReactNode {
  const router = useRouter({ warn: false });
  // When it happened: when this page first showed it.
  const [at] = useState(Date.now);
  const match = router?.state.matches.at(-1);
  const view = errorView(error, {
    surface: 'page',
    route: match?.routeId ?? null,
    params: Object.fromEntries(
      Object.entries(match?.params ?? {}).map(([key, value]) => [key, String(value)]),
    ),
    thing: thingOfRoute(match?.routeId),
    componentStack: info?.componentStack ?? null,
    at,
  });
  useDocumentTitle(view.title);
  const inApp = router && !root;
  return (
    <ErrorPage
      view={view}
      standalone={root}
      onTryAgain={() => {
        // What the page read may be what broke it: read it again, then run the route again.
        void router?.options.context?.queryClient.invalidateQueries();
        reset();
        void router?.invalidate();
      }}
      onBoard={inApp ? () => void router.navigate({ to: '/', search: {} }) : undefined}
      onBack={inApp ? () => router.history.back() : undefined}
    />
  );
}

/** The router or a provider broke: the error page with nothing of the app around it. */
export function AppErrorPage({
  caught,
  onTryAgain,
}: {
  caught: Caught;
  onTryAgain: () => void;
}): ReactNode {
  const view = errorView(caught.error, {
    surface: 'page',
    componentStack: caught.componentStack,
    at: caught.at,
  });
  return <ErrorPage view={view} standalone onTryAgain={onTryAgain} />;
}

/** No route has this address. */
export function NotFound(): ReactNode {
  useDocumentTitle(ERRORS.gone.page.title);
  return (
    <PageFrame crumb={ERRORS.notFound}>
      <GoneCard thing="page" actions={<GoneWays />} />
    </PageFrame>
  );
}
