import { Link } from '@tanstack/react-router';
import type * as React from 'react';
import { Fragment, useContext } from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { lastBoardSearch } from '@/features/board/last-search';
import type { SwitcherCurrent } from '@/features/switcher/session-switcher';
import { useMode } from '@/hooks/use-mode';
import { TitleSlot, useTitlePlace } from '@/hooks/use-title-place';
import { EVERYTHING, SESSIONS_PAGE } from '@/lib/glossary';
import { barGlass, nameInBar } from '@/lib/header';
import { pageShows } from '@/lib/modes';
import { cn } from '@/lib/utils';
import { AppHeader } from './app-header';

/**
 * Every page's frame: the glass bar with the breadcrumb and the page's
 * actions, then the page in one column beside the sidebar. Every page has the
 * same gutters, top offset and heading size, and one of two widths (`width`):
 * a list page's (--page-list, 72rem) or a reading page's (--page-reading,
 * 48rem). The column starts on the header's edge, as the Sessions page's and
 * the Skills page's panes do, and keeps to that edge on a wide window.
 */
export function PageFrame({
  crumb,
  underBoard = true,
  parents,
  back,
  actions,
  session = null,
  width = 'list',
  children,
}: {
  /** The last breadcrumb: this page. Null on Everything, which is the root. */
  crumb?: React.ReactNode;
  /** Whether the page sits under Everything (a session, a ticket) or beside it (settings, trash). */
  underBoard?: boolean;
  /** The pages above this one, as links, when it sits under another page than Everything. */
  parents?: readonly React.ReactElement[];
  /** The way back in the bar where it is too narrow for `parents`, which fold away: a phone's. */
  back?: React.ReactNode;
  actions?: React.ReactNode;
  /** The session the page shows: with the session switcher shown, its button is the title. */
  session?: SwitcherCurrent | null;
  /** A list page's width (most pages) or a reading page's, narrower. */
  width?: 'list' | 'reading';
  children: React.ReactNode;
}) {
  const trail = parents ?? [];
  // The simple mode has no Everything: the pages under it sit under Sessions (lib/modes.ts).
  const home = pageShows('/everything', useMode().ctx);
  // The page's name shows in the bar once the page's own title has scrolled away. Until then it
  // keeps its room, unseen and unsaid, so nothing in the bar moves.
  const [title, titleRef] = useTitlePlace();
  const unsaid = !nameInBar({ session: session !== null, title }) && 'invisible';
  // No page above it is named either: the bar has no words at all.
  const above = trail.length > 0 || !!(crumb && underBoard);
  const unnamed = !!unsaid && !above;
  const glass = barGlass({ session: session !== null, title, actions: !!actions, parents: above });
  return (
    // On a phone the page's one scrolling region, the header held at its top (app.css, "Scrolling
    // on a phone"); at a desk no box at all, and the document scrolls.
    <div data-page-scroll="page" data-scroll-restoration-id="page" className="contents">
      <AppHeader actions={actions} session={session} unnamed={unnamed} glass={glass}>
        <Breadcrumb>
          <BreadcrumbList className="flex-nowrap">
            {back && <BreadcrumbItem className="shrink-0 sm:hidden">{back}</BreadcrumbItem>}
            {trail.map((link, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a breadcrumb trail never reorders
              <Fragment key={i}>
                <BreadcrumbItem className="min-w-0 shrink max-sm:hidden">
                  <BreadcrumbLink asChild className="truncate text-muted-foreground no-underline">
                    {link}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator
                  className={cn('max-sm:hidden', i === trail.length - 1 && unsaid)}
                />
              </Fragment>
            ))}
            {trail.length === 0 && (underBoard || !crumb) && (
              <BreadcrumbItem
                data-page-name={crumb ? undefined : ''}
                className={cn(crumb ? 'shrink-0 max-sm:hidden' : unsaid)}
              >
                {crumb ? (
                  <BreadcrumbLink asChild>
                    {home ? (
                      <Link
                        to="/everything"
                        search={lastBoardSearch()}
                        className="text-muted-foreground no-underline"
                      >
                        {EVERYTHING}
                      </Link>
                    ) : (
                      <Link
                        to="/sessions/{-$id}"
                        params={{ id: undefined }}
                        className="text-muted-foreground no-underline"
                      >
                        {SESSIONS_PAGE}
                      </Link>
                    )}
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage>{EVERYTHING}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            )}
            {crumb && (
              <>
                {trail.length === 0 && underBoard && (
                  <BreadcrumbSeparator className={cn('max-sm:hidden', unsaid)} />
                )}
                <BreadcrumbItem data-page-name="" className={cn('min-w-0', unsaid)}>
                  <BreadcrumbPage className="truncate font-medium">{crumb}</BreadcrumbPage>
                </BreadcrumbItem>
              </>
            )}
          </BreadcrumbList>
        </Breadcrumb>
      </AppHeader>
      <div id="main" tabIndex={-1} className="min-w-0 outline-none">
        <div
          data-page-width={width}
          className={cn(
            'page-column pt-5 pb-12 sm:pt-6',
            width === 'reading' ? 'max-w-(--page-reading)' : 'max-w-(--page-list)',
          )}
        >
          <TitleSlot.Provider value={titleRef}>{children}</TitleSlot.Provider>
        </div>
      </div>
    </div>
  );
}

/** The page's title: one size on every page; focus lands on it after a navigation. */
export function PageTitle({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h1
      ref={useContext(TitleSlot)}
      tabIndex={-1}
      className={cn(
        'break-words font-semibold text-[1.1875rem] leading-6 tracking-[-0.015em] outline-none sm:text-[1.375rem] sm:leading-7',
        className,
      )}
    >
      {children}
    </h1>
  );
}
