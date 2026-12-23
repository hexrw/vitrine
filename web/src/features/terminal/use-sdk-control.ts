// The mode and the model of a session through the Agent SDK, changed: the one function behind the
// header's menus, the session's menus and the palette, and what was chosen here until the session
// says it itself (lib/sdk-controls.ts). Refused, the server's words show.
import type { HostedSession } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { useSessionCalls } from '@/api/calls';
import { HOSTED_KEY } from '@/api/hosted';
import { setSdkControl } from '@/api/sdk';
import { SDK_CONTROLS } from '@/lib/glossary-terminal';
import { type ChosenControls, type SdkControl, saidNow, stillChosen } from '@/lib/sdk-controls';
import { throughSdk } from '@/lib/session-kind';

const NONE: ChosenControls = {};
const chosen = new Map<string, ChosenControls>();
const listeners = new Set<() => void>();

function keep(id: string, next: ChosenControls) {
  if (Object.keys(next).length === 0) chosen.delete(id);
  else chosen.set(id, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What was chosen here for the session and it has not said yet. */
export const useChosenControls = (session: string | null | undefined): ChosenControls =>
  useSyncExternalStore(subscribe, () => (session ? (chosen.get(session) ?? NONE) : NONE));

/**
 * The model of its newest reply, for a running session through the Agent SDK that has not said one
 * itself: from what Claude Code keeps for it, which its chat reads too (the same query).
 */
export function useLastModel(s: HostedSession | null | undefined): string | null {
  const asks = s?.state === 'running' && throughSdk(s) && saidNow(s, 'model') === null;
  return useSessionCalls(asks ? s.claudeSessionId : null).data?.state?.modes.model ?? null;
}

/** The session's record came again: a choice it answered is forgotten, whatever it answered. */
export function controlsHeard(s: HostedSession): void {
  const waits = chosen.get(s.id);
  if (!waits) return;
  const still = stillChosen(s, waits);
  if (still !== waits) keep(s.id, still);
}

export function useSdkControl() {
  const client = useQueryClient();
  return (s: HostedSession, what: SdkControl, value: string): void => {
    setSdkControl(s.id, what === 'mode' ? 'setPermissionMode' : 'setModel', value).then(
      () => {
        keep(s.id, { ...chosen.get(s.id), [what]: { value, was: saidNow(s, what) } });
        void client.invalidateQueries({ queryKey: HOSTED_KEY });
        if (what === 'model') toast.success(SDK_CONTROLS.modelNext);
      },
      (error: Error) => toast.error(`${SDK_CONTROLS.failed}: ${error.message}`),
    );
  };
}
