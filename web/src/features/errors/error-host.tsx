// What of the error surfaces loads with the board: the error boundary, the hosts that draw the
// full error page, "not found" and the server-away note from their own chunk, and a plain page for
// when that chunk itself cannot load. The chunk (`surfaces.tsx`) is fetched once the page is idle,
// so a failure later, after a deploy replaced every file, still finds it in memory; before that, a
// failure asks for it then, from a server that has just served this page.
import type { ErrorComponentProps } from '@tanstack/react-router';
import { Component, type ErrorInfo, type ReactNode, useEffect, useSyncExternalStore } from 'react';
import { Wordmark } from '@/components/brand';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isPairedDevice } from '@/features/remote/caller';
import { PLAIN_ERROR } from '@/lib/glossary-shell';
import { cn } from '@/lib/utils';

type Surfaces = typeof import('./surfaces');

let surfaces: Surfaces | null = null;
let failed = false;
let loading: Promise<Surfaces | null> | null = null;
const listeners = new Set<() => void>();

/** Fetches the error surfaces' chunk once; null when it cannot be had. */
export function loadSurfaces(): Promise<Surfaces | null> {
  loading ??= import('./surfaces')
    .then((m) => {
      surfaces = m;
      return m;
    })
    .catch(() => {
      failed = true;
      loading = null;
      return null;
    })
    .finally(() => {
      for (const listener of listeners) listener();
    });
  return loading;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The chunk once it is here, and whether asking for it failed; asks for it after `afterMs`. Read
 * through the store: the compiler takes a module's own variables for constants.
 */
function useSurfaces(afterMs = 0): { loaded: Surfaces | null; away: boolean } {
  const loaded = useSyncExternalStore(subscribe, () => surfaces);
  const away = useSyncExternalStore(subscribe, () => failed && !surfaces);
  useEffect(() => {
    if (surfaces) return;
    const id = window.setTimeout(() => void loadSurfaces(), afterMs);
    return () => window.clearTimeout(id);
  }, [afterMs]);
  return { loaded, away };
}

/** Whether the server answers a plain request now (the page itself, not the API). */
export async function answersNow(): Promise<boolean> {
  try {
    return (await fetch('/', { method: 'HEAD', cache: 'no-store' })).ok;
  } catch {
    return false;
  }
}

/** How long a route's chunk that failed waits for the server before the page says so. */
export const CHUNK_WAIT_MS = 3000;

/**
 * A route's chunk, loaded by `load`. A chunk that fails while the server is away (a deploy
 * restarts it) waits for the server a moment, asking every 500 ms, so the router's one reload for
 * a missing chunk (lazyRouteComponent) lands on a server that answers rather than on the
 * browser's own error page. A server still away after CHUNK_WAIT_MS fails as the server not
 * answering: the route's error page shows, with Try again and Reload, and tries again by itself
 * once the server answers. Until then the page kept the one it was leaving, with nothing said.
 */
export function chunk<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().catch(async (error: unknown) => {
      const until = Date.now() + CHUNK_WAIT_MS;
      while (!(await answersNow())) {
        if (Date.now() >= until) throw new TypeError('Failed to fetch');
        await new Promise((done) => window.setTimeout(done, 500));
      }
      throw error;
    });
}

/** What a boundary caught: the thrown value (which may be anything), React's component stack, when. */
export interface Caught {
  error: unknown;
  componentStack: string | null;
  at: number;
}

interface BoundaryState {
  caught: Caught | null;
  key: unknown;
}

/**
 * An error boundary that draws `fallback` in place of what threw; its `reset` draws the children
 * again. A change of `resetKey` (another session) clears it too.
 */
export class Boundary extends Component<
  {
    fallback: (caught: Caught, reset: () => void) => ReactNode;
    resetKey?: unknown;
    children: ReactNode;
  },
  BoundaryState
> {
  override state: BoundaryState = { caught: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { caught: { error, componentStack: null, at: Date.now() } };
  }

  static getDerivedStateFromProps(
    props: { resetKey?: unknown },
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    return props.resetKey === state.key ? null : { caught: null, key: props.resetKey };
  }

  override componentDidCatch(_error: unknown, info: ErrorInfo): void {
    const { caught } = this.state;
    if (caught && !caught.componentStack) {
      this.setState({ caught: { ...caught, componentStack: info.componentStack ?? null } });
    }
  }

  reset = (): void => this.setState({ caught: null });

  override render(): ReactNode {
    const { caught } = this.state;
    return caught ? this.props.fallback(caught, this.reset) : this.props.children;
  }
}

