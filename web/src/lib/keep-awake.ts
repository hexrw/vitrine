// Keep this Mac awake's words on the Settings page (docs/remote.md, "While the Mac sleeps"): the
// line under its two rows, and whether Remote access shows its quiet line. Plain functions, no DOM.
import { SETTINGS } from '@shared/settings-registry';
import type { KeepAwakeState } from '@shared/types';
import { KEEP_MAC_AWAKE as W } from './glossary-settings';

/** What it does now, in one line. */
export function keepAwakeLine(s: KeepAwakeState): string {
  switch (s.why) {
    case 'off':
      return W.off;
    case 'always':
      return W.holding(W.always);
    case 'working':
      return W.holding(W.working(s.working));
    case 'remote':
      return W.holding(W.remote);
    case 'idle':
      return W.notHolding(
        s.choice === 'sessions'
          ? W.idleSessions
          : s.choice === 'remote'
            ? W.idleRemote
            : W.idleBoth,
      );
    case 'battery':
      return W.notHolding(s.power === 'unknown' ? W.unknownPower : W.battery);
    case 'unsupported':
    case 'failed':
      return W.couldNot((s.problem ?? '').replace(/\.$/, '') || s.why);
  }
}

/**
 * Remote access's quiet line: shown while remote access is on and nothing keeps this Mac awake
 * (not while the state is not read yet).
 */
export const remoteMacSleeps = (remoteOn: boolean, s: KeepAwakeState | undefined): boolean =>
  remoteOn && s !== undefined && !s.holding;

/** Where Keep this Mac awake's rows are on the Settings page: Remote access's line links there. */
export const KEEP_MAC_AWAKE_ANCHOR = 'keep-mac-awake';

/** The setting's own name, from the registry: the link's words. */
export const KEEP_MAC_AWAKE_LABEL =
  SETTINGS.find((def) => def.key === 'keepMacAwake')?.label ?? 'Keep this Mac awake';
