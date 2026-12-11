import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createQueryClient } from '@/api/queries';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppBoundary } from '@/features/errors/error-host';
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

const Toaster = lazy(() => import('@/components/ui/sonner').then((m) => ({ default: m.Toaster })));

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

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);
const root = document.getElementById('root');

if (root) {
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
