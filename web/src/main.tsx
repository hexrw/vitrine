import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createQueryClient } from '@/api/queries';
import { quietLazy } from '@/components/quiet-lazy';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppBoundary } from '@/features/errors/error-host';
import { askWho, setWho } from '@/features/remote/caller';
import { asksWho, firstScreen } from '@/lib/first-screen';
import { createAppRouter } from '@/router';
import '@/styles/app.css';

/** The old UI routed by hash: `/#/s/<id>` lands on `/s/<id>`. */
function redirectLegacyHash(): void {
  const { pathname, hash } = window.location;
  if (pathname !== '/' || !hash.startsWith('#/')) return;
  const session = /^#\/s\/([\w.-]+)/.exec(hash)?.[1];
  window.history.replaceState(null, '', session ? `/s/${session}` : '/');
}

redirectLegacyHash();

const Toaster = quietLazy(async () => ({
  default: (await import('@/components/ui/sonner')).Toaster,
}));

/** Toasts answer actions, never the first paint: the toaster loads once the page is idle. */
function LateToaster() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setReady(true), 1200);
    return () => window.clearTimeout(id);
  }, []);
  if (!ready) return null;
  return (
    <Suspense fallback={null}>
      <Toaster position="top-center" offset={{ top: 72 }} mobileOffset={{ top: 64 }} />
    </Suspense>
  );
}

/** A device not paired yet sees this alone (remote access); its own chunk. */
const PairingScreen = lazy(() =>
  import('@/features/remote/pairing-screen').then((m) => ({ default: m.PairingScreen })),
);
/** Over HTTPS, when "who am I" got no answer: no app, a line and Try again; the same chunk. */
const NoAnswerScreen = lazy(() =>
  import('@/features/remote/pairing-screen').then((m) => ({ default: m.NoAnswerScreen })),
);

function drawApp(root: HTMLElement): void {
  const queryClient = createQueryClient();
  const router = createAppRouter(queryClient);
  createRoot(root).render(
    <StrictMode>
      {/* Says what failed when the router or a provider breaks; pages have their own. */}
      <AppBoundary>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider delayDuration={500} skipDelayDuration={200}>
            <RouterProvider router={router} />
            <LateToaster />
          </TooltipProvider>
        </QueryClientProvider>
      </AppBoundary>
    </StrictMode>,
  );
}

/** The pairing screen, and nothing that loads the app's data: no router, no queries. */
function drawPairing(root: HTMLElement, answered: boolean): void {
  createRoot(root).render(
    <StrictMode>
      <AppBoundary>
        <Suspense fallback={null}>{answered ? <PairingScreen /> : <NoAnswerScreen />}</Suspense>
      </AppBoundary>
    </StrictMode>,
  );
}

const root = document.getElementById('root');

if (root) {
  // This Mac's own page (http) draws at once; over HTTPS the page first asks who it is.
  if (!asksWho(window.location.protocol)) drawApp(root);
  else {
    void askWho().then((who) => {
      setWho(who);
      const screen = firstScreen(window.location.protocol, who);
      if (screen === 'app') drawApp(root);
      else drawPairing(root, screen === 'pairing');
    });
  }
}
