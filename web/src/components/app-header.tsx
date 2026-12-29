import { Link } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import type * as React from 'react';
import { Button } from '@/components/ui/button';
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HiddenPageLine } from '@/features/mode/hidden-page-line';
import { SessionSwitcher, type SwitcherCurrent } from '@/features/switcher/session-switcher';
import { useSwitcherOpen } from '@/features/switcher/switcher-store';
import { usePhoneLayout } from '@/hooks/use-phone';
import { SESSIONS_PAGE } from '@/lib/glossary';
import { switcherShown } from '@/lib/header';
import { shellParts } from '@/lib/phone';

/** The sidebar's toggle, first in the header's row (and in the Sessions page's bar that is its header). */
export function HeaderToggle({ className }: { className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <SidebarTrigger
          aria-keyshortcuts="Meta+B Control+B"
          className={
            className ??
            'size-7 shrink-0 text-glass-ink-soft hover:text-glass-ink pointer-coarse:size-11'
          }
        />
      </TooltipTrigger>
      <TooltipContent>Sidebar (⌘B)</TooltipContent>
    </Tooltip>
  );
}

/** Whether the header shows the session switcher now: the column's list out of sight, or its key. */
export function useSwitcherShown(): boolean {
  const { isMobile, open } = useSidebar();
  const opened = useSwitcherOpen();
  // A phone has no column: its list is the Sessions page, and the switcher stays in the header.
  const phone = usePhoneLayout();
  return switcherShown({ mobile: isMobile || phone, open }) || opened;
}

/**
 * The page's bar: one row, --bar-h tall, flush with the window's top and with the list's bar beside
 * it, one line under it (docs/web.md, "The header"). On the left the sidebar's toggle, the session
 * switcher while the column's list is out of sight, and the page's name; on the right its actions.
 * It stays in view while the page scrolls under it. Under it, on a page the simple mode hides, one
 * line says so and offers the switch (features/mode/hidden-page-line.tsx).
 */
export function AppHeader({
  children,
  actions,
  session = null,
}: {
  /** The page's name (its h1) and what stands beside it. */
  children?: React.ReactNode;
  actions?: React.ReactNode;
  /** The session the page shows: with the switcher shown, the switcher's button is its title. */
  session?: SwitcherCurrent | null;
}) {
  const switcher = useSwitcherShown();
  // On a phone no sidebar, so no toggle (lib/phone.ts shellParts).
  const toggle = shellParts(usePhoneLayout()).toggle;
  return (
    <>
      {/* The container `pane`, as wide as the Sessions page's pane: the views' switch folds its
          words at the same width in both (features/chat/pane-switch.tsx). */}
      <header
        data-app-header=""
        className="bar @container/pane sticky top-0 z-30 gap-1.5 px-1.5 phone:px-1"
      >
        {toggle && <HeaderToggle />}
        {/* A session's page on a phone: Back to Sessions, where the column's list would be. */}
        {!toggle && session && (
          <Button
            asChild
            variant="ghost"
            size="icon-sm"
            data-header-back=""
            className="shrink-0 pointer-coarse:size-11"
          >
            <Link to="/sessions/{-$id}" params={{ id: undefined }} aria-label={SESSIONS_PAGE}>
              <ChevronLeft aria-hidden="true" />
            </Link>
          </Button>
        )}
        {switcher && !session && <SessionSwitcher className="shrink-0" />}
        <div className="flex min-w-0 flex-1 items-center gap-2 phone:first:pl-3">
          {switcher && session ? (
            <h1 data-page-name="" className="flex min-w-0 font-semibold text-sm">
              <SessionSwitcher current={session} />
            </h1>
          ) : (
            children
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </header>
      <HiddenPageLine />
    </>
  );
}
