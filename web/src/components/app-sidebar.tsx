import type { Theme } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import {
  BookOpen,
  Bot,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  Check,
  Database,
  Ellipsis,
  FolderKanban,
  HardDrive,
  Inbox,
  Keyboard,
  LayoutGrid,
  Library,
  Lightbulb,
  ListChecks,
  type LucideIcon,
  MessageCircle,
  Monitor,
  Moon,
  Network,
  OctagonAlert,
  Repeat,
  Search,
  Settings,
  SquareTerminal,
  Sun,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Vault,
  Weight,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { settingsQuery } from '@/api/queries';
import { setColumnSlot } from '@/components/column-slot';
import { LazyPopover } from '@/components/lazy-popover';
import { quietLazy } from '@/components/quiet-lazy';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { helperOnMac, setHelperOpen } from '@/features/helper/helper-store';
import { setPaletteOpen } from '@/features/palette/palette-store';
import { setShortcutsOpen } from '@/features/shortcuts/help-store';
import { useMode } from '@/hooks/use-mode';
import { useRootScale } from '@/hooks/use-root-scale';
import { useSaveSetting } from '@/hooks/use-save-setting';
import {
  COLUMN_MAX,
  COLUMN_MIN,
  type ColumnIcon,
  clampColumn,
  modePlaces,
  nextTheme,
  railFit,
  railPages,
  WORDED,
} from '@/lib/column';
import { ADVANCED_MODE, MODE } from '@/lib/glossary-mode';
import {
  ASK_HELPER,
  CALENDAR_PAGE,
  COLUMN,
  EVERYTHING,
  IMPROVEMENTS_PAGE,
  INBOX_ABOUT,
  INBOX_PAGE,
  MAP_ABOUT,
  MAP_PAGE,
  MASTER,
  ROUTINES_PAGE,
  SESSIONS_ABOUT,
  SESSIONS_PAGE,
  SKILLS_ABOUT,
  SKILLS_PAGE,
  SKIP,
  TODO_ABOUT,
  TODO_PAGE,
  VAULT_PAGE,
} from '@/lib/glossary-shell';
import { chordLabel, PALETTE_CHORD } from '@/lib/key-label';
import { columnShows, partShows } from '@/lib/modes-shell';
import { ownOrder, sidebarLayout } from '@/lib/sidebar';
import { cn } from '@/lib/utils';
import { oneTabStop } from './one-tab-stop';

// How many action items and questions wait on the owner: its own chunk, after the rail is drawn.
const TodoBadge = quietLazy(() => import('@/features/todo/todo-badge'));
// How many notifications are unread in the Inbox: its own chunk too.
const InboxBadge = quietLazy(() => import('@/features/inbox/inbox-badge'));
// Drawn in More alone, so it loads as that opens.
const BlockedBadge = quietLazy(() => import('@/features/blocked/blocked-badge'));
// The plan's limit nearest to it, when one is near: its own chunk too.
// This machine's load, only while it is strained or critical: its own chunk too.
const LoadMark = quietLazy(() => import('@/features/storage/load-mark'));
const LimitsBadge = quietLazy(() => import('@/features/usage/limits-badge'));
// The heavy slot, while someone holds it or waits for it: its own chunk too.
const RailSlot = quietLazy(() => import('@/features/terminal/slot-indicator'));

export const THEMES: Record<Theme, { label: string; icon: LucideIcon }> = {
  light: { label: 'Light', icon: Sun },
  system: { label: 'Same as the system', icon: Monitor },
  dark: { label: 'Dark', icon: Moon },
};

type Page = ColumnIcon | 'master';

/** Each page's icon, for the rail and the phone's More sheet. */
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
  map: Network,
  skills: Library,
  days: CalendarDays,
  projects: FolderKanban,
  usage: ChartColumn,
  blocked: OctagonAlert,
  data: Database,
  storage: HardDrive,
  trash: Trash2,
  guide: BookOpen,
  settings: Settings,
  search: Search,
  master: Bot,
};

