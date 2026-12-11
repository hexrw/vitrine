import { useQuery } from '@tanstack/react-query';
import { type ErrorComponentProps, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { lazy, type ReactNode, Suspense, useEffect, useRef } from 'react';
import { useLiveUpdates } from '@/api/live';
import { boardQuery, settingsQuery } from '@/api/queries';
import { AppSidebar } from '@/components/app-sidebar';
import { useFaviconBadge } from '@/components/brand';
import { PageFrame } from '@/components/page-frame';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { TooltipProvider } from '@/components/ui/tooltip';
import { HelperHost } from '@/features/helper/helper-host';
import { InboxHost } from '@/features/inbox/inbox-host';
import { PaletteHost } from '@/features/palette/palette-host';
import { setShortcutsOpen } from '@/features/shortcuts/help-store';
import { useShortcuts } from '@/features/shortcuts/registry';
import { ShortcutsHost } from '@/features/shortcuts/shortcuts-host';
import { NotifyHost } from '@/features/terminal/notify-host';
import { useAppearance } from '@/hooks/use-appearance';
import { useWindowTitle } from '@/hooks/use-document-title';
import { useTheme } from '@/hooks/use-theme';
import { sidebarOpenFromCookie } from '@/lib/app';
import { boardTally } from '@/lib/board';

/** After a navigation, focus goes to the new page's heading (unless the page put it somewhere). */
function useFocusOnNavigate() {
  const pathname = useLocation({ select: (l) => l.pathname });
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each new page (pathname)
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let frame = 0;
    let tries = 0;
    const settle = () => {
      const main = document.getElementById('main');
      const active = document.activeElement;
      if (main && active && active !== document.body && main.contains(active)) return;
      // A dialog the new page opened (New session, from another page's link) keeps the focus, and
      // so does a panel that led here and stays open (the helper's).
      if (active?.closest('[role="dialog"][data-state="open"], [data-keeps-focus]')) return;
      const heading = main?.querySelector<HTMLElement>('h1');
      if (heading) heading.focus({ preventScroll: true });
      else if (++tries < 30) frame = requestAnimationFrame(settle);
    };
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(settle);
    });
    // A dialog that led here (the palette) hands focus back as it finishes closing: try again then.
    const late = window.setTimeout(settle, 350);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(late);
    };
  }, [pathname]);
}

/**
 * The app: the sidebar beside the page, live updates, the theme and the appearance, the window's
 * title and icon, the palette and the shortcuts overlay.
 */
export function RootLayout(): ReactNode {
  useLiveUpdates();
  const navigate = useNavigate();
  const settings = useQuery(settingsQuery).data?.settings;
  useTheme(settings?.theme);
  useAppearance(settings);
  const sessions = useQuery(boardQuery).data?.sessions ?? [];
  const waiting = useWindowTitle(boardTally(sessions).waiting);
  useFaviconBadge(waiting);
  useFocusOnNavigate();
  useShortcuts('everywhere', {
    help: () => setShortcutsOpen(true),
    // The plain board, as the sidebar's Board link goes: no filters, the default view.
    goBoard: () => void navigate({ to: '/', search: {} }),
    goUnread: () => void navigate({ to: '/', search: { unread: true } }),
    goSettings: () => void navigate({ to: '/settings' }),
    goTrash: () => void navigate({ to: '/trash' }),
    goDays: () => void navigate({ to: '/days' }),
    goProjects: () => void navigate({ to: '/projects' }),
    goUsage: () => void navigate({ to: '/usage' }),
    goData: () => void navigate({ to: '/data' }),
    goStorage: () => void navigate({ to: '/storage' }),
    goTerminals: () => void navigate({ to: '/sessions/{-$id}', params: { id: undefined } }),
    goTodo: () => void navigate({ to: '/todo' }),
    goInbox: () => void navigate({ to: '/inbox' }),
    goSkills: () => void navigate({ to: '/skills/{-$id}', params: { id: undefined } }),
    search: () => void navigate({ to: '/search' }),
  });
  return (
    <Shell
      hosts={
        <>
          <ShortcutsHost />
          <PaletteHost />
          <HelperHost />
          <NotifyHost />
          <InboxHost />
        </>
      }
    >
      <Outlet />
    </Shell>
  );
}

/**
 * The frame every page sits in: the sidebar's provider, the sidebar and the inset beside it. The
 * page frame's sidebar button and the palette read the provider and throw outside it, so what the
 * root route shows in RootLayout's place (its pending page while the first board loads, its error
 * page) comes in this frame too. `sidebar` false leaves the sidebar out, for the error page, in
 * case the sidebar is what broke; `hosts` go inside the provider after the page.
 */
function Shell({
  sidebar = true,
  hosts,
  children,
}: {
  sidebar?: boolean;
  hosts?: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <SidebarProvider defaultOpen={sidebarOpenFromCookie(document.cookie, window.innerWidth)}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md border bg-background px-3 py-1.5 text-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      {sidebar && <AppSidebar />}
      {/* The stock provider sets tooltips to open at once; the page keeps the app's gentler delay. */}
      <TooltipProvider delayDuration={500} skipDelayDuration={200}>
        <SidebarInset className="min-w-0 bg-transparent">{children}</SidebarInset>
      </TooltipProvider>
      {hosts}
    </SidebarProvider>
  );
}

/** The root route's pending page: the first board answer is slow to come (a cold server). */
export function RootPending(): ReactNode {
  return (
    <Shell>
      <PendingPage />
    </Shell>
  );
}

/** The root route's error page: RootLayout or its loader broke. */
export function RootError(props: ErrorComponentProps): ReactNode {
  return (
    <Shell sidebar={false}>
      <RouteError {...props} />
    </Shell>
  );
}

// The not-found page and the error page are rarely seen: they load when they are.
const LazyNotFound = lazy(() => import('./fallbacks').then((m) => ({ default: m.NotFound })));
const LazyRouteError = lazy(() =>
  import('./fallbacks').then((m) => ({ default: m.RouteErrorPage })),
);

export function NotFoundPage(): ReactNode {
  return (
    <Suspense fallback={<PendingPage />}>
      <LazyNotFound />
    </Suspense>
  );
}

export function RouteError(props: ErrorComponentProps): ReactNode {
  return (
    <Suspense fallback={<PendingPage />}>
      <LazyRouteError {...props} />
    </Suspense>
  );
}

/** A session or ticket page while it loads: its overview and a few collapsed rows. */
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
      <div className="rounded-2xl bg-card p-5 border border-black/[0.06] dark:border-white/[0.08] sm:p-6">
        <Skeleton className="h-7 w-[min(36rem,80%)]" />
        <Skeleton className="mt-3 h-4 w-[min(28rem,60%)]" />
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid gap-2">
            <Skeleton className="h-4 w-[min(44rem,95%)]" />
            <Skeleton className="h-4 w-[min(40rem,85%)]" />
            <Skeleton className="h-4 w-[min(30rem,60%)]" />
          </div>
          <div className="grid gap-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
        <Skeleton className="mt-6 h-12 w-full rounded-xl" />
      </div>
      <div className="mt-6 grid gap-px overflow-hidden rounded-2xl bg-border">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex h-12 items-center gap-3 bg-card px-4">
            <Skeleton className="size-4 rounded-full" />
            <Skeleton className="h-4 w-48" />
          </div>
        ))}
      </div>
    </div>
  );
}
