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
import { AppHeader } from './app-header';

/**
 * The floating glass top bar with the breadcrumb, and the page under it in a
 * centred column.
 */
export function PageFrame({
  crumb,
  wide = false,
  children,
}: {
  /** The last breadcrumb: this page. Null on the board, which is the root. */
  crumb?: React.ReactNode;
  /** The board uses the whole sheet; reading pages keep a column. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      <AppHeader>
        <Breadcrumb>
          <BreadcrumbList className="flex-nowrap">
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
            {crumb && (
              <>
                <BreadcrumbSeparator className="max-sm:hidden" />
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate font-medium">{crumb}</BreadcrumbPage>
                </BreadcrumbItem>
              </>
            )}
          </BreadcrumbList>
        </Breadcrumb>
      </AppHeader>
      <main id="main" tabIndex={-1} className="outline-none">
        <div
          className={cn(
            'mx-auto px-4 pt-6 pb-20 sm:px-6 sm:pt-8',
            wide ? 'max-w-[120rem]' : 'max-w-[112.5rem]',
          )}
        >
          {children}
        </div>
      </main>
    </>
  );
}
