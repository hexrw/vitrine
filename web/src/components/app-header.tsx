import { Link } from '@tanstack/react-router';
import { Keyboard, Search } from 'lucide-react';
import type * as React from 'react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useConnection } from '@/api/live';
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
 * The top bar, in glass: the mark and name, where you are, and the connection
 * when it is lost. It stays in view while the page scrolls under it.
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
    <header className="glass-bar sticky top-0 z-30 flex h-12 items-center gap-3 px-4 sm:px-6">
      <Link
        to="/"
        search={lastBoardSearch()}
        className="flex shrink-0 items-center gap-2 text-glass-ink no-underline"
      >
        <Mark />
        <span className="font-semibold text-[17px] tracking-[-0.02em] max-sm:sr-only">Vitrine</span>
      </Link>
      <span aria-hidden="true" className="h-5 w-px shrink-0 bg-glass-ink/15 max-sm:hidden" />
      <div className="min-w-0 flex-1">{children}</div>
      <button
        type="button"
        aria-label="Keyboard shortcuts"
        aria-keyshortcuts="?"
        title="Keyboard shortcuts (?)"
        onClick={() => setShortcutsOpen(true)}
        className="press grid size-8 shrink-0 place-items-center rounded-full text-glass-ink-soft outline-none hover:bg-accent hover:text-glass-ink focus-visible:ring-[3px] focus-visible:ring-ring/50 max-sm:hidden"
      >
        <Keyboard aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        aria-keyshortcuts="Meta+K Control+K"
        onPointerEnter={() => void loadPalette()}
        onFocus={() => void loadPalette()}
        onClick={() => setPalette({ loaded: true, open: true })}
        className="press flex h-8 shrink-0 items-center gap-2 rounded-full bg-accent px-3 text-glass-ink-soft text-sm outline-none hover:text-glass-ink focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Search aria-hidden="true" className="size-4" />
        <span className="max-sm:sr-only">Go to</span>
        <kbd className="rounded-md bg-glass-ink/10 px-1.5 font-sans text-[11px] max-sm:hidden">
          ⌘K
        </kbd>
      </button>
      {palette.loaded && (
        <Suspense fallback={null}>
          <CommandPalette
            open={palette.open}
            onOpenChange={(open) => setPalette((p) => ({ ...p, open }))}
          />
        </Suspense>
      )}
      {connection === 'lost' && (
        <span
          role="status"
          className="flex shrink-0 items-center gap-1.5 text-glass-ink-soft text-xs"
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-idle" />
          <span className="max-sm:sr-only">Lost touch with the server, </span>retrying
        </span>
      )}
    </header>
  );
}
