// Moving a session between a terminal and the Agent SDK, the same Claude session going on
// (docs/web.md, "A session's page by kind"): the one entry each kind has for it in its menus, the
// palette and the quiet panel, and the words of a refusal. The server decides whether it can go
// now (a turn runs, something waits, unsent text in the terminal's box). Plain data.
import type { HostedBacking, HostedSession } from '@shared/types';
import { ROW_MENU } from './glossary-menus';
import { RUNS_IN, TERMINAL } from './glossary-terminal';
import type { MenuEntry } from './row-menu';
import { throughSdk } from './session-kind';

export type SwitchAction = 'withoutTerminal' | 'inTerminal';

/** Where each entry takes the session. */
export const SWITCH_TO: Record<SwitchAction, HostedBacking> = {
  withoutTerminal: 'chat',
  inTerminal: 'terminal',
};

/**
 * The entry for the session's kind, disabled with why while it cannot be asked for. `sdkOn`: the
 * setting sdkSessions; without it no session starts to run through the Agent SDK, but one that
 * does can always go back to a terminal.
 */
export function switchEntry(
  s: Pick<HostedSession, 'backing' | 'liveElsewhere'>,
  ctx: { daemon: boolean; sdkOn?: boolean },
): MenuEntry<SwitchAction> {
  const cannot = !ctx.daemon
    ? ROW_MENU.noDaemon
    : s.liveElsewhere === true
      ? TERMINAL.elsewhereRow
      : null;
  return throughSdk(s)
    ? { id: 'inTerminal', label: RUNS_IN.inTerminal, group: 'state', disabled: cannot }
    : {
        id: 'withoutTerminal',
        label: RUNS_IN.withoutTerminal,
        group: 'state',
        disabled: cannot ?? (ctx.sdkOn === true ? null : RUNS_IN.off),
      };
}

/**
 * Why the session stayed as it was, in the server's words; a server without the route (404) cannot
 * move any.
 */
export const switchRefusal = (error: { status?: number; message: string }): string =>
  error.status === 404 ? RUNS_IN.cannotSwitch : error.message;
