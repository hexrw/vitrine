// What a new session runs in, a terminal or the Agent SDK, decided in one place for the create
// route, the command, the master's start_session, routines and a wake-up "fresh": what was asked
// for, else the setting startBacking (docs/sessions.md, "Sessions through the Agent SDK").
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { SDK_NO_BYPASS } from '../core/agent/session-options.ts';
import { folderTrusted } from '../core/folder-trust.ts';
import { FEATURES } from '../daemon/daemon.ts';
import {
  backingRefusal,
  type Hello,
  SDK_FEATURE,
  SDK_NOT_YET,
  SDK_SWITCH_FEATURE,
} from '../daemon/protocol.ts';
import { RESTART_FIRST, SDK_NOT_TRUSTED, SDK_OFF } from '../shared/start-options.ts';
import type { AppSettings, HostedBacking, HostedStartOptions } from '../shared/types.ts';

type Said = Pick<Hello, 'features'> | null;

/**
 * Why no session can run through the Agent SDK now, in words, or null when one can: the setting
 * is off, this build does not run the kind (whatever a newer daemon says), or the running daemon
 * needs a restart first. `own` is what this build's daemon announces.
 */
export function sdkRefusal(
  settings: Partial<AppSettings>,
  said: Said,
  own: readonly string[] = FEATURES,
): string | null {
  if (settings.sdkSessions !== true) return SDK_OFF;
  if (!own.includes(SDK_FEATURE)) return SDK_NOT_YET;
  return backingRefusal('chat', said, own);
}

export interface StartKindInput {
  /** What was asked for; absent: the setting startBacking. */
  asked?: HostedBacking | null;
  cwd: string;
  /** The start options it will have, the defaults included. */
  options: HostedStartOptions;
  settings: Partial<AppSettings>;
  /** The running daemon, asked only when it matters. */
  hello: () => Promise<Said>;
  own?: readonly string[];
  /** Whether Claude Code trusts the folder; tests hand their own. */
  trusted?: (cwd: string) => boolean;
}

/**
 * Why no session through the Agent SDK can start in the folder, or null: for a start, and for New
 * session to say before one. A folder that is not there is the daemon's to refuse, in its own words.
 */
export function folderRefusal(cwd: string, trusted = folderTrusted): string | null {
  return isAbsolute(cwd) && existsSync(cwd) && !trusted(cwd) ? SDK_NOT_TRUSTED : null;
}

/**
 * The kind to start, or why the Agent SDK, asked for by name, cannot be it. The setting alone
 * refuses nothing: where the SDK cannot run it, the session starts in a terminal, which asks for
 * the folder's trust and takes every permission mode.
 */
export async function startKind(
  input: StartKindInput,
): Promise<{ backing: HostedBacking; refused: string | null }> {
  const { asked, cwd, settings, own, trusted = folderTrusted } = input;
  const terminal = { backing: 'terminal', refused: null } as const;
  if ((asked ?? settings.startBacking ?? 'terminal') !== 'chat') return terminal;
  // The daemon is asked nothing while the setting is off.
  const said = settings.sdkSessions === true ? await input.hello() : null;
  let why = sdkRefusal(settings, said, own);
  if (!why && input.options.permissionMode === 'bypassPermissions') why = SDK_NO_BYPASS;
  if (!why) why = folderRefusal(cwd, trusted);
  if (!why) return { backing: 'chat', refused: null };
  return asked === 'chat' ? { backing: 'terminal', refused: why } : terminal;
}

/**
 * Why a hosted session cannot be moved to the other kind, as far as it is not the daemon's to say
 * (src/daemon/switch.ts), or null: for the route and the command. A daemon that does not answer is
 * the call's own failure.
 */
export async function switchRefusal(
  input: Pick<StartKindInput, 'cwd' | 'settings' | 'hello' | 'trusted'> & { to: HostedBacking },
): Promise<string | null> {
  const { to, cwd, settings, trusted = folderTrusted } = input;
  // Back to a terminal is the way out once the setting is off: it never refuses that.
  if (to === 'chat' && settings.sdkSessions !== true) return SDK_OFF;
  const said = await input.hello();
  if (said && !said.features?.includes(SDK_SWITCH_FEATURE)) return RESTART_FIRST;
  if (to === 'chat' && existsSync(cwd) && !trusted(cwd)) return SDK_NOT_TRUSTED;
  return null;
}
