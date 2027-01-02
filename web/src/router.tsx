import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from '@tanstack/react-router';
import { prefetchBoard } from '@/api/first-board';
import {
  boardQuery,
  dataTablesQuery,
  daysQuery,
  inboxQuery,
  planLimitsQuery,
  projectQuery,
  projectsQuery,
  sessionQuery,
  settingsQuery,
  storageQuery,
  todoQuery,
  trashQuery,
  usageHistoryQuery,
  workItemQuery,
} from '@/api/queries';
import { chunk, NotFoundPage, RootError, RouteError } from '@/features/errors/error-host';
import { onPhone } from '@/features/mode/mode-store';
import { isPairedDevice } from '@/features/remote/caller';
import { movedInside, noteArrival } from '@/features/terminal/arrival';
// From the first page on: the click that opens a session is a sign that the person is there.
import '@/features/terminal/looking';
import { readStored } from '@/hooks/use-stored';
import { parseStartPage, START_KEY, startRedirect } from '@/lib/appearance';
import { parseBlockedSearch } from '@/lib/blocked';
import { sessionsOfTicket } from '@/lib/board-shell';
import { crossFades } from '@/lib/cross-fade';
import { parseDataSearch } from '@/lib/data-search';
import { parseGuideSearch } from '@/lib/guide';
import { addDays, isoDay } from '@/lib/iso-day';
import { modeOf, OWN_MODE_KEY, parseOwnMode, startIn } from '@/lib/modes-shell';
import { parseBoardSearch } from '@/lib/search';
// Keeps the on-demand chunks' shared modules in the first load (see lazy.ts).
import '@/lazy';
import {
  parseCalendarSearch,
  parseDaysSearch,
  parseFindSearch,
  parseImprovementsSearch,
  parseInboxSearch,
  parseMapSearch,
  parseMasterEarlierSearch,
  parseRoutinesSearch,
  parseSettingsSearch,
  parseTerminalsSearch,
  parseTicketsSearch,
  parseTodoSearch,
  parseUsageSearch,
  parseVaultSearch,
} from '@/lib/route-search';
import { rangeOf } from '@/lib/usage-range';
import { PendingPage, RootLayout, RootPending } from '@/routes/root';

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  // The sidebar shows what waits on the owner on every page: its data comes with the first paint.
  loader: ({ context, location }) =>
    Promise.all([
      prefetchBoard(context.queryClient, location.pathname),
      context.queryClient.prefetchQuery(settingsQuery),
    ]),
  component: RootLayout,
  // Its own pending and error pages: the defaults below would show where RootLayout, and with it
  // the sidebar's provider their page frame needs, is not.
  pendingComponent: RootPending,
  errorComponent: RootError,
  notFoundComponent: NotFoundPage,
});

/**
 * `/`: the owner's start page (`startPage`, Sessions unless they chose another), from this
 * browser's copy or else the settings. An old link to the board, its view in the search params
 * (filters, a project, the unread view), lands on the same view under `/everything`.
 */
const startRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: async ({ context, location }) => {
    const old = parseBoardSearch(location.search as Record<string, unknown>);
    if (Object.keys(old).length > 0) {
      throw redirect({ to: '/everything', search: old, replace: true });
    }
    const settings = await context.queryClient
      .ensureQueryData(settingsQuery)
      .then((r) => r.settings)
      .catch(() => null);
    const start = parseStartPage(readStored(START_KEY)) ?? settings?.startPage ?? null;
    // The simple mode has no Everything: its start page opens Sessions (lib/modes.ts).
    const mode = modeOf({
      setting: settings?.advancedMode,
      own: parseOwnMode(readStored(OWN_MODE_KEY)),
      phone: onPhone(),
      paired: isPairedDevice(),
    });
    const to = startIn(startRedirect(start), mode);
    if (to === '/todo') throw redirect({ to: '/todo', replace: true });
    if (to === '/everything') throw redirect({ to: '/everything', search: {}, replace: true });
    throw redirect({ to: '/sessions/{-$id}', params: { id: undefined }, replace: true });
  },
});

