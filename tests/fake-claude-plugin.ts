// A fake `claude plugin ...` for the tests: does to $CLAUDE_CONFIG_DIR what Claude Code 2.1.341 was
// seen doing in a temporary one, for plugins kept inside a local marketplace folder, and prints
// what it prints. Run as `bun tests/fake-claude-plugin.ts plugin <subcommand> ...` (the fake
// `claude` of sessions-env.ts hands `plugin` to it; tests/plugins.test.ts runs it through a
// wrapper). Each run is appended to $FAKE_PLUGIN_LOG, when set, as { argv, cwd }.
//
//   plugin install <name>@<market> [--scope user|project|local] [--json]
//       copies the plugin's folder to plugins/cache/<market>/<name>/<version>/, adds the install
//       to plugins/installed_plugins.json (project and local: projectPath is the folder it runs
//       in), and writes enabledPlugins in that scope's settings file: the plugin's defaultEnabled
//       at user scope, true at project and local scope. Already installed there: says so, exit 0.
//       Not in the catalogue, or its folder missing: fails.
//   plugin update <id> [--scope s] [--json]    a new version from the catalogue's folder: a copy
//       of it, `.orphaned_at` in the old one, the record moved on; the same version: up to date.
//   plugin uninstall <id> [--scope s] [--json] takes the install out (installed at another scope
//       only: fails, naming it), its enabledPlugins key out of that scope's file, and marks the
//       copy `.orphaned_at`.
//   plugin marketplace update <market> [--json] records the refresh time.
// A failure prints the --json line on standard output, `✘ Failed to ...` on standard error, exit 1.
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

type Obj = Record<string, unknown>;
const argv = process.argv.slice(2);
if (process.env.FAKE_PLUGIN_LOG) {
  appendFileSync(process.env.FAKE_PLUGIN_LOG, `${JSON.stringify({ argv, cwd: process.cwd() })}\n`);
}

const claude = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
const plugins = join(claude, 'plugins');
const json = argv.includes('--json');
const scopeAt = argv.indexOf('--scope');
const scopeArg = scopeAt >= 0 ? (argv[scopeAt + 1] ?? null) : null;
const words = argv.filter((w, i) => !w.startsWith('--') && (scopeAt < 0 || i !== scopeAt + 1));

const read = (path: string): Obj => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Obj;
  } catch {
    return {};
  }
};
const write = (path: string, data: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
};

function done(result: Obj, human: string): never {
  if (json) console.log(JSON.stringify({ outcome: 'ok', ...result }));
  else console.log(`✔ ${human}`);
  process.exit(0);
}

function fail(result: Obj, verb: string, subject: string, message: string): never {
  if (json) console.log(JSON.stringify({ ...result, outcome: 'failed', message }));
  console.error(`✘ Failed to ${verb} ${subject}: ${message}`);
  process.exit(1);
}

interface Install {
  scope: string;
  projectPath?: string;
  installPath: string;
  version: string;
  installedAt: string;
  lastUpdated: string;
}

const recordFile = join(plugins, 'installed_plugins.json');
const record = read(recordFile) as { version?: number; plugins?: Record<string, Install[]> };
const installs = record.plugins ?? {};
const saveRecord = () => write(recordFile, { version: 2, plugins: installs });

/** The settings file of a scope, in the folder this runs in for project and local. */
const settingsFile = (scope: string) =>
  scope === 'user'
    ? join(claude, 'settings.json')
    : join(process.cwd(), '.claude', scope === 'local' ? 'settings.local.json' : 'settings.json');

function setEnabled(scope: string, id: string, value: boolean | undefined) {
  const file = settingsFile(scope);
  const settings = read(file);
  const map = { ...((settings.enabledPlugins as Obj | undefined) ?? {}) };
  if (value === undefined) delete map[id];
  else map[id] = value;
  write(file, { ...settings, enabledPlugins: map });
}

/** The catalogue's entry and folder for a plugin, and the version it would install. */
function offered(id: string, result: Obj, verb: string) {
  const [name = '', market = ''] = id.split('@');
  const known = read(join(plugins, 'known_marketplaces.json'))[market] as Obj | undefined;
  const location = known?.installLocation as string | undefined;
  const catalogue = location ? read(join(location, '.claude-plugin', 'marketplace.json')) : {};
  const entry = ((catalogue.plugins as Obj[] | undefined) ?? []).find((p) => p.name === name);
  if (!location || !entry || typeof entry.source !== 'string') {
    fail(
      { ...result, failureCode: 'not_found' },
      verb,
      `plugin "${id}"`,
      `Plugin "${name}" not found in marketplace "${market}". Your local copy may be out of date — try \`claude plugin marketplace update ${market}\`.`,
    );
  }
  const folder = resolve(location, entry.source as string);
  if (!existsSync(folder)) {
    fail(result, verb, `plugin "${id}"`, `Source path does not exist: ${folder}`);
  }
  const manifest = read(join(folder, '.claude-plugin', 'plugin.json'));
  const version = String(manifest.version ?? entry.version ?? 'unknown');
  const defaultEnabled = (entry.defaultEnabled ?? manifest.defaultEnabled ?? true) !== false;
  return { name, market, folder, version, defaultEnabled };
}

