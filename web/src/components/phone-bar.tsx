// The bar at the bottom of a phone (docs/web.md, "On a phone"): Sessions, To do with its count, the
// Inbox with its unread count, and More, a sheet with New session, Search, the other pages the mode
// shows, the helper, Settings and Refresh. It stands above the home indicator's safe area, marks the
// current place, and hides while the on-screen keyboard is up or a chat's message box has the focus
// (lib/phone.ts). The counts are the column's own badges, loaded after the first paint.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useRouter } from '@tanstack/react-router';
import {
  Bot,
  Ellipsis,
  Inbox,
  ListChecks,
  type LucideIcon,
  MessageCircleQuestion,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SquareTerminal,
} from 'lucide-react';
import {
  type MouseEvent,
  type ReactNode,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useState,
} from 'react';
import { settingsQuery } from '@/api/queries';
import { ICON, NAME, THEMES } from '@/components/app-sidebar';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/lazy-sheet';
import { quietLazy } from '@/components/quiet-lazy';
import { Button } from '@/components/ui/button';
import { setHelperOpen } from '@/features/helper/helper-store';
import { setPaletteOpen } from '@/features/palette/palette-store';
import { useMode } from '@/hooks/use-mode';
import { usePhoneLandscape } from '@/hooks/use-phone';
import { useSaveSetting } from '@/hooks/use-save-setting';
import { nextTheme } from '@/lib/column';
import { MODE } from '@/lib/glossary-mode';
import {
  ASK_HELPER,
  COLUMN,
  INBOX_PAGE,
  MASTER,
  NEW_SESSION,
  PHONE,
  SESSIONS_PAGE,
  TODO_PAGE,
} from '@/lib/glossary-shell';
import {
  BAR_ENTRIES,
  type BarPlace,
  barHidden,
  barPlace,
  keyboardUp,
  type MoreAction,
  type MoreEntry,
  moreGroups,
  sessionOpen,
} from '@/lib/phone';
import { cn } from '@/lib/utils';

// The column's own counts (their chunks load after the first paint): one count, one rule.
const TodoBadge = quietLazy(() => import('@/features/todo/todo-badge'));
const InboxBadge = quietLazy(() => import('@/features/inbox/inbox-badge'));
const BlockedBadge = quietLazy(() => import('@/features/blocked/blocked-badge'));

const BAR: Record<BarPlace, { label: string; icon: LucideIcon }> = {
  sessions: { label: SESSIONS_PAGE, icon: SquareTerminal },
  todo: { label: TODO_PAGE, icon: ListChecks },
  inbox: { label: INBOX_PAGE, icon: Inbox },
  more: { label: PHONE.more, icon: Ellipsis },
};

const ACTION: Record<Exclude<MoreAction, 'theme'>, { label: string; icon: LucideIcon }> = {
  newSession: { label: NEW_SESSION, icon: Plus },
  search: { label: COLUMN.palette, icon: Search },
  master: { label: MASTER, icon: Bot },
  helper: { label: ASK_HELPER, icon: MessageCircleQuestion },
  settings: { label: COLUMN.settings, icon: Settings },
  refresh: { label: PHONE.refresh, icon: RefreshCw },
};

// Beside the icon's top corner, on the bar's own ground, so it never lies on a line of the drawing.
const COUNT =
  'pointer-events-none absolute -top-1.5 right-auto left-[1.125rem] h-4 min-w-4 rounded-sm px-1 font-mono font-normal text-[0.6875rem] leading-4';

// The More sheet's groups: a card each, its name over the words, a row of 48 px an entry.
const MORE_HEADING = 'grouped-head font-semibold text-muted-foreground text-xs';
const MORE_ROW =
  'grouped-row h-auto min-h-(--group-row-h) w-full justify-start gap-3 whitespace-normal px-3 py-2 text-left font-normal text-base focus-visible:ring-inset';

/** The one menu of the session the page shows, in its bar. */
const SESSION_MENU = '[data-session-menu]';

