// The New session dialog's Start options part and the Bypass badge, without the DOM: what the
// part shows, what it sends and the badge's rule. The options' own words and checks are in
// src/shared/start-options.ts.

import { SESSION_MODELS } from '@shared/sdk-control';
import {
  BACKINGS,
  CLAUDE_DEFAULT,
  PERMISSION_MODES,
  RESTART_FIRST,
  SDK_NO_BYPASS,
  START_OPTIONS,
  type StartOption,
  startBadge,
  startSummary,
} from '@shared/start-options';
import type {
  HostedBacking,
  HostedSession,
  HostedStartOptions,
  StartOptionsResponse,
} from '@shared/types';
import { RUNS_IN, TERMINAL } from './glossary-terminal';

/**
 * What the part shows: the record chosen for this session, else the defaults (prefilled), and
 * its one line, which names the kind first when that is the Agent SDK (`row`, backingRow). The
 * permission mode and the model are not in it: each is a button of its own over the part. `note`
 * says why none would apply now (an older running daemon), else null.
 */
export function startPart(
  chosen: HostedStartOptions | null,
  info: StartOptionsResponse | null | undefined,
  row: BackingRow | null = null,
): { value: HostedStartOptions; summary: string; note: string | null; changed: boolean } {
  const value = chosen ?? info?.defaults ?? {};
  return {
    value,
    summary: [sdkChoice(row), startSummary(value, FACTS)].filter(Boolean).join(' · '),
    note: startNote(info),
    changed: chosen !== null && !sameStart(chosen, info?.defaults ?? {}),
  };
}

/** "Runs in: The Agent SDK" while the row stands at it; null at a terminal, or without the row. */
function sdkChoice(row: BackingRow | null): string | null {
  if (row?.value !== 'chat') return null;
  return `${RUNS_IN.label}: ${row.choices.find((c) => c.value === 'chat')?.label ?? ''}`;
}

/** The options with a button of their own under the first prompt. */
const FACTS: readonly StartOption['key'][] = ['permissionMode'];

/** What the model's button says: the model chosen, else that Claude Code's own applies. */
export const modelFact = (model: string): string =>
  model === CLAUDE_DEFAULT
    ? TERMINAL.defaultModel
    : (SESSION_MODELS.find((m) => m.value === model)?.label ?? model);

/**
 * What the permissions' button says: the mode chosen, else that Claude Code's own applies. Through
 * the Agent SDK that is always Ask first: left unnamed, Claude Code may take one that cannot ask
 * (src/core/agent/session-options.ts), so the settings' own default mode does not count there.
 */
export const modeFact = (value: HostedStartOptions, row: BackingRow | null = null): string => {
  const mode = value.permissionMode ?? (row?.value === 'chat' ? 'manual' : undefined);
  return PERMISSION_MODES.find((m) => m.value === mode)?.label ?? TERMINAL.defaultMode;
};

/** What a create sends of the model: one chosen, by its alias; nothing at Claude Code's default. */
export const modelRequest = (model: string): { model?: string } =>
  model === CLAUDE_DEFAULT ? {} : { model };

/**
 * Why one value of an option cannot be chosen for the kind the row stands at, in words, or null
 * when it can: only Bypass permissions, for the Agent SDK. Every other option is the same for both.
 */
export const optionRefusal = (
  option: StartOption,
  value: string,
  row: BackingRow | null,
): string | null =>
  row?.value === 'chat' && option.key === 'permissionMode' && value === 'bypassPermissions'
    ? SDK_NO_BYPASS
    : null;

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

/** The part's first row, Runs in: its choices, the one that applies and why the other cannot. */
export interface BackingRow {
  value: HostedBacking;
  choices: { value: HostedBacking; label: string; disabled: boolean }[];
  note: string | null;
  /** The setting sdkSessions is off: the page says so, with the way to it (RUNS_IN.isOff). */
  off: boolean;
}

/**
 * What the row shows, or null for no row: the settings are not read yet (`on`, the setting
 * sdkSessions, is null), or the server says nothing of the Agent SDK. While that is off or cannot
 * be used the row stands at a terminal, whatever was chosen and whatever the default says, with the
 * other choice in view but disabled; else at what is chosen, prefilled with the default.
 */
export function backingRow(
  chosen: HostedBacking | null,
  on: boolean | null,
  info: StartOptionsResponse | null | undefined,
): BackingRow | null {
  const sdk = info?.sdk;
  if (on === null || !sdk) return null;
  const applies = on && sdk.applies;
  return {
    value: applies ? (chosen ?? sdk.startBacking ?? 'terminal') : 'terminal',
    choices: BACKINGS.map(({ value, label }) => ({
      value,
      label,
      disabled: value === 'chat' && !applies,
    })),
    note: !on || sdk.applies ? null : (sdk.why ?? null),
    off: !on,
  };
}

/**
 * What a create sends of the row: the kind it shows, a terminal too (a create that names none is
 * started as the setting startBacking says). Nothing without a row, on a server that may not know
 * the word.
 */
export const backingRequest = (row: BackingRow | null): { backing?: HostedBacking } =>
  row ? { backing: row.value } : {};

/**
 * The server's words when it refused a create for its kind (an untrusted folder, Bypass
 * permissions), to show under the Runs in row; null for any other refusal, which the dialog says
 * at its end. Every one of those names the Agent SDK, and none of the others does.
 */
export const kindRefusal = (error: { status?: number; message: string } | null): string | null =>
  error?.status === 409 && error.message.includes('Agent SDK') ? error.message : null;

/**
 * The folder to ask about before a start (its answer's `sdk.folderWhy`): the one Claude starts in,
 * or for a worktree still to be made its repository's, whose trust covers it. Null while the row
 * stands at a terminal, which asks for the folder's trust itself.
 */
export const folderToAsk = (
  row: BackingRow | null,
  cwd: string | null,
  worktreeOf: string | null = null,
): string | null => (row?.value === 'chat' ? (worktreeOf ?? cwd) : null);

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
