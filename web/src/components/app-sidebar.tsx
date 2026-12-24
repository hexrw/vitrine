import type { Theme } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import {
  BookOpen,
  Bot,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  Database,
  Ellipsis,
  FolderKanban,
  HardDrive,
  Inbox,
  Keyboard,
  Layers,
  LayoutGrid,
  Library,
  Lightbulb,
  ListChecks,
  type LucideIcon,
  MessageCircle,
  Monitor,
  Moon,
  Repeat,
  Search,
  Settings,
  SquareTerminal,
  Sun,
  Trash2,
  Vault,
} from 'lucide-react';
import {
  Fragment,
  type KeyboardEvent,
  lazy,
  type PointerEvent,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { usePatchSettings } from '@/api/mutations';
import { boardQuery, settingsQuery } from '@/api/queries';
import { setColumnSlot } from '@/components/column-slot';
import { LazyPopover } from '@/components/lazy-popover';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenuBadge,
  useSidebar,
} from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { helperOnMac, setHelperOpen } from '@/features/helper/helper-store';
import { setShortcutsOpen } from '@/features/shortcuts/help-store';
import { useMode } from '@/hooks/use-mode';
import { useRootScale } from '@/hooks/use-root-scale';
import { boardTally } from '@/lib/board';
import {
  COLUMN_MIN,
  type ColumnIcon,
  clampColumn,
  columnIcons,
  footRow,
  nextTheme,
  WORDED,
  wordRow,
} from '@/lib/column';
import {
  ASK_HELPER,
  ASKING,
  COLUMN,
  EVERYTHING,
  IMPROVEMENTS_PAGE,
  INBOX_ABOUT,
  INBOX_PAGE,
  MASTER,
  SESSIONS_ABOUT,
  SESSIONS_PAGE,
  SKILLS_ABOUT,
  SKILLS_PAGE,
  SKIP,
  TODO_ABOUT,
  TODO_PAGE,
  VAULT_PAGE,
} from '@/lib/glossary';
import { ADVANCED_MODE, MODE } from '@/lib/glossary-mode';
import { CALENDAR_PAGE } from '@/lib/glossary-reminders';
import { ROUTINES_PAGE } from '@/lib/glossary-routine-mark';
import { columnShows } from '@/lib/modes';
import { sidebarLayout } from '@/lib/sidebar';
import { cn } from '@/lib/utils';
import { oneTabStop } from './one-tab-stop';

// What needs the owner in Vitrine's terminals: its own chunk, after the sidebar is drawn.
const TerminalsBadge = lazy(() => import('@/features/terminal/terminals-badge'));
// How many action items and questions wait on the owner: its own chunk too.
const TodoBadge = lazy(() => import('@/features/todo/todo-badge'));
// How many notifications are unread in the Inbox: its own chunk too.
const InboxBadge = lazy(() => import('@/features/inbox/inbox-badge'));
// The plan's limit nearest to it on the Usage entry, when one is near: its own chunk too.
const LimitsBadge = lazy(() => import('@/features/usage/limits-badge'));

export const THEMES: Record<Theme, { label: string; icon: LucideIcon }> = {
  light: { label: 'Light', icon: Sun },
  system: { label: 'Same as the system', icon: Monitor },
  dark: { label: 'Dark', icon: Moon },
};

type Page = ColumnIcon | 'master';

/** Each page's icon, for the column and the phone's More sheet. */
export const ICON: Record<Page, LucideIcon> = {
  board: LayoutGrid,
  unread: LayoutGrid,
  inbox: Inbox,
  todo: ListChecks,
  calendar: CalendarRange,
  routines: Repeat,
  improvements: Lightbulb,
  vault: Vault,
  sessions: SquareTerminal,
  skills: Library,
  days: CalendarDays,
  projects: FolderKanban,
  usage: ChartColumn,
  data: Database,
  storage: HardDrive,
  trash: Trash2,
  guide: BookOpen,
  settings: Settings,
  search: Search,
  master: Bot,
};