/** The page when even the error page's chunk could not load: the app's name, a title, Reload. */
function PlainError(): ReactNode {
  return (
    <main
      id="main"
      className="grid min-h-dvh w-full place-items-center bg-background px-4 py-10 text-center"
    >
      <div role="alert" className="grid max-w-md justify-items-center gap-3">
        <Wordmark />
        <h1 className="mt-4 font-semibold text-[1.375rem] leading-7">{PLAIN_ERROR.title}</h1>
        <p className="text-muted-foreground">
          {isPairedDevice() ? PLAIN_ERROR.hintOnDevice : PLAIN_ERROR.hint}
        </p>
        <Button className="mt-3" onClick={() => window.location.reload()}>
          {PLAIN_ERROR.reload}
        </Button>
      </div>
    </main>
  );
}

/** A part that failed when even the error box could not load: a line and Reload. */
function PlainPart({ className }: { className?: string }): ReactNode {
  return (
    <div role="alert" className={cn('grid justify-items-start gap-2 p-4 text-sm', className)}>
      <p className="font-medium">{PLAIN_ERROR.part}</p>
      <Button size="sm" onClick={() => window.location.reload()}>
        {PLAIN_ERROR.reload}
      </Button>
    </div>
  );
}

/** While the chunk is on its way, which on a slow connection takes a while: never an empty page. */
function Waiting(): ReactNode {
  return (
    <div role="status" aria-label="Loading" className="grid w-full gap-3 p-4">
      <Skeleton className="h-7 w-[min(20rem,60%)]" />
      <Skeleton className="h-4 w-[min(28rem,80%)]" />
    </div>
  );
}

/** Draws `draw` with the chunk once it is here; `plain` (the plain page) if it cannot be had. */
function WithSurfaces({
  draw,
  plain = <PlainError />,
}: {
  draw: (s: Surfaces) => ReactNode;
  plain?: ReactNode;
}): ReactNode {
  const { loaded, away } = useSurfaces();
  if (loaded) return draw(loaded);
  return away ? plain : <Waiting />;
}

/**
 * Keeps a part's failure in the part: what it draws throws, or its chunk does not load, and an
 * error box takes its place, with Try again and the details; the rest of the page keeps working.
 * `name` says which part ("The Activity panel"); a change of `resetKey` (another session) draws
 * it afresh.
 */
export function PartBoundary({
  name,
  resetKey,
  className,
  children,
}: {
  name: string;
  resetKey?: unknown;
  className?: string;
  children: ReactNode;
}): ReactNode {
  return (
    <Boundary
      resetKey={resetKey}
      fallback={(caught, reset) => (
        <WithSurfaces
          plain={<PlainPart className={className} />}
          draw={(s) => (
            <s.PartError caught={caught} name={name} className={className} onTryAgain={reset} />
          )}
        />
      )}
    >
      {children}
    </Boundary>
  );
}

/** Around the whole app, outside the router: when the router or a provider breaks. */
export function AppBoundary({ children }: { children: ReactNode }): ReactNode {
  return (
    <Boundary
      fallback={(caught, reset) => (
        <WithSurfaces draw={(s) => <s.AppErrorPage caught={caught} onTryAgain={reset} />} />
      )}
    >
      {children}
    </Boundary>
  );
}

/** The root route's error page: RootLayout or its loader broke; no sidebar, no provider. */
export function RootError(props: ErrorComponentProps): ReactNode {
  return <WithSurfaces draw={(s) => <s.RouteErrorPage {...props} root />} />;
}

/** A page below the root broke: the error page in its place, the sidebar beside it. */
export function RouteError(props: ErrorComponentProps): ReactNode {
  return <WithSurfaces draw={(s) => <s.RouteErrorPage {...props} />} />;
}

/**
 * A read that failed, in its place, for a part of the first load (the board): the error box
 * from the chunk once it is here (error-box.tsx's InlineError).
 */
export function InlineErrorHost(props: {
  error: unknown;
  title: string;
  onTryAgain?: () => void;
  retrying?: boolean;
  className?: string;
}): ReactNode {
  return (
    <WithSurfaces
      plain={<PlainPart className={props.className} />}
      draw={(s) => <s.InlineError {...props} />}
    />
  );
}

/** No route has this address. */
export function NotFoundPage(): ReactNode {
  return <WithSurfaces draw={(s) => <s.NotFound />} />;
}

/**
 * On every page, once it is idle: the calm note while the server does not answer, and the
 * dialog with a failed action's details. Asking for their chunk 1.5 s after the app mounts is
 * also what fetches the error pages before they are needed.
 */
export function ErrorHosts(): ReactNode {
  const { loaded } = useSurfaces(1500);
  return loaded ? <loaded.LateHosts /> : null;
}
