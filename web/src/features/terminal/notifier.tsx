// This browser's notifications, while they are on and allowed (notify-host.tsx). The server makes
// them (docs/notifications.md) and offers each to the open pages; the first that asks for it shows
// it, with the session's picture, and a click opens the session. The page in front asks first, and
// shows none about the very session it shows.
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { claimNotice, onNoticeOffer } from '@/api/notice-news';
import { browserNotice, claimAfter, isInFront } from '@/lib/system-notice';

const looking = () => document.visibilityState === 'visible' && document.hasFocus();

export default function Notifier() {
  const navigate = useNavigate();

  useEffect(
    () =>
      onNoticeOffer((id) => {
        setTimeout(async () => {
          const notice = await claimNotice(id);
          if (!notice || (looking() && isInFront(notice, window.location.pathname))) return;
          const { title, options } = browserNotice(notice);
          try {
            const shown = new Notification(title, options);
            shown.onclick = () => {
              window.focus();
              void navigate({ href: notice.to });
              shown.close();
            };
          } catch {
            // Permission taken back since: nothing to show.
          }
        }, claimAfter(looking()));
      }),
    [navigate],
  );

  return null;
}
