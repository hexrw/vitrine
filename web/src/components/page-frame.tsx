import { Link } from '@tanstack/react-router';
import type * as React from 'react';
import { Fragment, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { lastBoardSearch } from '@/features/board/last-search';
import type { SwitcherCurrent } from '@/features/switcher/session-switcher';
import { useMode } from '@/hooks/use-mode';
import { EVERYTHING, SESSIONS_PAGE } from '@/lib/glossary-shell';
import { pageShows } from '@/lib/modes-shell';
import { cn } from '@/lib/utils';
import { AppHeader } from './app-header';
import { type TitlePlace, TitleSlot } from './title-slot';

const NAME = 'min-w-0 truncate font-semibold text-sm outline-none';

/**
 * Every page's frame: the bar with the pages above this one, the page's name (its one h1), its
 * count and its actions, then the page in one column beside the sidebar, 12 px under the bar. Every
 * page has the same gutters and one of two widths (`width`): a list page's (--page-list) or a
 * reading page's (--page-reading, 48rem). The column starts on the bar's edge and keeps to it on a
 * wide window. A session's page takes the pane (`pane`): its column stands in the middle, as the
 * chat's does.
 */
export function PageFrame({
  crumb,
  underBoard = true,
  parents,
  back,
  count,
  actions,
  session = null,
  width = 'list',
  ground = 'page',
  children,
}: {
  /**
   * The page's name, for as long as the page draws no `PageTitle`. Null on Everything, which is
   * the root.
   */
  crumb?: React.ReactNode;
  /** Whether the page sits under Everything (a session, a ticket) or beside it (settings, trash). */
  underBoard?: boolean;
  /** The pages above this one, as links, when it sits under another page than Everything. */
  parents?: readonly React.ReactElement[];
  /**
   * The way back in the bar: a phone's, for a page under another (components/bar-back.tsx). Beside
   * `parents` only where the bar is too narrow for them and they fold away.
   */
  back?: React.ReactNode;
  /** How many the page lists, a fact beside its name. */
  count?: React.ReactNode;
  actions?: React.ReactNode;
  /** The session the page shows: with the session switcher shown, its button is the title. */
  session?: SwitcherCurrent | null;
  /**
   * A list page's width (most pages), a reading page's, narrower, or the whole pane. `whole`: all
   * of the window under the bar, edge to edge, for a page that scrolls by itself (the Map).
   */
  width?: 'list' | 'reading' | 'pane' | 'whole';
  /**
   * What the page stands on: its own white, for a page that is read, or the frame's grey
   * (`grouped`), for one of lists, whose groups and cards are set off it (app.css, "Grouped lists"). On
   * a phone a grouped page opens with its name large, unless it is under another page.
   */
  ground?: 'page' | 'grouped';
  children: React.ReactNode;
}) {
  // The simple mode has no Everything: the pages under it sit under Sessions (lib/modes.ts).
  const home = pageShows('/everything', useMode().ctx);
  const above =
    parents ??
    (crumb && underBoard
      ? [
          home ? (
            <Link key="board" to="/everything" search={lastBoardSearch()}>
              {EVERYTHING}
            </Link>
          ) : (
            <Link key="sessions" to="/sessions/{-$id}" params={{ id: undefined }}>
              {SESSIONS_PAGE}
            </Link>
          ),
        ]
      : []);
  const large = ground === 'grouped' && !back && above.length === 0;
  // The page's title draws into the bar's heading, or is the heading itself (title-slot.ts).
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [taken, setTaken] = useState<'bar' | 'page' | null>(null);
  const take = useCallback<TitlePlace['take']>((where) => {
    setTaken(where);
    return () => setTaken(null);
  }, []);
  const slot = useMemo(() => ({ bar, take }), [bar, take]);
  const name = crumb ?? EVERYTHING;
  return (
    // On a phone the page's one scrolling region, the bar held at its top (app.css, "Scrolling
    // on a phone"); at a desk no box at all, and the document scrolls.
    <div
      data-page-scroll="page"
      data-scroll-restoration-id="page"
      data-ground={ground === 'grouped' ? ground : undefined}
      className="contents"
    >
      <AppHeader actions={actions} session={session}>
        {back && <div className={cn('shrink-0', above.length > 0 && 'sm:hidden')}>{back}</div>}
        {above.length > 0 && (
          <Breadcrumb className="shrink-0 max-sm:hidden">
            <BreadcrumbList className="flex-nowrap gap-1.5 sm:gap-1.5">
              {above.map((link, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a breadcrumb trail never reorders
                <Fragment key={i}>
                  <BreadcrumbItem>
                    <BreadcrumbLink asChild className="text-muted-foreground no-underline">
                      {link}
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>
        )}
        {taken === 'page' ? (
          <p data-page-name="" data-large-name={large ? '' : undefined} className={NAME}>
            {name}
          </p>
        ) : (
          <h1
            data-page-name=""
            data-large-name={large ? '' : undefined}
            tabIndex={-1}
            className={NAME}
          >
            {/* A place of its own: the name going away clears its parent, a title already in too. */}
            <span ref={setBar} />
            {taken ? null : <span>{name}</span>}
          </h1>
        )}
        {count !== undefined && <span className="fact shrink-0">{count}</span>}
      </AppHeader>
      <div id="main" tabIndex={-1} className="min-w-0 outline-none">
        <div
          data-page-width={width}
          className={cn(
            width === 'whole'
              ? 'relative h-[calc(100dvh-var(--bar-h))] overflow-hidden phone:h-[calc(100dvh-var(--bar-h)-var(--phone-bar))]'
              : 'page-column pt-3 pb-12',
            width === 'reading' && 'max-w-(--page-reading)',
            width === 'list' && 'max-w-(--page-list)',
          )}
        >
          <TitleSlot.Provider value={session ? null : slot}>{children}</TitleSlot.Provider>
        </div>
      </div>
    </div>
  );
}

/**
 * The page's title: it draws into the bar, as the page's name, and shows nothing where it stands.
 * On a session's page, whose bar names the session already, it is a heading of the page.
 */
export function PageTitle({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const slot = useContext(TitleSlot);
  const take = slot?.take;
  useLayoutEffect(() => take?.('bar'), [take]);
  if (slot) return slot.bar && createPortal(children, slot.bar);
  return (
    <h2 className={cn('break-words font-semibold text-lg outline-none', className)}>{children}</h2>
  );
}
