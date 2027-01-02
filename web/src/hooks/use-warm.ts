// Fetches ahead, while the browser has nothing to do, the code of what a person most likely opens
// next (lib/warm.ts has the list). Used by the column's host (features/terminal/sessions-host.tsx),
// which is there on every page once its own code is in.
import { useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import {
  loadChatView,
  loadHomePane,
  loadNewSessionDialog,
  loadRequestCard,
  loadTerminalView,
} from '@/lazy';
import { type WarmPart, warmOrder, warmUp } from '@/lib/warm';
import { usePhoneLayout } from './use-phone';

const LOAD: Record<WarmPart, () => Promise<unknown>> = {
  chat: loadChatView,
  terminal: loadTerminalView,
  newSession: loadNewSessionDialog,
  home: loadHomePane,
  todo: () => import('@/routes/todo-route'),
  request: loadRequestCard,
  session: () => import('@/routes/session-route'),
};

/** From the page standing there to the first file: what the page itself still asks for goes first. */
const REST_MS = 1500;

const saveData = (): boolean =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** The browser's next idle moment; a while from now where it does not say (Safari). */
const idle = (): Promise<void> =>
  new Promise((done) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => done());
    else window.setTimeout(done, 300);
  });

export function useWarm(): void {
  const phone = usePhoneLayout();
  const loading = useRouterState({ select: (s) => s.isLoading });
  useEffect(() => {
    if (loading) return;
    let gone = false;
    const timer = window.setTimeout(() => {
      void warmUp(warmOrder({ saveData: saveData(), phone }), {
        idle,
        load: (part) => LOAD[part](),
        stopped: () => gone,
      });
    }, REST_MS);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [loading, phone]);
}
