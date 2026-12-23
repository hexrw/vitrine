// A session's views as menu entries (docs/web.md, "On a phone"): the header's one menu on a phone
// lists them above the session's actions, named as the switch names them (features/chat/
// pane-switch.tsx). Pure, for lib/menus.test.ts.
import type { SessionDefaultView } from '@shared/types';
import { CHAT } from './glossary-chat';
import type { MenuEntry } from './row-menu';

/** One of a session's views: the pane's Chat or Terminal, or its Overview. */
export type SessionView = SessionDefaultView | 'overview';

/**
 * The same views as menu entries, for the header's one menu on a phone (docs/web.md, "On a
 * phone"): Overview (when the session's Claude session is known), Chat and Terminal, the one in
 * view checked. `noTerminal`: why it has no Terminal, which then shows disabled
 * (lib/session-kind.ts).
 */
export function viewEntries(
  view: SessionView,
  overview: boolean,
  noTerminal: string | null = null,
): MenuEntry<SessionView>[] {
  const all: MenuEntry<SessionView>[] = [
    { id: 'overview', label: CHAT.overview, group: 'open', checked: view === 'overview' },
    { id: 'chat', label: CHAT.chat, group: 'open', checked: view === 'chat' },
    {
      id: 'terminal',
      label: CHAT.terminal,
      group: 'open',
      checked: view === 'terminal',
      ...(noTerminal ? { disabled: noTerminal } : {}),
    },
  ];
  return overview || view === 'overview' ? all : all.slice(1);
}