/**
 * Everything: the full history of what sessions produced, every session's card (the board):
 * `/everything`, its controls in the search params. Loaded on demand, as every page is.
 */
const everythingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/everything',
  validateSearch: parseBoardSearch,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(boardQuery),
      context.queryClient.prefetchQuery(settingsQuery),
    ]),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/board-route')),
    'BoardRoute',
  ),
});

/** One session: `/s/<id>`. Loaded on hover or focus of a link to it. */
const sessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/s/$id',
  loader: ({ context, params }) => context.queryClient.prefetchQuery(sessionQuery(params.id)),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/session-route')),
    'SessionRoute',
  ),
});

/** One ticket: `/t/<ticket>`, its work item's page when Vitrine knows the key. */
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
  component: lazyRouteComponent(
    chunk(() => import('@/routes/work-routes')),
    'TicketRoute',
  ),
});

/** The owner's settings: `/settings`. */
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  validateSearch: parseSettingsSearch,
  loader: ({ context }) => context.queryClient.prefetchQuery(settingsQuery),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/settings-route')),
    'SettingsRoute',
  ),
});

/**
 * What sessions need the owner to do outside the chat, and their open questions: `/todo`,
 * `?view=later` for what was put off, `?view=closed` for what was closed or expired, with its filter and grouping in the address.
 */
const todoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/todo',
  validateSearch: parseTodoSearch,
  loaderDeps: ({ search }) => ({ view: search.view ?? 'open' }),
  // What was put off comes with the open list.
  loader: ({ context, deps }) =>
    context.queryClient.prefetchQuery(todoQuery(deps.view === 'closed' ? 'closed' : 'open')),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/todo-route')),
    'TodoRoute',
  ),
});

/**
 * The needs-you panel: what waits on the owner, one at a time, without the column and the bars
 * (docs/web.md, "The needs-you panel"). Nothing in its address says what it shows or does.
 */
const panelRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/panel',
  loader: ({ context }) => context.queryClient.prefetchQuery(todoQuery('open')),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/panel-route')),
    'PanelRoute',
  ),
});

/**
 * Quick capture: a box for a prompt, for a small window of the desktop app (docs/desktop.md, "Quick
 * capture"). Nothing in its address fills or sends it.
 */
const captureRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/capture',
  component: lazyRouteComponent(
    chunk(() => import('@/routes/capture-route')),
    'CaptureRoute',
  ),
});

/**
 * The Calendar: reminders, events and sessions' wake-ups as an agenda, a month, a week or a day
 * (docs/scheduling.md, "The calendar"): `/calendar`, its view and day in the address. `/agenda`,
 * where the agenda first lived, opens its agenda view.
 */
const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/calendar',
  validateSearch: parseCalendarSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/calendar-route')),
    'CalendarRoute',
  ),
});

/**
 * Routines: saved tasks that run on a schedule, a session started with a prompt or a command
 * (docs/scheduling.md, "Routines"): `/routines`, New routine (`new`) and one routine's runs
 * (`runs`) in the address.
 */
const routinesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/routines',
  validateSearch: parseRoutinesSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/routines-route')),
    'RoutinesRoute',
  ),
});

/**
 * The vault: logins and 2FA secrets in one encrypted file (docs/vault.md, "The page"): `/vault`,
 * New entry (`new`) in the address and nothing else of it.
 */
const vaultRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/vault',
  validateSearch: parseVaultSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/vault-route')),
    'VaultRoute',
  ),
});

/**
 * Improvements: what sessions suggest the sessions after them be told, in tabs by state
 * (docs/improvements.md, "The pages").
 */
const improvementsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/improvements',
  validateSearch: parseImprovementsSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/improvements-route')),
    'ImprovementsRoute',
  ),
});

const agendaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/agenda',
  beforeLoad: () => {
    throw redirect({ to: '/calendar', search: { view: 'agenda' }, replace: true });
  },
});

/** What happened that is worth knowing: `/inbox`, its filters in the address (docs/inbox.md). */
const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inbox',
  validateSearch: parseInboxSearch,
  loader: ({ context }) => context.queryClient.prefetchQuery(inboxQuery()),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/inbox-route')),
    'InboxRoute',
  ),
});

/** What was removed, until it is deleted for good: `/trash`. */
const trashRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trash',
  loader: ({ context }) => context.queryClient.prefetchQuery(trashQuery),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/trash-route')),
    'TrashRoute',
  ),
});

/** What every session did, day by day: `/days`. Today and yesterday come first. */
const daysRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/days',
  validateSearch: parseDaysSearch,
  loader: ({ context }) => {
    const today = isoDay(Date.now());
    return context.queryClient.prefetchQuery(daysQuery(addDays(today, -1), today));
  },
  component: lazyRouteComponent(
    chunk(() => import('@/routes/days-route')),
    'DaysRoute',
  ),
});

/** Search everything: `/search?q=…&kind=…`. */
const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/search',
  validateSearch: parseFindSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/search-route')),
    'SearchRoute',
  ),
});

/** The master agent's chat: `/master` (docs/master.md). */
const masterRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/master',
  component: lazyRouteComponent(
    chunk(() => import('@/routes/master-route')),
    'MasterRoute',
  ),
});

/** What the master remembers: `/master/memory` (docs/master.md, "Memory"). */
const masterMemoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/master/memory',
  component: lazyRouteComponent(
    chunk(() => import('@/routes/master-memory-route')),
    'MasterMemoryRoute',
  ),
});

/** The master's earlier conversations, and one of them (`?id=`): `/master/earlier`. */
const masterEarlierRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/master/earlier',
  validateSearch: parseMasterEarlierSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/master-earlier-route')),
    'MasterEarlierRoute',
  ),
});

/** What sessions used: `/usage?range=30&split=model&session=<id>` (docs/usage.md). */
const usageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/usage',
  validateSearch: parseUsageSearch,
  loaderDeps: ({ search }) => ({ range: search.range, from: search.from, to: search.to }),
  loader: ({ context, deps }) => {
    const range = rangeOf(deps, isoDay(Date.now()));
    return context.queryClient.prefetchQuery(usageHistoryQuery(range.from, range.to));
  },
  component: lazyRouteComponent(
    chunk(() => import('@/routes/usage-route')),
    'UsageRoute',
  ),
});

/** Every Claude subscription's limits: `/usage/limits` (docs/usage.md, "The screen"). */
const limitsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/usage/limits',
  loader: ({ context }) => context.queryClient.prefetchQuery(planLimitsQuery),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/limits-route')),
    'LimitsRoute',
  ),
});

/** Every project: `/projects`. */
const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects',
  loader: ({ context }) => context.queryClient.prefetchQuery(projectsQuery),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/work-routes')),
    'ProjectsRoute',
  ),
});

/** One project: `/p/<id>`. */
const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/p/$id',
  loader: ({ context, params }) => context.queryClient.prefetchQuery(projectQuery(params.id)),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/work-routes')),
    'ProjectRoute',
  ),
});

/** The project's tickets by status (docs/tickets-board.md): `/p/<id>/tickets`. */
const ticketsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/p/$id/tickets',
  validateSearch: parseTicketsSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/tickets-route')),
    'TicketsRoute',
  ),
});

/**
 * A team, who is in it and what each works on: `/team/<id>`. It asks for the team itself, as the
 * Sessions page does for its list: what asks the bridge is no part of the first load.
 */
const teamRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/team/$id',
  component: lazyRouteComponent(
    chunk(() => import('@/routes/team-route')),
    'TeamRoute',
  ),
});

