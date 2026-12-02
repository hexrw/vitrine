import type { ReactNode } from 'react';
import { AppHeader } from './app-header';

/** The top bar and a centred column, for the session and ticket pages. */
export function PageFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <AppHeader />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-[1240px] px-4 pt-[22px] pb-20 outline-none sm:px-6"
      >
        {children}
      </main>
    </>
  );
}