/** Each page's name, for the column and the phone's More sheet. */
export const NAME: Record<Page, string> = {
  board: EVERYTHING,
  unread: EVERYTHING,
  inbox: INBOX_PAGE,
  todo: TODO_PAGE,
  calendar: CALENDAR_PAGE,
  routines: ROUTINES_PAGE,
  improvements: IMPROVEMENTS_PAGE,
  vault: VAULT_PAGE,
  sessions: SESSIONS_PAGE,
  skills: SKILLS_PAGE,
  days: COLUMN.days,
  projects: COLUMN.projects,
  usage: COLUMN.usage,
  data: COLUMN.data,
  storage: COLUMN.storage,
  trash: COLUMN.trash,
  guide: COLUMN.guide,
  settings: COLUMN.settings,
  search: COLUMN.search,
  master: MASTER,
};

/** The word beside a main page's icon: its name, Search's shortened. */
const word = (page: Page): string => (page === 'search' ? COLUMN.searchWord : NAME[page]);

/** Each page's key, as the ? overlay lists it (lib/keymap.ts). */
const KEYS: Partial<Record<Page, string>> = {
  board: 'G B',
  inbox: 'G N',
  todo: 'G I',
  calendar: 'G L',
  routines: 'G R',
  improvements: 'G V',
  vault: 'G E',
  sessions: 'G C',
  skills: 'G K',
  days: 'G D',
  projects: 'G P',
  usage: 'G Y',
  data: 'G A',
  storage: 'G O',
  trash: 'G X',
  settings: 'G S',
  search: '/',
  master: 'G M',
};

const ABOUT: Partial<Record<Page, string>> = {
  inbox: INBOX_ABOUT,
  todo: TODO_ABOUT,
  sessions: SESSIONS_ABOUT,
  skills: SKILLS_ABOUT,
};

/** An icon's link: its name for screen readers, the current page marked. */
const ICON_LINK =
  'relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-sidebar-foreground no-underline outline-hidden ring-sidebar-ring transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground data-[active=true]:shadow-[inset_0_0_0_1px_var(--sidebar-ring)] pointer-coarse:size-10 [&>svg]:size-4';
/** An icon with its word beside it: as tall, as wide as the word needs (lib/column.ts wordRow). */
const ICON_WORD = 'w-auto gap-1 px-1.5 text-xs pointer-coarse:w-auto pointer-coarse:px-3';
/** A count on an icon's corner. */
const ICON_BADGE =
  'pointer-events-none -top-1 -right-1 h-4 min-w-4 rounded-full px-1 text-[0.625rem] leading-none group-data-[collapsible=icon]:flex';
/** The same in a row that has words: smaller and higher, so it stands over a word and not on it. */
const WORD_BADGE = cn(ICON_BADGE, '-top-1.5 h-3.5 min-w-3.5');
/** The same count in a row of More. */
const ROW_BADGE = 'static h-5 min-w-5 rounded-full px-1.5 text-xs';

interface LinkBits {
  className?: string;
  onClick?: () => void;
  'aria-label'?: string;
  'data-active'?: boolean;
  'data-column-icon'?: string;
  children: ReactNode;
}

/** The link to a page, as its row in the sidebar went. */
function PageLink({ page, ...bits }: LinkBits & { page: Page }): ReactNode {
  switch (page) {
    case 'board':
      return (
        // The unread view is Everything too: only one of the two is the current page.
        <Link
          to="/everything"
          search={{ unread: undefined }}
          activeOptions={{ explicitUndefined: true }}
          {...bits}
        />
      );
    case 'inbox':
      return <Link to="/inbox" {...bits} />;
    case 'todo':
      return <Link to="/todo" {...bits} />;
    case 'calendar':
      return <Link to="/calendar" {...bits} />;
    case 'routines':
      return <Link to="/routines" {...bits} />;
    case 'improvements':
      return <Link to="/improvements" {...bits} />;
    case 'vault':
      return <Link to="/vault" {...bits} />;
    case 'sessions':
      return <Link to="/sessions/{-$id}" params={{ id: undefined }} {...bits} />;
    case 'skills':
      return <Link to="/skills/{-$id}" params={{ id: undefined }} {...bits} />;
    case 'days':
      return <Link to="/days" {...bits} />;
    case 'projects':
      return <Link to="/projects" {...bits} />;
    case 'usage':
      return <Link to="/usage" {...bits} />;
    case 'data':
      return <Link to="/data" {...bits} />;
    case 'storage':
      return <Link to="/storage" {...bits} />;
    case 'trash':
      return <Link to="/trash" {...bits} />;
    case 'guide':
      return <Link to="/guide" {...bits} />;
    case 'settings':
      return <Link to="/settings" {...bits} />;
    case 'search':
      return <Link to="/search" {...bits} />;
    case 'master':
      return <Link to="/master" {...bits} />;
    default:
      return null;
  }
}