/** Each page's name, for the rail and the phone's More sheet. */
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
  map: MAP_PAGE,
  skills: SKILLS_PAGE,
  days: COLUMN.days,
  projects: COLUMN.projects,
  usage: COLUMN.usage,
  blocked: COLUMN.blocked,
  data: COLUMN.data,
  storage: COLUMN.storage,
  trash: COLUMN.trash,
  guide: COLUMN.guide,
  settings: COLUMN.settings,
  search: COLUMN.palette,
  master: MASTER,
};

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
  map: 'G W',
  skills: 'G K',
  days: 'G D',
  projects: 'G P',
  usage: 'G Y',
  data: 'G A',
  storage: 'G O',
  trash: 'G X',
  settings: 'G S',
  master: 'G M',
};

const ABOUT: Partial<Record<Page, string>> = {
  inbox: INBOX_ABOUT,
  todo: TODO_ABOUT,
  sessions: SESSIONS_ABOUT,
  map: MAP_ABOUT,
  skills: SKILLS_ABOUT,
};

/**
 * A place on the rail: an icon, 36 by 32 px, in the frame's soft ink; the page in view on the open
 * line's fill. In rem, not on the spacing unit, so a density or a button keeps the rail's measures
 * (`SIZE` below says the same to lib/column.ts).
 */
const RAIL_ITEM =
  'relative inline-flex h-[2rem] w-[2.25rem] shrink-0 items-center justify-center rounded-md p-0 text-glass-ink-soft no-underline outline-hidden hover:bg-fill hover:text-glass-ink focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset data-[active=true]:bg-fill-strong data-[active=true]:text-glass-ink pointer-coarse:h-[2.75rem] pointer-coarse:w-[2.75rem] [&_svg]:size-4';
/** A main page: its word under the icon, 48 by 44 px. */
const RAIL_MAIN =
  'h-[2.75rem] w-[3rem] flex-col gap-0.5 text-[0.6875rem] leading-[0.875rem] tracking-[-0.01em]';
/** Search: a main page's place, as much taller (`SIZE.key`) as the line of its key needs. */
const RAIL_SEARCH = 'h-[3.25rem] font-normal has-[>svg]:px-0 pointer-coarse:h-[3.25rem]';
/**
 * The switch between the modes: a main page's height and its word under it, a little wider for the
 * word. On: its knob at the other side and filled, on a light fill (the page in view's is stronger).
 */
const RAIL_MODE =
  'w-[3.25rem] font-normal has-[>svg]:px-0 pointer-coarse:w-[3.25rem] aria-pressed:bg-fill aria-pressed:text-glass-ink [&_svg]:size-5 aria-pressed:[&_circle]:fill-current';
/**
 * Their heights, the line of Search's key, the gap between two and the one over the first, in px at
 * the usual text size.
 */
const SIZE = { main: 44, other: 32, coarse: 44, key: 8, gap: 4, top: 8 };
/** A count on an icon's corner: a fact, on the frame's own ground. */
const COUNT =
  'top-0.5 right-0 h-4 min-w-4 rounded-sm px-0.5 font-mono font-normal text-[0.6875rem] leading-none group-data-[collapsible=icon]:flex';

interface LinkBits {
  className?: string;
  onClick?: () => void;
  'aria-label'?: string;
  'data-active'?: boolean;
  'data-column-icon'?: string;
  children: ReactNode;
}

/** The link to a page; Search is none (`RailSearch`). */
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
    case 'map':
      return <Link to="/map" {...bits} />;
    case 'skills':
      return <Link to="/skills/{-$id}" params={{ id: undefined }} {...bits} />;
    case 'days':
      return <Link to="/days" {...bits} />;
    case 'projects':
      return <Link to="/projects" {...bits} />;
    case 'usage':
      return <Link to="/usage" {...bits} />;
    case 'blocked':
      return <Link to="/blocked" {...bits} />;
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
    case 'master':
      return <Link to="/master" {...bits} />;
    default:
      return null;
  }
}

/**
 * How tall the rail's room for pages is (null: not measured yet), taken again as the window or the
 * rail's foot changes; and its element, once it is on the page.
 */
function useHeight(): [(el: HTMLElement | null) => void, number | null, HTMLElement | null] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    const update = () => setHeight(el.clientHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, height, el];
}

