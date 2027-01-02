// How Claude Code is started for a session Vitrine runs, beyond its folder, prompt and model: the
// start options, in one registry. The daemon writes them as arguments and checks them itself
// (src/daemon/launch.ts, daemon.ts), the server fills in the defaults and decides who may choose
// what (src/server/terminals.ts), `vitrine session new` takes them as flags, the Settings page
// draws their defaults (src/shared/settings-registry.ts) and the New session dialog its Start
// options part from here. One more option is one entry in START_OPTIONS, its field in
// HostedStartOptions and its setting in AppSettings (src/shared/types.ts).
//
// Nothing a caller writes reaches the command line except through an entry's own check: a choice
// is one of its values, a folder an absolute path without control characters. The daemon also
// checks that each folder exists when the session starts.
import type {
  AppSettings,
  HostedBacking,
  HostedStartOptions,
  StartEffort,
  StartPermissionMode,
} from './types.ts';

/** A choice's value that means no flag: Claude Code starts as its own settings say. */
export const CLAUDE_DEFAULT = 'default';

/** The most folders `addDirs` holds. */
export const MAX_ADD_DIRS = 8;

/** One value of a choice: its words in the dialog, the Settings page and the summary. */
export interface StartChoice<V extends string = string> {
  value: V;
  /** Short: the summary line and the badge. */
  label: string;
  /** One plain line: what Claude does with it. */
  description: string;
  /** Its description shows wherever it is offered, not only its label: a warning. */
  warn?: true;
}

interface StartOptionBase<K extends keyof HostedStartOptions> {
  key: K;
  /** Its name in the dialog and the summary line. */
  label: string;
  description: string;
  /** The setting that holds its default for every new session. */
  setting: keyof AppSettings;
  /** `vitrine session new`'s flag. */
  flag: string;
}

export interface ChoiceStartOption<V extends string = string>
  extends StartOptionBase<'permissionMode' | 'effort'> {
  kind: 'choice';
  /** What Claude Code's own default (CLAUDE_DEFAULT) reads as. */
  defaultLabel: string;
  /** The same, short, in the summary line. */
  defaultShort: string;
  defaultDescription: string;
  /** The values other than Claude Code's own default, in the order they are offered. */
  choices: readonly StartChoice<V>[];
  /** Its arguments to claude for a value of `choices`. */
  args(value: V): string[];
}

export interface FoldersStartOption extends StartOptionBase<'addDirs'> {
  kind: 'folders';
  max: number;
  /** Its arguments to claude for the folders. */
  args(folders: readonly string[]): string[];
}

export type StartOption = ChoiceStartOption | FoldersStartOption;

export const PERMISSION_MODES: readonly StartChoice<StartPermissionMode>[] = [
  {
    value: 'manual',
    label: 'Ask first',
    description:
      'Claude asks before it edits files, runs commands or reaches the network, unless your permission rules allow it.',
  },
  {
    value: 'plan',
    label: 'Plan only',
    description:
      'Claude reads, explores and writes a plan; its file edits wait until you accept the plan.',
  },
  {
    value: 'acceptEdits',
    label: 'Accept edits',
    description:
      'Claude creates and edits files in its folders without asking, and runs common file commands there (mkdir, mv, cp, rm); it asks before other commands.',
  },
  {
    value: 'auto',
    label: 'Auto',
    description:
      'Claude runs without asking; a classifier model checks each action first and blocks the ones it judges risky. Needs a model and plan that offer it.',
  },
  {
    value: 'dontAsk',
    label: 'Don’t ask',
    description:
      'Claude never asks: it runs what your permission rules allow and is refused the rest.',
  },
  {
    value: 'bypassPermissions',
    label: 'Bypass permissions',
    warn: true,
    description:
      'Bypass permissions: no asking and most safety checks off (deny rules still apply). Claude Code advises it only in isolated containers and VMs.',
  },
];