interface RowSize {
  /** The row's width in px; 0 until measured. */
  width: number;
  /** An icon's side at the usual text size: 28 px, 40 under a finger (ICON_LINK). */
  icon: number;
  /** What each main page's word adds to its icon, in px, in the row's own type. */
  words: Partial<Record<ColumnIcon, number>> | null;
}

/** How wide the main pages' words are, drawn in the row's font at 12 px and the text size. */
function wordWidths(el: HTMLElement): RowSize['words'] {
  const pen = document.createElement('canvas').getContext('2d');
  if (!pen) return null;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  pen.font = `${0.75 * rem}px ${getComputedStyle(el).fontFamily}`;
  // The gap before the word (gap-1), and the part of a pixel the browser may round up.
  const add = (page: ColumnIcon) => Math.ceil(pen.measureText(word(page)).width + 0.25 * rem);
  return Object.fromEntries(WORDED.map((page) => [page, add(page)]));
}

/** The row's measures, taken again as the column changes. */
function useRowSize(): [(el: HTMLElement | null) => void, RowSize] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState<RowSize>({ width: 0, icon: 28, words: null });
  useLayoutEffect(() => {
    if (!el) return;
    const update = () =>
      setSize({
        width: Math.round(el.clientWidth),
        icon: window.matchMedia?.('(pointer: coarse)').matches ? 40 : 28,
        words: wordWidths(el),
      });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, size];
}

/** An icon with its tooltip: the page's name, what it is about, its key. */
function Tip({
  text,
  side,
  children,
}: {
  text: string;
  side: 'bottom' | 'right' | 'top';
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{text}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The column's edge: drags its width (live, kept once let go), the arrow keys move it, a double
 * click puts back the window's own width. Kept in this browser (lib/column.ts).
 */
function ColumnResizer({
  width,
  frame,
  onWidth,
}: {
  width: number;
  frame: number;
  onWidth: (px: number | null) => void;
}) {
  const drag = useRef<{ x: number; from: number; px: number; frame: HTMLElement | null } | null>(
    null,
  );
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.px !== width) onWidth(d.px);
    requestAnimationFrame(() => d.frame?.removeAttribute('data-resizing'));
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const to: Record<string, number> = {
      ArrowLeft: width - step,
      ArrowRight: width + step,
      Home: COLUMN_MIN,
      End: window.innerWidth,
    };
    const next = to[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onWidth(clampColumn(next, window.innerWidth));
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator that drags (no <hr>)
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={COLUMN.resize}
      aria-valuenow={width}
      aria-valuemin={COLUMN_MIN}
      aria-valuemax={clampColumn(window.innerWidth, window.innerWidth)}
      title={COLUMN.resizeHint}
      tabIndex={0}
      data-column-resizer=""
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const frame = event.currentTarget.closest<HTMLElement>('[data-slot="sidebar-wrapper"]');
        // The column follows the pointer at once, not through its fold's slide (styles/app.css).
        frame?.setAttribute('data-resizing', '');
        drag.current = { x: event.clientX, from: width, px: width, frame };
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d) return;
        d.px = clampColumn(d.from + event.clientX - d.x, window.innerWidth);
        d.frame?.style.setProperty('--sidebar-width', `${d.px + frame}px`);
      }}
      onPointerUp={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={keys}
      className="absolute inset-y-0 -right-1 z-20 w-3 cursor-col-resize outline-none before:absolute before:top-1/2 before:left-1/2 before:h-10 before:w-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-foreground/20 before:opacity-0 before:transition-opacity hover:before:opacity-100 focus-visible:before:bg-ring focus-visible:before:opacity-100 group-data-[collapsible=icon]:hidden"
    />
  );
}