const mine = (i: Install, scope: string) =>
  i.scope === scope && (scope === 'user' || i.projectPath === process.cwd());

const now = () => new Date().toISOString();
const orphan = (dir: string) => {
  if (existsSync(dir)) writeFileSync(join(dir, '.orphaned_at'), String(Date.now()));
};

const [first, sub, target = ''] = words;
if (first !== 'plugin') {
  console.error(`error: unknown command '${first ?? ''}'`);
  process.exit(1);
}

if (sub === 'install') {
  const scope = scopeArg ?? 'user';
  const result = { command: 'install', plugin: target, scope };
  const plugin = offered(target, result, 'install');
  const list = installs[target] ?? [];
  if (list.some((i) => mine(i, scope))) {
    done(
      {
        ...result,
        pluginId: target,
        message: `Plugin "${target}" is already installed (scope: ${scope})`,
      },
      `Plugin "${target}" is already installed (scope: ${scope})`,
    );
  }
  const installPath = join(plugins, 'cache', plugin.market, plugin.name, plugin.version);
  cpSync(plugin.folder, installPath, { recursive: true });
  list.push({
    scope,
    ...(scope === 'user' ? {} : { projectPath: process.cwd() }),
    installPath,
    version: plugin.version,
    installedAt: now(),
    lastUpdated: now(),
  });
  installs[target] = list;
  saveRecord();
  setEnabled(scope, target, scope === 'user' ? plugin.defaultEnabled : true);
  const message = `Successfully installed plugin: ${target} (scope: ${scope})`;
  done({ ...result, pluginId: target, message }, message);
}

if (sub === 'update' || sub === 'uninstall') {
  const list = installs[target] ?? [];
  const scope =
    scopeArg ??
    (sub === 'update'
      ? (['local', 'project', 'user'].find((s) => list.some((i) => mine(i, s))) ?? 'user')
      : 'user');
  const result = { command: sub, plugin: target, scope };
  const at = list.findIndex((i) => mine(i, scope));
  const install = list[at];
  if (!install) {
    const other = list[0]?.scope;
    if (other) {
      fail(
        { ...result, failureCode: 'not_installed_at_scope', installedScope: other },
        sub,
        `plugin "${target}"`,
        `Plugin "${target}" is installed in ${other} scope, not ${scope}. Use --scope ${other} to ${sub}.`,
      );
    }
    fail(
      { ...result, failureCode: 'not_installed' },
      sub,
      `plugin "${target}"`,
      `Plugin "${target}" not found in installed plugins`,
    );
  }
  const name = target.split('@')[0] ?? target;
  if (sub === 'uninstall') {
    list.splice(at, 1);
    if (list.length === 0) delete installs[target];
    saveRecord();
    orphan(install.installPath);
    setEnabled(scope, target, undefined);
    const message = `Successfully uninstalled plugin: ${name} (scope: ${scope})`;
    done({ ...result, pluginId: target, keptData: false, message }, message);
  }
  const plugin = offered(target, result, 'update');
  if (plugin.version === install.version) {
    const message = `${name} is already at the latest version (${install.version}).`;
    done(
      {
        ...result,
        pluginId: target,
        message,
        updateOutcome: 'up_to_date',
        oldVersion: install.version,
        newVersion: install.version,
      },
      message,
    );
  }
  const installPath = join(plugins, 'cache', plugin.market, plugin.name, plugin.version);
  cpSync(plugin.folder, installPath, { recursive: true });
  orphan(install.installPath);
  const old = install.version;
  install.installPath = installPath;
  install.version = plugin.version;
  install.lastUpdated = now();
  saveRecord();
  const message = `Plugin "${name}" updated from ${old} to ${plugin.version} for scope ${scope}. Restart to apply changes.`;
  done(
    {
      ...result,
      pluginId: target,
      message,
      updateOutcome: 'updated',
      oldVersion: old,
      newVersion: plugin.version,
    },
    message,
  );
}

if (sub === 'marketplace' && words[2] === 'update') {
  const market = words[3] ?? '';
  const file = join(plugins, 'known_marketplaces.json');
  const known = read(file);
  const result = { command: 'marketplace-update', marketplace: market };
  const entry = known[market] as Obj | undefined;
  if (!entry) {
    fail(result, 'update', `marketplace "${market}"`, `Marketplace '${market}' not found`);
  }
  known[market] = { ...entry, lastUpdated: now() };
  write(file, known);
  const message = `Successfully updated marketplace: ${market}`;
  done({ ...result, message }, message);
}

console.error(`error: unknown command 'plugin ${words.slice(1).join(' ')}'`);
process.exit(1);
