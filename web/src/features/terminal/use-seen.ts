// When the owner last looked at each hosted session, on any device (api/read-marks.ts keeps the
// marks at the server): a session counts as looked at while its terminal is on screen in a visible
// page, up to the moment it is left. The marks decide which rows say something happened since
// (terminal-list.ts, unseen).
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { markSession, onPageMarks, pageMarks } from '@/api/read-marks';
import { mergeMarks } from '@/lib/read-marks';
import { unseen } from '@/lib/terminal-list';
import { newBranch } from '@/lib/threads';

/** The marks now: the Sessions list's, and what this page and the other open ones marked since. */
function useMarks() {
  const list = useQuery({ ...hostedSessionsQuery, refetchOnMount: false });
  const kept = list.data?.readMarks;
  const mine = useSyncExternalStore(onPageMarks, pageMarks);
  // An older server sends none: the marks begin as this page loads, and nothing older is news.
  const [loadedAt] = useState(() => Date.now());
  const marks = useMemo(
    () => mergeMarks(kept ?? { sessions: {}, since: loadedAt, home: null }, mine),
    [kept, mine, loadedAt],
  );
  return { marks, known: list.data !== undefined || list.isError };
}

/** When the home pane was last left or marked seen; `known`: the list that carries it was read. */
export function useHomeMark(): { home: number | null; known: boolean } {
  const { marks, known } = useMarks();
  return { home: marks.home, known };
}

/** Whether a session has news since the owner last looked. */
export function useReadMarks(): {
  isUnseen: (session: HostedSession) => boolean;
  /** Whether it was branched from another session since the owner last looked at it. */
  isNewBranch: (session: HostedSession) => boolean;
} {
  const { marks } = useMarks();
  return {
    isUnseen: (session) => unseen(session, marks.sessions[session.id], marks.since),
    isNewBranch: (session) => newBranch(session, marks.sessions[session.id], marks.since),
  };
}

const mark = (id: string) => {
  if (document.visibilityState === 'visible') markSession(id);
};

/**
 * The same for the Sessions page, which marks `current`, the session on screen, and offers a way to
 * mark one looked at without opening it (Mark as read in its menu).
 */
export function useSeen(current: HostedSession | undefined): ReturnType<typeof useReadMarks> & {
  markRead: (session: HostedSession) => void;
} {
  const marks = useReadMarks();

  // On screen, and whatever it does while it is: seen. Left (another session, or none): seen
  // up to then.
  const id = current?.id ?? null;
  const moment = `${current?.status}:${current?.statusAt}:${current?.dialog}:${current?.state}`;
  useEffect(() => {
    if (!id || !moment) return;
    mark(id);
    return () => mark(id);
  }, [id, moment]);

  // A page in the background shows nothing: back in front, the session on screen is seen.
  useEffect(() => {
    if (!id) return;
    const onShow = () => mark(id);
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [id]);

  return { ...marks, markRead: (session) => mark(session.id) };
}
