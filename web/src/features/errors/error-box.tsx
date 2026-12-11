// A part of a page that failed (a panel, the chat, the terminal, a section), in its own space:
// what failed, one line, Try again (Reload for a part an update replaced) and the details, closed.
// The rest of the page keeps working.
import { CircleAlert, RefreshCw, RotateCw, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { ErrorView } from '@/lib/errors';
import { ERRORS } from '@/lib/glossary-errors';
import { cn } from '@/lib/utils';
import { ErrorDetails } from './error-details';
import { useReloadWhenStale, useWhenServerBack } from './error-page';
import { errorView } from './view';

const ICON = { offline: WifiOff, stale: RefreshCw } as const;

export function ErrorBox({
  view,
  onTryAgain,
  retrying = false,
  className,
}: {
  view: ErrorView;
  onTryAgain?: () => void;
  retrying?: boolean;
  className?: string;
}): ReactNode {
  useReloadWhenStale(view);
  useWhenServerBack(view.kind === 'offline', onTryAgain);
  const Icon = view.kind === 'offline' || view.kind === 'stale' ? ICON[view.kind] : CircleAlert;
  const reload = view.kind === 'stale' || !onTryAgain;
  return (
    <div
      className={cn(
        'rounded-xl border border-black/[0.06] bg-card p-4 text-sm dark:border-white/[0.08]',
        className,
      )}
    >
      <div role="alert" className="flex items-start gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-[0.9375rem] text-foreground">{view.title}</p>
          <p className="mt-0.5 text-muted-foreground">{view.hint}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 pl-7">
        {reload ? (
          <Button size="sm" onClick={() => window.location.reload()}>
            {ERRORS.reload}
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={onTryAgain} disabled={retrying}>
            <RotateCw aria-hidden="true" className={retrying ? 'animate-spin' : undefined} />
            {retrying ? ERRORS.tryingAgain : ERRORS.tryAgain}
          </Button>
        )}
      </div>
      <ErrorDetails view={view} className="mt-3" />
    </div>
  );
}

/**
 * A read that failed inside a page or a panel, in its place: `title` says what could not be had
 * ("The activity could not be read"), the box says why, offers Try again (`onTryAgain`, with
 * `retrying` while it runs) and the details.
 */
export function InlineError({
  error,
  title,
  onTryAgain,
  retrying,
  className,
}: {
  error: unknown;
  title: string;
  onTryAgain?: () => void;
  retrying?: boolean;
  className?: string;
}): ReactNode {
  const view = errorView(error, { surface: 'action', name: title });
  return <ErrorBox view={view} onTryAgain={onTryAgain} retrying={retrying} className={className} />;
}