export const EFFORTS: readonly StartChoice<StartEffort>[] = [
  { value: 'low', label: 'Low', description: 'Quick answers, little thinking.' },
  { value: 'medium', label: 'Medium', description: 'Some thinking before it answers.' },
  { value: 'high', label: 'High', description: 'More thinking before it answers.' },
  { value: 'xhigh', label: 'Extra high', description: 'Much more thinking; slower and costlier.' },
  { value: 'max', label: 'Max', description: 'As much thinking as Claude Code allows.' },
];

export const PERMISSION_OPTION: ChoiceStartOption<StartPermissionMode> = {
  key: 'permissionMode',
  kind: 'choice',
  label: 'Permissions',
  description: 'What Claude may do without asking you first (claude --permission-mode).',
  setting: 'startPermissionMode',
  flag: 'permission-mode',
  defaultLabel: 'Claude Code’s own default',
  defaultShort: 'Claude Code’s default',
  defaultDescription: 'No flag: Claude Code starts with the mode its own settings say.',
  choices: PERMISSION_MODES,
  // Always this spelling, never --dangerously-skip-permissions.
  args: (value) => ['--permission-mode', value],
};

export const EFFORT_OPTION: ChoiceStartOption<StartEffort> = {
  key: 'effort',
  kind: 'choice',
  label: 'Effort',
  description: 'How much Claude thinks before it answers (claude --effort).',
  setting: 'startEffort',
  flag: 'effort',
  defaultLabel: 'Claude Code’s own default',
  defaultShort: 'default',
  defaultDescription: 'No flag: Claude Code’s own effort for the model.',
  choices: EFFORTS,
  args: (value) => ['--effort', value],
};

export const ADD_DIRS_OPTION: FoldersStartOption = {
  key: 'addDirs',
  kind: 'folders',
  label: 'Other folders',
  description: `Folders besides its own that Claude may also read and edit (claude --add-dir): absolute paths, each must exist when the session starts, at most ${MAX_ADD_DIRS}.`,
  setting: 'startAddDirs',
  flag: 'add-dir',
  max: MAX_ADD_DIRS,
  // One `--add-dir=<folder>` each: claude's --add-dir takes several values, and in the spaced
  // form would take the first prompt after it as one more folder.
  args: (folders) => folders.map((folder) => `--add-dir=${folder}`),
};

/** Every start option, in the order its arguments are written (after --resume and --model). */
export const START_OPTIONS: readonly StartOption[] = [
  PERMISSION_OPTION,
  EFFORT_OPTION,
  ADD_DIRS_OPTION,
];

/** The settings that hold the defaults: the owner's alone (Mac-only, never the helper's). */
export const START_OPTION_SETTINGS: readonly (keyof AppSettings)[] = START_OPTIONS.map(
  (o) => o.setting,
);

/** Refused when an agent or a session asks for options itself. */
export const OWNER_ONLY =
  'Start options are the owner’s to choose: ask them, or let the session start with the defaults';

/** Why the running session daemon cannot apply start options, and what applies them. */
export const RESTART_FIRST =
  'These apply once the session daemon has been restarted: vitrine daemon restart --when-idle waits until nothing works, vitrine session daemon --stop on this Mac ends what works now (the service starts it again; running sessions go to sleep and resume when opened)';

/** What a session can run in (HostedBacking), in the words of the dialog and the setting. */
export const BACKINGS: readonly { value: HostedBacking; label: string }[] = [
  { value: 'terminal', label: 'A terminal' },
  { value: 'chat', label: 'The Agent SDK' },
];

/** What the setting sdkSessions offers, what a person gains by it and what they give up. */
export const SDK_ABOUT = [
  'A second kind of session: Claude Code runs without a terminal and you work with it in the chat. New session then has the choice, under Start options.',
  'You gain cards in place of a terminal’s dialogs, so the chat shows all that Claude asks, and Send now, which has Claude read a message while it works.',
  'You give up the terminal view, the slash commands that open a screen of their own there, and Bypass permissions.',
] as const;

/** Why no session runs through the Agent SDK while the setting is off. */
export const SDK_OFF =
  'Sessions through the Agent SDK are off: the setting sdkSessions (Settings, Sessions) turns them on.';

