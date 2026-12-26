import { Link } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import type * as React from 'react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HiddenPageLine } from '@/features/mode/hidden-page-line';
import { SessionSwitcher, type SwitcherCurrent } from '@/features/switcher/session-switcher';
import { useSwitcherOpen } from '@/features/switcher/switcher-store';
import { usePhoneLayout } from '@/hooks/use-phone';
import { SESSIONS_PAGE } from '@/lib/glossary';
import { BAR_GLASS, type BarGlass, switcherShown } from '@/lib/header';
import { shellParts } from '@/lib/phone';
import { cn } from '@/lib/utils';

/** The sidebar's toggle, first in the header's row (and in the Sessions page's bar that is its header). */
export function HeaderToggle({ className }: { className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <SidebarTrigger
          aria-keyshortcuts="Meta+B Control+B"
          className={
            className ??
            'size-8 shrink-0 rounded-full text-glass-ink-soft hover:text-glass-ink pointer-coarse:size-11'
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
 * The page's header: one compact row, a capsule of glass floating over the content (docs/web.md,
 * "The header"). On the left the sidebar's toggle, the session switcher while the column's list is
 * out of sight, and where you are (a session's page: its title, which the switcher's button then
 * is); on the right the page's own actions. It stays in view while the page scrolls under it, and
 * draws its glass only round something (lib/header.ts barGlass). Under it, on a page the simple mode hides, one line says so and offers the switch
 * (features/mode/hidden-page-line.tsx).
 */
export function AppHeader({
  children,
  actions,
  session = null,
  unnamed = false,
  glass = 'always',
}: {
  children?: React.ReactNode;
  actions?: React.ReactNode;
  /** The session the page shows: with the switcher shown, the switcher's button is its title. */
  session?: SwitcherCurrent | null;
  /** Nothing of `children` shows now (page-frame.tsx): the line before them goes with them. */
  unnamed?: boolean;
  /** Whether the capsule is drawn; its box and what it holds stay in place either way. */
  glass?: BarGlass;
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
        className="scroll-edge @container/pane sticky top-0 z-30 px-2 pt-1 sm:px-3"
      >
        <div
          data-bar-glass={glass}
          className={cn(
            'flex h-10 items-center gap-1.5 rounded-full pr-1.5 pl-1.5 pointer-coarse:h-12 pointer-coarse:pr-0.5 pointer-coarse:pl-0.5',
            BAR_GLASS[glass],
          )}
        >
          {toggle && (
            <>
              <HeaderToggle />
              <Separator
                orientation="vertical"
                className={cn(
                  'bg-glass-ink/15 data-[orientation=vertical]:h-5',
                  unnamed && !switcher && 'invisible',
                )}
              />
            </>
          )}
          {/* A session's page on a phone: Back to Sessions, where the column's list would be. */}
          {!toggle && session && (
            <Button
              asChild
              variant="ghost"
              size="icon-sm"
              data-header-back=""
              className="shrink-0 rounded-full pointer-coarse:size-11"
            >
              <Link to="/sessions/{-$id}" params={{ id: undefined }} aria-label={SESSIONS_PAGE}>
                <ChevronLeft aria-hidden="true" />
              </Link>
            </Button>
          )}
          {switcher && !session && <SessionSwitcher className="shrink-0" />}
          <div className="min-w-0 flex-1 pl-1">
            {switcher && session ? <SessionSwitcher current={session} /> : children}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </div>
      </header>
      <HiddenPageLine />
    </>
  );
}
