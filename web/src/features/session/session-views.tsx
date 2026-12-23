// The session's three views on its own page (docs/web.md, "A session's three views"): this page is
// the Overview; Chat and Terminal are the Sessions page's pane, offered while Vitrine hosts the
// session. A session Vitrine does not host has only the Overview, so the switch is left out.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { hostedSessionsQuery } from '@/api/hosted';
import { settingsQuery } from '@/api/queries';
import { PaneSwitch, type PaneView, usePaneView } from '@/features/chat/pane-switch';
import { hostedFor } from '@/lib/hosted';
import { kindOffer, paneOf } from '@/lib/session-kind';

/** The hosted session that runs this Claude session, when Vitrine hosts it; null otherwise. */
export function useHostedRecord(sessionId: string): HostedSession | null {
  const list = useQuery({ ...hostedSessionsQuery, retry: false }).data;
  return list ? (hostedFor(list.sessions, sessionId) ?? null) : null;
}

/** Opens Chat or Terminal of the session on the Sessions page; the pane remembers the choice. */
export function useOpenPane(hosted: HostedSession | null) {
  const navigate = useNavigate();
  const settings = useQuery(settingsQuery).data?.settings;
  const [chosen] = usePaneView(settings?.sessionDefaultView);
  const stored = paneOf(hosted, chosen);
  const open = (view: PaneView) => {
    if (!hosted) return false;
    void navigate({ to: '/sessions/{-$id}', params: { id: hosted.id }, search: { pane: view } });
  };
  return { stored, open };
}

export function SessionViews({
  hosted,
  wordsClass,
}: {
  hosted: HostedSession | null;
  /** When its words give way to its icons (lib/header.ts). */
  wordsClass?: string;
}) {
  const { stored, open } = useOpenPane(hosted);
  if (!hosted) return null;
  // No pane container around it here, so its words always show.
  return (
    <PaneSwitch
      view="overview"
      onView={open}
      keyView={stored}
      terminal={kindOffer(hosted).terminal}
      wordsClass={wordsClass}
    />
  );
}