/** The map of all sessions: `/map`, `?at=` where one looks, `?to=` the session to go to. */
const mapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/map',
  validateSearch: parseMapSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/map-route')),
    'MapRoute',
  ),
});

/** One work item (a ticket or an issue) by its id: `/w/<id>`; `/t/<ticket>` finds it by key. */
const workItemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/w/$id',
  loader: ({ context, params }) => context.queryClient.prefetchQuery(workItemQuery(params.id)),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/work-routes')),
    'WorkItemRoute',
  ),
});

/** The database, read-only: `/data?table=items&page=2`, or the SQL tab `/data?tab=sql`. */
const dataRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/data',
  validateSearch: parseDataSearch,
  // The store is read only on the Mac: a paired device does not ask for it.
  loader: ({ context }) =>
    isPairedDevice() ? undefined : context.queryClient.prefetchQuery(dataTablesQuery),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/data-route')),
    'DataRoute',
  ),
});

/** The user guide: `/guide`, a search in it (`?q=`), one page of it (`?page=&part=`). */
const guideRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/guide',
  validateSearch: parseGuideSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/guide-route')),
    'GuideRoute',
  ),
});

/** What was refused across sessions, and what blocks one: `/blocked`, `/blocked?session=<id>`. */
const blockedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/blocked',
  validateSearch: parseBlockedSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/blocked-route')),
    'BlockedRoute',
  ),
});

/** Disk use, cleanup, retention and backup: `/storage`. */
const storageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/storage',
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(storageQuery),
      context.queryClient.prefetchQuery(settingsQuery),
    ]),
  component: lazyRouteComponent(
    chunk(() => import('@/routes/storage-route')),
    'StorageRoute',
  ),
});

/**
 * The Claude Code sessions Vitrine runs itself: `/sessions`, and one of them open beside the
 * list at `/sessions/<id>`. One route, so switching sessions keeps the page and its terminal.
 */
const terminalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sessions/{-$id}',
  validateSearch: parseTerminalsSearch,
  component: lazyRouteComponent(
    chunk(() => import('@/routes/terminals-route')),
    'TerminalsRoute',
  ),
});

/**
 * The Claude Code skills this machine's sessions load: `/skills`, and one of them open beside the
 * list at `/skills/<id>`. One route, so choosing another skill keeps the page and its list.
 */
const skillsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/skills/{-$id}',
  component: lazyRouteComponent(
    chunk(() => import('@/routes/skills-route')),
    'SkillsRoute',
  ),
});

/**
 * The Skills page's Plugins view: the marketplaces Claude Code knows and what they offer,
 * `/skills/plugins`, and one plugin open beside the list at `/skills/plugins/<plugin>@<marketplace>`.
 * Its static `plugins` segment ranks above the skills route's optional id.
 */
const pluginsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/skills/plugins/{-$plugin}',
  component: lazyRouteComponent(
    chunk(() => import('@/routes/plugins-route')),
    'PluginsRoute',
  ),
});

/** The page's address before it was named Sessions: old links and open tabs land there. */
const oldTerminalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/terminals/{-$id}',
  beforeLoad: ({ params, location }) => {
    throw redirect({
      to: '/sessions/{-$id}',
      params: { id: params.id },
      search: parseTerminalsSearch(location.search),
      replace: true,
    });
  },
});

const routeTree = rootRoute.addChildren([
  startRoute,
  everythingRoute,
  sessionRoute,
  ticketRoute,
  settingsRoute,
  todoRoute,
  panelRoute,
  captureRoute,
  calendarRoute,
  routinesRoute,
  improvementsRoute,
  vaultRoute,
  agendaRoute,
  inboxRoute,
  trashRoute,
  daysRoute,
  searchRoute,
  usageRoute,
  limitsRoute,
  masterRoute,
  masterMemoryRoute,
  masterEarlierRoute,
  projectsRoute,
  projectRoute,
  ticketsRoute,
  teamRoute,
  mapRoute,
  workItemRoute,
  dataRoute,
  storageRoute,
  guideRoute,
  blockedRoute,
  terminalsRoute,
  oldTerminalsRoute,
  skillsRoute,
  pluginsRoute,
]);