/** Whether the on-screen keyboard is up, as the visual viewport says. */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const check = () =>
      setUp(keyboardUp(document.documentElement.clientHeight, view.height * view.scale));
    check();
    view.addEventListener('resize', check);
    return () => view.removeEventListener('resize', check);
  }, []);
  return up;
}

/** Whether a chat's message box has the focus. */
function useBoxFocused(): boolean {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const check = () => {
      const active = document.activeElement;
      setFocused(active instanceof HTMLElement && active.closest('[data-chat-input]') !== null);
    };
    // A focus leaving lands on the body first: look once it has settled.
    const later = () => window.setTimeout(check, 0);
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', later);
    return () => {
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', later);
    };
  }, []);
  return focused;
}

export function PhoneBar(): ReactNode {
  const router = useRouter();
  const queryClient = useQueryClient();
  const pathname = useLocation({ select: (l) => l.pathname });
  const settings = useQuery(settingsQuery).data?.settings;
  const modes = useMode();
  const saveSetting = useSaveSetting();
  const theme = settings?.theme ?? 'system';
  const [more, setMore] = useState(false);
  // The page has a session's one menu in its bar, at the top: More, by the thumb, leads to it too.
  const [sessionMenu, setSessionMenu] = useState(false);
  const moreId = useId();
  const keyboard = useKeyboardUp();
  const landscape = usePhoneLandscape();
  const open = sessionOpen(pathname);
  const hidden = barHidden({
    keyboard,
    boxFocused: useBoxFocused(),
    landscapeSession: landscape && open,
  });
  const place = barPlace(pathname);

  // The page keeps clear of the bar while it shows (--phone-bar in app.css).
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.dataset.phoneBar = hidden ? 'hidden' : 'shown';
    return () => {
      delete html.dataset.phoneBar;
    };
  }, [hidden]);
  // A phone on its side, and whether a session has the screen then ("On its side" in app.css).
  useLayoutEffect(() => {
    const html = document.documentElement;
    if (landscape) html.dataset.phoneLandscape = open ? 'session' : 'page';
    html.toggleAttribute('data-phone-keyboard', keyboard);
    return () => {
      delete html.dataset.phoneLandscape;
      html.removeAttribute('data-phone-keyboard');
    };
  }, [landscape, open, keyboard]);

  const go = (path: string) => router.history.push(path);
  const follow = (path: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(path);
  };
  const choose = (entry: MoreEntry) => {
    setMore(false);
    if (entry.kind === 'page') return go(entry.path);
    switch (entry.id) {
      case 'newSession':
        return go('/sessions?new=true');
      case 'search':
        return setPaletteOpen(true);
      case 'master':
        return go('/master');
      case 'settings':
        return go('/settings');
      case 'helper':
        return setHelperOpen(true);
      case 'theme':
        return saveSetting({ theme: nextTheme(theme) });
      case 'refresh':
        return void queryClient.invalidateQueries();
    }
  };
  const groups = moreGroups(modes.ctx, {
    master: settings?.master !== false,
    helper: settings?.helper !== false,
  });

  return (
    <>
      <nav
        aria-label={PHONE.bar}
        data-phone-bar=""
        className={cn(
          'glass fixed inset-x-0 bottom-0 z-40 pb-[env(safe-area-inset-bottom)]',
          hidden && 'hidden',
        )}
      >
        <ul className="grid h-[3.5rem] grid-cols-4">
          {BAR_ENTRIES.map((entry) => {
            const { label, icon: Icon } = BAR[entry.place];
            const current = place === entry.place;
            const body = (
              <>
                <span className="relative">
                  <Icon aria-hidden="true" className="size-5" />
                  <Suspense fallback={null}>
                    {entry.count === 'open' && (
                      <TodoBadge className={cn(COUNT, 'bg-waiting-wash text-waiting-ink')} />
                    )}
                    {entry.count === 'unread' && (
                      <InboxBadge className={cn(COUNT, 'bg-(--glass) text-foreground')} />
                    )}
                  </Suspense>
                </span>
                <span className="max-w-full truncate">{label}</span>
              </>
            );
            const look = cn(
              'focus-visible:ring-inset flex h-full min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-none px-1 font-medium text-[0.6875rem] text-glass-ink-soft hover:bg-transparent',
              current && 'text-link',
            );
            return (
              <li key={entry.place} className="min-w-0">
                {entry.path ? (
                  <Button asChild variant="ghost" className={look}>
                    <a
                      href={entry.path}
                      data-bar-entry={entry.place}
                      aria-current={current ? 'page' : undefined}
                      onClick={follow(entry.path)}
                    >
                      {body}
                    </a>
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    data-bar-entry={entry.place}
                    aria-haspopup="dialog"
                    aria-expanded={more}
                    aria-current={current ? 'page' : undefined}
                    className={look}
                    onClick={() => {
                      setSessionMenu(document.querySelector(SESSION_MENU) !== null);
                      setMore(true);
                    }}
                  >
                    {body}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent
          side="bottom"
          data-phone-more=""
          aria-describedby={undefined}
          className="grouped-float [--group-words:2.75rem] max-h-[85dvh] gap-0 overflow-y-auto rounded-t-2xl bg-(--group-ground) pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <SheetHeader className="px-3 pb-2.5">
            <SheetTitle className="grouped-head">{PHONE.moreTitle}</SheetTitle>
          </SheetHeader>
          {sessionMenu && (
            <div className="grid gap-1.5 px-3 pb-4">
              <h3 className={MORE_HEADING}>{PHONE.thisSession}</h3>
              <div className="grouped">
                <Button
                  variant="ghost"
                  data-more-session=""
                  className={MORE_ROW}
                  onClick={() => {
                    setMore(false);
                    // Once this sheet has let go of the focus: the menu is a sheet of its own.
                    requestAnimationFrame(() =>
                      document.querySelector<HTMLElement>(SESSION_MENU)?.click(),
                    );
                  }}
                >
                  <Ellipsis aria-hidden="true" className="size-5" />
                  {PHONE.sessionMenu}
                </Button>
              </div>
            </div>
          )}
          {groups.map((group) => (
            <div key={group.id} className="grid gap-1.5 px-3 pb-4 last:pb-2">
              <h3 id={`${moreId}-${group.id}`} className={MORE_HEADING}>
                {group.id === 'pages' ? PHONE.morePages : PHONE.moreActions}
              </h3>
              <ul className="grouped grid" aria-labelledby={`${moreId}-${group.id}`}>
                {group.entries.map((entry) => {
                  const key = entry.kind === 'page' ? entry.page : entry.id;
                  const { label, icon: Icon } =
                    entry.kind === 'page'
                      ? { label: NAME[entry.page], icon: ICON[entry.page] }
                      : entry.id === 'theme'
                        ? {
                            label: COLUMN.theme(
                              THEMES[theme].label,
                              THEMES[nextTheme(theme)].label,
                            ),
                            icon: THEMES[theme].icon,
                          }
                        : ACTION[entry.id];
                  return (
                    <li key={key}>
                      <Button
                        variant="ghost"
                        data-more-entry={key}
                        className={MORE_ROW}
                        onClick={() => choose(entry)}
                      >
                        <Icon aria-hidden="true" className="size-5" />
                        {label}
                        {key === 'blocked' && (
                          <Suspense fallback={null}>
                            <BlockedBadge className="ml-auto" />
                          </Suspense>
                        )}
                      </Button>
                    </li>
                  );
                })}
              </ul>
              {group.id === 'pages' && modes.phone && (
                <p data-more-modes="" className="px-3 text-muted-foreground text-xs">
                  {MODE.onComputer}
                </p>
              )}
            </div>
          ))}
        </SheetContent>
      </Sheet>
    </>
  );
}
