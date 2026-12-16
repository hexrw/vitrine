import type { SessionCard, SidebarItem, Theme } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import {
  Bot,
  CalendarDays,
  ChartColumn,
  ChevronDown,
  Database,
  FolderKanban,
  HardDrive,
  Inbox,
  Keyboard,
  LayoutGrid,
  Library,
  ListChecks,
  MessageCircle,
  Monitor,
  Moon,
  Pin,
  Search,
  Settings,
  SquareTerminal,
  Sun,
  Trash2,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { usePatchSettings } from '@/api/mutations';
import { boardQuery, projectsQuery, settingsQuery } from '@/api/queries';
import { Wordmark } from '@/components/brand';
import { IconMark } from '@/components/icon-mark';
import { StatusDot } from '@/components/status-dot';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { PullRequestMark } from '@/components/work-mark';
import { helperOnMac, setHelperOpen } from '@/features/helper/helper-store';
import { setShortcutsOpen } from '@/features/shortcuts/help-store';
import { useNow } from '@/hooks/use-now';
import { boardTally } from '@/lib/board';
import {
  ASK_HELPER,
  BOARD,
  INBOX_ABOUT,
  INBOX_PAGE,
  MASTER,
  NEEDS_YOU,
  SESSIONS_ABOUT,
  SESSIONS_PAGE,
  SKILLS_ABOUT,
  SKILLS_PAGE,
  SKIP,
  TODO_ABOUT,
  TODO_PAGE,
} from '@/lib/glossary';
import { displayTitle, lastActive } from '@/lib/names';
import { needsLine, waitedFor } from '@/lib/needs';
import { sidebarLayout } from '@/lib/sidebar';
import { cn } from '@/lib/utils';
import { oneTabStop } from './one-tab-stop';

const PROJECTS_SHOWN = 6;

// What needs the owner in Vitrine's terminals: its own chunk, after the sidebar is drawn.
const TerminalsBadge = lazy(() => import('@/features/terminal/terminals-badge'));
// How many action items and questions wait on the owner: its own chunk too.
const TodoBadge = lazy(() => import('@/features/todo/todo-badge'));
// How many notifications are unread in the Inbox: its own chunk too.
const InboxBadge = lazy(() => import('@/features/inbox/inbox-badge'));

const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'system', label: 'Same as the system', icon: Monitor },
  { value: 'dark', label: 'Dark', icon: Moon },
];

/** The session's own pull request, or else the one it opened. */
const mainPullRequest = (s: SessionCard) =>
  s.pullRequests?.find((p) => p.link.main) ?? s.pullRequests?.find((p) => p.link.created);

/** Where the session's pull request stands, as its icon in the state's colour. */
function PullRequestBadge({ session }: { session: SessionCard }) {
  const pr = mainPullRequest(session);
  if (!pr?.state) return null;
  return (
    <SidebarMenuBadge className="text-glass-ink-soft">
      <PullRequestMark pr={pr} iconOnly />
    </SidebarMenuBadge>
  );
}

/** A session in the sidebar: its ticket in bold and its name, on one line. */
function SessionLabel({ session }: { session: SessionCard }) {
  const title = displayTitle(session);
  return (
    <span className="min-w-0 truncate">
      {title.ticket && <span className="mr-1 font-semibold">{title.ticket}</span>}
      {title.name}
    </span>
  );
}

/**
 * The app's sidebar: the mark and a way to search, the board and the
 * Inbox, the pinned sessions and those waiting on the owner, the projects,
 * the system pages (data, storage, trash), and at the foot, always in view,
 * Settings, the helper, the shortcuts and the theme. It
 * folds to an icon rail (⌘B) and becomes a sheet on a phone.
 */
