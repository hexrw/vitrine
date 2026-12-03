import { Link } from '@tanstack/react-router';
import { Keyboard, Search } from 'lucide-react';
import type * as React from 'react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useConnection } from '@/api/live';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { lastBoardSearch } from '@/features/board/last-search';
import { setShortcutsOpen } from '@/features/shortcuts/help-store';
import { cn } from '@/lib/utils';

/** The product's mark: a display case holding one exhibit. */
function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={cn('size-5 shrink-0', className)}>
      <rect
        x="2.25"
        y="3.75"
        width="15.5"
        height="12.5"
        rx="2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect x="5.5" y="7" width="9" height="6" rx="1" fill="var(--link)" />
    </svg>
  );
}

const loadPalette = () => import('@/features/palette/command-palette');
const CommandPalette = lazy(loadPalette);

/**
 * The top bar: a capsule of glass floating over the page, with the mark and
 * name, where you are, the way to any session, and the connection when it is
 * lost. It stays in view while the page scrolls under it.
 */
export function AppHeader({ children }: { children?: React.ReactNode }) {
  const connection = useConnection();
  // The palette loads on first use (or when the pointer comes near its button).
  const [palette, setPalette] = useState({ loaded: false, open: false });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setPalette((p) => ({ loaded: true, open: !p.open }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <header className="scroll-edge sticky top-0 z-30 px-2 pt-2 sm:px-3">
      <div className="glass flex h-12 items-center gap-3 rounded-full pr-2 pl-4 sm:pl-5">
        <Link
          to="/"
          search={lastBoardSearch()}
          className="flex shrink-0 items-center gap-2 text-glass-ink no-underline"
        >
          <Mark />
          <span className="font-semibold text-[17px] tracking-[-0.02em] max-sm:sr-only">
            Vitrine
          </span>
        </Link>
        <Separator
          orientation="vertical"
          className="bg-glass-ink/15 data-[orientation=vertical]:h-5 max-sm:hidden"
        />
        <div className="min-w-0 flex-1">{children}</div>
        {connection === 'lost' && (
          <span
            role="status"
            className="flex shrink-0 items-center gap-1.5 text-glass-ink-soft text-xs"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-idle" />
            <span className="max-sm:sr-only">Lost touch with the server, </span>retrying
          </span>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Keyboard shortcuts"
              aria-keyshortcuts="?"
              onClick={() => setShortcutsOpen(true)}
              className="shrink-0 text-glass-ink-soft hover:text-glass-ink max-sm:hidden"
            >
              <Keyboard aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Keyboard shortcuts (?)</TooltipContent>
        </Tooltip>
        <Button
          variant="secondary"
          size="sm"
          aria-keyshortcuts="Meta+K Control+K"
          onPointerEnter={() => void loadPalette()}
          onFocus={() => void loadPalette()}
          onClick={() => setPalette({ loaded: true, open: true })}
          className="shrink-0 text-glass-ink-soft hover:text-glass-ink max-sm:size-8 max-sm:px-0"
        >
          <Search aria-hidden="true" />
          <span className="max-sm:sr-only">Go to</span>
          <kbd className="rounded-md bg-glass-ink/10 px-1.5 font-sans text-[11px] max-sm:hidden">
            ⌘K
          </kbd>
        </Button>
      </div>
      {palette.loaded && (
        <Suspense fallback={null}>
          <CommandPalette
            open={palette.open}
            onOpenChange={(open) => setPalette((p) => ({ ...p, open }))}
          />
        </Suspense>
      )}
    </header>
  );
}