/**
 * The router starts a view transition for each navigation and listens only to its update.
 * A navigation that comes before the last one's cross-fade has run (two shortcuts in a row)
 * skips that transition, which rejects its `ready` with an AbortError nobody would handle. A
 * window resized or a phone turned during the cross-fade skips it too, with an InvalidStateError
 * ("Viewport size changed"). Each transition's outcome is handled here: a skipped one is
 * expected, anything else is reported as the error it is.
 */
function handleSkippedTransitions(): void {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function') {
    return;
  }
  const start = document.startViewTransition.bind(document);
  const settle = (error: unknown) => {
    const skipped =
      error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'InvalidStateError');
    if (!skipped) reportError(error);
  };
  let running: ViewTransition | null = null;
  document.startViewTransition = (update) => {
    const transition = start(update);
    running = transition;
    transition.ready.catch(settle);
    transition.finished.catch(settle).finally(() => {
      if (running === transition) running = null;
    });
    return transition;
  };
  pressesEndTheFade(() => running);
}

/**
 * While a cross-fade runs the browser hit-tests nothing under it, whatever the pointer-events of
 * its pseudo-elements: a press lands on <html> and the click is lost. A press during the fade ends
 * it at once, and its click goes to what is under the pointer, as it would without the fade. So does
 * the click of a press that came just before a fade began, whose release lands on <html>.
 */
function pressesEndTheFade(running: () => ViewTransition | null): void {
  const root = document.documentElement;
  let down: Element | null = null;
  const press = (e: PointerEvent) => {
    down = e.target instanceof Element && e.target !== root ? e.target : null;
    const transition = running();
    if (!transition || e.target !== root) return;
    transition.skipTransition();
    down = document.elementFromPoint(e.clientX, e.clientY);
  };
  // The press or its release landed on <html>, so the browser clicks <html>: click what was pressed
  // instead, or the nearest element holding both the press and the release, as a click would.
  const click = (e: MouseEvent) => {
    const pressed = down;
    down = null;
    if (!pressed || e.target !== root) return;
    running()?.skipTransition();
    const released = document.elementFromPoint(e.clientX, e.clientY);
    let target: Element | null = pressed;
    while (target && released && !target.contains(released)) target = target.parentElement;
    if (!target || target === root) return;
    e.stopImmediatePropagation();
    target.dispatchEvent(new MouseEvent('click', e));
  };
  window.addEventListener('pointerdown', press, { capture: true });
  window.addEventListener('click', click, { capture: true });
}

export function createAppRouter(queryClient: QueryClient) {
  handleSkippedTransitions();
  noteArrival();
  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    // TanStack Query owns the cache; the router only asks it.
    defaultPreloadStaleTime: 0,
    defaultPendingComponent: PendingPage,
    defaultErrorComponent: RouteError,
    scrollRestoration: true,
    // On a phone the page scrolls in its region, not the document (components/page-frame.tsx): a
    // new page starts it at the top as the document is.
    scrollToTopSelectors: ['[data-scroll-restoration-id="page"]'],
    // A cross-fade between pages where the browser has view transitions; CSS turns it off for reduced motion.
    defaultViewTransition: true,
  });
  // None within one page (lib/cross-fade.ts): another session on the Sessions page showed the one
  // left behind, its draft in the box, for the length of the fade.
  router.subscribe('onBeforeNavigate', ({ fromLocation, toLocation }) => {
    if (fromLocation && fromLocation.pathname !== toLocation.pathname) movedInside();
    if (!crossFades(fromLocation?.pathname ?? null, toLocation.pathname)) {
      router.shouldViewTransition = false;
    }
  });
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
