// What the chat of a session through the Agent SDK offers once Claude Code was refused for want of a
// login (docs/chat.md, "Not logged in"). /login draws a screen of its own and such a session has none,
// so it runs in a session in a terminal beside it, and the turn is asked for again here. Plain data.
import type { ChatLiveSdk, HostedSession, HostedSessionCreate } from '@shared/types';
import { LOGIN } from './glossary-chat';
import { throughSdk } from './session-kind';

/** When the login was refused, while that is the last thing its turn came to; null otherwise. */
export function loginRefusedAt(
  session: Pick<HostedSession, 'backing' | 'archivedAt'> | null | undefined,
  sdk: Pick<ChatLiveSdk, 'login' | 'turn'> | null | undefined,
): number | null {
  if (!session || !throughSdk(session) || session.archivedAt || sdk?.turn) return null;
  return sdk?.login?.at ?? null;
}

/** The terminal opened for a login that still runs: shown again, in place of a second one. */
export const loginTerminal = <S extends Pick<HostedSession, 'title' | 'backing' | 'state'>>(
  sessions: readonly S[],
): S | null =>
  sessions.find((s) => s.title === LOGIN.title && s.state === 'running' && !throughSdk(s)) ?? null;

/**
 * The terminal for the login: Claude Code with /login as its first prompt, in the session's folder,
 * which is trusted already. Short-living whatever the settings start sessions as.
 */
export const loginStart = (session: Pick<HostedSession, 'cwd'>): HostedSessionCreate => ({
  cwd: session.cwd,
  title: LOGIN.title,
  prompt: '/login',
  backing: 'terminal',
  long: false,
});

/**
 * Whether trying again starts the session's Claude Code anew first: one that runs may hold on to
 * the login it was refused with. Not while something of it still works in the background, which
 * would end with it.
 */
export const startsAnew = (session: Pick<HostedSession, 'state' | 'sdk'>): boolean =>
  session.state === 'running' && !session.sdk?.background;
