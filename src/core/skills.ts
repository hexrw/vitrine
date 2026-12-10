// The Claude Code skills this machine's sessions can load: found in every place Claude Code reads
// them, read (never written), checked for what may be worth a look, and joined with how often the
// sessions Vitrine has read used each one. See docs/skills.md for the places, the order Claude Code
// picks between two skills of one name, and the limits.
//
// Where Claude Code reads skills (code.claude.com/docs/en/skills, plugins-reference, plugins/loading):
//   managed   <managed settings folder>/.claude/skills/<name>/SKILL.md
//   personal  <claude dir>/skills/<name>/SKILL.md, and the older <claude dir>/commands/**/*.md
//   synced    <claude dir>/skills/synced/<name>/SKILL.md (the claude.ai account's skills)
//   project   <checkout>/.claude/skills/<name>/SKILL.md and <checkout>/.claude/commands/**/*.md,
//             for every checkout and worktree of every project Vitrine knows on this machine
//   plugin    each install in <claude dir>/plugins/installed_plugins.json: <install>/skills/<name>/
//             SKILL.md plus the folders its manifest's `skills` adds (or a SKILL.md at its root),
//             and <install>/commands/**/*.md unless the manifest's `commands` replaces them
// A command in a subfolder goes by `folder:name`; a plugin's skills by `plugin:name`.
//
// Reading is confined: a skill's files are read only inside its own folder as it really is on
// disk, a link that leads out of it is listed and never followed, and sizes are capped.
import { createHash } from 'node:crypto';
import {
  type Dirent,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type {
  SkillField,
  SkillFieldValue,
  SkillFileEntry,
  SkillFileResponse,
  SkillFormat,
  SkillOverride,
  SkillPluginInstall,
  SkillProblem,
  SkillResponse,
  SkillSource,
  SkillSourceKind,
  SkillSummary,
  SkillsResponse,
  SkillUse,
} from '../shared/types.ts';
import { PARSER_VERSION } from './activity.ts';
import type { Db } from './db.ts';
import { claudeDir, HOST, rootDir } from './paths.ts';
import {
  managedSettingsFile,
  overrideOf,
  readSkillSettings,
  switchableOf,
  unlisted,
} from './skill-settings.ts';

/** The documented cap on description and when_to_use together in the skill listing. */
export const DESCRIPTION_LIMIT = 1536;
/** A skill or command file read past this is cut. */
export const MAX_SKILL_BYTES = 512 * 1024;
/** A supporting file shown in the viewer: past this it is not shown. */
export const MAX_FILE_BYTES = 256 * 1024;
/** Entries listed in a skill's folder. */
export const MAX_FILES = 500;
/** Unused: no use counted in this many days. */
export const UNUSED_DAYS = 30;
/** The share of those days' sessions that must have been read before a skill is called unused. */
export const UNUSED_COVERAGE = 0.9;
const MAX_DEPTH = 8;
const SKIPPED = new Set(['.git', 'node_modules', '.DS_Store']);
const USED_BY = 50;

/** The fields Claude Code's documentation lists for SKILL.md; it ignores any other. */
const KNOWN_FIELDS = new Set([
  'name',
  'description',
  'when_to_use',
  'argument-hint',
  'arguments',
  'disable-model-invocation',
  'user-invocable',
  'allowed-tools',
  'disallowed-tools',
  'model',
  'effort',
  'context',
  'agent',
  'background',
  'hooks',
  'paths',
  'shell',
  'metadata',
  'license',
  'compatibility',
]);
/** What an older command file does not support. */
const NOT_FOR_COMMANDS = new Set(['name', 'paths']);

// ------------------------------------------------------------------ places

export interface SkillProject {
  id: string;
  name: string;
  /** Its checkout first, then its worktrees, on this machine. */
  roots: string[];
}

export interface SkillPlaces {
  /** Claude Code's folder (CLAUDE_CONFIG_DIR). */
  claude: string;
  /** The managed settings' skills folder; null where there is none. */
  managed: string | null;
  /** Vitrine's own skills folders, as they really are: links into them are Vitrine's. */
  vitrine: string[];
  projects: SkillProject[];
  /** The managed settings file, whose skillOverrides and enabledPlugins win; none when absent. */
  managedSettings?: string | null;
}

/** The managed settings' skills folder on this system (docs: managed-settings). */
function managedSkills(): string | null {
  if (process.platform === 'darwin')
    return '/Library/Application Support/ClaudeCode/.claude/skills';
  if (process.platform === 'linux') return '/etc/claude-code/.claude/skills';
  return null;
}

export const realOrNull = (path: string): string | null => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

/** Every place to look on this machine: Claude's folder, the managed one, the projects' checkouts. */
export function skillPlaces(db: Db): SkillPlaces {
  const rows = db.sqlite
    .query(
      `SELECT p.id AS id, p.name AS name, r.path AS path
         FROM project_roots r JOIN projects p ON p.id = r.project_id
        WHERE r.host = ? ORDER BY p.name, r.worktree, r.path`,
    )
    .all(HOST) as { id: string; name: string; path: string }[];
  const projects = new Map<string, SkillProject>();
  for (const row of rows) {
    const project = projects.get(row.id) ?? { id: row.id, name: row.name, roots: [] };
    project.roots.push(row.path);
    projects.set(row.id, project);
  }
  const own = realOrNull(join(rootDir(), 'skills'));
  return {
    claude: claudeDir(),
    managed: managedSkills(),
    vitrine: own ? [own] : [],
    projects: [...projects.values()],
    managedSettings: managedSettingsFile(),
  };
}

// ------------------------------------------------------------------ files

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export const isLink = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

/** A file's first `max` bytes as text. */
function readText(path: string, max: number): { text: string; size: number; mtime: number } | null {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return null;
    const bytes = readFileSync(path);
    const cut = bytes.length > max ? bytes.subarray(0, max) : bytes;
    return { text: new TextDecoder().decode(cut), size: stat.size, mtime: stat.mtimeMs };
  } catch {
    return null;
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

export const within = (root: string, path: string) => path === root || path.startsWith(root + sep);

// ------------------------------------------------------------- frontmatter

export interface Parsed {
  /** Null when the file has no frontmatter, or it does not parse. */
  fields: Obj | null;
  /** The keys in the file's order. */
  order: string[];
  error: string | null;
  body: string;
}

/**
 * Strict YAML refuses a plain value that holds ": " (`description: Use it when: ...`), which
 * Claude Code reads as text (its skill listing shows such a description whole): each one-line
 * value that does not start like YAML syntax is quoted, for a second try.
 */
function quotePlainValues(yaml: string): string {
  return yaml
    .split('\n')
    .map((line) => {
      const m = /^([A-Za-z0-9_-]+):[ \t]+(\S.*)$/.exec(line);
      const value = m?.[2]?.trim();
      if (!m || !value || /^["'[{|>&*!#%@`]/.test(value)) return line;
      return `${m[1]}: ${JSON.stringify(value)}`;
    })
    .join('\n');
}

/** Splits SKILL.md into its frontmatter (only when `---` is its first line) and its body. */
export function parseSkillFile(text: string): Parsed {
  const clean = text.replace(/^﻿/, '');
  const lines = clean.split('\n');
  if (lines[0]?.trim() !== '---') return { fields: null, order: [], error: null, body: clean };
  const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
  if (end < 0) {
    return { fields: null, order: [], error: 'The frontmatter has no closing ---', body: clean };
  }
  const yaml = lines.slice(1, end).join('\n');
  const body = lines.slice(end + 1).join('\n');
  if (yaml.trim() === '') return { fields: {}, order: [], error: null, body };
  const parse = (text: string): Parsed => {
    const fields = obj(Bun.YAML.parse(text));
    if (!fields) return { fields: null, order: [], error: 'The frontmatter is not a map', body };
    return { fields, order: Object.keys(fields), error: null, body };
  };
  try {
    return parse(yaml);
  } catch (error) {
    try {
      return parse(quotePlainValues(yaml));
    } catch {
      const message = error instanceof Error ? error.message : String(error);
      return { fields: null, order: [], error: message, body };
    }
  }
}

/** A frontmatter value as text (numbers and the like as written). */
function text(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

/** Claude Code reads yes, no, on, off, 1 and 0, in any case, as well as true and false. */
function flag(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : null;
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (['true', 'yes', 'on', '1'].includes(s)) return true;
  if (['false', 'no', 'off', '0'].includes(s)) return false;
  return null;
}

function fieldValue(v: unknown, depth = 0): SkillFieldValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (depth > 6) return String(v);
  if (Array.isArray(v)) return v.map((x) => fieldValue(x, depth + 1));
  if (v instanceof Date) return v.toISOString();
  const o = obj(v);
  if (!o) return String(v);
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, fieldValue(x, depth + 1)]));
}

/** The body's first non-empty line: what Claude reads when there is no description. */
function firstLine(body: string): string | null {
  for (const line of body.split('\n')) {
    const t = line.replace(/^[#>*\-\s]+/, '').trim();
    if (t) return t;
  }
  return null;
}

// Relative links in the body: [words](path), outside code.
const FENCE = /^(```|~~~)[\s\S]*?^\1/gm;
const INLINE_CODE = /`[^`\n]*`/g;
const LINK = /\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"')]*["'])?\s*\)/g;
const SKILL_DIR = /\$\{CLAUDE_SKILL_DIR\}\/([^\s)`'"]+)/g;

/** Files the body points to inside the skill's folder, as written. */
export function referencedFiles(body: string): string[] {
  const prose = body.replace(FENCE, '').replace(INLINE_CODE, '');
  const found = new Set<string>();
  for (const m of prose.matchAll(LINK)) {
    const target = m[1] ?? '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue;
    if (target.startsWith('/') || target.startsWith('~') || target.startsWith('$')) continue;
    const path = target.replace(/[#?].*$/, '');
    if (path) found.add(path);
  }
  for (const m of body.matchAll(SKILL_DIR)) {
    const path = (m[1] ?? '').replace(/[.,;:]+$/, '');
    if (path) found.add(path);
  }
  return [...found];
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

// ----------------------------------------------------------------- finding

/** A skill as found on disk, before usage and the checks that compare skills. */
export interface Found {
  id: string;
  name: string;
  /** The folder's name (a command: its path with `:`). */
  folder: string;
  invocation: string;
  format: SkillFormat;
  source: SkillSource;
  /** Its folder (a command: its file), as Claude Code reaches it. */
  path: string;
  /** SKILL.md or the command's file. */
  file: string;
  /** The real folder, the root every read stays in; null when it cannot be reached. */
  root: string | null;
  /** The real folder when it differs from `path`. */
  target: string | null;
  /** A link that leads nowhere: where it points. */
  broken: string | null;
  vitrine: boolean;
  raw: string;
  parsed: Parsed;
  bytes: number;
  changedAt: number | null;
  /** The project, for a project's skill. */
  projectId: string | null;
  /** Turned off: its plugin is, or its skillOverrides entry is "off" (set by skillIndex). */
  off: boolean;
  /** Its skillOverrides value in effect, all settings files together (set by skillIndex). */
  override: SkillOverride | null;
  /** Loads in every session (not only in one project's). */
  everywhere: boolean;
  /** Other checkouts holding the same skill. */
  copies: string[];
}

export const idOf = (source: string, path: string) =>
  createHash('sha256').update(`${source}\0${path}`).digest('hex').slice(0, 16);

/** Whether a real folder is one of Vitrine's own skills: in its skills folder, of any checkout. */
function isVitrine(root: string | null, places: SkillPlaces): boolean {
  if (!root) return false;
  const parent = dirname(root);
  if (places.vitrine.includes(parent)) return true;
  // Another checkout of Vitrine (the installed one, when this server runs from a worktree).
  const checkout = dirname(parent);
  return (
    basename(parent) === 'skills' &&
    isFile(join(checkout, 'instructions.md')) &&
    isFile(join(checkout, 'skills', 'vitrine', 'SKILL.md'))
  );
}

interface Spot {
  source: SkillSource;
  /** What the id is made of inside the source: skills/<name>, commands/<path>, a plugin's path. */
  key: string;
  folder: string;
  format: SkillFormat;
  /** The folder (a command: its file) as reached. */
  path: string;
  /** The prefix of its invocation: a plugin's name and a colon, else nothing. */
  prefix: string;
  projectId: string | null;
  off: boolean;
  everywhere: boolean;
}

function found(spot: Spot, places: SkillPlaces): Found {
  const file = spot.format === 'skill' ? join(spot.path, 'SKILL.md') : spot.path;
  const realFolder = realOrNull(spot.path);
  const realFile = realOrNull(file);
  const broken =
    realFolder === null && isLink(spot.path)
      ? (() => {
          try {
            return resolve(dirname(spot.path), readlinkSync(spot.path));
          } catch {
            return '?';
          }
        })()
      : null;
  const root = spot.format === 'skill' ? realFolder : realFile ? dirname(realFile) : null;
  const read =
    realFile && root && within(root, realFile) ? readText(realFile, MAX_SKILL_BYTES) : null;
  const raw = read?.text ?? '';
  const parsed = parseSkillFile(raw);
  const named = spot.format === 'skill' ? text(parsed.fields?.name) : null;
  const name = named ?? spot.folder;
  return {
    id: idOf(spot.source.key, spot.key),
    name,
    folder: spot.folder,
    invocation: `${spot.prefix}${name}`,
    format: spot.format,
    source: spot.source,
    path: spot.path,
    file,
    root,
    target: realFolder && realFolder !== spot.path ? realFolder : null,
    broken,
    vitrine: isVitrine(realFolder, places),
    raw,
    parsed,
    bytes: read?.size ?? 0,
    changedAt: read ? Math.round(read.mtime) : null,
    projectId: spot.projectId,
    off: spot.off,
    override: null,
    everywhere: spot.everywhere,
    copies: [],
  };
}

type SpotBase = Omit<Spot, 'key' | 'folder' | 'format' | 'path'>;

/** <dir>/<name>/SKILL.md folders (links too, broken ones included). */
function skillFolders(dir: string, base: SpotBase, keyPrefix: string, skip?: string): Spot[] {
  const out: Spot[] = [];
  for (const entry of entries(dir)) {
    if (entry.name.startsWith('.') || entry.name === skip) continue;
    const path = join(dir, entry.name);
    const link = entry.isSymbolicLink();
    if (!link && !entry.isDirectory()) continue;
    if (link && realOrNull(path) === null) {
      out.push({
        ...base,
        key: `${keyPrefix}${entry.name}`,
        folder: entry.name,
        format: 'skill',
        path,
      });
      continue;
    }
    if (!isDir(path) || !existsSync(join(path, 'SKILL.md'))) continue;
    out.push({
      ...base,
      key: `${keyPrefix}${entry.name}`,
      folder: entry.name,
      format: 'skill',
      path,
    });
  }
  return out;
}

/** <dir>/**\/*.md command files; a subfolder's go by `folder:name`. */
function commandFiles(dir: string, base: SpotBase, keyPrefix: string): Spot[] {
  const out: Spot[] = [];
  const walk = (folder: string, depth: number) => {
    for (const entry of entries(folder)) {
      if (entry.name.startsWith('.')) continue;
      const path = join(folder, entry.name);
      if (isDir(path)) {
        if (depth < 4) walk(path, depth + 1);
        continue;
      }
      if (!entry.name.endsWith('.md')) continue;
      const rel = relative(dir, path).split(sep).join('/');
      const name = rel.slice(0, -3).split('/').join(':');
      out.push({ ...base, key: `${keyPrefix}${rel}`, folder: name, format: 'command', path });
    }
  };
  walk(dir, 0);
  return out;
}

/** A plugin's component path from its manifest: `./` relative and inside the plugin, else null. */
function pluginPath(root: string, value: unknown): string | null {
  const p = str(value);
  if (!p || p.includes('\\') || isAbsolute(p)) return null;
  const full = resolve(root, p);
  const real = realOrNull(full);
  return real && within(realOrNull(root) ?? root, real) ? full : null;
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

interface Install extends SkillPluginInstall {
  lastUpdated: number;
}

function installsOf(value: unknown): Install[] {
  const list = Array.isArray(value) ? value : obj(value) ? [value] : [];
  return list.flatMap((v) => {
    const o = obj(v);
    const path = str(o?.installPath);
    if (!o || !path) return [];
    return [
      {
        scope: str(o.scope) ?? 'user',
        projectPath: str(o.projectPath),
        version: str(o.version),
        path,
        lastUpdated: Date.parse(str(o.lastUpdated) ?? str(o.installedAt) ?? '') || 0,
      },
    ];
  });
}

/** enabledPlugins of one settings file. */
function enabledIn(file: string): Record<string, boolean> {
  const map = obj(obj(readJson(file))?.enabledPlugins) ?? {};
  const out: Record<string, boolean> = {};
  for (const [id, v] of Object.entries(map)) if (typeof v === 'boolean') out[id] = v;
  return out;
}

/**
 * Whether an install of plugin `id` is on: the first settings file that names it, highest first
 * (managed, then for a project or local install its project's settings.local.json and
 * settings.json, then the user's). Null when none names it, and a marketplace plugin no file names
 * stays off (docs: settings-reference, enabledPlugins; checked with Claude Code 2.1.341, whose
 * `claude plugin list --json` says `"enabled": false` once the entry is taken out).
 */
export function pluginEnabled(
  places: Pick<SkillPlaces, 'claude' | 'managedSettings'>,
  id: string,
  install: Pick<SkillPluginInstall, 'scope' | 'projectPath'>,
): boolean | null {
  const managed = places.managedSettings ? enabledIn(places.managedSettings)[id] : undefined;
  if (managed !== undefined) return managed;
  if (install.scope !== 'user' && install.projectPath) {
    const project = join(install.projectPath, '.claude');
    const named =
      enabledIn(join(project, 'settings.local.json'))[id] ??
      enabledIn(join(project, 'settings.json'))[id];
    if (named !== undefined) return named;
  }
  return enabledIn(join(places.claude, 'settings.json'))[id] ?? null;
}

function pluginSpots(places: SkillPlaces): Spot[] {
  const record = obj(readJson(join(places.claude, 'plugins', 'installed_plugins.json')));
  const plugins = obj(record?.plugins) ?? {};
  const out: Spot[] = [];
  for (const [id, value] of Object.entries(plugins)) {
    const installs = installsOf(value);
    // The install every session loads (user scope), else the latest one.
    const chosen =
      installs.find((i) => i.scope === 'user') ??
      [...installs].sort((a, b) => b.lastUpdated - a.lastUpdated)[0];
    if (!chosen) continue;
    const root = chosen.path;
    const manifest = obj(readJson(join(root, '.claude-plugin', 'plugin.json')));
    const name = str(manifest?.name) ?? id.split('@')[0] ?? id;
    const enabled = pluginEnabled(places, id, chosen);
    const source: SkillSource = {
      key: `plugin:${id}`,
      kind: 'plugin',
      name,
      path: root,
      plugin: {
        id,
        version: chosen.version,
        enabled,
        installs: installs.map(({ lastUpdated: _, ...i }) => i),
      },
    };
    const base: SpotBase = {
      source,
      prefix: `${name}:`,
      projectId: null,
      off: enabled !== true,
      everywhere: chosen.scope === 'user',
    };
    const seen = new Set<string>();
    const add = (spots: Spot[]) => {
      for (const spot of spots) {
        if (seen.has(spot.key)) continue;
        seen.add(spot.key);
        out.push(spot);
      }
    };
    // Skills: skills/ plus what the manifest adds; one folder with SKILL.md is one skill.
    const skillDirs = [join(root, 'skills')];
    for (const v of asList(manifest?.skills)) {
      const dir = pluginPath(root, v);
      if (dir) skillDirs.push(dir);
    }
    for (const dir of skillDirs) {
      if (existsSync(join(dir, 'SKILL.md')) && dir !== join(root, 'skills')) {
        const folder = basename(resolve(dir));
        const rel = relative(root, dir).split(sep).join('/') || '.';
        add([
          { ...base, key: rel, folder: dir === root ? name : folder, format: 'skill', path: dir },
        ]);
        continue;
      }
      const rel = relative(root, dir).split(sep).join('/');
      add(skillFolders(dir, base, rel ? `${rel}/` : ''));
    }
    if (!existsSync(join(root, 'skills')) && manifest?.skills === undefined) {
      if (existsSync(join(root, 'SKILL.md'))) {
        add([{ ...base, key: '.', folder: name, format: 'skill', path: root }]);
      }
    }
    // Commands: the manifest's replace commands/.
    const declared = manifest?.commands;
    if (declared === undefined) add(commandFiles(join(root, 'commands'), base, 'commands/'));
    else {
      const map = obj(declared);
      const paths = map ? Object.values(map).map((v) => obj(v)?.source) : asList(declared);
      for (const v of paths) {
        const path = pluginPath(root, v);
        if (!path) continue;
        const rel = relative(root, path).split(sep).join('/');
        if (isDir(path)) add(commandFiles(path, base, `${rel}/`));
        else if (path.endsWith('.md')) {
          const named = map ? Object.entries(map).find(([, x]) => obj(x)?.source === v)?.[0] : null;
          add([
            {
              ...base,
              key: rel,
              folder: named ?? basename(path, '.md'),
              format: 'command',
              path,
            },
          ]);
        }
      }
    }
  }
  return out;
}

/** Every skill and command on this machine, and the sources they come from. */
export function findSkills(places: SkillPlaces): { skills: Found[]; sources: SkillSource[] } {
  const sources: SkillSource[] = [];
  const spots: Spot[] = [];
  const everywhere = { projectId: null, off: false, everywhere: true, prefix: '' };

  if (places.managed && isDir(places.managed)) {
    const source: SkillSource = {
      key: 'managed',
      kind: 'managed',
      name: null,
      path: places.managed,
    };
    sources.push(source);
    spots.push(...skillFolders(places.managed, { ...everywhere, source }, 'skills/'));
  }

  const personalDir = join(places.claude, 'skills');
  const personal: SkillSource = {
    key: 'personal',
    kind: 'personal',
    name: null,
    path: personalDir,
  };
  sources.push(personal);
  // skills/synced holds the claude.ai account's skills, unless it is a skill itself.
  const syncedDir = join(personalDir, 'synced');
  const syncedIsSkill = existsSync(join(syncedDir, 'SKILL.md'));
  spots.push(
    ...skillFolders(
      personalDir,
      { ...everywhere, source: personal },
      'skills/',
      syncedIsSkill ? undefined : 'synced',
    ),
  );
  spots.push(
    ...commandFiles(
      join(places.claude, 'commands'),
      { ...everywhere, source: personal },
      'commands/',
    ),
  );

  if (isDir(syncedDir) && !syncedIsSkill) {
    const source: SkillSource = { key: 'synced', kind: 'synced', name: null, path: syncedDir };
    sources.push(source);
    spots.push(...skillFolders(syncedDir, { ...everywhere, source }, 'skills/'));
  }

  // A checkout whose .claude is Claude's own folder (a session in the home folder) adds nothing.
  const claudeReal = realOrNull(places.claude);
  const projectFound: Found[] = [];
  for (const project of places.projects) {
    const roots = project.roots.filter(
      (r) => isDir(r) && (claudeReal === null || realOrNull(join(r, '.claude')) !== claudeReal),
    );
    const first = roots[0];
    if (!first) continue;
    const source: SkillSource = {
      key: `project:${project.id}`,
      kind: 'project',
      name: project.name,
      path: first,
      checkouts: roots.slice(1),
    };
    const base: SpotBase = {
      source,
      prefix: '',
      projectId: project.id,
      off: false,
      everywhere: false,
    };
    const byKey = new Map<string, Found>();
    for (const root of roots) {
      const here = [
        ...skillFolders(join(root, '.claude', 'skills'), base, 'skills/'),
        ...commandFiles(join(root, '.claude', 'commands'), base, 'commands/'),
      ];
      for (const spot of here) {
        const known = byKey.get(spot.key);
        if (known) known.copies.push(spot.path);
        else byKey.set(spot.key, found(spot, places));
      }
    }
    if (byKey.size === 0) continue;
    sources.push(source);
    projectFound.push(...byKey.values());
  }

  const plugins = pluginSpots(places);
  const pluginSources = new Map<string, SkillSource>();
  for (const spot of plugins) pluginSources.set(spot.source.key, spot.source);
  sources.push(
    ...[...pluginSources.values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
  );

  const skills = [...spots, ...plugins].map((spot) => found(spot, places));
  return { skills: [...skills, ...projectFound], sources };
}

// ------------------------------------------------------------------ checks

/** Claude Code's order between skills of one name: managed, personal, project; a skill before a command. */
const RANK: Partial<Record<SkillSourceKind, number>> = { managed: 0, personal: 1, project: 2 };

/** Whether two skills load in the same sessions, so that one name means both. */
function meet(a: Found, b: Found): boolean {
  if (a.source.kind === 'plugin' || b.source.kind === 'plugin')
    return a.source.key === b.source.key;
  if (a.projectId && b.projectId) return a.projectId === b.projectId;
  return true;
}

/** Of skills sharing a name in one session, the one that runs; null when the docs do not say. */
function winner(group: readonly Found[]): Found | null {
  if (group.some((s) => RANK[s.source.kind] === undefined && s.source.kind !== 'plugin')) {
    return null;
  }
  const order = (s: Found) => (RANK[s.source.kind] ?? 3) * 2 + (s.format === 'skill' ? 0 : 1);
  return [...group].sort((a, b) => order(a) - order(b))[0] ?? null;
}

function description(s: Found): { description: string | null; whenToUse: string | null } {
  const f = s.parsed.fields;
  return { description: text(f?.description), whenToUse: text(f?.when_to_use) };
}

/**
 * What a skill or command file puts in every session's skill listing: its description (else its
 * body's first line), and its characters; none when Claude may not start it.
 */
export function listingOf(parsed: Parsed): { description: string | null; chars: number } {
  const f = parsed.fields;
  const d = text(f?.description);
  const w = text(f?.when_to_use);
  if (flag(f?.['disable-model-invocation']) === true) return { description: d, chars: 0 };
  const said = [d ?? firstLine(parsed.body) ?? '', w ?? ''].filter(Boolean).join(' ');
  return { description: d, chars: Math.min(DESCRIPTION_LIMIT, said.length) };
}

/** What the listing carries for it, in characters. */
function listed(s: Found): number {
  const { description: d, whenToUse: w } = description(s);
  const said = [d ?? firstLine(s.parsed.body) ?? '', w ?? ''].filter(Boolean).join(' ');
  return Math.min(DESCRIPTION_LIMIT, said.length);
}

/** The checks that need only the skill itself. */
function ownProblems(s: Found): SkillProblem[] {
  const problems: SkillProblem[] = [];
  if (s.broken !== null) return [{ kind: 'brokenLink', path: s.broken }];
  if (s.parsed.error) problems.push({ kind: 'badFrontmatter', message: s.parsed.error });
  const { description: d, whenToUse: w } = description(s);
  if (!d) problems.push({ kind: 'noDescription' });
  const chars = [d ?? '', w ?? ''].filter(Boolean).join(' ').length;
  if (chars > DESCRIPTION_LIMIT) problems.push({ kind: 'longDescription', chars });
  if (s.format === 'skill' && s.name !== s.folder) {
    problems.push({ kind: 'nameMismatch', path: s.folder });
  }
  if (s.format === 'skill' && s.root) {
    const root = s.root;
    for (const ref of referencedFiles(s.parsed.body).slice(0, 40)) {
      const path = decoded(ref);
      const full = resolve(root, path);
      if (!within(root, full) || existsSync(full)) continue;
      problems.push({ kind: 'missingFile', path: ref });
      if (problems.filter((p) => p.kind === 'missingFile').length >= 10) break;
    }
  }
  return problems;
}

// ------------------------------------------------------------------- usage

interface UseRow {
  sessionId: string;
  skill: string;
  via: string;
  uses: number;
  lastAt: number | null;
  name: string | null;
  cwd: string | null;
  ticket: string | null;
  project: string | null;
  projectId: string | null;
}

/** Every counted use of a skill or slash command, with its session. */
function useRows(db: Db): UseRow[] {
  return db.sqlite
    .query(
      `SELECT a.session_id AS sessionId, a.skill AS skill, a.via AS via, a.uses AS uses,
              a.last_at AS lastAt, s.name AS name, s.cwd AS cwd, s.ticket AS ticket,
              s.project AS project, s.project_id AS projectId
         FROM activity_skills a LEFT JOIN sessions s ON s.id = a.session_id`,
    )
    .all() as UseRow[];
}

interface Coverage {
  read: number;
  total: number;
  recent: { read: number; total: number };
}

/** Sessions whose transcripts were read for skills: of every session, and of the last days'. */
function usageCoverage(db: Db, now: number): Coverage {
  const n = (sql: string, ...args: (string | number)[]) =>
    (db.sqlite.query(sql).get(...args) as { n: number } | null)?.n ?? 0;
  const since = now - UNUSED_DAYS * 86_400_000;
  const read = 'EXISTS (SELECT 1 FROM activity a WHERE a.session_id = s.id AND a.version = ?)';
  return {
    read: n(`SELECT count(*) AS n FROM sessions s WHERE ${read}`, PARSER_VERSION),
    total: n('SELECT count(*) AS n FROM sessions'),
    recent: {
      read: n(
        `SELECT count(*) AS n FROM sessions s WHERE s.updated_at >= ? AND ${read}`,
        since,
        PARSER_VERSION,
      ),
      total: n('SELECT count(*) AS n FROM sessions s WHERE s.updated_at >= ?', since),
    },
  };
}

/** Whether enough of the last days' sessions were read to call a skill unused. */
const unusedKnown = (c: Coverage) =>
  c.recent.total > 0 && c.recent.read >= c.recent.total * UNUSED_COVERAGE;

/** Which skill each counted use belongs to: by name, then the session's project, then the order. */
function attribute(skills: readonly Found[], rows: readonly UseRow[]): Map<string, UseRow[]> {
  const byName = new Map<string, Found[]>();
  for (const s of skills) {
    const list = byName.get(s.invocation) ?? [];
    list.push(s);
    byName.set(s.invocation, list);
  }
  const out = new Map<string, UseRow[]>();
  for (const row of rows) {
    const named = byName.get(row.skill);
    if (!named) continue;
    const here = named.filter((s) => !s.projectId || s.projectId === row.projectId);
    const pick = winner(here.length > 0 ? here : named) ?? here[0] ?? named[0];
    if (!pick) continue;
    const list = out.get(pick.id) ?? [];
    list.push(row);
    out.set(pick.id, list);
  }
  return out;
}

// ----------------------------------------------------------------- answers

export interface SkillIndex {
  found: Found[];
  sources: SkillSource[];
  summaries: Map<string, SkillSummary>;
  uses: Map<string, UseRow[]>;
  coverage: Coverage;
}

/** Every skill, checked and counted. */
export function skillIndex(db: Db, places: SkillPlaces, now = Date.now()): SkillIndex {
  const { skills, sources } = findSkills(places);
  // Turned off in Claude Code's settings (skillOverrides): left out of the listing like a plugin
  // turned off; listed by name only, or only in the / menu, it adds no description either.
  const settings = readSkillSettings(places);
  for (const s of skills) {
    s.override = overrideOf(s, settings).value;
    if (s.override === 'off') s.off = true;
  }
  const coverage = usageCoverage(db, now);
  const uses = attribute(skills, useRows(db));
  const byName = new Map<string, Found[]>();
  for (const s of skills) {
    const list = byName.get(s.invocation) ?? [];
    list.push(s);
    byName.set(s.invocation, list);
  }
  const shadowed = new Set<string>();
  const summaries = new Map<string, SkillSummary>();
  const problemsOf = new Map<string, SkillProblem[]>();
  for (const s of skills) {
    const problems = ownProblems(s);
    const others = (byName.get(s.invocation) ?? []).filter((o) => o !== s && meet(s, o));
    if (others.length > 0) {
      const win = winner([s, ...others]);
      problems.push({
        kind: 'duplicate',
        others: others.map((o) => o.id),
        wins: win ? win === s : null,
      });
      if (win && win !== s) shadowed.add(s.id);
    }
    problemsOf.set(s.id, problems);
  }
  for (const s of skills) {
    const rows = uses.get(s.id) ?? [];
    const lastUsedAt = rows.reduce<number | null>(
      (m, r) => (r.lastAt !== null && (m === null || r.lastAt > m) ? r.lastAt : m),
      null,
    );
    const problems = problemsOf.get(s.id) ?? [];
    const unusedSince = now - UNUSED_DAYS * 86_400_000;
    if (unusedKnown(coverage) && !s.off && s.broken === null && (lastUsedAt ?? 0) < unusedSince) {
      problems.push({ kind: 'unused', lastAt: lastUsedAt });
    }
    const { description: d, whenToUse: w } = description(s);
    const fields = s.parsed.fields;
    const model = flag(fields?.['disable-model-invocation']) !== true;
    const loads =
      s.broken === null && !s.off && !shadowed.has(s.id) && model && !unlisted(s.override);
    summaries.set(s.id, {
      id: s.id,
      name: s.name,
      invocation: s.invocation,
      format: s.format,
      source: s.source.key,
      description: d,
      whenToUse: w,
      fallback: d ? null : firstLine(s.parsed.body),
      listingChars: loads ? listed(s) : 0,
      model,
      user: flag(fields?.['user-invocable']) !== false,
      path: s.path,
      target: s.target,
      vitrine: s.vitrine,
      changedAt: s.changedAt,
      bytes: s.bytes,
      uses: rows.reduce((n, r) => n + r.uses, 0),
      lastUsedAt,
      sessions: new Set(rows.map((r) => r.sessionId)).size,
      problems,
      off: s.off,
      override: s.override,
      switchable: switchableOf(s, settings),
    });
  }
  return { found: skills, sources, summaries, uses, coverage };
}

export function skillsResponse(index: SkillIndex, now = Date.now()): SkillsResponse {
  const skills = [...index.summaries.values()];
  const everywhere = index.found.filter((s) => s.everywhere);
  let chars = 0;
  let count = 0;
  for (const s of everywhere) {
    const n = index.summaries.get(s.id)?.listingChars ?? 0;
    if (n > 0) {
      chars += n;
      count++;
    }
  }
  return {
    skills,
    sources: index.sources,
    descriptionLimit: DESCRIPTION_LIMIT,
    listing: { skills: count, chars },
    usage: { ...index.coverage, unusedChecked: unusedKnown(index.coverage) },
    now,
  };
}

/** The skills whose name, description or body hold every word of the query. */
export function searchSkills(index: SkillIndex, query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return index.found
    .filter((s) => {
      const hay = [s.name, s.invocation, s.raw].join('\n').toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .map((s) => s.id);
}

/** The git repository a folder is in: the nearest folder above it that holds .git. */
export function repositoryOf(dir: string | null): string | null {
  for (let d = dir; d; ) {
    if (existsSync(join(d, '.git'))) return d;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

/** Everything in a skill's real folder: links are listed, never followed. */
function listFolder(root: string): { files: SkillFileEntry[]; cut: boolean } {
  const files: SkillFileEntry[] = [];
  let cut = false;
  const walk = (dir: string, depth: number) => {
    const list = entries(dir).sort(
      (a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name),
    );
    for (const entry of list) {
      if (SKIPPED.has(entry.name)) continue;
      if (files.length >= MAX_FILES) {
        cut = true;
        return;
      }
      const full = join(dir, entry.name);
      const path = relative(root, full).split(sep).join('/');
      if (entry.isSymbolicLink()) {
        const real = realOrNull(full);
        const outside = real === null || !within(root, real);
        let size: number | null = null;
        if (!outside && real && isFile(real)) size = statSync(real).size;
        files.push({ path, dir: real !== null && isDir(real), size, link: true, outside });
        continue;
      }
      if (entry.isDirectory()) {
        files.push({ path, dir: true, size: null, link: false, outside: false });
        if (depth < MAX_DEPTH) walk(full, depth + 1);
        continue;
      }
      let size: number | null = null;
      try {
        size = statSync(full).size;
      } catch {}
      files.push({ path, dir: false, size, link: false, outside: false });
    }
  };
  walk(root, 0);
  return { files, cut };
}

export function skillDetail(index: SkillIndex, id: string, now = Date.now()): SkillResponse | null {
  const s = index.found.find((f) => f.id === id);
  const skill = index.summaries.get(id);
  if (!s || !skill) return null;
  const listing = s.format === 'skill' && s.root ? listFolder(s.root) : { files: [], cut: false };
  const fields: SkillField[] = s.parsed.order.map((key) => ({
    key,
    value: fieldValue(s.parsed.fields?.[key]),
    known: KNOWN_FIELDS.has(key) && !(s.format === 'command' && NOT_FOR_COMMANDS.has(key)),
  }));
  const bySession = new Map<string, SkillUse>();
  for (const row of index.uses.get(id) ?? []) {
    const use = bySession.get(row.sessionId) ?? {
      sessionId: row.sessionId,
      name: row.name,
      cwd: row.cwd,
      ticket: row.ticket,
      project: row.project,
      uses: 0,
      lastAt: null,
      via: [],
    };
    use.uses += row.uses;
    if (row.lastAt !== null && (use.lastAt === null || row.lastAt > use.lastAt))
      use.lastAt = row.lastAt;
    const via = row.via === 'command' ? 'command' : 'tool';
    if (!use.via.includes(via)) use.via.push(via);
    bySession.set(row.sessionId, use);
  }
  const usedBy = [...bySession.values()]
    .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
    .slice(0, USED_BY);
  return {
    skill,
    source: s.source,
    file: s.file,
    fields,
    raw: s.raw,
    body: s.parsed.body,
    files: listing.files,
    filesCut: listing.cut,
    repository: repositoryOf(s.root),
    copies: s.copies,
    usedBy,
    now,
  };
}

export class SkillFileError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404,
  ) {
    super(message);
  }
}

/**
 * One file of a skill's folder, by its path inside it. Refused: a path that is absolute or
 * climbs (`..`), anything whose real path leaves the skill's real folder (a link out of it),
 * and anything that is not a regular file. Past MAX_FILE_BYTES, or not UTF-8 text, it is
 * described and not shown.
 */
export function readSkillFile(index: SkillIndex, id: string, path: string): SkillFileResponse {
  const s = index.found.find((f) => f.id === id);
  if (s?.format !== 'skill' || !s.root) throw new SkillFileError('no such skill', 404);
  const parts = path.split(/[\\/]/);
  if (
    path === '' ||
    path.includes('\0') ||
    isAbsolute(path) ||
    parts.some((p) => p === '..') ||
    path.length > 1000
  ) {
    throw new SkillFileError('a path inside the skill’s folder, without ..', 400);
  }
  const root = s.root;
  const real = realOrNull(join(root, path));
  if (!real || !within(root, real)) throw new SkillFileError('no such file in the skill', 404);
  let size: number;
  try {
    const stat = statSync(real);
    if (!stat.isFile()) throw new SkillFileError('not a file', 404);
    size = stat.size;
  } catch (error) {
    if (error instanceof SkillFileError) throw error;
    throw new SkillFileError('no such file in the skill', 404);
  }
  if (size > MAX_FILE_BYTES) return { path, size, text: null, reason: 'tooLarge' };
  const bytes = readFileSync(real);
  if (bytes.includes(0)) return { path, size, text: null, reason: 'binary' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { path, size, text, reason: null };
  } catch {
    return { path, size, text: null, reason: 'binary' };
  }
}
