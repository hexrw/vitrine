import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { boardQuery, sessionQuery } from '@/api/queries';
import { sessionsOfTicket } from '@/lib/board';
import { parseBoardSearch } from '@/lib/search';
import { BoardRoute } from '@/routes/board-route';
import { NotFoundPage, PendingPage, RootLayout, RouteError } from '@/routes/root';

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

/** The board: `/`, its controls in the search params. */
const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: parseBoardSearch,
  loader: ({ context }) => context.queryClient.prefetchQuery(boardQuery),
  component: BoardRoute,
});

/** One session: `/s/<id>`. Loaded on hover or focus of a link to it. */
const sessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/s/$id',
  loader: ({ context, params }) => context.queryClient.prefetchQuery(sessionQuery(params.id)),
  component: lazyRouteComponent(() => import('@/routes/session-route'), 'SessionRoute'),
});

/** One ticket's sessions: `/t/<ticket>`. */
const ticketRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/t/$ticket',
  loader: async ({ context, params }) => {
    const board = await context.queryClient.ensureQueryData(boardQuery).catch(() => null);
    if (!board) return;
    await Promise.all(
      sessionsOfTicket(board.sessions, params.ticket).map((s) =>
        context.queryClient.prefetchQuery(sessionQuery(s.id)),
      ),
    );
  },
  component: lazyRouteComponent(() => import('@/routes/ticket-route'), 'TicketRoute'),
});

const routeTree = rootRoute.addChildren([boardRoute, sessionRoute, ticketRoute]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    // TanStack Query owns the cache; the router only asks it.
    defaultPreloadStaleTime: 0,
    defaultPendingComponent: PendingPage,
    defaultErrorComponent: RouteError,
    scrollRestoration: true,
    // A cross-fade between pages where the browser has view transitions; CSS turns it off for reduced motion.
    defaultViewTransition: true,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
