// A session's row menu asked for from elsewhere: the list (session-list.tsx), which stands in the
// app's column on every page, offers its own, on a phone without the list (session-menu-alone.tsx),
// and the Map opens it for the session under the pointer. So a session has one menu, with the same
// entries and the same functions behind them.
import type { HostedSession } from '@shared/types';
import type { MenuPlace } from '@/components/menu-triggers';

/** The choice of several where it was asked from, in place of the list's own. */
export interface ChoiceThere {
  /** The hosted sessions chosen there. */
  chosen: readonly string[];
  /** All that can be. */
  sessions: readonly HostedSession[];
  /** This one in or out of it. */
  choose: (session: HostedSession) => void;
  clear: () => void;
  /** A phone's menu closed with no entry chosen. */
  left?: () => void;
}

type Ask = (
  session: HostedSession,
  from: HTMLElement | null,
  place: MenuPlace,
  there: ChoiceThere,
) => void;

let offered: Ask | null = null;

export function offerRowMenu(ask: Ask): () => void {
  offered = ask;
  return () => {
    if (offered === ask) offered = null;
  };
}

/** Opens it; false while the code of the list still loads. */
export function askRowMenu(...args: Parameters<Ask>): boolean {
  offered?.(...args);
  return offered !== null;
}