/** An icon with its tooltip: the page's name, what it is about, its key. */
function Tip({ text, children }: { text: string; children: ReactNode }) {
  // Not in the drawer, which opens with the focus on the page in view: it would lie over the list.
  const { isMobile } = useSidebar();
  return (
    <Tooltip open={isMobile ? false : undefined}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{text}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The list's edge: drags its width (live, kept once let go), the arrow keys move it, a double
 * click puts back its own width. Kept in this browser (lib/column.ts).
 */
function ColumnResizer({
  width,
  rail,
  onWidth,
}: {
  width: number;
  rail: number;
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
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const to: Record<string, number> = {
      ArrowLeft: width - step,
      ArrowRight: width + step,
      Home: COLUMN_MIN,
      End: COLUMN_MAX,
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
      aria-valuemax={clampColumn(COLUMN_MAX, window.innerWidth)}
      title={COLUMN.resizeHint}
      tabIndex={0}
      data-column-resizer=""
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const frame = event.currentTarget.closest<HTMLElement>('[data-slot="sidebar-wrapper"]');
        drag.current = { x: event.clientX, from: width, px: width, frame };
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d) return;
        d.px = clampColumn(d.from + event.clientX - d.x, window.innerWidth);
        d.frame?.style.setProperty('--sidebar-width', `${d.px + rail}px`);
      }}
      onPointerUp={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={keys}
      className="absolute inset-y-0 -right-1 z-20 w-3 cursor-col-resize outline-none before:absolute before:top-1/2 before:left-1/2 before:h-10 before:w-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-foreground/20 before:opacity-0 before:transition-opacity hover:before:opacity-100 focus-visible:before:bg-ring focus-visible:before:opacity-100 group-data-[collapsible=icon]:hidden"
    />
  );
}

/**
 * Search, the last of the main places: no page but the way to the palette, as its key, which stands
 * small under the word.
 */
function RailSearch({ keys, mac, onOpen }: { keys: string; mac: boolean; onOpen: () => void }) {
  const name = `${COLUMN.palette} (${keys})`;
  return (
    <li className="flex">
      <Tip text={name}>
        <Button
          variant="ghost"
          aria-label={name}
          aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'}
          aria-haspopup="dialog"
          data-column-icon="search"
          className={cn(RAIL_ITEM, RAIL_MAIN, RAIL_SEARCH)}
          onClick={onOpen}
        >
          <Search aria-hidden="true" />
          <span>{COLUMN.searchWord}</span>
          <kbd className="font-sans text-[0.625rem] text-glass-ink-soft leading-[0.75rem]">
            {keys}
          </kbd>
        </Button>
      </Tip>
    </li>
  );
}

/**
 * The switch between the simple view and Advanced mode, for this browser: under the rail's pages and
 * over its foot, the last of the pages' Tab stop. Its knob and its fill say which is on, its tip
 * what each shows.
 */
function RailMode({ on, onTurn }: { on: boolean; onTurn: (on: boolean) => void }) {
  const Icon = on ? ToggleRight : ToggleLeft;
  return (
    <div className="mt-auto flex shrink-0 justify-center pt-[0.25rem]">
      <Tip text={on ? MODE.footOn : MODE.footOff}>
        <Button
          variant="ghost"
          aria-label={ADVANCED_MODE}
          aria-pressed={on}
          data-mode-switch=""
          className={cn(RAIL_ITEM, RAIL_MAIN, RAIL_MODE)}
          onClick={() => onTurn(!on)}
        >
          <Icon aria-hidden="true" />
          <span>{MODE.word}</span>
        </Button>
      </Tip>
    </div>
  );
}

/** An entry of More that is not a page. */
interface MoreAction {
  id: string;
  icon: LucideIcon;
  label: string;
  hint?: string;
  title?: string;
  /** A switch: whether it is on. */
  pressed?: boolean;
  run: () => void;
}

const MORE_ROW =
  'flex h-auto w-full items-center justify-start gap-2 rounded-sm px-2 py-1.5 text-left font-normal text-popover-foreground text-sm no-underline outline-hidden hover:bg-fill focus-visible:bg-fill data-[active=true]:font-semibold [&>svg]:size-4 [&>svg]:shrink-0';

/**
 * More: the pages the rail has no room for, the system pages and what else the foot leaves out, by
 * name, in a popover that loads when wanted.
 */
function More({
  pages,
  actions,
  active,
  onChoose,
}: {
  pages: readonly Page[];
  actions: readonly MoreAction[];
  active: Record<Page, boolean>;
  onChoose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const chosen = () => {
    setOpen(false);
    onChoose();
  };
  const hint = (words: string) => <kbd className="fact">{words}</kbd>;
  return (
    <li className="flex">
      <LazyPopover
        open={open}
        onOpenChange={setOpen}
        align="start"
        className="w-60 p-1"
        trigger={(props) => (
          <Tip text={COLUMN.more}>
            <Button
              variant="ghost"
              aria-label={COLUMN.more}
              data-active={pages.some((page) => active[page])}
              className={RAIL_ITEM}
              {...props}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </Tip>
        )}
      >
        <ul aria-label={COLUMN.more} className="grid">
          {pages.map((page) => {
            const Icon = ICON[page];
            return (
              <li key={page}>
                <PageLink
                  page={page}
                  data-active={active[page]}
                  onClick={chosen}
                  className={MORE_ROW}
                >
                  <Icon aria-hidden="true" />
                  <span className="flex-1">{NAME[page]}</span>
                  {page === 'blocked' && (
                    <Suspense fallback={null}>
                      <BlockedBadge />
                    </Suspense>
                  )}
                  {KEYS[page] && hint(KEYS[page])}
                </PageLink>
              </li>
            );
          })}
          {actions.map((action, i) => (
            <li key={action.id} className={cn(i === 0 && pages.length > 0 && 'mt-1 border-t pt-1')}>
              <button
                type="button"
                data-more={action.id}
                title={action.title}
                aria-pressed={action.pressed}
                className={MORE_ROW}
                onClick={() => {
                  chosen();
                  action.run();
                }}
              >
                <action.icon aria-hidden="true" />
                <span className="flex-1">{action.label}</span>
                {action.pressed && <Check aria-hidden="true" />}
                {action.hint && hint(action.hint)}
              </button>
            </li>
          ))}
        </ul>
      </LazyPopover>
    </li>
  );
}

/**
 * The app's column. The rail, on every page and never folded: the main pages at its top with their
 * word under the icon, the other pages as icons as far as the height has room, the switch between
 * the simple view and Advanced mode, and at its foot the heavy slot and the plan's limit while there
 * is something to say, More, the Master agent, the helper, the theme and Settings. Beside it the
 * Sessions list, which ⌘B folds (drawn into its box by the Sessions page, or on any other page by
 * the shell's host: components/column-slot.ts). In a narrow window both are a drawer; a phone has
 * its bar instead (phone-bar.tsx).
 */
export function AppSidebar({
  width,
  rail,
  onWidth,
}: {
  /** The list's width in px on a wide screen, and what a drag or a key sets (null: its own). */
  width: number;
  /** The rail's width in px, beside the list's. */
  rail: number;
  onWidth: (px: number | null) => void;
}) {
  // Only what the column shows of the address: pages keep more in it, as one moves about in them.
  const path = useLocation({ select: (l) => l.pathname });
  const unread = useLocation({ select: (l) => !!(l.search as { unread?: unknown }).unread });
  const { setOpenMobile, openMobile, isMobile } = useSidebar();
  const settings = useQuery(settingsQuery).data?.settings;
  const saveSetting = useSaveSetting();
  const scale = useRootScale();
  const [roomRef, room, pagesBox] = useHeight();
  const [slotAsked, setSlotAsked] = useState(false);

  const active: Record<Page, boolean> = {
    board: path === '/everything' && !unread,
    unread: false,
    inbox: path === '/inbox',
    todo: path === '/todo',
    calendar: path === '/calendar',
    routines: path === '/routines',
    improvements: path === '/improvements',
    vault: path === '/vault',
    sessions: path.startsWith('/sessions') || path.startsWith('/team/'),
    skills: path.startsWith('/skills'),
    map: path === '/map',
    days: path === '/days',
    projects: path === '/projects' || path.startsWith('/p/'),
    usage: path === '/usage' || path === '/usage/limits',
    blocked: path === '/blocked',
    data: path === '/data',
    storage: path === '/storage',
    trash: path === '/trash',
    guide: path === '/guide',
    settings: path === '/settings',
    // The rail's Search opens the palette; its page is no place on the rail.
    search: false,
    master: path.startsWith('/master'),
  };
  // In the drawer a destination chosen closes it.
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const theme = settings?.theme ?? 'system';
  const helper = settings?.helper !== false;

  const layout = sidebarLayout(settings?.sidebarOrder, settings?.sidebarHidden);
  // Improvements has no page while its setting is off (docs/improvements.md).
  const improvements = settings?.improvements !== false;
  // The vault's page shows only while its setting is on (docs/vault.md).
  const vault = settings?.vault === true;
  // The simple mode's pages (lib/modes.ts): Sessions, the Map, To do, the Inbox, Usage, Search, the Guide,
  // Settings.
  const modes = useMode();
  const pages = railPages(
    layout.main.filter(
      (id) =>
        id !== 'unread' &&
        (improvements || id !== 'improvements') &&
        (vault || id !== 'vault') &&
        columnShows(id, modes.ctx),
    ),
    ownOrder(settings?.sidebarOrder),
  );
  const system = layout.system.filter((id) => columnShows(id, modes.ctx));
  const master = settings?.master !== false && columnShows('master', modes.ctx);
  const slot = partShows('slot', modes.ctx);
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  const fit = railFit(
    pages.others,
    pages.main.length,
    room === null ? null : room - (SIZE.top + SIZE.key) * scale,
    {
      main: SIZE.main * scale,
      other: (coarse ? SIZE.coarse : SIZE.other) * scale,
      gap: SIZE.gap * scale,
    },
    !modes.phone,
  );
  const places = modePlaces({ phone: modes.phone, narrow: isMobile, fits: fit.mode });
  const advanced = modes.mode === 'advanced';
  // The main places the rail has no room for go in More.
  const mains = pages.main.slice(0, fit.mains);
  const cut = pages.main.slice(fit.mains);
  const mac = helperOnMac();
  const paletteKey = chordLabel(PALETTE_CHORD, mac);
  const openPalette = () => {
    close();
    setPaletteOpen(true);
  };
  const more: MoreAction[] = [
    ...(cut.includes('search')
      ? [
          {
            id: 'palette',
            icon: Search,
            label: COLUMN.palette,
            hint: paletteKey,
            run: openPalette,
          },
        ]
      : []),
    {
      id: 'shortcuts',
      icon: Keyboard,
      label: COLUMN.shortcuts,
      hint: '?',
      run: () => setShortcutsOpen(true),
    },
    ...(slot
      ? [{ id: 'slot', icon: Weight, label: COLUMN.slot, run: () => setSlotAsked(true) }]
      : []),
    // The switch between the modes, only while the rail is too short for it.
    ...(places.more
      ? [
          {
            id: 'mode',
            icon: advanced ? ToggleRight : ToggleLeft,
            label: ADVANCED_MODE,
            title: advanced ? MODE.footOn : MODE.footOff,
            pressed: advanced,
            run: () => modes.turn(!advanced),
          },
        ]
      : []),
  ];

  const tip = (page: Page) => {
    const about = ABOUT[page];
    const keys = KEYS[page];
    return `${NAME[page]}${about ? `: ${about}` : ''}${keys ? ` (${keys})` : ''}`;
  };
  const icon = (page: Page) => {
    const Icon = ICON[page];
    const main = WORDED.some((p) => p === page);
    return (
      <li key={page} className="relative flex">
        <Tip text={tip(page)}>
          <PageLink
            page={page}
            aria-label={NAME[page]}
            data-active={active[page]}
            data-column-icon={page}
            onClick={close}
            className={cn(RAIL_ITEM, main && RAIL_MAIN)}
          >
            <Icon aria-hidden="true" />
            {main && <span>{NAME[page]}</span>}
          </PageLink>
        </Tip>
        {/* What waits on the owner in the orange pair, what is unread in plain ink; no other page
            has a count. */}
        <Suspense fallback={null}>
          {page === 'todo' && (
            <TodoBadge className={cn(COUNT, 'bg-waiting-wash text-waiting-ink')} />
          )}
          {page === 'inbox' && <InboxBadge className={cn(COUNT, 'text-glass-ink')} />}
        </Suspense>
      </li>
    );
  };
  // Each part is one Tab stop: Tab enters at the page in view and leaves; the arrows move inside.
  const keys = oneTabStop({
    items: 'a[href], button:not([disabled])',
    current: ['[data-active="true"]', 'a[href]'],
    axis: 'vertical',
  });
  const PART = 'flex w-full flex-col items-center gap-[0.25rem]';

  // The drawer opens on the page you are on (the dialog would pick its first button), and closes
  // once a row of the list opens a session (the address changes). Its content can come well after
  // the press, on a page just loaded: from then on.
  useEffect(() => {
    if (!isMobile || !openMobile || !pagesBox) return;
    const frame = requestAnimationFrame(() => {
      const sheet = pagesBox.closest<HTMLElement>('[data-sidebar="sidebar"][data-mobile="true"]');
      const target =
        sheet?.querySelector<HTMLElement>('[data-column-icon][data-active="true"]') ??
        sheet?.querySelector<HTMLElement>('[data-column-icon]');
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isMobile, openMobile, pagesBox]);
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    setOpenMobile(false);
  }, [path, setOpenMobile]);

  const ThemeIcon = THEMES[theme].icon;
  const themeWords = COLUMN.theme(THEMES[theme].label, THEMES[nextTheme(theme)].label);
  const helperKey = mac ? '⌘J' : 'Ctrl+J';

  return (
    <Sidebar collapsible="icon">
      {/* One landmark for the column; the Sessions list in it is a nav of its own. */}
      <nav aria-label={SKIP.sidebar} className="relative flex h-full min-h-0 w-full">
        <div
          data-rail=""
          className="flex w-(--rail-w) shrink-0 flex-col border-sidebar-border border-r group-data-[collapsible=icon]:border-transparent"
        >
          <SidebarHeader
            ref={roomRef}
            className="min-h-0 flex-1 gap-0 overflow-hidden p-0"
            {...keys}
          >
            <ul aria-label={COLUMN.pages} className={cn(PART, 'pt-[0.5rem]')}>
              {mains.map((page) =>
                page === 'search' ? (
                  <RailSearch key={page} keys={paletteKey} mac={mac} onOpen={openPalette} />
                ) : (
                  icon(page)
                ),
              )}
              {fit.shown.map(icon)}
            </ul>
            {places.rail && <RailMode on={advanced} onTurn={modes.turn} />}
          </SidebarHeader>
          <SidebarFooter className="shrink-0 p-0">
            <ul aria-label={COLUMN.foot} className={cn(PART, 'pt-1 pb-2')} {...keys}>
              <Suspense fallback={null}>
                {slot && (
                  <RailSlot asked={slotAsked} onAsked={setSlotAsked} className={RAIL_ITEM} />
                )}
                {partShows('load', modes.ctx) && <LoadMark className={RAIL_ITEM} />}
                <LimitsBadge className={RAIL_ITEM} />
              </Suspense>
              <More
                pages={[...cut.filter((page) => page !== 'search'), ...fit.more, ...system]}
                actions={more}
                active={active}
                onChoose={close}
              />
              {master && icon('master')}
              {helper && (
                <li className="flex">
                  <Tip text={`${ASK_HELPER} (${helperKey})`}>
                    <Button
                      variant="ghost"
                      aria-label={ASK_HELPER}
                      aria-keyshortcuts={mac ? 'Meta+J' : 'Control+J'}
                      aria-haspopup="true"
                      className={RAIL_ITEM}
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
                <Tip text={themeWords}>
                  <Button
                    variant="ghost"
                    aria-label={themeWords}
                    className={RAIL_ITEM}
                    onClick={() => saveSetting({ theme: nextTheme(theme) })}
                  >
                    <ThemeIcon aria-hidden="true" />
                  </Button>
                </Tip>
              </li>
              {icon('settings')}
            </ul>
          </SidebarFooter>
        </div>
        {/* The Sessions list draws here (components/column-slot.ts); folded, the rail alone shows. */}
        <SidebarContent className="min-w-0 gap-0 overflow-hidden group-data-[collapsible=icon]:hidden">
          <div
            ref={setColumnSlot}
            data-column-list=""
            className="peer flex min-h-0 flex-1 flex-col empty:hidden"
          />
          {/* Its code is on its way: seconds on a slow connection, and an empty column until then. */}
          <div
            role="status"
            aria-label="Loading"
            className="first-wait hidden gap-2 px-2 peer-empty:grid"
          >
            <Skeleton className="mx-1 mb-1 h-5 w-20" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        </SidebarContent>
        {!isMobile && <ColumnResizer width={width} rail={rail} onWidth={onWidth} />}
      </nav>
    </Sidebar>
  );
}
