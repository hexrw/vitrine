import { Link } from '@tanstack/react-router';
import type * as React from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { lastBoardSearch } from '@/features/board/last-search';
import { cn } from '@/lib/utils';
import { AppHeader, ConnectionBanner } from './app-header';

/**
 * Every page's frame: the glass bar with the breadcrumb and the page's
 * actions, then the page in one column that uses the width beside the sidebar.
 * Every page has the same gutters, top offset and heading size.
 */
export function PageFrame({
  crumb,
  underBoard = true,
  actions,
  children,
}: {
  /** The last breadcrumb: this page. Null on the board, which is the root. */
  crumb?: React.ReactNode;
  /** Whether the page sits under the board (a session, a ticket) or beside it (settings, trash). */
  underBoard?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <>
      <AppHeader actions={actions}>
        <Breadcrumb>
          <BreadcrumbList className="flex-nowrap">
            {(underBoard || !crumb) && (
              <BreadcrumbItem className={crumb ? 'shrink-0 max-sm:hidden' : undefined}>
                {crumb ? (
                  <BreadcrumbLink asChild>
                    <Link
                      to="/"
                      search={lastBoardSearch()}
                      className="text-muted-foreground no-underline"
                    >
                      Sessions
                    </Link>
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage>Sessions</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            )}
            {crumb && (
              <>
                {underBoard && <BreadcrumbSeparator className="max-sm:hidden" />}
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate font-medium">{crumb}</BreadcrumbPage>
                </BreadcrumbItem>
              </>
            )}
          </BreadcrumbList>
        </Breadcrumb>
      </AppHeader>
      <ConnectionBanner />
      <div id="main" tabIndex={-1} className="min-w-0 outline-none">
        <div className="mx-auto w-full max-w-[120rem] px-4 pt-5 pb-12 sm:px-6 sm:pt-6">
          {children}
        </div>
      </div>
    </>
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
      tabIndex={-1}
      className={cn(
        'break-words font-semibold text-[19px] leading-6 tracking-[-0.015em] outline-none sm:text-[22px] sm:leading-7',
        className,
      )}
    >
      {children}
    </h1>
  );
}