/** Why a session does not start or go on through the Agent SDK in this mode. */
export const SDK_NO_BYPASS =
  'Bypass permissions is not available for a session through the Agent SDK: choose another permission mode, or start it in a terminal.';

/**
 * Why a session through the Agent SDK cannot be the first in a folder: the SDK never asks whether
 * to trust it and runs the folder's own hooks and MCP servers at once (src/core/folder-trust.ts).
 */
export const SDK_NOT_TRUSTED =
  'Claude Code has not been asked to trust this folder yet. Start the first session here in a terminal; after that, sessions here can run through the Agent SDK.';

/** A folder as an option takes it: absolute, without control characters, at most 1024 long. */
export const FOLDER_PATTERN = '^/[^\\u0000-\\u001f\\u007f]{0,1023}$';
const FOLDER = new RegExp(FOLDER_PATTERN);

/** Thrown by checkStartOptions: plain words for the person who asked. */
export class StartOptionsError extends Error {}

const choiceOf = (option: ChoiceStartOption, value: string): StartChoice | undefined =>
  option.choices.find((c) => c.value === value);

/**
 * The options as given (a request's or a create's), checked: each choice one of its values (or
 * Claude Code's own default), each folder absolute, at most MAX_ADD_DIRS, and with `isDir` each
 * one an existing folder. Returns only the options other than the default; throws
 * StartOptionsError on anything else, a key it does not know included.
 */
export function checkStartOptions(
  input: unknown,
  isDir: ((path: string) => boolean) | null = null,
): HostedStartOptions {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new StartOptionsError('start options must be an object');
  }
  const given = input as Record<string, unknown>;
  for (const key of Object.keys(given)) {
    if (!START_OPTIONS.some((o) => o.key === key)) {
      throw new StartOptionsError(`not a start option: ${key}`);
    }
  }
  const out: Record<string, unknown> = {};
  for (const option of START_OPTIONS) {
    const value = given[option.key];
    if (value === undefined || value === null) continue;
    if (option.kind === 'choice') {
      if (typeof value !== 'string') {
        throw new StartOptionsError(`${option.label}: expected one of its names`);
      }
      if (value === CLAUDE_DEFAULT) continue;
      if (!choiceOf(option, value)) {
        throw new StartOptionsError(
          `${option.label}: not one of ${[CLAUDE_DEFAULT, ...option.choices.map((c) => c.value)].join(', ')}: ${value}`,
        );
      }
      out[option.key] = value;
      continue;
    }
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
      throw new StartOptionsError(`${option.label}: expected a list of folders`);
    }
    const folders = [...new Set((value as string[]).map((v) => v.trim()).filter(Boolean))];
    if (folders.length > option.max) {
      throw new StartOptionsError(`${option.label}: at most ${option.max} folders`);
    }
    for (const folder of folders) {
      if (!FOLDER.test(folder)) {
        throw new StartOptionsError(`${option.label}: not an absolute folder path: ${folder}`);
      }
      if (isDir && !isDir(folder)) {
        throw new StartOptionsError(`${option.label}: no such folder: ${folder}`);
      }
    }
    if (folders.length > 0) out[option.key] = folders;
  }
  return out as HostedStartOptions;
}

/** Checked options, or {} when they do not pass (a stored record from another build). */
export function lenientStartOptions(input: unknown): HostedStartOptions {
  try {
    return checkStartOptions(input);
  } catch {
    return {};
  }
}

/** The record a hosted session stores: null when every option is Claude Code's own default. */
export function startOptionsRecord(options: HostedStartOptions): string | null {
  return isDefaultStart(options) ? null : JSON.stringify(checkStartOptions(options));
}

/** A stored record read back (null, bad JSON or a record that no longer passes: none). */
export function readStartOptions(record: string | null | undefined): HostedStartOptions {
  if (!record) return {};
  try {
    return lenientStartOptions(JSON.parse(record));
  } catch {
    return {};
  }
}

