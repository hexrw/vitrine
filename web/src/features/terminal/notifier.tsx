// Browser notifications for the sessions in Vitrine's terminals: one when a session starts
// waiting on the owner or finishes a turn while this page is in the background. The list comes
// from the server, which says when it changed (live updates); a click opens the session.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { noticesBetween } from '@/lib/hosted';

/** One notification per session per this long at most. */
const PER_SESSION_MS = 30_000;

export default function Notifier() {
  const navigate = useNavigate();
  const sessions = useQuery(hostedSessionsQuery).data?.sessions;
  const before = useRef<readonly HostedSession[] | null>(null);
  const sent = useRef(new Map<string, number>());

  useEffect(() => {
    if (!sessions) return;
    const notices = noticesBetween(before.current, sessions);
    before.current = sessions;
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    const now = Date.now();
    for (const notice of notices) {
      if (now - (sent.current.get(notice.id) ?? 0) < PER_SESSION_MS) continue;
      sent.current.set(notice.id, now);
      try {
        const shown = new Notification(notice.title, {
          body: notice.body,
          tag: `vitrine-${notice.id}`,
        });
        shown.onclick = () => {
          window.focus();
          void navigate({ to: '/terminals/{-$id}', params: { id: notice.id } });
          shown.close();
        };
      } catch {
        // Permission taken back since: nothing to show.
      }
    }
  }, [sessions, navigate]);

  return null;
}
