// The page Vitrine shows when a page could not be shown. It depends on no provider (no router, no
// sidebar, no query client), so it renders whatever failed; it comes in the error surfaces' chunk,
// which error-host.tsx fetches before it is needed. Not found and a page's own failed request use
// the same card inside the page's frame.
import { ArrowLeft, RotateCw } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Wordmark } from '@/components/brand';
import { Button } from '@/components/ui/button';
import { documentTitle } from '@/lib/app';
import type { ErrorView } from '@/lib/errors';
import { ERRORS, type Thing } from '@/lib/glossary-errors';
import { cn } from '@/lib/utils';
import { ErrorDetails } from './error-details';
import { answersNow } from './error-host';
import { errorView, reloadOnce } from './view';

/**
 * While `waiting`, asks the server every 3 s whether it answers again and calls `back` once it
 * does: a page that failed because the server was away tries again by itself.
 */
export function useWhenServerBack(waiting: boolean, back: (() => void) | undefined): void {
  const call = useRef(back);
  useEffect(() => {
    call.current = back;
  });
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    const id = window.setInterval(() => {
      void answersNow().then((ok) => {
        if (ok && !stopped) {
          stopped = true;
          window.clearInterval(id);
          call.current?.();
        }
      });
    }, 3000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [waiting]);
}

/** A page an update left behind reloads by itself once, when nothing typed would be lost. */
export function useReloadWhenStale(view: ErrorView): void {
  useEffect(() => {
    if (view.kind === 'stale') reloadOnce();
  }, [view.kind]);
}

export interface Ways {
  /** Runs again what failed, without a full reload; left out where that cannot help. */
  onTryAgain?: () => void;
  /** Goes to the start page inside the app; without it, the start page loads afresh. */
  onBoard?: () => void;
  /** Goes back inside the app; without it, the browser goes back and the page loads afresh. */
  onBack?: () => void;
}

const goBoard = () => window.location.assign('/');
function goBack() {
  window.addEventListener('popstate', () => window.location.reload(), { once: true });
  window.history.back();
}

/** The ways out of a failed page, the one that most likely helps first. */
function WaysOut({ view, ways }: { view: ErrorView; ways: Ways }): ReactNode {
  const tryAgain = ways.onTryAgain && view.kind !== 'stale' && view.kind !== 'gone';
  return (
    <>
      {tryAgain && (
        <Button onClick={ways.onTryAgain} className="max-sm:col-span-2">
          <RotateCw aria-hidden="true" />
          {ERRORS.tryAgain}
        </Button>
      )}
      <Button
        variant={tryAgain ? 'outline' : 'default'}
        onClick={() => window.location.reload()}
        className={tryAgain ? undefined : 'max-sm:col-span-2'}
      >
        {ERRORS.reload}
      </Button>
      <Button variant="outline" onClick={ways.onBoard ?? goBoard}>
        {ERRORS.start}
      </Button>
      {window.history.length > 1 && (
        <Button variant="outline" onClick={ways.onBack ?? goBack}>
          <ArrowLeft aria-hidden="true" />
          {ERRORS.back}
        </Button>
      )}
    </>
  );
}

/**
 * The card every page-sized message uses: its title and one sentence (announced first), the ways
 * out, then `children` (the details). `brand` puts the app's mark and name above it.
 */
export function StatusCard({
  title,
  hint,
  actions,
  brand = false,
  fill = false,
  alert = true,
  children,
}: {
  title: string;
  hint: ReactNode;
  actions: ReactNode;
  brand?: boolean;
  /** Centred in the whole viewport, for a page that is only this card. */
  fill?: boolean;
  alert?: boolean;
  children?: ReactNode;
}): ReactNode {
  const id = useId();
  return (
    <div
      className={cn(
        'grid w-full min-w-0 grid-cols-[minmax(0,1fr)] place-items-center',
        fill ? 'min-h-dvh px-4 py-10 sm:px-6' : 'min-h-[min(36rem,70dvh)] py-6',
      )}
    >
      <div className="w-full min-w-0 max-w-[40rem]">
        {brand && (
          <p className="mb-6 flex justify-center">
            <Wordmark />
          </p>
        )}
        <section
          aria-labelledby={id}
          className="card min-w-0 px-5 py-8 text-center sm:px-10 sm:py-10"
        >
          <div role={alert ? 'alert' : undefined}>
            <h1
              id={id}
              tabIndex={-1}
              className="text-balance font-semibold text-[1.25rem] leading-7 tracking-[-0.015em] outline-none sm:text-[1.375rem]"
            >
              {title}
            </h1>
            <p className="mx-auto mt-2 max-w-[46ch] text-pretty text-muted-foreground">{hint}</p>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-center">
            {actions}
          </div>
          {children}
        </section>
      </div>
    </div>
  );
}

/**
 * The full page for an error: the app's mark and name, what failed in the owner's terms, what to
 * do, the ways out and the details, open. Sets the window's title. `standalone`: nothing of the
 * app is drawn around it, so it is the page's main landmark; else it sits in the sidebar's inset,
 * which is.
 */
export function ErrorPage({
  view,
  standalone = false,
  ...ways
}: { view: ErrorView; standalone?: boolean } & Ways): ReactNode {
  useEffect(() => {
    document.title = documentTitle(view.title, 0);
  }, [view.title]);
  useReloadWhenStale(view);
  useWhenServerBack(view.kind === 'offline', ways.onTryAgain ?? (() => window.location.reload()));
  const Landmark = standalone ? 'main' : 'div';
  return (
    <Landmark
      id="main"
      tabIndex={-1}
      // In the app's frame on a phone, the page's one scrolling region (app.css, "Scrolling on a
      // phone"): the details, open, run past the screen.
      data-page-scroll={standalone ? undefined : 'page'}
      className="min-w-0 bg-background outline-none"
    >
      <StatusCard
        title={view.title}
        hint={view.hint}
        actions={<WaysOut view={view} ways={ways} />}
        brand
        fill
      >
        <ErrorDetails view={view} open className="mt-8" />
      </StatusCard>
    </Landmark>
  );
}

/** "Not found" for a page or a thing: what was not found and where to go (`actions`). */
export function GoneCard({ thing, actions }: { thing: Thing; actions: ReactNode }): ReactNode {
  const gone = ERRORS.gone[thing];
  return <StatusCard title={gone.title} hint={gone.hint} actions={actions} alert={false} />;
}

/**
 * A page whose own request failed, inside its frame: what failed, Try again (`retrying` while it
 * runs) and the details, closed. A 404 is not found, said for `thing`.
 */
export function PageError({
  error,
  thing,
  retrying,
  onTryAgain,
  goneActions,
}: {
  error: unknown;
  thing: Thing;
  retrying: boolean;
  onTryAgain: () => void;
  /** Where to go when the thing is gone: search, a list of its kind. */
  goneActions: ReactNode;
}): ReactNode {
  const view = errorView(error, { surface: 'page', thing });
  useWhenServerBack(view.kind === 'offline', onTryAgain);
  if (view.kind === 'gone') return <GoneCard thing={thing} actions={goneActions} />;
  return (
    <StatusCard
      title={view.title}
      hint={view.hint}
      actions={
        <Button onClick={onTryAgain} disabled={retrying} className="max-sm:col-span-2">
          <RotateCw aria-hidden="true" className={retrying ? 'animate-spin' : undefined} />
          {retrying ? ERRORS.tryingAgain : ERRORS.tryAgain}
        </Button>
      }
    >
      <ErrorDetails view={view} className="mt-8" />
    </StatusCard>
  );
}
