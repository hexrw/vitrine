import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createQueryClient } from '@/api/queries';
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

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);
const root = document.getElementById('root');

if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