export function AppSidebar() {
  const location = useLocation();
  const { setOpenMobile, openMobile, isMobile, state } = useSidebar();
  const board = useQuery(boardQuery);
  const projects = useQuery(projectsQuery);
  const settings = useQuery(settingsQuery).data?.settings;
  const patchSettings = usePatchSettings();
  const [allProjects, setAllProjects] = useState(false);
  const now = useNow();

  const sessions = (board.data?.sessions ?? []).filter((s) => !s.archived);
  const tally = boardTally(sessions);
  const pinned = sessions
    .filter((s) => s.pinned)
    .sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0));
  const waiting = sessions
    .filter((s) => s.status === 'waiting')
    .sort((a, b) => lastActive(b) - lastActive(a));
  const hidden = new Set(settings?.hiddenProjects ?? []);
  const projectList = (projects.data?.projects ?? []).filter((p) => !hidden.has(p.id));
  const shownProjects = allProjects ? projectList : projectList.slice(0, PROJECTS_SHOWN);

  const search = location.search as Record<string, unknown>;
  const onBoard = location.pathname === '/';
  const here = (path: string) => location.pathname === path;
  const sessionHere = (id: string) => location.pathname === `/s/${id}`;
  // On a phone the sheet closes once a destination is chosen.
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const theme = settings?.theme ?? 'system';
  const collapsed = state === 'collapsed' && !isMobile;

  // Every page's row, shown in the owner's order without the hidden ones (lib/sidebar.ts).
  const nav: Record<SidebarItem, ReactNode> = {
    board: (
      <SidebarMenuItem key="board">
        <SidebarMenuButton
          asChild
          isActive={onBoard && !search.unread}
          tooltip={tally.waiting > 0 ? `${BOARD}, ${NEEDS_YOU}: ${tally.waiting}` : BOARD}
        >
          <Link
            to="/"
            // The unread view is the board too: only one of the two is the current page.
            search={{ unread: undefined }}
            activeOptions={{ explicitUndefined: true }}
            onClick={close}
            className="no-underline"
          >
            <LayoutGrid aria-hidden="true" />
            <span>{BOARD}</span>
          </Link>
        </SidebarMenuButton>
        {tally.waiting > 0 && (
          <SidebarMenuBadge className="bg-waiting-wash font-semibold text-waiting-ink">
            <span className="sr-only">{NEEDS_YOU}: </span>
            {tally.waiting}
          </SidebarMenuBadge>
        )}
      </SidebarMenuItem>
    ),
    // The Inbox took Unread's place; the board's Unread filter stays (G U, its chip).
    unread: null,
    inbox: (
      <SidebarMenuItem key="inbox">
        <SidebarMenuButton
          asChild
          isActive={here('/inbox')}
          tooltip={`${INBOX_PAGE}: ${INBOX_ABOUT} (G N)`}
        >
          <Link to="/inbox" onClick={close} className="no-underline">
            <Inbox aria-hidden="true" />
            <span>{INBOX_PAGE}</span>
          </Link>
        </SidebarMenuButton>
        <Suspense fallback={null}>
          <InboxBadge />
        </Suspense>
      </SidebarMenuItem>
    ),
    todo: (
      <SidebarMenuItem key="todo">
        <SidebarMenuButton
          asChild
          isActive={here('/todo')}
          tooltip={`${TODO_PAGE}: ${TODO_ABOUT} (G I)`}
        >
          <Link to="/todo" onClick={close} className="no-underline">
            <ListChecks aria-hidden="true" />
            <span>{TODO_PAGE}</span>
          </Link>
        </SidebarMenuButton>
        <Suspense fallback={null}>
          <TodoBadge />
        </Suspense>
      </SidebarMenuItem>
    ),
    sessions: (
      <SidebarMenuItem key="sessions">
        <SidebarMenuButton
          asChild
          isActive={location.pathname.startsWith('/sessions')}
          tooltip={`${SESSIONS_PAGE}: ${SESSIONS_ABOUT} (G C)`}
        >
          <Link
            to="/sessions/{-$id}"
            params={{ id: undefined }}
            onClick={close}
            className="no-underline"
          >
            <SquareTerminal aria-hidden="true" />
            <span>{SESSIONS_PAGE}</span>
          </Link>
        </SidebarMenuButton>
        <Suspense fallback={null}>
          <TerminalsBadge />
        </Suspense>
      </SidebarMenuItem>
    ),
    skills: (
      <SidebarMenuItem key="skills">
        <SidebarMenuButton
          asChild
          isActive={location.pathname.startsWith('/skills')}
          tooltip={`${SKILLS_PAGE}: ${SKILLS_ABOUT} (G K)`}
        >
          <Link
            to="/skills/{-$id}"
            params={{ id: undefined }}
            onClick={close}
            className="no-underline"
          >
            <Library aria-hidden="true" />
            <span>{SKILLS_PAGE}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
    days: (
      <SidebarMenuItem key="days">
        <SidebarMenuButton asChild isActive={here('/days')} tooltip="Day by day (G D)">
          <Link to="/days" onClick={close} className="no-underline">
            <CalendarDays aria-hidden="true" />
            <span>Day by day</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
    projects: (
      <SidebarMenuItem key="projects">
        <SidebarMenuButton
          asChild
          isActive={here('/projects') || location.pathname.startsWith('/p/')}
          tooltip="Projects (G P)"
        >
          <Link to="/projects" onClick={close} className="no-underline">
            <FolderKanban aria-hidden="true" />
            <span>Projects</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
    usage: (
      <SidebarMenuItem key="usage">
        <SidebarMenuButton asChild isActive={here('/usage')} tooltip="Usage (G Y)">
          <Link to="/usage" onClick={close} className="no-underline">
            <ChartColumn aria-hidden="true" />
            <span>Usage</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
    data: (
      <SidebarMenuItem key="data">
        <SidebarMenuButton asChild isActive={here('/data')} tooltip="Data (G A)">
          <Link to="/data" onClick={close} className="no-underline">
            <Database aria-hidden="true" />
            <span>Data</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
    storage: (
      <SidebarMenuItem key="storage">
        <SidebarMenuButton asChild isActive={here('/storage')} tooltip="Storage and backup (G O)">
          <Link to="/storage" onClick={close} className="no-underline">
            <HardDrive aria-hidden="true" />
            <span>Storage and backup</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
    trash: (
      <SidebarMenuItem key="trash">
        <SidebarMenuButton asChild isActive={here('/trash')} tooltip="Trash">
          <Link to="/trash" onClick={close} className="no-underline">
            <Trash2 aria-hidden="true" />
            <span>Trash</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
    settings: (
      <SidebarMenuItem key="settings">
        <SidebarMenuButton asChild isActive={here('/settings')} tooltip="Settings">
          <Link to="/settings" onClick={close} className="no-underline">
            <Settings aria-hidden="true" />
            <span>Settings</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    ),
  };
  const layout = sidebarLayout(settings?.sidebarOrder, settings?.sidebarHidden);

  // The phone's sheet opens on the page you are on (the dialog would pick its first button).
  useEffect(() => {
    if (!isMobile || !openMobile) return;
    const frame = requestAnimationFrame(() => {
      const sheet = document.querySelector<HTMLElement>(
        '[data-sidebar="sidebar"][data-mobile="true"]',
      );
      const target =
        sheet?.querySelector<HTMLElement>('[data-sidebar="menu-button"][data-active="true"]') ??
        sheet?.querySelector<HTMLElement>('[data-sidebar="menu-button"]');
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isMobile, openMobile]);

  return (
    // One Tab stop, a landmark of its own: Tab enters at the page in view and leaves; the arrows
    // move inside (components/one-tab-stop.ts).
    <Sidebar
      collapsible="icon"
      variant="floating"
      role="navigation"
      aria-label={SKIP.sidebar}
      {...oneTabStop({
        items: 'a[href], button:not([disabled])',
        current: ['[data-active="true"]', 'a[href]'],
      })}
    >
      <SidebarHeader className="gap-2.5 pt-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip="Vitrine" className="hover:bg-transparent">
              <Link to="/" onClick={close} className="text-sidebar-foreground no-underline">
                {/* The mark on the menu icons' centre line, open or folded (the name then falls outside). */}
                <Wordmark className="-ml-1 group-data-[collapsible=icon]:ml-1" />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              variant="outline"
              isActive={here('/search')}
              tooltip="Search everything (/)"
              className="bg-fill text-glass-ink-soft shadow-none hover:shadow-none"
            >
              <Link to="/search" onClick={close} className="no-underline">
                <Search aria-hidden="true" />
                <span className="flex-1">Search</span>
                <kbd className="ml-auto rounded-md bg-glass-ink/10 px-1.5 font-sans text-[0.6875rem] leading-5">
                  /
                </kbd>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {layout.main.length > 0 && (
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>{layout.main.map((id) => nav[id])}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {pinned.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Pinned</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {pinned.map((s) => (
                  <SidebarMenuItem key={s.id}>
                    <SidebarMenuButton
                      asChild
                      isActive={sessionHere(s.id)}
                      tooltip={displayTitle(s).name}
                    >
                      <Link
                        to="/s/$id"
                        params={{ id: s.id }}
                        onClick={close}
                        className="no-underline"
                      >
                        <Pin aria-hidden="true" className="text-glass-ink-soft" />
                        <SessionLabel session={s} />
                      </Link>
                    </SidebarMenuButton>
                    <PullRequestBadge session={s} />
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {waiting.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>{NEEDS_YOU}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {waiting.map((s) => (
                  <SidebarMenuItem key={s.id}>
                    <SidebarMenuButton
                      asChild
                      size="lg"
                      isActive={sessionHere(s.id)}
                      tooltip={`${displayTitle(s).name}: ${needsLine(s.needs, s.waitingFor)}`}
                      className="h-auto min-h-11 py-1.5 group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:justify-center"
                    >
                      <Link
                        to="/s/$id"
                        params={{ id: s.id }}
                        onClick={close}
                        className="no-underline"
                      >
                        <StatusDot
                          status="waiting"
                          className="mt-0.5 self-start group-data-[collapsible=icon]:mt-0 group-data-[collapsible=icon]:self-center"
                        />
                        {/* Folded to a rail, the dot alone; the tooltip has the words. */}
                        <span className="grid min-w-0 gap-0.5 leading-4 group-data-[collapsible=icon]:hidden">
                          <SessionLabel session={s} />
                          <span className="truncate text-waiting-ink text-xs">
                            {needsLine(s.needs, s.waitingFor)}
                            {waitedFor(s.needs?.since ?? s.statusAt, now) && (
                              <span> · {waitedFor(s.needs?.since ?? s.statusAt, now)}</span>
                            )}
                          </span>
                        </span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        <SidebarGroup>
          <SidebarGroupLabel>Projects</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {!projects.data
                ? [0, 1, 2].map((i) => (
                    <SidebarMenuItem key={i}>
                      <SidebarMenuSkeleton showIcon />
                    </SidebarMenuItem>
                  ))
                : shownProjects.map((p) => (
                    <SidebarMenuItem key={p.id}>
                      <SidebarMenuButton
                        asChild
                        isActive={here(`/p/${p.id}`)}
                        tooltip={`${p.name}, ${p.sessions} sessions`}
                        // Room for the count and, on hover, the board button beside it.
                        className="group-has-data-[sidebar=menu-action]/menu-item:pr-16"
                      >
                        <Link
                          to="/p/$id"
                          params={{ id: p.id }}
                          onClick={close}
                          className="no-underline"
                        >
                          <IconMark icon={p.icon} label={p.name} seed={p.name} size="xs" />
                          <span>{p.name}</span>
                        </Link>
                      </SidebarMenuButton>
                      <SidebarMenuAction
                        asChild
                        showOnHover
                        className="right-9 text-glass-ink-soft max-md:hidden"
                      >
                        <Link
                          to="/"
                          search={{ project: p.name }}
                          onClick={close}
                          aria-label={`Show ${p.name} on the board`}
                          title="Show on the board"
                          className="no-underline"
                        >
                          <LayoutGrid aria-hidden="true" />
                        </Link>
                      </SidebarMenuAction>
                      <SidebarMenuBadge className="text-glass-ink-soft">
                        {p.liveSessions > 0 && (
                          <span aria-hidden="true" className="mr-1 size-1.5 rounded-full bg-busy" />
                        )}
                        <span className="sr-only">{p.liveSessions} running, </span>
                        {p.sessions}
                        <span className="sr-only"> sessions</span>
                      </SidebarMenuBadge>
                    </SidebarMenuItem>
                  ))}
              {projectList.length > PROJECTS_SHOWN && (
                <SidebarMenuItem>
                  <SidebarMenuButton
                    onClick={() => setAllProjects((all) => !all)}
                    aria-expanded={allProjects}
                    className="text-glass-ink-soft"
                    tooltip={allProjects ? 'Fewer projects' : 'Every project'}
                  >
                    <ChevronDown
                      aria-hidden="true"
                      className={cn('transition-transform', allProjects && 'rotate-180')}
                    />
                    <span>
                      {allProjects ? 'Fewer' : `${projectList.length - PROJECTS_SHOWN} more`}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {/* The system pages scroll with the rest, so a short window hides nothing. */}
        {layout.system.length > 0 && (
          <SidebarGroup className="mt-auto">
            <SidebarGroupLabel>System</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>{layout.system.map((id) => nav[id])}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="pb-3">
        <SidebarMenu>
          {/* Settings stays in view however tall the lists above grow (lib/sidebar.ts). */}
          {layout.foot.map((id) => nav[id])}
          {settings?.master !== false && (
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={here('/master')} tooltip={`${MASTER} (G M)`}>
                <Link to="/master" onClick={close} className="no-underline">
                  <Bot aria-hidden="true" />
                  <span>{MASTER}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {settings?.helper !== false && (
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={`${ASK_HELPER} (${helperOnMac() ? '⌘J' : 'Ctrl+J'})`}
                aria-keyshortcuts={helperOnMac() ? 'Meta+J' : 'Control+J'}
                aria-haspopup="true"
                onClick={() => {
                  close();
                  setHelperOpen(true);
                }}
              >
                <MessageCircle aria-hidden="true" />
                <span className="flex-1">{ASK_HELPER}</span>
                <kbd className="rounded-md bg-glass-ink/10 px-1.5 font-sans text-[0.6875rem] leading-5">
                  {helperOnMac() ? '⌘J' : 'Ctrl J'}
                </kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Keyboard shortcuts (?)"
              aria-keyshortcuts="?"
              onClick={() => {
                close();
                setShortcutsOpen(true);
              }}
            >
              <Keyboard aria-hidden="true" />
              <span className="flex-1">Keyboard shortcuts</span>
              <kbd className="rounded-md bg-glass-ink/10 px-1.5 font-sans text-[0.6875rem] leading-5">
                ?
              </kbd>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem className="pt-1">
            {/* Folded to a rail, the theme stays in the settings and the palette. */}
            {!collapsed && (
              <ToggleGroup
                type="single"
                aria-label="Theme"
                variant="default"
                size="sm"
                spacing={0.5}
                value={theme}
                onValueChange={(value) => {
                  const next = THEMES.find((t) => t.value === value);
                  if (next) patchSettings.mutate({ theme: next.value });
                }}
                className="segmented grid w-full auto-cols-fr grid-flow-col"
              >
                {THEMES.map((t) => (
                  <ToggleGroupItem
                    key={t.value}
                    value={t.value}
                    aria-label={t.label}
                    title={t.label}
                    className="h-7"
                  >
                    <t.icon aria-hidden="true" />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
