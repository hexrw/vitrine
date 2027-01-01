import { useQuery } from '@tanstack/react-query';
import { Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import {
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useLiveUpdates } from '@/api/live';
import { boardQuery, settingsQuery } from '@/api/queries';
import { AppSidebar } from '@/components/app-sidebar';
import { useFaviconBadge } from '@/components/brand';
import { PageFrame } from '@/components/page-frame';
import { PhoneBar } from '@/components/phone-bar';
import { SkipLinks } from '@/components/skip-links';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AskHost } from '@/features/ask/ask-host';
import { BranchHost } from '@/features/branch/branch-host';
import { ErrorHosts } from '@/features/errors/error-host';
import { FreshHost } from '@/features/fresh/fresh-host';
import { HelperHost } from '@/features/helper/helper-host';
import { InboxHost } from '@/features/inbox/inbox-host';
import { LongHost } from '@/features/long/long-host';
import { publishMode } from '@/features/mode/mode-store';
import { PaletteHost } from '@/features/palette/palette-host';
import { RemindHost } from '@/features/reminders/remind-host';
import { setShortcutsOpen } from '@/features/shortcuts/help-store';
import { openLineMenu, openPageFilters } from '@/features/shortcuts/line-menu';
import { useShortcuts } from '@/features/shortcuts/registry';
import { ShortcutsHost } from '@/features/shortcuts/shortcuts-host';
import { useSwitcherKey } from '@/features/switcher/switcher-store';
import { TeamHost } from '@/features/team/team-host';
import { NotifyHost } from '@/features/terminal/notify-host';
import { useAppearance } from '@/hooks/use-appearance';
import { useWindowTitle } from '@/hooks/use-document-title';
import { useMode } from '@/hooks/use-mode';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useRootScale } from '@/hooks/use-root-scale';
import { readStored, writeStored } from '@/hooks/use-stored';
import { useTheme } from '@/hooks/use-theme';
import { sidebarChoice, sidebarOpen } from '@/lib/app';
import { askingNow } from '@/lib/board-shell';
import { COLUMN_WIDTH_KEY, columnWidth, RAIL_WIDTH } from '@/lib/column';
import { barePage, shellParts } from '@/lib/phone';
import { setTimePrefs } from '@/lib/time-prefs';

// The Sessions list in the column on the other pages: the Sessions page's chunk, after the first
// paint (features/terminal/sessions-host.tsx).
const SessionsHost = lazy(() => import('@/features/terminal/sessions-host'));
// A file dragged over the window (features/spring/spring-host.tsx): after the first paint too.
const SpringHost = lazy(() => import('@/features/spring/spring-host'));

/** The list's width on a wide screen, as the owner dragged it, else its own; the rail's; the window's. */
function useColumnWidth() {
  const scale = useRootScale();
  const [stored, setStored] = useState(() => readStored(COLUMN_WIDTH_KEY));
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const resized = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', resized);
    return () => window.removeEventListener('resize', resized);
  }, []);
  const set = (px: number | null) => {
    const value = px === null ? '' : String(px);
    writeStored(COLUMN_WIDTH_KEY, value);
    setStored(value);
  };
  return {
    width: columnWidth(stored, windowWidth, scale),
    setWidth: set,
    rail: Math.round(RAIL_WIDTH * scale),
    windowWidth,
  };
}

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
      // The page's header holds its own actions (a session's views, Pin, its menu): a control
      // there that has the focus keeps it, as one in the page does.
      if (active?.closest('header[data-app-header]')) return;
      // A row of the Sessions list in the column keeps it (j, k, the arrows and Enter open
      // sessions from the list, as they did when the list was in the page).
      if (active?.closest('[data-column-list]')) return;
      // A dialog the new page opened (New session, from another page's link) keeps the focus, and
      // so does a panel that led here and stays open (the helper's), and a menu opened since (a
      // row's "more" menu, which taking its focus would close).
      if (
        active?.closest(
          '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [data-keeps-focus]',
        )
      )
        return;
      // The page's own heading (a message), else its name in the bar.
      const heading =
        main?.querySelector<HTMLElement>('h1') ?? document.querySelector<HTMLElement>('h1');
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

/** The page is one without the column and the bars (lib/phone.ts barePage). */
const useBare = (): boolean => useLocation({ select: (l) => barePage(l.pathname) });

/**
 * The app: the sidebar beside the page, live updates, the theme and the appearance, the window's
 * title and icon, the palette and the shortcuts overlay.
 */
