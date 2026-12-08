// Turning a Claude Code skill off and on: a setting, not a file change (code.claude.com/docs:
// skills, "Override skill visibility from settings"; settings-reference: skillOverrides,
// enabledPlugins; plugins/loading). As read in December 2026 and checked with the real Claude Code
// 2.1.339 (`claude -p` lists no skill set to "off", in a checkout and in its worktree):
//
//   skillOverrides  { "<skill name>": "on" | "name-only" | "user-invocable-only" | "off" }, in any
//                   settings file; absent means "on". Keys are the names skills are started by
//                   (an older command in a subfolder: `folder:name`). Plugin skills ignore it.
//   enabledPlugins  { "<plugin>@<marketplace>": true | false }, in any settings file: a plugin is
//                   on or off as a whole, never one of its skills. A marketplace plugin with no
//                   entry at any scope stays off.
//
// Precedence, highest first: managed settings, then (in a project) its .claude/settings.local.json
// and .claude/settings.json, then the user's <claude dir>/settings.json; files merge key by key.
// A checkout's settings.local.json sits at its repository's root, the main checkout's for a
// worktree. Claude Code watches its settings files and applies most edits to running sessions;
// a plugin turned on or off needs /reload-plugins or a new session.
//
// Vitrine writes a personal skill's switch and a user-scope plugin's to the user settings file, a
// project skill's (and a project-scope plugin's) to that project's settings.local.json, so the
// repository's shared files never change. Managed settings decide what they name: never written.
// A write changes only its one key, keeps every other key and the file's formatting, goes through
// a temp file and a rename, and keeps a copy of the file as it was in Vitrine's data folder; a
// file that is not valid JSON is left as it is.
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { applyEdits, type JSONPath, modify } from 'jsonc-parser';
import { formatOf, insertAt, removeAt } from '../hooks/settings.ts';
import type { SkillOverride, SkillSwitch } from '../shared/types.ts';
import { homeDir } from './paths.ts';
import type { Found, SkillPlaces, SkillProject } from './skills.ts';

export const OVERRIDES: readonly SkillOverride[] = [
  'on',
  'name-only',
  'user-invocable-only',
  'off',
];
/** Overrides that keep the skill's description out of Claude's listing. */
const UNLISTED: ReadonlySet<SkillOverride> = new Set(['name-only', 'user-invocable-only', 'off']);
/** Copies of settings files kept before a write. */
const BACKUPS_KEPT = 50;

export class SkillSettingsError extends Error {}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;

/** A settings file's JSON; null when it is missing or not valid JSON. */
function readSettings(path: string): Obj | null {
  try {
    return obj(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}

function overridesIn(path: string | null): Record<string, SkillOverride> {
  const map = obj(path ? readSettings(path)?.skillOverrides : null) ?? {};
  const out: Record<string, SkillOverride> = {};
  for (const [key, v] of Object.entries(map)) {
    const value = OVERRIDES.find((o) => o === v);
    if (value) out[key] = value;
  }
  return out;
}

function pluginsIn(path: string | null): Record<string, boolean> {
  const map = obj(path ? readSettings(path)?.enabledPlugins : null) ?? {};
  const out: Record<string, boolean> = {};
  for (const [id, v] of Object.entries(map)) if (typeof v === 'boolean') out[id] = v;
  return out;
}

// ------------------------------------------------------------------ files

/** The managed settings file on this system (docs: managed-settings); null where there is none. */
export function managedSettingsFile(): string | null {
  if (process.platform === 'darwin')
    return '/Library/Application Support/ClaudeCode/managed-settings.json';
  if (process.platform === 'linux') return '/etc/claude-code/managed-settings.json';
  return null;
}

export const userSettingsFile = (places: SkillPlaces) => join(places.claude, 'settings.json');

/**
 * The main checkout of a worktree (its `.git` file names `<main>/.git/worktrees/<name>`), else
 * the folder itself: Claude Code keeps a worktree's settings.local.json at the main checkout's root.
 */
export function mainCheckout(dir: string): string {
  try {
    const git = join(dir, '.git');
    if (!statSync(git).isFile()) return dir;
    const line = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, 'utf8'))?.[1]?.trim();
    if (!line) return dir;
    const gitdir = isAbsolute(line) ? line : resolve(dir, line);
    const m = /^(.*)[/\\]\.git[/\\]worktrees[/\\][^/\\]+[/\\]?$/.exec(gitdir);
    return m?.[1] && existsSync(m[1]) ? m[1] : dir;
  } catch {
    return dir;
  }
}