/** Whether every option is Claude Code's own default: claude starts exactly as without options. */
export function isDefaultStart(options: HostedStartOptions | null | undefined): boolean {
  if (!options) return true;
  return START_OPTIONS.every((o) => {
    const value = options[o.key];
    if (value === undefined || value === null) return true;
    return Array.isArray(value) && value.length === 0;
  });
}

/** claude's arguments for checked options, in START_OPTIONS' order. */
export function startArgs(options: HostedStartOptions | null | undefined): string[] {
  if (!options) return [];
  const args: string[] = [];
  for (const option of START_OPTIONS) {
    const value = options[option.key];
    if (value === undefined || value === null) continue;
    if (option.kind === 'choice') {
      if (typeof value === 'string') args.push(...option.args(value));
    } else if (Array.isArray(value)) {
      args.push(...option.args(value));
    }
  }
  return args;
}

/** The defaults for every new session, from the settings (a value that does not pass: none). */
export function startDefaults(settings: Partial<AppSettings>): HostedStartOptions {
  const raw: Record<string, unknown> = {};
  for (const option of START_OPTIONS) raw[option.key] = settings[option.setting];
  const out: Record<string, unknown> = {};
  // Each on its own, so one bad value leaves the others.
  for (const option of START_OPTIONS) {
    const one = lenientStartOptions({ [option.key]: raw[option.key] });
    if (one[option.key] !== undefined) out[option.key] = one[option.key];
  }
  return out as HostedStartOptions;
}

/**
 * One line of what applies: "Permissions: Claude Code’s default · Effort: default". `without`: the
 * options said elsewhere beside it.
 */
export function startSummary(
  options: HostedStartOptions | null | undefined,
  without: readonly StartOption['key'][] = [],
): string {
  const parts: string[] = [];
  for (const option of START_OPTIONS) {
    if (without.includes(option.key)) continue;
    const value = options?.[option.key];
    if (option.kind === 'choice') {
      const choice = typeof value === 'string' ? choiceOf(option, value) : undefined;
      parts.push(`${option.label}: ${choice?.label ?? option.defaultShort}`);
    } else if (Array.isArray(value) && value.length > 0) {
      parts.push(`${option.label}: ${value.length}`);
    }
  }
  return parts.join(' · ');
}

/** Modes that let Claude act without asking: a session started with one carries a badge. */
const BADGE_MODES: readonly StartPermissionMode[] = ['bypassPermissions', 'dontAsk'];

/** The badge of a session started with bypassPermissions or dontAsk (the mode's label); else null. */
export function startBadge(options: HostedStartOptions | null | undefined): string | null {
  const mode = options?.permissionMode;
  if (!mode || !BADGE_MODES.includes(mode)) return null;
  return PERMISSION_MODES.find((m) => m.value === mode)?.label ?? null;
}

/** Modes that ask the owner more than Claude Code's own default: a paired device may pick them. */
const STRICT_MODES: readonly StartPermissionMode[] = ['plan', 'manual'];

/** Whether a mode asks the owner at least as much as Claude Code's own default does. */
export const asksMore = (mode: StartPermissionMode): boolean => STRICT_MODES.includes(mode);

/**
 * Why a caller who is not the owner at the Mac (a paired phone, the board token from outside)
 * may not start a session with `requested`, or null when it may: a permission mode only when it
 * is the default's or one that asks more (plan, manual); other folders only among the default's.
 * The effort is anyone's.
 */
export function remoteStartRefusal(
  requested: HostedStartOptions,
  defaults: HostedStartOptions,
): string | null {
  const mode = requested.permissionMode ?? null;
  if (mode !== (defaults.permissionMode ?? null) && !(mode && asksMore(mode))) {
    const label = mode
      ? (PERMISSION_MODES.find((m) => m.value === mode)?.label ?? mode)
      : PERMISSION_OPTION.defaultLabel;
    return `${label} is chosen only at the Mac: from here a session starts with the default mode, Plan only or Ask first`;
  }
  const allowed = new Set(defaults.addDirs ?? []);
  const extra = (requested.addDirs ?? []).find((folder) => !allowed.has(folder));
  if (extra) return `other folders are chosen only at the Mac: ${extra} is not among the defaults`;
  return null;
}
