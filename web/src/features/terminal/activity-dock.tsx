// Where the Activity panel sits on the Sessions page: beside the terminal, under its bar, when the
// terminal keeps a usable width (TERMINAL_MIN) next to it; in a sheet otherwise (at the side, or
// from the bottom on a phone). Open or closed is remembered in this browser by the page.
import { X } from 'lucide-react';
import { lazy, type RefCallback, Suspense, useCallback, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { PartBoundary } from '@/features/errors/error-host';
import { loadActivityPanel } from '@/lazy';
import { PANEL } from '@/lib/glossary-activity';
import { ERRORS } from '@/lib/glossary-errors';
import { cn } from '@/lib/utils';

const ActivityPanel = lazy(loadActivityPanel);

/** The panel's width beside the terminal, in px. */
export const DOCK_WIDTH = 320;
/**
 * The narrowest the chat or the terminal gets beside the panel (about 66 columns at the terminal's
 * 13 px type); a narrower box shows the panel in a sheet.
 */
export const TERMINAL_MIN = 520;
export const ACTIVITY_KEY = 'vitrine.sessions.activity';

/** An element's width as it changes. */
export function useWidth<T extends HTMLElement>(): [RefCallback<T>, number] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    observer.current = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.current.observe(el);
  }, []);
  return [ref, width];
}

const fallback = (
  <div className="grid gap-1.5 p-3">
    {[0, 1, 2, 3].map((i) => (
      <Skeleton key={i} className="h-5 rounded-md" />
    ))}
  </div>
);

export function ActivityDock({
  open,
  onOpenChange,
  docked,
  bottom,
  sessionId,
  cwd,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Beside the terminal; else a sheet. */
  docked: boolean;
  /** The sheet comes from the bottom (a phone). */
  bottom: boolean;
  /** The Claude session the terminal runs now. */
  sessionId: string | null;
  cwd: string;
  /** The session's title, for the sheet. */
  title: string;
}) {
  const body = (
    <PartBoundary name={ERRORS.parts.activity} resetKey={sessionId} className="m-2">
      <Suspense fallback={fallback}>
        <ActivityPanel key={sessionId ?? ''} sessionId={sessionId} cwd={cwd} layout="side" />
      </Suspense>
    </PartBoundary>
  );
  if (docked) {
    if (!open) return null;
    return (
      <aside
        aria-label={PANEL.title}
        data-activity-dock=""
        style={{ width: DOCK_WIDTH }}
        className="flex min-h-0 shrink-0 flex-col border-l bg-(--group-ground)"
      >
        <div className="flex h-9 shrink-0 items-center gap-2 border-b pr-1 pl-3">
          <h2 className="min-w-0 flex-1 truncate font-semibold text-sm">{PANEL.title}</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={PANEL.close}
            className="size-8 text-muted-foreground"
            onClick={() => onOpenChange(false)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        {body}
      </aside>
    );
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={bottom ? 'bottom' : 'right'}
        data-activity-dock=""
        className={cn(
          'grouped-float gap-0 bg-(--group-ground) p-0',
          bottom ? 'h-[80dvh] rounded-t-lg' : 'w-full sm:max-w-md',
        )}
      >
        <SheetHeader className="gap-0.5 px-4 pt-4 pb-1 pr-12">
          <SheetTitle>{PANEL.title}</SheetTitle>
          <SheetDescription className="truncate">{title}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      </SheetContent>
    </Sheet>
  );
}