export function RootLayout(): ReactNode {
  useLiveUpdates();
  const navigate = useNavigate();
  const settings = useQuery(settingsQuery).data?.settings;
  // Every time the app writes follows the clock, date and week settings (lib/format.ts).
  setTimePrefs({
    timeFormat: settings?.timeFormat,
    dateFormat: settings?.dateFormat,
    weekStart: settings?.weekStart,
  });
  useTheme(settings?.theme);
  useAppearance(settings);
  const sessions = useQuery(boardQuery).data?.sessions ?? [];
  const waiting = useWindowTitle(askingNow(sessions));
  useFaviconBadge(waiting);
  useFocusOnNavigate();
  // The key listener, which is no component, reads the mode from here (lib/modes.ts KEYS).
  publishMode(useMode().ctx);
  const bare = useBare();
  useShortcuts(bare ? 'everywhere' : null, { help: () => setShortcutsOpen(true) });
  useShortcuts(bare ? null : 'everywhere', {
    help: () => setShortcutsOpen(true),
    // Plain Everything, as the sidebar's link goes: no filters, the default view.
    goBoard: () => void navigate({ to: '/everything', search: {} }),
    goUnread: () => void navigate({ to: '/everything', search: { unread: true } }),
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
    goCalendar: () => void navigate({ to: '/calendar' }),
    goRoutines: () => void navigate({ to: '/routines' }),
    goMap: () => void navigate({ to: '/map' }),
    goImprovements: () => void navigate({ to: '/improvements' }),
    goVault: () => void navigate({ to: '/vault' }),
    goMaster: () => {
      if (settings?.master !== false) void navigate({ to: '/master' });
    },
    goSkills: () => void navigate({ to: '/skills/{-$id}', params: { id: undefined } }),
    search: () => void navigate({ to: '/search' }),
    lineMenu: openLineMenu,
    filters: openPageFilters,
  });
  if (bare) {
    return (
      <Shell
        hosts={
          <>
            <ShortcutsHost />
            <NotifyHost />
            <ErrorHosts />
          </>
        }
      >
        <Outlet />
      </Shell>
    );
  }
  return (
    <Shell
      hosts={
        <>
          <ShortcutsHost />
          <PaletteHost />
          <HelperHost />
          <RemindHost />
          <BranchHost />
          <FreshHost />
          <LongHost />
          <TeamHost />
          <AskHost />
          <NotifyHost />
          <InboxHost />
          <ErrorHosts />
          <Suspense fallback={null}>
            <SessionsHost />
          </Suspense>
          <Suspense fallback={null}>
            <SpringHost />
          </Suspense>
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
 * root route shows in RootLayout's place while the first board loads comes in this frame too. Its
 * error page needs none of it. `hosts` go inside the provider after the page.
 */
function Shell({ hosts, children }: { hosts?: ReactNode; children: ReactNode }): ReactNode {
  // The column is the rail and the list; folded, the rail alone.
  const { width, setWidth, rail, windowWidth } = useColumnWidth();
  // The provider writes the choice to its cookie as it calls `setChosen`.
  const [chosen, setChosen] = useState(() => sidebarChoice(document.cookie));
  // On a phone (lib/phone.ts) no column: the bar at the bottom instead (docs/web.md, "On a phone").
  const phone = usePhoneLayout();
  const bare = useBare();
  // ⌘O opens the header's session switcher (features/switcher/), from the pending page's header too.
  useSwitcherKey(!bare);
  const parts = shellParts(phone, bare);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-phone', phone);
    // The phone's frame (app.css, "Scrolling on a phone"): the document never scrolls, each page
    // scrolls in its one region. Off with the frame gone (the root's error page scrolls as before).
    root.toggleAttribute('data-phone-frame', phone);
    return () => root.removeAttribute('data-phone-frame');
  }, [phone]);
  return (
    <SidebarProvider
      // The column holds the Sessions list. Until the person folds or unfolds it, the window's width
      // says whether it is open (lib/app.ts); under md it is a drawer, which keeps its own state.
      open={sidebarOpen(chosen, windowWidth)}
      onOpenChange={setChosen}
      style={
        {
          '--sidebar-width': `${width + rail}px`,
          '--sidebar-width-icon': `${rail}px`,
        } as CSSProperties
      }
    >
      {!bare && <SkipLinks />}
      {parts.sidebar && <AppSidebar width={width} rail={rail} onWidth={setWidth} />}
      {/* The stock provider sets tooltips to open at once; the page keeps the app's gentler delay. */}
      <TooltipProvider delayDuration={500} skipDelayDuration={200}>
        <SidebarInset className={parts.inset}>{children}</SidebarInset>
      </TooltipProvider>
      {parts.bar && <PhoneBar />}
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
      <div className="card card-pad">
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