/** More: the pages that do not fit across their row, by name, in a popover that loads when wanted. */
function MorePages({
  pages,
  active,
  side,
  badge,
  onChoose,
}: {
  pages: readonly Page[];
  active: Record<Page, boolean>;
  side: 'bottom' | 'right' | 'top';
  /** A page's count: beside its name here, and on this button, which stands for its icon. */
  badge: (page: Page, look?: string) => ReactNode;
  onChoose: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="relative flex">
      <LazyPopover
        open={open}
        onOpenChange={setOpen}
        align="start"
        className="w-56 p-1"
        trigger={(props) => (
          <Tip text={COLUMN.more} side={side}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={COLUMN.more}
              data-active={pages.some((page) => active[page])}
              className={ICON_LINK}
              {...props}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </Tip>
        )}
      >
        <ul aria-label={COLUMN.more} className="grid gap-0.5">
          {pages.map((page) => {
            const Icon = ICON[page];
            return (
              <li key={page}>
                <PageLink
                  page={page}
                  data-active={active[page]}
                  onClick={() => {
                    setOpen(false);
                    onChoose();
                  }}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-popover-foreground text-sm no-underline outline-hidden hover:bg-accent focus-visible:bg-accent data-[active=true]:font-semibold [&>svg]:size-4"
                >
                  <Icon aria-hidden="true" />
                  <span className="flex-1">{NAME[page]}</span>
                  {badge(page, ROW_BADGE)}
                  {KEYS[page] && (
                    <kbd className="font-sans text-muted-foreground text-xs">{KEYS[page]}</kbd>
                  )}
                </PageLink>
              </li>
            );
          })}
        </ul>
      </LazyPopover>
      {/* One count at most: the first page in it that has one. */}
      <div className="contents [&>*+*]:hidden">
        {pages.map((page) => (
          <Fragment key={page}>{badge(page)}</Fragment>
        ))}
      </div>
    </li>
  );
}

/**
 * The app's one column: a row of page icons at its top, the main pages with their word beside it
 * while the column is wide enough (what does not fit goes in More), the
 * Sessions list below (drawn into its box by the Sessions page, or on any other page by the
 * shell's host: components/column-slot.ts), and at its foot Settings, the Master agent, the helper,
 * the shortcuts, the theme and the system pages. Hidden (⌘B, the page bar's button), it folds to a
 * strip of the same icons; on a phone it is a drawer.
 */
