import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { boardQuery, sessionQuery, settingsQuery, trashQuery } from '@/api/queries';
import { sessionsOfTicket } from '@/lib/board';
import { parseBoardSearch } from '@/lib/search';
import { BoardPending, BoardRoute } from '@/routes/board-route';
import { NotFoundPage, PendingPage, RootLayout, RouteError } from '@/routes/root';

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  // The sidebar shows what waits on the owner on every page: its data comes with the first paint.
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(boardQuery),
      context.queryClient.prefetchQuery(settingsQuery),
    ]),
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

/** The board: `/`, its controls in the search params. */
const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: parseBoardSearch,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(boardQuery),
      context.queryClient.prefetchQuery(settingsQuery),
    ]),
  component: BoardRoute,
  pendingComponent: BoardPending,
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

/** The owner's settings: `/settings`. */
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  loader: ({ context }) => context.queryClient.prefetchQuery(settingsQuery),
  component: lazyRouteComponent(() => import('@/routes/settings-route'), 'SettingsRoute'),
});

/** What was removed, until it is deleted for good: `/trash`. */
const trashRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trash',
  loader: ({ context }) => context.queryClient.prefetchQuery(trashQuery),
  component: lazyRouteComponent(() => import('@/routes/trash-route'), 'TrashRoute'),
});

const routeTree = rootRoute.addChildren([
  boardRoute,
  sessionRoute,
  ticketRoute,
  settingsRoute,
  trashRoute,
]);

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
