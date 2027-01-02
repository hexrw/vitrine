// The Master page's chat as the server holds it, followed while the page is open: every tab shows
// the same one, a reload keeps it. The page opens on the state last seen while it asks again.
import { sessionTitle, titleGiven } from '@shared/session-title';
import type { HostedSession, MasterState } from '@shared/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { followMaster, masterState } from '@/api/master';
import { applyEvent } from '@/lib/master';
import type { Pickable } from '@/lib/prompt-box';

const RETRY_MS = 2000;

/** The state last seen, so the page opens on it at once while it asks again. */
let remembered: MasterState | null = null;

/** What the page opens on next: a conversation just continued elsewhere, not the one left. */
export function rememberMaster(state: MasterState): void {
  remembered = state;
}

export function useMasterState(onNavigate: (message: string, path: string) => void) {
  const [state, setState] = useState<MasterState | null>(remembered);
  const [offline, setOffline] = useState(false);
  const heard = useRef(0);
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const set = useCallback((next: MasterState | null) => {
    remembered = next;
    setState(next);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    let timer = 0;
    const follow = async () => {
      try {
        set(await masterState());
        setOffline(false);
        await followMaster((event) => {
          heard.current++;
          if (event.t === 'navigate') navigate.current(event.message, event.path);
          setState((s) => {
            const next = applyEvent(s, event);
            remembered = next;
            return next;
          });
        }, abort.signal);
      } catch {
        if (abort.signal.aborted) return;
        setOffline(true);
      }
      if (!abort.signal.aborted) timer = window.setTimeout(follow, RETRY_MS);
    };
    void follow();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [set]);
  return { state, set, offline, heard };
}

/** A hosted session as the @ list and the chips name it (the one title rule). */
export function pickable(h: HostedSession): Pickable & { hosted: HostedSession } {
  return {
    id: h.id,
    title: sessionTitle({
      id: h.id,
      givenTitle: titleGiven(h, h.boardTitle, h.claudeTitle),
      name: h.claudeTitle ?? null,
      cwd: h.cwd,
    }),
    project: h.project?.name ?? null,
    state: h.state,
    status: h.status,
    hosted: h,
  };
}