export function AppSidebar({
  width,
  frame,
  onWidth,
}: {
  /**
   * Its list's width in px on a wide screen (the column adds `frame`), and what a drag or a key
   * sets (null: the window's own).
   */
  width: number;
  frame: number;
  onWidth: (px: number | null) => void;
}) {
  const location = useLocation();
  const { setOpenMobile, openMobile, isMobile, state } = useSidebar();
  const board = useQuery(boardQuery);
  const settings = useQuery(settingsQuery).data?.settings;
  const patchSettings = usePatchSettings();
  const scale = useRootScale();
  const [rowRef, row] = useRowSize();

  const tally = boardTally((board.data?.sessions ?? []).filter((s) => !s.archived));
  const search = location.search as Record<string, unknown>;
  const path = location.pathname;
  const active: Record<Page, boolean> = {
    board: path === '/everything' && !search.unread,
    unread: false,
    inbox: path === '/inbox',
    todo: path === '/todo',
    calendar: path === '/calendar',
    routines: path === '/routines',
    improvements: path === '/improvements',
    vault: path === '/vault',
    sessions: path.startsWith('/sessions'),
    skills: path.startsWith('/skills'),
    days: path === '/days',
    projects: path === '/projects' || path.startsWith('/p/'),
    usage: path === '/usage',
    data: path === '/data',
    storage: path === '/storage',
    trash: path === '/trash',
    guide: path === '/guide',
    settings: path === '/settings',
    search: path === '/search',
    master: path === '/master',
  };
  // On a phone the drawer closes once a destination is chosen.
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const collapsed = state === 'collapsed' && !isMobile;
  const theme = settings?.theme ?? 'system';
  const master = settings?.master !== false;
  const helper = settings?.helper !== false;

  // The owner's pages in their order without the hidden ones (lib/sidebar.ts) and Search across
  // the top; the foot's buttons, then the system pages. What does not fit across a row goes in its
  // More (lib/column.ts), Search always stays; folded to a strip, every icon shows.
  const layout = sidebarLayout(settings?.sidebarOrder, settings?.sidebarHidden);
  // Improvements has no page while its setting is off (docs/improvements.md).
  const improvements = settings?.improvements !== false;
  // The vault's page shows in the column only while its setting is on (docs/vault.md).
  const vault = settings?.vault === true;
  // The simple mode's column (lib/modes.ts): Sessions, To do, the Inbox, Usage, Search, the Guide,
  // Settings.
  const modes = useMode();
  const icons = columnIcons(
    layout.main.filter(
      (id) =>
        id !== 'unread' &&
        (improvements || id !== 'improvements') &&
        (vault || id !== 'vault') &&
        columnShows(id, modes.ctx),
    ),
  );
  const system = layout.system.filter((id) => columnShows(id, modes.ctx));
  const masterShown = master && columnShows('master', modes.ctx);
  // The switch between the modes; a phone is always simple and has none.
  const switchable = !modes.phone;
  const advanced = modes.mode === 'advanced';
  const size = row.icon * scale;
  const gap = 2 * scale;
  const fixed = 3 + (masterShown ? 1 : 0) + (helper ? 1 : 0) + (switchable ? 1 : 0);
  const measured = !collapsed && row.width > 0;
  const top = measured
    ? wordRow(icons, row.words, row.width, size, gap)
    : { shown: icons, more: [], worded: [] };
  const foot = measured
    ? footRow(system, fixed, row.width, size, gap)
    : { shown: system, more: [] };
  const worded: readonly Page[] = top.worded;

  const corner = worded.length > 0 ? WORD_BADGE : ICON_BADGE;
  const badge = (page: Page, look = corner) => {
    if (page === 'board' && tally.waiting > 0)
      return (
        <SidebarMenuBadge className={cn(look, 'bg-waiting-wash font-semibold text-waiting-ink')}>
          <span className="sr-only">{ASKING}: </span>
          {tally.waiting}
        </SidebarMenuBadge>
      );
    const Lazy =
      page === 'inbox'
        ? InboxBadge
        : page === 'todo'
          ? TodoBadge
          : page === 'sessions'
            ? TerminalsBadge
            : page === 'usage'
              ? LimitsBadge
              : null;
    if (!Lazy) return null;
    return (
      <Suspense fallback={null}>
        <Lazy
          className={cn(
            look,
            page !== 'sessions' &&
              page !== 'usage' &&
              'bg-primary font-semibold text-primary-foreground',
          )}
        />
      </Suspense>
    );
  };
  const tip = (page: Page) => {
    const name =
      page === 'board' && tally.waiting > 0
        ? `${EVERYTHING}, ${ASKING}: ${tally.waiting}`
        : NAME[page];
    const about = ABOUT[page];
    const keys = KEYS[page];
    return `${name}${about ? `: ${about}` : ''}${keys ? ` (${keys})` : ''}`;
  };
  const side = collapsed ? 'right' : 'bottom';
  const footSide = collapsed ? 'right' : 'top';
  const icon = (page: Page, tipSide: 'bottom' | 'right' | 'top') => {
    const Icon = ICON[page];
    return (
      <li key={page} className="relative flex">
        <Tip text={tip(page)} side={tipSide}>
          <PageLink
            page={page}
            aria-label={NAME[page]}
            data-active={active[page]}
            data-column-icon={page}
            onClick={close}
            className={cn(ICON_LINK, worded.includes(page) && ICON_WORD)}
          >
            <Icon aria-hidden="true" />
            {worded.includes(page) && <span>{word(page)}</span>}
          </PageLink>
        </Tip>
        {badge(page)}
      </li>
    );
  };
  // Each row is one Tab stop: Tab enters at the page in view and leaves; the arrows move inside.
  const rowKeys = oneTabStop({
    items: 'a[href], button:not([disabled])',
    current: ['[data-active="true"]', 'a[href]'],
    axis: collapsed ? 'vertical' : 'horizontal',
  });
  const ROW = 'flex w-full min-w-0 items-center gap-0.5 group-data-[collapsible=icon]:flex-col';

  // The phone's drawer opens on the page you are on (the dialog would pick its first button), and
  // closes once a row of the list opens a session (the address changes).
  useEffect(() => {
    if (!isMobile || !openMobile) return;
    const frame = requestAnimationFrame(() => {
      const sheet = document.querySelector<HTMLElement>(
        '[data-sidebar="sidebar"][data-mobile="true"]',
      );
      const target =
        sheet?.querySelector<HTMLElement>('[data-column-icon][data-active="true"]') ??
        sheet?.querySelector<HTMLElement>('[data-column-icon]');
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isMobile, openMobile]);
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    setOpenMobile(false);
  }, [path, setOpenMobile]);

  const ThemeIcon = THEMES[theme].icon;
  const themeWords = COLUMN.theme(THEMES[theme].label, THEMES[nextTheme(theme)].label);
  const footButton =
    'size-7 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground pointer-coarse:size-10 [&_svg]:size-4';

  return (
    <Sidebar collapsible="icon" variant="floating">
      {/* One landmark for the column; the Sessions list in it is a nav of its own. */}
      <nav aria-label={SKIP.sidebar} className="relative flex h-full min-h-0 w-full flex-col">
        <SidebarHeader className="px-1.5 pt-2 pb-1 group-data-[collapsible=icon]:px-1">
          <ul ref={rowRef} aria-label={COLUMN.pages} className={ROW} {...rowKeys}>
            {top.shown.map((page) => icon(page, side))}
            {top.more.length > 0 && (
              <MorePages
                pages={top.more}
                active={active}
                side={side}
                badge={badge}
                onChoose={close}
              />
            )}
          </ul>
        </SidebarHeader>

        {/* The Sessions list draws here (components/column-slot.ts); folded, only the icons show. */}
        <SidebarContent className="gap-0 overflow-hidden px-1 group-data-[collapsible=icon]:hidden">
          <div ref={setColumnSlot} data-column-list="" className="flex min-h-0 flex-1 flex-col" />
        </SidebarContent>

        <SidebarFooter className="px-1.5 pt-1 pb-2 group-data-[collapsible=icon]:px-1">
          <ul aria-label={COLUMN.foot} className={ROW} {...rowKeys}>
            {icon('settings', footSide)}
            {masterShown && icon('master', footSide)}
            {helper && (
              <li className="flex">
                <Tip text={`${ASK_HELPER} (${helperOnMac() ? '⌘J' : 'Ctrl+J'})`} side={footSide}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={ASK_HELPER}
                    aria-keyshortcuts={helperOnMac() ? 'Meta+J' : 'Control+J'}
                    aria-haspopup="true"
                    className={footButton}
                    onClick={() => {
                      close();
                      setHelperOpen(true);
                    }}
                  >
                    <MessageCircle aria-hidden="true" />
                  </Button>
                </Tip>
              </li>
            )}
            <li className="flex">
              <Tip text={`${COLUMN.shortcuts} (?)`} side={footSide}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={COLUMN.shortcuts}
                  aria-keyshortcuts="?"
                  className={footButton}
                  onClick={() => {
                    close();
                    setShortcutsOpen(true);
                  }}
                >
                  <Keyboard aria-hidden="true" />
                </Button>
              </Tip>
            </li>
            <li className="flex">
              <Tip text={themeWords} side={footSide}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={themeWords}
                  className={footButton}
                  onClick={() => patchSettings.mutate({ theme: nextTheme(theme) })}
                >
                  <ThemeIcon aria-hidden="true" />
                </Button>
              </Tip>
            </li>
            {switchable && (
              <li className="flex">
                <Tip text={advanced ? MODE.footOn : MODE.footOff} side={footSide}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={ADVANCED_MODE}
                    aria-pressed={advanced}
                    data-mode-switch=""
                    className={cn(
                      footButton,
                      advanced && 'bg-sidebar-accent text-sidebar-accent-foreground',
                    )}
                    onClick={() => modes.turn(!advanced)}
                  >
                    <Layers aria-hidden="true" />
                  </Button>
                </Tip>
              </li>
            )}
            {/* The system pages after a gap, as far as the row has room. */}
            {foot.shown.length + foot.more.length > 0 && (
              <li aria-hidden="true" className="flex-1 group-data-[collapsible=icon]:hidden" />
            )}
            {foot.shown.map((page) => icon(page, footSide))}
            {foot.more.length > 0 && (
              <MorePages
                pages={foot.more}
                active={active}
                side={footSide}
                badge={badge}
                onChoose={close}
              />
            )}
          </ul>
        </SidebarFooter>
        {!isMobile && <ColumnResizer width={width} frame={frame} onWidth={onWidth} />}
      </nav>
    </Sidebar>
  );
}
