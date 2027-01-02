// The header's session switcher (docs/web.md, "The header"): while the column's list is out of
// sight (the column folded, or a narrow screen's drawer), a button in the header opens the same
// list in a popover. Its button shows the open session's icon, title and state mark, or "Sessions"
// on a page that shows none. Only the button loads with the page; the popover's code and its list
// (switcher-list.tsx) load when the pointer or the focus comes to it, or its key opens it.
import type { IconChoice } from '@shared/types';
import { ChevronsUpDown, SquareTerminal } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconMark } from '@/components/icon-mark';
import { LazyPopover } from '@/components/lazy-popover';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SESSIONS_PAGE, SWITCHER } from '@/lib/glossary-shell';
import { foldClass } from '@/lib/header';
import { springs } from '@/lib/spring-open';
import { cn } from '@/lib/utils';
import { PICK_GROUND } from './pick-ground';
import {
  loadSwitcherList,
  setSwitcherOpen,
  useSwitcherList,
  useSwitcherOpen,
} from './switcher-store';

/** The session a page shows, for the switcher's button. */
export interface SwitcherCurrent {
  title: string;
  icon?: IconChoice | null;
  /** What its icon's default colour comes from. */
  seed: string;
  /** Its state mark, drawn before the title. */
  mark?: ReactNode;
}

export function SessionSwitcher({
  current = null,
  className,
  children,
}: {
  /** The session the page shows: the button is its title. Null: "Sessions". */
  current?: SwitcherCurrent | null;
  className?: string;
  /** The button's own drawing of the title (the Sessions page's bar), in place of the default. */
  children?: ReactNode;
}) {
  const open = useSwitcherOpen();
  const List = useSwitcherList();
  const done = () => setSwitcherOpen(false);
  return (
    <LazyPopover
      open={open}
      onOpenChange={setSwitcherOpen}
      align="start"
      onWarm={() => void loadSwitcherList()}
      className={cn('w-[min(28rem,calc(100vw-1rem))]', PICK_GROUND)}
      trigger={(props) => (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              data-session-switcher=""
              {...springs('list')}
              aria-keyshortcuts="Meta+O Control+O"
              aria-label={current ? `${SWITCHER.name}: ${current.title}` : SWITCHER.name}
              className={cn(
                'h-7 min-w-0 max-w-full justify-start gap-1.5 px-2 text-glass-ink hover:text-glass-ink pointer-coarse:h-11',
                className,
              )}
              {...props}
            >
              {children ??
                (current ? (
                  <>
                    {current.mark}
                    {current.icon && (
                      <IconMark
                        icon={current.icon}
                        label={current.title}
                        seed={current.seed}
                        size="line"
                      />
                    )}
                    <span data-switcher-title="" className="min-w-0 truncate font-semibold">
                      {current.title}
                    </span>
                  </>
                ) : (
                  <>
                    <SquareTerminal aria-hidden="true" />
                    <span className={foldClass('switcherWords')}>{SESSIONS_PAGE}</span>
                  </>
                ))}
              <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{SWITCHER.name} (⌘O)</TooltipContent>
        </Tooltip>
      )}
    >
      {List ? (
        <List onDone={done} />
      ) : (
        <p role="status" className="px-3 py-6 text-center text-muted-foreground text-sm">
          {SWITCHER.loading}
        </p>
      )}
    </LazyPopover>
  );
}
