// The notifications of the iPhone app around this page (docs/ios.md, docs/notifications.md): the page
// hears of each over its live updates and has the app show it, goes where a tap leads, and keeps how
// the phone stands to them for Settings. Mounted in the app alone (notify-host.tsx).
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { onPhoneNotice, readPhoneNotice } from '@/api/notice-news';
import { fromShell, SHELL_EVENT, ShellNotices, tellShell } from '@/lib/phone-shell';
import { setShellPermission, useWayHere } from './notify-store';

/** Calls `back` each time the page is in sight again; the returned function ends it. */
function whenShown(back: () => void): () => void {
  const look = () => {
    if (document.visibilityState === 'visible') back();
  };
  document.addEventListener('visibilitychange', look);
  return () => document.removeEventListener('visibilitychange', look);
}

export default function PhoneNotifier() {
  const navigate = useNavigate();
  const shows = useWayHere() === 'shell';

  useEffect(() => {
    const hear = (event: Event) => {
      const said = fromShell((event as CustomEvent<unknown>).detail);
      if (said?.kind === 'permission') setShellPermission(said.state);
      else if (said?.kind === 'opened') void navigate({ href: said.where });
    };
    window.addEventListener(SHELL_EVENT, hear);
    // The first word also tells the app that the page listens: it kept a tap that started it. Asked
    // again on the way back, as the phone's Settings may have changed it.
    const ask = () => tellShell(window, { kind: 'permission', ask: false });
    ask();
    const stop = whenShown(ask);
    return () => {
      stop();
      window.removeEventListener(SHELL_EVENT, hear);
    };
  }, [navigate]);

  useEffect(() => {
    if (!shows) return;
    const notices = new ShellNotices({
      read: readPhoneNotice,
      tell: (message) => tellShell(window, message),
      path: () => window.location.pathname,
    });
    const stops = [
      onPhoneNotice((one) => void notices.hear(one)),
      whenShown(() => void notices.look()),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [shows]);

  return null;
}
