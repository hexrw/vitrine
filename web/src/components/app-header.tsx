import type * as React from 'react';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HiddenPageLine } from '@/features/mode/hidden-page-line';

/**
 * The page's bar: a capsule of glass floating over the content with the
 * sidebar's toggle, where you are, and the page's own actions. It stays in
 * view while the page scrolls under it. Under it, on a page the simple mode hides, one line says
 * so and offers the switch (features/mode/hidden-page-line.tsx).
 */
export function AppHeader({
  children,
  actions,
}: {
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <>
      <header className="scroll-edge sticky top-0 z-30 px-2 pt-2 sm:px-3">
        <div className="glass flex h-12 items-center gap-2 rounded-full pr-2 pl-2 pointer-coarse:pr-0.5 pointer-coarse:pl-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarTrigger
                aria-keyshortcuts="Meta+B Control+B"
                className="size-8 rounded-full text-glass-ink-soft hover:text-glass-ink pointer-coarse:size-11"
              />
            </TooltipTrigger>
            <TooltipContent>Sidebar (⌘B)</TooltipContent>
          </Tooltip>
          <Separator
            orientation="vertical"
            className="bg-glass-ink/15 data-[orientation=vertical]:h-5"
          />
          <div className="min-w-0 flex-1 pl-1">{children}</div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </div>
      </header>
      <HiddenPageLine />
    </>
  );
}