/** A project's .claude folder where its settings live: its main checkout's. */
export function projectClaudeDir(project: SkillProject): string | null {
  const first = project.roots[0];
  return first ? join(mainCheckout(first), '.claude') : null;
}

const localFile = (project: SkillProject) => {
  const dir = projectClaudeDir(project);
  return dir ? join(dir, 'settings.local.json') : null;
};

/**
 * Whether git keeps a project's settings.local.json out of commits, as far as the ignore files
 * say (the repository's .gitignore and info/exclude, the global excludes file). Read only: no
 * git command runs. False means the file would show in the repository as a new file.
 */
export function localSettingsIgnored(checkout: string): boolean {
  const mentions = (path: string) => {
    try {
      return /(^|[\s/*])settings\.local\.json\s*$/m.test(readFileSync(path, 'utf8'));
    } catch {
      return false;
    }
  };
  const home = process.env.HOME ?? homedir();
  const files = [
    join(checkout, '.gitignore'),
    join(checkout, '.claude', '.gitignore'),
    join(checkout, '.git', 'info', 'exclude'),
    join(process.env.XDG_CONFIG_HOME ?? join(home, '.config'), 'git', 'ignore'),
  ];
  try {
    const config = readFileSync(join(home, '.gitconfig'), 'utf8');
    const excludes = /^\s*excludesfile\s*=\s*(.+)$/im.exec(config)?.[1]?.trim();
    if (excludes) files.push(excludes.replace(/^~(?=\/)/, home));
  } catch {}
  return files.some(mentions);
}

// ---------------------------------------------------------------- reading

/** Every settings file that can turn a skill off, read once. */
export interface SkillSettings {
  managed: Record<string, SkillOverride>;
  managedPlugins: Record<string, boolean>;
  user: Record<string, SkillOverride>;
  userPlugins: Record<string, boolean>;
  /** Per project id: its shared .claude/settings.json and its settings.local.json. */
  projects: Map<
    string,
    { shared: Record<string, SkillOverride>; local: Record<string, SkillOverride> }
  >;
}

export function readSkillSettings(places: SkillPlaces): SkillSettings {
  const managed = places.managedSettings ?? null;
  const projects: SkillSettings['projects'] = new Map();
  for (const project of places.projects) {
    const dir = projectClaudeDir(project);
    if (!dir) continue;
    projects.set(project.id, {
      shared: overridesIn(join(dir, 'settings.json')),
      local: overridesIn(join(dir, 'settings.local.json')),
    });
  }
  return {
    managed: overridesIn(managed),
    managedPlugins: pluginsIn(managed),
    user: overridesIn(userSettingsFile(places)),
    userPlugins: pluginsIn(userSettingsFile(places)),
    projects,
  };
}

/** Sources whose skills skillOverrides applies to and Vitrine switches. */
const SWITCHED = new Set(['personal', 'project']);

/** The override in effect for a skill (null: none, so on), and whether managed settings set it. */
export function overrideOf(
  s: Pick<Found, 'source' | 'projectId' | 'invocation'>,
  settings: SkillSettings,
): { value: SkillOverride | null; managed: boolean } {
  if (s.source.kind === 'plugin') return { value: null, managed: false };
  const key = s.invocation;
  const managed = settings.managed[key];
  if (managed) return { value: managed, managed: true };
  const project = s.projectId ? settings.projects.get(s.projectId) : undefined;
  return {
    value: project?.local[key] ?? project?.shared[key] ?? settings.user[key] ?? null,
    managed: false,
  };
}

/** Whether an override keeps the skill's description out of Claude's listing. */
export const unlisted = (value: SkillOverride | null) => value !== null && UNLISTED.has(value);

/** What a skill's switch turns off and on, read cheaply for the list; null when there is none here. */
export function switchableOf(
  s: Pick<Found, 'source' | 'projectId' | 'invocation'>,
  settings: SkillSettings,
): 'skill' | 'plugin' | null {
  if (s.source.kind === 'plugin') {
    const plugin = s.source.plugin;
    if (!plugin) return null;
    const chosen = plugin.installs.find((i) => i.path === s.source.path);
    if (chosen?.scope === 'managed' || settings.managedPlugins[plugin.id] !== undefined)
      return null;
    return 'plugin';
  }
  if (!SWITCHED.has(s.source.kind)) return null;
  return overrideOf(s, settings).managed ? null : 'skill';
}

/**
 * What a skill's switch writes, where, and what is there now; null when Vitrine does not switch
 * it (a managed or claude.ai skill: the organisation or the account decides).
 */
export function skillSwitch(
  s: Found,
  all: readonly Found[],
  places: SkillPlaces,
  settings: SkillSettings,
): SkillSwitch | null {
  if (s.source.kind === 'plugin') {
    const plugin = s.source.plugin;
    if (!plugin) return null;
    const chosen = plugin.installs.find((i) => i.path === s.source.path);
    const project =
      chosen && chosen.scope !== 'user' && chosen.projectPath
        ? join(mainCheckout(chosen.projectPath), '.claude', 'settings.local.json')
        : null;
    const file = project ?? userSettingsFile(places);
    const locked =
      chosen?.scope === 'managed' || settings.managedPlugins[plugin.id] !== undefined
        ? 'managed'
        : null;
    return {
      kind: 'plugin',
      key: plugin.id,
      file,
      value: pluginsIn(file)[plugin.id] ?? null,
      on: !s.off,
      locked,
      skills: all.filter((o) => o.source.key === s.source.key).length,
      ignored: project ? localSettingsIgnored(dirname(dirname(project))) : null,
    };
  }
  if (!SWITCHED.has(s.source.kind)) return null;
  const { value, managed } = overrideOf(s, settings);
  const project = s.projectId ? places.projects.find((p) => p.id === s.projectId) : undefined;
  const file = project ? localFile(project) : userSettingsFile(places);
  if (!file) return null;
  return {
    kind: 'skill',
    key: s.invocation,
    file,
    value: overridesIn(file)[s.invocation] ?? null,
    on: value !== 'off',
    locked: managed ? 'managed' : null,
    override: value,
    ignored: project ? localSettingsIgnored(dirname(dirname(file))) : null,
  };
}

// ---------------------------------------------------------------- writing

/** Copies a settings file into Vitrine's data folder before it changes; keeps the latest ones. */
function keepCopy(target: string, label: string): string {
  const dir = join(homeDir(), 'skills-settings-backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const copy = join(dir, `${Date.now()}-${label}.json`);
  copyFileSync(target, copy);
  const kept = readdirSync(dir)
    .filter((f) => /^\d+-[\w.-]+\.json$/.test(f))
    .sort((a, b) => Number(a.split('-')[0]) - Number(b.split('-')[0]));
  for (const old of kept.slice(0, Math.max(0, kept.length - BACKUPS_KEPT))) {
    rmSync(join(dir, old), { force: true });
  }
  return copy;
}

/** The text with `<top>.<key>` set to `value`, or taken out (`undefined`), and nothing else. */
export function withSetting(
  text: string,
  top: string,
  key: string,
  value: string | boolean | undefined,
): string {
  let out = text.trim() === '' ? '{}\n' : text;
  let root: unknown;
  try {
    root = JSON.parse(out);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new SkillSettingsError(`not valid JSON (${why}); left as it is`);
  }
  const map = obj(root);
  if (!map) throw new SkillSettingsError('not a JSON object; left as it is');
  const inner = map[top];
  if (inner !== undefined && !obj(inner)) {
    throw new SkillSettingsError(`"${top}" is not an object; left as it is`);
  }
  const format = formatOf(out);
  const path: JSONPath = [top, key];
  if (value === undefined) {
    if (!inner || !(key in (inner as Obj))) return text;
    out = removeAt(out, path);
    const left = obj(obj(JSON.parse(out))?.[top]);
    if (left && Object.keys(left).length === 0) out = removeAt(out, [top]);
    return out;
  }
  if (inner === undefined) return insertAt(out, [], top, { [key]: value }, format);
  if (key in (inner as Obj)) {
    if ((inner as Obj)[key] === value) return text;
    return applyEdits(out, modify(out, path, value, { formattingOptions: format }));
  }
  if (Object.keys(inner as Obj).length === 0) {
    return applyEdits(out, modify(out, path, value, { formattingOptions: format }));
  }
  return insertAt(out, [top], key, value, format);
}

/**
 * Sets (or takes out) one key of a settings file. A link is followed, so a file kept in a
 * dotfiles folder stays where it is; the file's mode is kept; a missing file (and its .claude
 * folder) is made. Returns whether it changed and where the copy of the old file went.
 */
export function writeSetting(
  file: string,
  top: 'skillOverrides' | 'enabledPlugins',
  key: string,
  value: string | boolean | undefined,
  label: string,
): { changed: boolean; backup: string | null } {
  const exists = existsSync(file);
  const target = exists ? realpathSync(file) : file;
  const before = exists ? readFileSync(target, 'utf8') : '';
  const after = withSetting(before, top, key, value);
  if (after === before || (!exists && value === undefined)) return { changed: false, backup: null };
  mkdirSync(dirname(target), { recursive: true });
  const backup = exists ? keepCopy(target, label) : null;
  const temp = `${target}.vitrine-${process.pid}.tmp`;
  writeFileSync(temp, after.endsWith('\n') ? after : `${after}\n`);
  if (exists) chmodSync(temp, statSync(target).mode & 0o7777);
  renameSync(temp, target);
  return { changed: true, backup };
}

/** What a switch may be set to: on or off, or back to a value the file held before (undo). */
export type SwitchRequest = { on: boolean } | { value: SkillOverride | boolean | null };

/**
 * Turns a skill (or its plugin) on or off, or puts back what the file held. Turning a skill on
 * takes its key out of the file; when another file would still keep it off, "on" is written.
 * Returns the value the file held before, for an undo.
 */
export function setSkillSwitch(
  s: Found,
  all: readonly Found[],
  places: SkillPlaces,
  request: SwitchRequest,
): { previous: SkillOverride | boolean | null } {
  const settings = readSkillSettings(places);
  const sw = skillSwitch(s, all, places, settings);
  if (!sw) throw new SkillSettingsError('this skill is not switched from Vitrine');
  if (sw.locked) throw new SkillSettingsError('managed settings decide this one');
  const label = s.projectId ? `project-${s.projectId.replace(/[^\w-]/g, '')}` : 'user';
  const previous = sw.value;
  if (sw.kind === 'plugin') {
    let value: boolean | undefined;
    if ('on' in request) value = request.on;
    else if (request.value === null) value = undefined;
    else if (typeof request.value === 'boolean') value = request.value;
    else throw new SkillSettingsError('a plugin is turned on or off with true or false');
    writeSetting(sw.file, 'enabledPlugins', sw.key, value, `${label}-plugins`);
    return { previous };
  }
  let value: SkillOverride | undefined;
  if ('on' in request) {
    if (!request.on) value = 'off';
    else {
      // Taken out; "on" only when a file below this one would keep it hidden.
      const project = s.projectId ? settings.projects.get(s.projectId) : undefined;
      const below = project ? (project.shared[sw.key] ?? settings.user[sw.key] ?? null) : null;
      value = below !== null && below !== 'on' ? 'on' : undefined;
    }
  } else if (request.value === null) value = undefined;
  else if (typeof request.value === 'string') value = request.value;
  else throw new SkillSettingsError('a skill is turned on or off with one of its four values');
  writeSetting(sw.file, 'skillOverrides', sw.key, value, label);
  return { previous };
}
