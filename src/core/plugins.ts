// The plugin marketplaces Claude Code knows on this machine, what each offers, which of those are
// installed and where, and what a plugin brings into every session: read (never written) from
// Claude Code's own records and the marketplaces' local catalogues. Installing, updating and
// removing go through Claude Code's own command (plugin-commands.ts).
//
// From Claude Code's documentation (code.claude.com/docs/en: plugins/loading, plugins/marketplace-
// reference, plugins/manifest-reference, plugins/cli-reference, settings-reference), as read in
// December 2026, and checked with Claude Code 2.1.341 in a temporary CLAUDE_CONFIG_DIR:
//
//   <claude dir>/plugins/known_marketplaces.json
//       { <name>: { source: { source: github|git|url|directory|file, repo|url|path }, installLocation,
//                   lastUpdated, autoUpdate? } }; one per user. A clone of a git marketplace is in
//                   plugins/marketplaces/<name>/; a local one's installLocation is its own folder.
//   <installLocation>/.claude-plugin/marketplace.json
//       { name, owner: { name }, description?, metadata?: { pluginRoot? }, plugins: [entry] }; an
//       entry is { name, source, description?, version?, author?, category?, tags?, strict?,
//       defaultEnabled?, ... and any plugin.json field }. A string source is a folder inside the
//       marketplace, from its root (the folder holding .claude-plugin/); an object names a
//       repository, a package, an archive or a command, which Claude Code fetches only at install.
//   <claude dir>/plugins/installed_plugins.json
//       { version: 2, plugins: { <name>@<marketplace>: [{ scope: user|project|local|managed,
//         projectPath?, installPath, version, installedAt, lastUpdated, gitCommitSha? }] } }
//   enabledPlugins in the settings files: whether an install is on. Install writes the entry;
//       a marketplace plugin no file names is off (skills.ts, pluginEnabled).
//
// What a plugin brings (manifest-reference, "Standard layout"): skills/<name>/SKILL.md plus the
// folders its manifest's `skills` adds (a lone SKILL.md at its root is one skill); commands/ (its
// `commands` replaces it); agents/ (`agents` replaces it); hooks/hooks.json and `hooks`; .mcp.json
// and `mcpServers`; .lsp.json and `lspServers`; monitors/monitors.json or `experimental.monitors`;
// bin/, put on the Bash tool's PATH. The manifest is .claude-plugin/plugin.json; without one the
// marketplace entry is the manifest; with one, a strict entry's component fields add to it (its
// hooks replace the manifest's for the same event) and a non-strict entry that declares any is a
// conflict that keeps the plugin from loading.
//
// Versions and updates (plugins/loading, "Versions and updates"): Claude Code computes a version
// for every install, and an update is a different computed version: the manifest's `version`, else
// the entry's, else the source commit (12 characters). Before install only a catalogue entry is
// known, and the manifest only for a plugin kept inside the marketplace. So an install is behind
// when the catalogue's version is known and differs, or, with no version, when the entry pins a
// commit (`sha`) other than the one the install recorded.
//
// Every read stays inside its own folder as it really is on disk (a path or link that leads out
// is skipped), and sizes are capped. Catalogue text is the marketplace's, never trusted: the page
// renders it as text.
import { type Dirent, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type {
  PluginAgentPart,
  PluginContents,
  PluginHookPart,
  PluginInstallInfo,
  PluginMarketplace,
  PluginOrigin,
  PluginOriginKind,
  PluginServerPart,
  PluginSkillPart,
  PluginSummary,
} from '../shared/types.ts';
import {
  type Found,
  listingOf,
  MAX_SKILL_BYTES,
  type Parsed,
  parseSkillFile,
  pluginEnabled,
  realOrNull,
  type SkillPlaces,
  within,
} from './skills.ts';

/** A catalogue past this is not read (the largest public one is well under it). */
const MAX_CATALOGUE_BYTES = 8 * 1024 * 1024;
/** A plugin's own JSON files (manifest, hooks, servers) past this are not read. */
const MAX_JSON_BYTES = 256 * 1024;
/** A README past this is cut. */
export const MAX_README_BYTES = 64 * 1024;
const MAX_PARTS = 500;
const MAX_DEPTH = 4;
const RUN_CHARS = 500;

/**
 * A marketplace's or a plugin's name as the documentation allows it: letters, digits, `.`, `_`
 * and `-`, starting with a letter or digit, and no `..`. Nothing else reaches a command line.
 */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const validName = (name: string): boolean => NAME.test(name) && !name.includes('..');

/** `<plugin>@<marketplace>`, both valid names; null otherwise. */
export function parsePluginId(id: string): { name: string; marketplace: string } | null {
  const at = id.indexOf('@');
  if (at < 0 || id.indexOf('@', at + 1) >= 0) return null;
  const name = id.slice(0, at);
  const marketplace = id.slice(at + 1);
  return validName(name) && validName(marketplace) ? { name, marketplace } : null;
}

// ------------------------------------------------------------------ files

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const cut = (s: string | null, n: number) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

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

function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

type Read<T> = { ok: true; value: T } | { ok: false; why: 'missing' | 'unreadable' };

/** A JSON file of at most `max` bytes. */
function readJson(path: string, max: number): Read<unknown> {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return { ok: false, why: 'missing' };
    if (stat.size > max) return { ok: false, why: 'unreadable' };
    return { ok: true, value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (error) {
    return {
      ok: false,
      why: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable',
    };
  }
}

const jsonOrNull = (path: string, max = MAX_JSON_BYTES): unknown => {
  const r = readJson(path, max);
  return r.ok ? r.value : null;
};

/** A text file's first `max` bytes. */
function readText(path: string, max: number): string | null {
  try {
    if (!isFile(path)) return null;
    const bytes = readFileSync(path);
    return new TextDecoder().decode(bytes.length > max ? bytes.subarray(0, max) : bytes);
  } catch {
    return null;
  }
}

const isoTime = (v: unknown): number | null => {
  const t = Date.parse(str(v) ?? '');
  return Number.isFinite(t) ? t : null;
};

// ---------------------------------------------------------- marketplaces

interface Catalogue {
  marketplace: PluginMarketplace;
  /** The folder relative sources resolve from; null when it has no files here. */
  root: string | null;
  /** Bare names resolve under this folder of the root (metadata.pluginRoot). */
  pluginRoot: string | null;
  entries: Map<string, Obj>;
}

/** Where a marketplace's catalogue file is, from where Claude Code keeps it. */
function catalogueFile(location: string, source: Obj | null): string | null {
  if (isFile(location)) return location;
  const candidates = [join(location, '.claude-plugin', 'marketplace.json')];
  const declared = str(source?.path);
  if (declared && !isAbsolute(declared)) candidates.push(join(location, declared));
  candidates.push(join(location, 'marketplace.json'));
  return candidates.find(isFile) ?? null;
}

function readCatalogue(name: string, record: Obj | null): Catalogue {
  const source = obj(record?.source);
  const kind = str(source?.source);
  const location =
    str(record?.installLocation) ??
    (kind === 'directory' || kind === 'file' ? str(source?.path) : null);
  const marketplace: PluginMarketplace = {
    name,
    source: kind,
    from: str(source?.repo) ?? str(source?.url) ?? str(source?.path) ?? null,
    location,
    description: null,
    owner: null,
    updatedAt: isoTime(record?.lastUpdated),
    autoUpdate: typeof record?.autoUpdate === 'boolean' ? record.autoUpdate : null,
    plugins: 0,
    problem: null,
    known: record !== null,
  };
  const empty = { marketplace, root: null, pluginRoot: null, entries: new Map<string, Obj>() };
  const file = location ? catalogueFile(location, source) : null;
  if (!file) {
    marketplace.problem = 'missing';
    return empty;
  }
  const read = readJson(file, MAX_CATALOGUE_BYTES);
  if (!read.ok) {
    marketplace.problem = read.why;
    return empty;
  }
  const data = obj(read.value);
  if (!data || !Array.isArray(data.plugins)) {
    marketplace.problem = 'invalid';
    return empty;
  }
  const meta = obj(data.metadata);
  marketplace.description = str(data.description) ?? str(meta?.description);
  marketplace.owner = str(obj(data.owner)?.name) ?? str(data.owner);
  const entriesByName = new Map<string, Obj>();
  for (const v of data.plugins) {
    const entry = obj(v);
    const pluginName = str(entry?.name);
    if (!entry || !pluginName || !validName(pluginName) || entriesByName.has(pluginName)) continue;
    entriesByName.set(pluginName, entry);
  }
  marketplace.plugins = entriesByName.size;
  const folder = dirname(file);
  const root = basename(folder) === '.claude-plugin' ? dirname(folder) : folder;
  return { marketplace, root, pluginRoot: str(meta?.pluginRoot), entries: entriesByName };
}

// --------------------------------------------------------------- installs

interface Install {
  scope: string;
  projectPath: string | null;
  path: string;
  version: string | null;
  updatedAt: number | null;
  sha: string | null;
}

function readInstalls(claude: string): Map<string, Install[]> {
  const record = obj(
    jsonOrNull(join(claude, 'plugins', 'installed_plugins.json'), MAX_CATALOGUE_BYTES),
  );
  const out = new Map<string, Install[]>();
  for (const [id, value] of Object.entries(obj(record?.plugins) ?? {})) {
    if (!parsePluginId(id)) continue;
    const list = (Array.isArray(value) ? value : [value]).flatMap((v): Install[] => {
      const o = obj(v);
      const path = str(o?.installPath);
      if (!o || !path) return [];
      return [
        {
          scope: str(o.scope) ?? 'user',
          projectPath: str(o.projectPath),
          path,
          version: str(o.version),
          updatedAt: isoTime(o.lastUpdated) ?? isoTime(o.installedAt),
          sha: str(o.gitCommitSha),
        },
      ];
    });
    if (list.length > 0) out.set(id, list);
  }
  return out;
}

// ----------------------------------------------------------------- origin

const ORIGINS: readonly PluginOriginKind[] = [
  'github',
  'url',
  'git-subdir',
  'npm',
  'archive',
  'command',
];

export function originOf(source: unknown): PluginOrigin {
  if (typeof source === 'string') return { kind: 'path', path: source };
  const o = obj(source);
  const kind = ORIGINS.find((k) => k === str(o?.source)) ?? 'other';
  const origin: PluginOrigin = { kind };
  if (str(o?.repo)) origin.repo = str(o?.repo);
  if (str(o?.url)) origin.url = str(o?.url);
  if (str(o?.path)) origin.path = str(o?.path);
  if (str(o?.ref)) origin.ref = str(o?.ref);
  const sha = str(o?.sha) ?? (kind === 'archive' ? str(o?.sha256) : null);
  if (sha) origin.sha = sha;
  if (str(o?.package)) origin.package = str(o?.package);
  return origin;
}

/** The folder of a plugin kept inside its marketplace; null when it leads out or is not there. */
function pluginFolder(catalogue: Catalogue, source: string): string | null {
  const root = catalogue.root;
  if (!root || source.includes('\\') || isAbsolute(source)) return null;
  if (source.split('/').includes('..')) return null;
  const relativePath =
    source === '.' || source === './' || source.startsWith('./')
      ? source
      : catalogue.pluginRoot
        ? `${catalogue.pluginRoot.replace(/\/+$/, '')}/${source}`
        : null;
  if (!relativePath || relativePath.split('/').includes('..')) return null;
  const dir = resolve(root, relativePath);
  const real = realOrNull(dir);
  const realRoot = realOrNull(root) ?? root;
  return real && within(realRoot, real) && isDir(real) ? dir : null;
}

// -------------------------------------------------------------- listing

export interface PluginListing {
  marketplaces: PluginMarketplace[];
  plugins: PluginSummary[];
  /** Behind each listed plugin: its catalogue, its entry, its installs. */
  detail: Map<string, { catalogue: Catalogue | null; entry: Obj | null; installs: Install[] }>;
}

const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

const authorOf = (v: unknown): string | null => str(obj(v)?.name) ?? str(v);

/** The project a project or local install belongs to, by name. */
function projectOf(places: SkillPlaces, path: string | null): string | null {
  if (!path) return null;
  return places.projects.find((p) => p.roots.includes(path))?.name ?? null;
}

/** Every marketplace Claude Code knows, every plugin each offers, and every install. */
export function readPlugins(places: SkillPlaces): PluginListing {
  const known = obj(
    jsonOrNull(join(places.claude, 'plugins', 'known_marketplaces.json'), MAX_JSON_BYTES),
  );
  const catalogues = new Map<string, Catalogue>();
  for (const [name, record] of Object.entries(known ?? {})) {
    if (validName(name)) catalogues.set(name, readCatalogue(name, obj(record) ?? {}));
  }
  const installs = readInstalls(places.claude);
  // A marketplace only an install still names: listed, so its installs can be seen and removed.
  for (const id of installs.keys()) {
    const marketplace = parsePluginId(id)?.marketplace;
    if (marketplace && !catalogues.has(marketplace)) {
      catalogues.set(marketplace, readCatalogue(marketplace, null));
    }
  }

  const plugins: PluginSummary[] = [];
  const detail: PluginListing['detail'] = new Map();
  const ids = new Set<string>([...installs.keys()]);
  for (const c of catalogues.values()) {
    for (const name of c.entries.keys()) ids.add(`${name}@${c.marketplace.name}`);
  }
  for (const id of ids) {
    const parsed = parsePluginId(id);
    if (!parsed) continue;
    const catalogue = catalogues.get(parsed.marketplace) ?? null;
    const entry = catalogue?.entries.get(parsed.name) ?? null;
    const its = installs.get(id) ?? [];
    const origin = originOf(entry?.source);
    // Before install, plugin.json is known only for a plugin inside the marketplace.
    const folder =
      catalogue && entry && origin.kind === 'path' && origin.path
        ? pluginFolder(catalogue, origin.path)
        : null;
    const manifest = folder ? obj(jsonOrNull(join(folder, '.claude-plugin', 'plugin.json'))) : null;
    const field = (key: string) => str(entry?.[key]) ?? str(manifest?.[key]);
    const version =
      origin.kind === 'command' ? null : (str(manifest?.version) ?? str(entry?.version));
    const pinned = origin.sha && /^[0-9a-f]{40}$/.test(origin.sha) ? origin.sha : null;
    const behind = (install: Install): boolean => {
      if (!entry || install.scope === 'managed') return false;
      if (version) return install.version !== version;
      return pinned !== null && install.sha !== null && install.sha !== pinned;
    };
    const installInfo: PluginInstallInfo[] = its.map((i) => ({
      scope: i.scope,
      projectPath: i.projectPath,
      version: i.version,
      path: i.path,
      enabled: pluginEnabled(places, id, i) === true,
      project: projectOf(places, i.projectPath),
      updatedAt: i.updatedAt,
      update: behind(i),
    }));
    plugins.push({
      id,
      name: parsed.name,
      marketplace: parsed.marketplace,
      displayName: field('displayName'),
      description: field('description'),
      author: authorOf(entry?.author) ?? authorOf(manifest?.author),
      category: str(entry?.category),
      tags: [...new Set([...strs(entry?.tags), ...strs(entry?.keywords)])].slice(0, 20),
      version,
      homepage: field('homepage'),
      repository: field('repository'),
      origin,
      state: installInfo.some((i) => i.enabled)
        ? 'on'
        : installInfo.length > 0
          ? 'off'
          : 'available',
      installs: installInfo,
      update: installInfo.some((i) => i.update),
      listed: entry !== null,
    });
    detail.set(id, { catalogue, entry, installs: its });
  }
  plugins.sort((a, b) => byName(a.marketplace, b.marketplace) || byName(a.name, b.name));
  const marketplaces = [...catalogues.values()]
    .map((c) => c.marketplace)
    .sort((a, b) => Number(b.known) - Number(a.known) || byName(a.name, b.name));
  return { marketplaces, plugins, detail };
}

// --------------------------------------------------------------- contents

/** The component fields an entry can add to a manifest (marketplace-reference, "Strict mode"). */
const COMPONENT_FIELDS = ['commands', 'agents', 'skills', 'hooks', 'outputStyles', 'themes'];

class Reader {
  readonly root: string;
  readonly problems: string[] = [];
  constructor(readonly dir: string) {
    this.root = realOrNull(dir) ?? dir;
  }

  /** A path the manifest gives: `./` relative, no backslash, and inside the plugin as it really is. */
  path(value: unknown, what: string, dotOk = false): string | null {
    const p = str(value);
    if (!p) return null;
    const ok = p.startsWith('./') || (dotOk && p === '.');
    if (!ok || p.includes('\\') || p.split('/').includes('..')) {
      this.problem(`${what}: ${p} is not a path inside the plugin`);
      return null;
    }
    const full = resolve(this.dir, p);
    const real = realOrNull(full);
    if (!real) {
      this.problem(`${what}: ${p} is not there`);
      return null;
    }
    if (!within(this.root, real)) {
      this.problem(`${what}: ${p} leads out of the plugin`);
      return null;
    }
    return full;
  }

  /** A file of the plugin's own, read only when it really is inside the plugin. */
  inside(path: string): boolean {
    const real = realOrNull(path);
    return real !== null && within(this.root, real);
  }

  json(path: string, what: string): unknown {
    if (!this.inside(path)) return null;
    const r = readJson(path, MAX_JSON_BYTES);
    if (!r.ok) {
      if (r.why === 'unreadable') this.problem(`${what}: ${this.rel(path)} does not parse`);
      return null;
    }
    return r.value;
  }

  text(path: string, max = MAX_SKILL_BYTES): string | null {
    return this.inside(path) ? readText(path, max) : null;
  }

  rel(path: string): string {
    return relative(this.dir, path).split(sep).join('/') || '.';
  }

  problem(message: string): void {
    if (this.problems.length < 50) this.problems.push(message);
  }

  /** Markdown files under a folder, a subfolder's going by `folder:name`. */
  markdown(dir: string): { name: string; path: string }[] {
    const out: { name: string; path: string }[] = [];
    const walk = (folder: string, depth: number) => {
      for (const e of entries(folder)) {
        if (e.name.startsWith('.') || out.length >= MAX_PARTS) continue;
        const path = join(folder, e.name);
        if (!this.inside(path)) continue;
        if (isDir(path)) {
          if (depth < MAX_DEPTH) walk(path, depth + 1);
        } else if (e.name.endsWith('.md')) {
          const rel = relative(dir, path).split(sep).join('/');
          out.push({ name: rel.slice(0, -3).split('/').join(':'), path });
        }
      }
    };
    walk(dir, 0);
    return out;
  }
}

const parsedFile = (reader: Reader, path: string): Parsed =>
  parseSkillFile(reader.text(path) ?? '');
const frontText = (parsed: Parsed, key: string): string | null => {
  const v = parsed.fields?.[key];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
};

function skillParts(
  reader: Reader,
  manifest: Obj,
  extra: Obj | null,
  prefix: string,
): PluginSkillPart[] {
  const out: PluginSkillPart[] = [];
  const seen = new Set<string>();
  const add = (folder: string, fallbackName: string) => {
    const file = join(folder, 'SKILL.md');
    const real = realOrNull(file);
    if (!real || seen.has(real) || out.length >= MAX_PARTS) return;
    seen.add(real);
    const parsed = parsedFile(reader, file);
    const name = frontText(parsed, 'name') ?? fallbackName;
    const { description, chars } = listingOf(parsed);
    out.push({
      name,
      invocation: `${prefix}:${name}`,
      kind: 'skill',
      description,
      listingChars: chars,
      skillId: null,
    });
  };
  const scan = (dir: string) => {
    for (const e of entries(dir)) {
      if (e.name.startsWith('.')) continue;
      const folder = join(dir, e.name);
      if (reader.inside(folder) && isDir(folder)) add(folder, e.name);
    }
  };
  const defaults = join(reader.dir, 'skills');
  const declared = [...asList(manifest.skills), ...asList(extra?.skills)];
  if (isDir(defaults) && reader.inside(defaults)) scan(defaults);
  for (const v of declared) {
    const dir = reader.path(v, 'skills', true);
    if (!dir) continue;
    if (isFile(join(dir, 'SKILL.md'))) add(dir, dir === reader.dir ? prefix : basename(dir));
    else scan(dir);
  }
  // A plugin that is one skill: SKILL.md at its root, no skills/ and no `skills`.
  if (!isDir(defaults) && declared.length === 0 && isFile(join(reader.dir, 'SKILL.md'))) {
    add(reader.dir, prefix);
  }
  return out;
}

function commandParts(
  reader: Reader,
  manifest: Obj,
  extra: Obj | null,
  prefix: string,
): PluginSkillPart[] {
  const out: PluginSkillPart[] = [];
  const fromFile = (name: string, path: string) => {
    if (out.length >= MAX_PARTS) return;
    const parsed = parsedFile(reader, path);
    const { description, chars } = listingOf(parsed);
    out.push({
      name,
      invocation: `${prefix}:${name}`,
      kind: 'command',
      description,
      listingChars: chars,
      skillId: null,
    });
  };
  const declaredList = (value: unknown) => {
    const map = obj(value);
    if (map) {
      for (const [name, v] of Object.entries(map)) {
        const o = obj(v);
        if (!o) continue;
        const path = o.source !== undefined ? reader.path(o.source, 'commands') : null;
        if (path && isFile(path)) fromFile(name, path);
        else if (typeof o.content === 'string') {
          const description = str(o.description);
          const said =
            description ??
            o.content
              .split('\n')
              .find((l) => l.trim())
              ?.trim() ??
            '';
          out.push({
            name,
            invocation: `${prefix}:${name}`,
            kind: 'command',
            description,
            listingChars: Math.min(1536, said.length),
            skillId: null,
          });
        }
      }
      return;
    }
    for (const v of asList(value)) {
      const path = reader.path(v, 'commands');
      if (!path) continue;
      if (isDir(path)) for (const f of reader.markdown(path)) fromFile(f.name, f.path);
      else if (path.endsWith('.md')) fromFile(basename(path, '.md'), path);
    }
  };
  if (manifest.commands === undefined) {
    const dir = join(reader.dir, 'commands');
    if (isDir(dir) && reader.inside(dir))
      for (const f of reader.markdown(dir)) fromFile(f.name, f.path);
  } else declaredList(manifest.commands);
  if (extra?.commands !== undefined) declaredList(extra.commands);
  return out;
}

function agentParts(reader: Reader, manifest: Obj, extra: Obj | null): PluginAgentPart[] {
  const out: PluginAgentPart[] = [];
  const add = (name: string, path: string) => {
    if (out.length >= MAX_PARTS) return;
    const parsed = parsedFile(reader, path);
    out.push({
      name: frontText(parsed, 'name') ?? name,
      description: frontText(parsed, 'description'),
    });
  };
  if (manifest.agents === undefined) {
    const dir = join(reader.dir, 'agents');
    if (isDir(dir) && reader.inside(dir)) for (const f of reader.markdown(dir)) add(f.name, f.path);
  }
  for (const v of [
    ...(manifest.agents === undefined ? [] : asList(manifest.agents)),
    ...asList(extra?.agents),
  ]) {
    const path = reader.path(v, 'agents');
    if (path?.endsWith('.md') && isFile(path)) add(basename(path, '.md'), path);
  }
  return out;
}

/** One event map (`{ <event>: [{ matcher, hooks: [...] }] }`) as hooks. */
function hooksOf(map: Obj | null): PluginHookPart[] {
  const out: PluginHookPart[] = [];
  for (const [event, groups] of Object.entries(map ?? {})) {
    for (const g of asList(groups)) {
      const group = obj(g);
      if (!group) continue;
      for (const h of asList(group.hooks)) {
        const hook = obj(h);
        if (!hook || out.length >= MAX_PARTS) continue;
        const run =
          str(hook.command) ??
          str(hook.url) ??
          str(hook.prompt) ??
          ([str(hook.server), str(hook.tool)].filter(Boolean).join(' ') || null);
        out.push({
          event,
          matcher: str(group.matcher),
          type: str(hook.type) ?? 'command',
          run: cut(run, RUN_CHARS),
        });
      }
    }
  }
  return out;
}

function hookParts(reader: Reader, manifest: Obj, extra: Obj | null): PluginHookPart[] {
  const parts: PluginHookPart[] = [];
  const fromFile = (path: string) =>
    parts.push(...hooksOf(obj(obj(reader.json(path, 'hooks'))?.hooks)));
  const defaults = join(reader.dir, 'hooks', 'hooks.json');
  if (isFile(defaults)) fromFile(defaults);
  for (const v of asList(manifest.hooks)) {
    if (typeof v === 'string') {
      const path = reader.path(v, 'hooks');
      if (path && path !== defaults && isFile(path)) fromFile(path);
    } else parts.push(...hooksOf(obj(v)));
  }
  // A strict entry's hooks replace the manifest's for the same event.
  const entryHooks = hooksOf(obj(extra?.hooks));
  if (entryHooks.length === 0) return parts;
  const events = new Set(entryHooks.map((h) => h.event));
  return [...parts.filter((h) => !events.has(h.event)), ...entryHooks];
}

/** One server config: a command it starts, or an address it reaches. */
function serverOf(name: string, value: unknown, fallback = 'stdio'): PluginServerPart | null {
  const o = obj(value);
  if (!o) return null;
  const url = str(o.url);
  return {
    name,
    transport: str(o.type) ?? str(o.transport) ?? (url ? 'http' : fallback),
    command: cut(str(o.command), RUN_CHARS),
    args: strs(o.args)
      .slice(0, 50)
      .map((a) => cut(a, RUN_CHARS) ?? ''),
    url: cut(url, RUN_CHARS),
    env: [...Object.keys(obj(o.env) ?? {}), ...Object.keys(obj(o.headers) ?? {})].slice(0, 50),
  };
}

/** A map of name to server config, or such a map under `key` (`.mcp.json` holds `mcpServers`). */
function serverMap(value: unknown, key: string): Obj {
  const o = obj(value) ?? {};
  return obj(o[key]) ?? o;
}

function mcpParts(reader: Reader, manifest: Obj): PluginServerPart[] {
  const servers = new Map<string, PluginServerPart>();
  const addMap = (map: Obj) => {
    for (const [name, cfg] of Object.entries(map)) {
      const server = serverOf(name, cfg);
      if (server && servers.size < MAX_PARTS) servers.set(name, server);
    }
  };
  const defaults = join(reader.dir, '.mcp.json');
  if (isFile(defaults)) addMap(serverMap(reader.json(defaults, 'mcpServers'), 'mcpServers'));
  for (const v of asList(manifest.mcpServers)) {
    if (typeof v !== 'string') {
      addMap(obj(v) ?? {});
      continue;
    }
    if (/^https:\/\//.test(v) || /\.(mcpb|dxt)$/i.test(v)) {
      const local = /^https:\/\//.test(v) ? null : reader.path(v, 'mcpServers');
      if (!local && !/^https:\/\//.test(v)) continue;
      const name = basename(v).replace(/\.(mcpb|dxt)$/i, '');
      servers.set(name, {
        name,
        transport: 'bundle',
        command: local ? reader.rel(local) : null,
        args: [],
        url: local ? null : cut(v, RUN_CHARS),
        env: [],
      });
      continue;
    }
    const path = reader.path(v, 'mcpServers');
    if (path && path !== defaults && isFile(path))
      addMap(serverMap(reader.json(path, 'mcpServers'), 'mcpServers'));
  }
  return [...servers.values()];
}

function lspParts(reader: Reader, manifest: Obj): PluginServerPart[] {
  const servers = new Map<string, PluginServerPart>();
  const addMap = (map: Obj) => {
    for (const [name, cfg] of Object.entries(map)) {
      const server = serverOf(name, cfg);
      if (server && servers.size < MAX_PARTS) servers.set(name, server);
    }
  };
  const defaults = join(reader.dir, '.lsp.json');
  if (isFile(defaults)) addMap(serverMap(reader.json(defaults, 'lspServers'), 'lspServers'));
  for (const v of asList(manifest.lspServers)) {
    if (typeof v !== 'string') addMap(obj(v) ?? {});
    else {
      const path = reader.path(v, 'lspServers');
      if (path && path !== defaults && isFile(path))
        addMap(serverMap(reader.json(path, 'lspServers'), 'lspServers'));
    }
  }
  return [...servers.values()];
}

function monitorParts(reader: Reader, manifest: Obj): PluginServerPart[] {
  const declared = obj(manifest.experimental)?.monitors ?? manifest.monitors;
  let list: unknown = declared;
  if (declared === undefined) {
    const defaults = join(reader.dir, 'monitors', 'monitors.json');
    list = isFile(defaults) ? reader.json(defaults, 'monitors') : [];
  } else if (typeof declared === 'string') {
    const path = reader.path(declared, 'monitors');
    list = path && isFile(path) ? reader.json(path, 'monitors') : [];
  }
  const items = Array.isArray(list) ? list : asList(obj(list)?.monitors);
  return items.slice(0, MAX_PARTS).flatMap((v): PluginServerPart[] => {
    const o = obj(v);
    const name = str(o?.name);
    if (!o || !name) return [];
    return [
      {
        name,
        transport: str(o.when) ?? 'always',
        command: cut(str(o.command), RUN_CHARS),
        args: [],
        url: null,
        env: [],
        description: str(o.description),
      },
    ];
  });
}

function executables(reader: Reader): string[] {
  const dir = join(reader.dir, 'bin');
  if (!isDir(dir) || !reader.inside(dir)) return [];
  return entries(dir)
    .filter((e) => !e.name.startsWith('.') && !e.isDirectory())
    .slice(0, 100)
    .map((e) => e.name);
}

/**
 * What a plugin's folder brings, with its marketplace entry applied as Claude Code applies it:
 * the manifest is plugin.json, or the entry when there is none; a strict entry adds its
 * component fields; a non-strict one that declares any keeps the plugin from loading.
 */
export function readContents(
  dir: string,
  entry: Obj | null,
  from: PluginContents['from'],
  fallbackName: string = basename(dir),
): PluginContents {
  const reader = new Reader(dir);
  const manifestFile = join(dir, '.claude-plugin', 'plugin.json');
  const own = isFile(manifestFile) ? obj(reader.json(manifestFile, 'plugin.json')) : null;
  const manifest: Obj = own ?? entry ?? {};
  const strict = entry?.strict !== false;
  const declares = entry ? COMPONENT_FIELDS.filter((k) => entry[k] !== undefined) : [];
  if (own && !strict && declares.length > 0) {
    reader.problem(
      `both plugin.json and the marketplace entry declare ${declares.join(', ')}: Claude Code does not load it`,
    );
  }
  const extra = own && strict && entry ? entry : null;
  const name = str(manifest.name) ?? str(entry?.name) ?? fallbackName;
  const skills = [
    ...skillParts(reader, manifest, extra, name),
    ...commandParts(reader, manifest, extra, name),
  ];
  return {
    from,
    path: dir,
    name,
    skills,
    agents: agentParts(reader, manifest, extra),
    hooks: hookParts(reader, manifest, extra),
    mcpServers: mcpParts(reader, manifest),
    lspServers: lspParts(reader, manifest),
    monitors: monitorParts(reader, manifest),
    executables: executables(reader),
    listingChars: skills.reduce((n, s) => n + s.listingChars, 0),
    problems: reader.problems,
  };
}

/** A README at the folder's root, as written; null when there is none inside it. */
export function readReadme(dir: string): string | null {
  const reader = new Reader(dir);
  const file = entries(dir).find((e) => /^readme\.md$/i.test(e.name) && !e.isDirectory());
  return file ? reader.text(join(dir, file.name), MAX_README_BYTES) : null;
}

export interface PluginDetail {
  contents: PluginContents | null;
  readme: string | null;
}

/**
 * What a listed plugin brings: read from the marketplace's own copy when the plugin is kept inside
 * it, else from the installed copy (user scope first, else the latest); null for a plugin that
 * has neither here. Installed skills link to their page on the Skills page (`found`).
 */
export function pluginContents(
  listing: PluginListing,
  id: string,
  found: readonly Found[] = [],
): PluginDetail {
  const behind = listing.detail.get(id);
  if (!behind) return { contents: null, readme: null };
  const { catalogue, entry, installs } = behind;
  const origin = originOf(entry?.source);
  const folder =
    catalogue && entry && origin.kind === 'path' && origin.path
      ? pluginFolder(catalogue, origin.path)
      : null;
  const installed =
    installs.find((i) => i.scope === 'user') ??
    [...installs].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
  const dir = folder ?? (installed && isDir(installed.path) ? installed.path : null);
  if (!dir) return { contents: null, readme: null };
  const contents = readContents(
    dir,
    entry,
    folder ? 'catalogue' : 'install',
    parsePluginId(id)?.name,
  );
  const own = new Map(
    found.filter((f) => f.source.key === `plugin:${id}`).map((f) => [f.invocation, f.id] as const),
  );
  for (const part of contents.skills) part.skillId = own.get(part.invocation) ?? null;
  return { contents, readme: readReadme(dir) };
}
