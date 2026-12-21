import type * as React from 'react';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HiddenPageLine } from '@/features/mode/hidden-page-line';
import { SessionSwitcher, type SwitcherCurrent } from '@/features/switcher/session-switcher';
import { useSwitcherOpen } from '@/features/switcher/switcher-store';
import { switcherShown } from '@/lib/header';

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
  return switcherShown({ mobile: isMobile, open }) || opened;
}

/**
 * The page's header: one compact row, a capsule of glass floating over the content (docs/web.md,
 * "The header"). On the left the sidebar's toggle, the session switcher while the column's list is
 * out of sight, and where you are (a session's page: its title, which the switcher's button then
 * is); on the right the page's own actions. It stays in view while the page scrolls under it. Under
 * it, on a page the simple mode hides, one line says so and offers the switch
 * (features/mode/hidden-page-line.tsx).
 */
export function AppHeader({
  children,
  actions,
  session = null,
}: {
  children?: React.ReactNode;
  actions?: React.ReactNode;
  /** The session the page shows: with the switcher shown, the switcher's button is its title. */
  session?: SwitcherCurrent | null;
}) {
  const switcher = useSwitcherShown();
  return (
    <>
      <header data-app-header="" className="scroll-edge sticky top-0 z-30 px-2 pt-1 sm:px-3">
        <div className="glass flex h-10 items-center gap-1.5 rounded-full pr-1.5 pl-1.5 pointer-coarse:h-12 pointer-coarse:pr-0.5 pointer-coarse:pl-0.5">
          <HeaderToggle />
          <Separator
            orientation="vertical"
            className="bg-glass-ink/15 data-[orientation=vertical]:h-5"
          />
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
