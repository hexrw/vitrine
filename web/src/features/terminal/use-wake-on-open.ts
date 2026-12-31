// Wake on open (docs/sessions.md, "Life cycle", A): a sleeping session the owner opens resumes
// without a button. A click or Enter on its row, a link to it, or the page loaded on it wakes it at
// once; j or k only shows its last screen, and wakes it once the choice has rested there
// (STEP_DWELL_MS), so passing over rows wakes none. A tab nobody can see wakes nothing until it
// shows. Each open asks once; the daemon's wake queue serves the wakes one at a time. An archived
// session wakes on none of these: showing it is not asking for it (its bar offers Bring back). Nor
// does one a new tab was opened on from outside Vitrine (arrival.ts), until the owner asks for it.
import type { HostedSession } from '@shared/types';
import { useEffect, useRef } from 'react';
import { wasSprung } from '@/features/spring/spring-store';
import { useTabVisible } from '@/hooks/use-tab-visible';
import { type OpenHow, wakeDelay } from '@/lib/lifecycle';
import { cameFromOutside } from './arrival';

/**
 * Wakes the open session when it was opened deliberately. `mark(how)` says how the next session
 * the page opens comes to be open (a step, a click, Enter); one opened any other way was a link,
 * the first one the page loaded on. `wakeNow` is for Enter on a session already open. `leftAsleep`:
 * it was opened from outside and would have woken otherwise, which the page says.
 */
export function useWakeOnOpen(
  id: string | null,
  current: HostedSession | undefined,
  wake: (session: HostedSession) => void,
  /** No wake for a step while rows are being chosen. */
  choosing: boolean,
): { mark: (how: OpenHow) => void; wakeNow: () => boolean; leftAsleep: boolean } {
  const visible = useTabVisible();
  const next = useRef<OpenHow>('load');
  const opened = useRef<{ id: string | null; how: OpenHow; asked: boolean }>({
    id: null,
    how: 'load',
    asked: false,
  });
  // How this open came about, once per session opened.
  if (opened.current.id !== id) {
    const how =
      next.current === 'load' && cameFromOutside(id)
        ? 'outside'
        : // A file that rested on its card opened it: as a step, it wakes once the choice rests there.
          wasSprung(id)
          ? 'step'
          : next.current;
    opened.current = { id, how, asked: false };
    next.current = 'link';
  }
  const how = opened.current.how;
  const known = current?.id === id ? current : undefined;
  const delay =
    known && !opened.current.asked && !(choosing && how === 'step')
      ? wakeDelay(known, how, visible)
      : null;
  // Not one that ran when the tab came to it and was stopped since: that open has asked.
  const leftAsleep =
    known !== undefined &&
    how === 'outside' &&
    !opened.current.asked &&
    wakeDelay(known, 'enter', true) !== null;
  // An open asks once, as the session is when opened: one that runs then (or runs elsewhere, or
  // wakes already) and stops later while open stays asleep. Only a tab nobody sees keeps it for
  // when it shows, and one left asleep still wakes when the owner asks.
  if (known && visible && delay === null && !leftAsleep) opened.current.asked = true;
  // The latest of both, for the timer: the list changes `current` with every event.
  const latest = useRef({ wake, current });
  useEffect(() => {
    latest.current = { wake, current };
  });
  useEffect(() => {
    if (delay === null || !id) return;
    const timer = window.setTimeout(() => {
      const session = latest.current.current;
      if (!session || session.id !== id || opened.current.id !== id || opened.current.asked) return;
      opened.current.asked = true;
      latest.current.wake(session);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [id, delay]);
  return {
    leftAsleep,
    mark: (how: OpenHow) => {
      next.current = how;
    },
    wakeNow: () => {
      if (!current || current.id !== id || opened.current.asked) return false;
      if (wakeDelay(current, 'enter', visible) === null) return false;
      opened.current.asked = true;
      wake(current);
      return true;
    },
  };
}
