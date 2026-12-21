// The New session dialog's Start options part and the Bypass badge, without the DOM: what the
// part shows, what it sends and the badge's rule. The options' own words and checks are in
// src/shared/start-options.ts.
import {
  CLAUDE_DEFAULT,
  RESTART_FIRST,
  START_OPTIONS,
  type StartOption,
  startBadge,
  startSummary,
} from '@shared/start-options';
import type { HostedSession, HostedStartOptions, StartOptionsResponse } from '@shared/types';

/**
 * What the part shows: the record chosen for this session, else the defaults (prefilled), and
 * its one line; `note` says why none would apply now (an older running daemon), else null.
 */
export function startPart(
  chosen: HostedStartOptions | null,
  info: StartOptionsResponse | null | undefined,
): { value: HostedStartOptions; summary: string; note: string | null; changed: boolean } {
  const value = chosen ?? info?.defaults ?? {};
  return {
    value,
    summary: startSummary(value),
    note: startNote(info),
    changed: chosen !== null && !sameStart(chosen, info?.defaults ?? {}),
  };
}

/** Why start options do not apply now (the daemon has not been restarted since), else null. */
export const startNote = (info: StartOptionsResponse | null | undefined): string | null =>
  info?.applies === false ? RESTART_FIRST : null;

/**
 * The record a create sends: the part's (the defaults when untouched); nothing while the server
 * has not said what the defaults are (an older one), so it applies its own.
 */
export function startRequest(
  chosen: HostedStartOptions | null,
  info: StartOptionsResponse | null | undefined,
): HostedStartOptions | undefined {
  if (!info) return undefined;
  return chosen ?? info.defaults;
}

/** The record with one option set; Claude Code's own default (or no folder) leaves it out. */
export function withStartOption(
  record: HostedStartOptions,
  option: StartOption,
  value: string | readonly string[],
): HostedStartOptions {
  const next: Record<string, unknown> = { ...record };
  const none = typeof value === 'string' ? value === CLAUDE_DEFAULT || value === '' : !value.length;
  if (none) delete next[option.key];
  else next[option.key] = typeof value === 'string' ? value : [...value];
  return next as HostedStartOptions;
}

/** A choice's value in a record: Claude Code's own default when it has none. */
export function choiceValue(record: HostedStartOptions, option: StartOption): string {
  const value = record[option.key];
  return typeof value === 'string' ? value : CLAUDE_DEFAULT;
}

/** Whether two records start claude the same way. */
export function sameStart(a: HostedStartOptions, b: HostedStartOptions): boolean {
  return START_OPTIONS.every((o) => {
    const x = a[o.key] ?? null;
    const y = b[o.key] ?? null;
    if (Array.isArray(x) || Array.isArray(y)) {
      const xs = Array.isArray(x) ? x : [];
      const ys = Array.isArray(y) ? y : [];
      return xs.length === ys.length && xs.every((v, i) => v === ys[i]);
    }
    return x === y;
  });
}

/** The badge on a session's row and page: started with bypassPermissions or dontAsk. */
export const sessionStartBadge = (session: Pick<HostedSession, 'startOptions'>): string | null =>
  startBadge(session.startOptions);
