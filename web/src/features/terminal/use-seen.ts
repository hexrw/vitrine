// When the owner last looked at each hosted session, in this browser: a session counts as looked
// at while its terminal is on screen in a visible page, up to the moment it is left. The marks
// decide which rows say something happened since (terminal-list.ts, unseen).
import type { HostedSession } from '@shared/types';
import { useEffect, useRef, useState } from 'react';
import { readStored, writeStored } from '@/hooks/use-stored';
import { markSeen, parseSeen, unseen } from '@/lib/terminal-list';
import { newBranch } from '@/lib/threads';

const KEY = 'vitrine.terminals.seen';
/** When this browser began keeping marks: nothing older is news on a first visit. */
const SINCE_KEY = 'vitrine.terminals.seenSince';

function firstVisit(): number {
  const stored = Number(readStored(SINCE_KEY));
  if (Number.isFinite(stored) && stored > 0) return stored;
  const now = Date.now();
  writeStored(SINCE_KEY, String(now));
  return now;
}

/**
 * The marks as this browser keeps them now, for a list that only reads them (the header's session
 * switcher): whether a session has news since the owner last looked.
 */
export function readSeen(): (session: HostedSession) => boolean {
  const seen = parseSeen(readStored(KEY));
  const since = firstVisit();
  return (session) => unseen(session, seen[session.id], since);
}

/**
 * Whether a row has news since the owner last looked (`current` is the session on screen), and a
 * way to mark one looked at without opening it (Mark as read in its menu).
 */
export function useSeen(
  sessions: readonly HostedSession[] | undefined,
  current: HostedSession | undefined,
): {
  isUnseen: (session: HostedSession) => boolean;
  /** Whether it was branched from another session since the owner last looked at it. */
  isNewBranch: (session: HostedSession) => boolean;
  markRead: (session: HostedSession) => void;
} {
  const [seen, setSeen] = useState(() => parseSeen(readStored(KEY)));
  const [since] = useState(firstVisit);
  const known = useRef<readonly string[]>([]);
  useEffect(() => {
    known.current = sessions?.map((s) => s.id) ?? [];
  });
  // Made once: it reads the list through the ref, so the effects below keep one mark.
  const mark = useRef((id: string) => {
    if (document.visibilityState !== 'visible') return;
    setSeen((old) => {
      const next = markSeen(old, id, Date.now(), known.current.length > 0 ? known.current : [id]);
      writeStored(KEY, JSON.stringify(next));
      return next;
    });
  }).current;

  // On screen, and whatever it does while it is: seen. Left (another session, or none): seen
  // up to then.
  const id = current?.id ?? null;
  const moment = `${current?.status}:${current?.statusAt}:${current?.dialog}:${current?.state}`;
  useEffect(() => {
    if (!id || !moment) return;
    mark(id);
    return () => mark(id);
  }, [id, moment, mark]);

  // A page in the background shows nothing: back in front, the session on screen is seen.
  useEffect(() => {
    if (!id) return;
    const onShow = () => mark(id);
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [id, mark]);

  return {
    isUnseen: (session) => unseen(session, seen[session.id], since),
    isNewBranch: (session) => newBranch(session, seen[session.id], since),
    markRead: (session) => mark(session.id),
  };
}
