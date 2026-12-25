// The Plugins view's server side (src/core/plugins.ts, src/core/plugin-commands.ts,
// src/server/plugin-routes.ts) on a temporary Claude folder with invented marketplaces: what each
// marketplace offers, a catalogue that does not parse, an install whose marketplace is gone; which
// plugins are on, off, behind the catalogue or not installed (a plugin no enabledPlugins entry
// names is off, in the Skills listing too); what a plugin brings (skills and their listing size,
// commands, agents, hooks, MCP and language servers, executables, a README), with the marketplace
// entry applied and paths that leave the plugin refused; and the changes through a fake `claude`
// (tests/fake-claude-plugin.ts): the exact arguments and folder, what a failing command printed,
// and nothing run without the token, for a name that is not one, or for a scope that is not one.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { open } from '../src/core/db.ts';
import { parsePluginId, pluginContents, readPlugins } from '../src/core/plugins.ts';
import { findSkills, type SkillPlaces, skillIndex } from '../src/core/skills.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  PluginActionResponse,
  PluginResponse,
  PluginSummary,
  PluginsResponse,
} from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-plugins-')));
process.env.VITRINE_HOME = join(root, 'data');
const home = join(root, 'home');
process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
mkdirSync(home, { recursive: true });

const claude = join(root, 'claude');
const lantern = join(root, 'markets', 'lantern');
const shop = join(root, 'work', 'shop');
const managedSettings = join(root, 'managed-settings.json');
const log = join(root, 'plugin.log');
const db = open();

// The fake claude, as the server finds it: VITRINE_SESSION_CLAUDE.
const fake = join(root, 'bin', 'claude');
mkdirSync(dirname(fake), { recursive: true });
writeFileSync(
  fake,
  `#!/bin/sh\nexec "${process.execPath}" "${resolve(import.meta.dir, 'fake-claude-plugin.ts')}" "$@"\n`,
);
chmodSync(fake, 0o755);
process.env.VITRINE_SESSION_CLAUDE = fake;
process.env.FAKE_PLUGIN_LOG = log;

const places: SkillPlaces = {
  claude,
  managed: null,
  vitrine: [],
  projects: [{ id: 'p-shop', name: 'shop', roots: [shop] }],
  managedSettings,
};

function put(path: string, content: string | object): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
}
const skillFile = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\nDo it.\n`;
const PINNED = 'a'.repeat(40);
/** As a plugin writes it: Claude Code fills in the variable. */
const SERVER_JS = `\${CLAUDE_PLUGIN_ROOT}/server.js`;

/** A fresh machine for every test: the changes alter it. */
beforeEach(() => {
  for (const dir of ['claude', 'markets', 'work', 'outside']) {
    rmSync(join(root, dir), { recursive: true, force: true });
  }
  rmSync(log, { force: true });
  rmSync(managedSettings, { force: true });
  mkdirSync(shop, { recursive: true });

  // lamp-kit: a skill, a command, an agent, a hook, two MCP servers, a language server, a monitor,
  // an executable and a README; the catalogue has 1.1.0, 1.0.0 is installed and on.
  const lamp = join(lantern, 'plugins', 'lamp-kit');
  put(join(lamp, '.claude-plugin', 'plugin.json'), {
    name: 'lamp-kit',
    version: '1.1.0',
    description: 'Lamp care, from the manifest',
    author: { name: 'Lantern Works' },
  });
  put(join(lamp, 'skills', 'trim-wick', 'SKILL.md'), skillFile('trim-wick', 'Trims the wick.'));
  put(join(lamp, 'commands', 'polish.md'), '---\ndescription: Polishes the glass.\n---\nPolish.\n');
  put(join(lamp, 'agents', 'keeper.md'), '---\nname: keeper\ndescription: Keeps the lamp.\n---\n');
  put(join(lamp, 'hooks', 'hooks.json'), {
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: 'echo lamp-lit' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './bin/check' }] }],
    },
  });
  put(join(lamp, '.mcp.json'), {
    mcpServers: {
      beacon: {
        command: 'node',
        args: [SERVER_JS],
        env: { BEACON_TOKEN: 'secret-value' },
      },
      harbour: {
        type: 'http',
        url: 'https://harbour.example/mcp',
        headers: { Authorization: 'x' },
      },
    },
  });
  put(join(lamp, '.lsp.json'), {
    wickls: { command: 'wickls', extensionToLanguage: { '.wick': 'wick' } },
  });
  put(join(lamp, 'monitors', 'monitors.json'), [
    { name: 'oil', command: './bin/oil-level', description: 'Oil level' },
  ]);
  put(join(lamp, 'bin', 'lamp'), '#!/bin/sh\n');
  put(join(lamp, 'README.md'), '# Lamp kit\n\nKeeps lamps lit.\n');
  // quiet-kit: installed, but no settings file names it.
  const quiet = join(lantern, 'plugins', 'quiet-kit');
  put(join(quiet, '.claude-plugin', 'plugin.json'), { name: 'quiet-kit', version: '0.1.0' });
  put(join(quiet, 'skills', 'hush', 'SKILL.md'), skillFile('hush', 'Hushes the room.'));
  // stray-kit: its manifest points out of the plugin, and through a link that leads out.
  const stray = join(lantern, 'plugins', 'stray-kit');
  put(join(stray, '.claude-plugin', 'plugin.json'), {
    name: 'stray-kit',
    skills: ['./../lamp-kit/skills'],
    hooks: './hooks/elsewhere.json',
    commands: '../escape.md',
  });
  put(join(root, 'outside', 'elsewhere.json'), { hooks: {} });
  mkdirSync(join(stray, 'hooks'), { recursive: true });
  symlinkSync(join(root, 'outside', 'elsewhere.json'), join(stray, 'hooks', 'elsewhere.json'));
  // entry-kit: no plugin.json, so its entry is its manifest, hooks and servers included.
  put(
    join(lantern, 'plugins', 'entry-kit', 'skills', 'glow', 'SKILL.md'),
    skillFile('glow', 'Glows.'),
  );
  // strict-kit: plugin.json and a non-strict entry that adds components: Claude Code refuses it.
  put(join(lantern, 'plugins', 'strict-kit', '.claude-plugin', 'plugin.json'), {
    name: 'strict-kit',
  });
  put(join(lantern, '.claude-plugin', 'marketplace.json'), {
    name: 'lantern-market',
    description: 'Invented plugins for lamps',
    owner: { name: 'Lantern Works' },
    plugins: [
      {
        name: 'lamp-kit',
        source: './plugins/lamp-kit',
        description: 'Lamp care: a skill, hooks and servers',
        category: 'tools',
        tags: ['lamps'],
      },
      { name: 'quiet-kit', source: './plugins/quiet-kit', defaultEnabled: false },
      { name: 'stray-kit', source: './plugins/stray-kit' },
      {
        name: 'entry-kit',
        source: './plugins/entry-kit',
        hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo bye' }] }] },
        mcpServers: { glowd: { command: 'glowd' } },
      },
      {
        name: 'strict-kit',
        source: './plugins/strict-kit',
        strict: false,
        commands: ['./commands/x.md'],
      },
      {
        name: 'wick-tools',
        source: { source: 'github', repo: 'lantern/wick-tools', ref: 'main' },
        description: 'Fetched from a repository',
        version: '2.0.0',
        author: { name: 'Wick Co' },
        homepage: 'https://wick.example',
      },
      {
        name: 'pinned-kit',
        source: { source: 'url', url: 'https://git.example/pinned.git', sha: PINNED },
      },
      { name: 'ghost-kit', source: './plugins/ghost-kit', description: 'Its folder is missing' },
      { name: 'escape-kit', source: './../outside' },
      { name: 'bad name!', source: './plugins/lamp-kit' },
    ],
  });
  put(join(root, 'markets', 'broken', '.claude-plugin', 'marketplace.json'), '{ not json');

  put(join(claude, 'plugins', 'known_marketplaces.json'), {
    'lantern-market': {
      source: { source: 'directory', path: lantern },
      installLocation: lantern,
      lastUpdated: '2026-12-01T10:00:00.000Z',
    },
    'broken-market': {
      source: { source: 'directory', path: join(root, 'markets', 'broken') },
      installLocation: join(root, 'markets', 'broken'),
      lastUpdated: '2026-12-01T10:00:00.000Z',
    },
  });
  // The installs: lamp-kit 1.0.0, quiet-kit, pinned-kit at another commit, one from a marketplace
  // no longer known.
  const cache = (market: string, name: string, version: string) =>
    join(claude, 'plugins', 'cache', market, name, version);
  put(
    join(cache('lantern-market', 'lamp-kit', '1.0.0'), 'skills', 'trim-wick', 'SKILL.md'),
    skillFile('trim-wick', 'Trims the wick.'),
  );
  put(join(cache('lantern-market', 'lamp-kit', '1.0.0'), '.claude-plugin', 'plugin.json'), {
    name: 'lamp-kit',
    version: '1.0.0',
  });
  put(
    join(cache('lantern-market', 'quiet-kit', '0.1.0'), 'skills', 'hush', 'SKILL.md'),
    skillFile('hush', 'Hushes the room.'),
  );
  put(join(cache('lantern-market', 'quiet-kit', '0.1.0'), '.claude-plugin', 'plugin.json'), {
    name: 'quiet-kit',
    version: '0.1.0',
  });
  put(
    join(cache('lantern-market', 'pinned-kit', '0123456789ab'), 'skills', 'pin', 'SKILL.md'),
    skillFile('pin', 'Pins.'),
  );
  put(
    join(cache('gone-market', 'orphan-kit', '1.0.0'), 'skills', 'lost', 'SKILL.md'),
    skillFile('lost', 'Lost.'),
  );
  const at = '2026-11-01T10:00:00.000Z';
  put(join(claude, 'plugins', 'installed_plugins.json'), {
    version: 2,
    plugins: {
      'lamp-kit@lantern-market': [
        {
          scope: 'user',
          installPath: cache('lantern-market', 'lamp-kit', '1.0.0'),
          version: '1.0.0',
          installedAt: at,
          lastUpdated: at,
        },
      ],
      'quiet-kit@lantern-market': [
        {
          scope: 'user',
          installPath: cache('lantern-market', 'quiet-kit', '0.1.0'),
          version: '0.1.0',
          installedAt: at,
          lastUpdated: at,
        },
      ],
      'pinned-kit@lantern-market': [
        {
          scope: 'project',
          projectPath: shop,
          installPath: cache('lantern-market', 'pinned-kit', '0123456789ab'),
          version: '0123456789ab',
          installedAt: at,
          lastUpdated: at,
          gitCommitSha: 'b'.repeat(40),
        },
      ],
      'orphan-kit@gone-market': [
        {
          scope: 'user',
          installPath: cache('gone-market', 'orphan-kit', '1.0.0'),
          version: '1.0.0',
          installedAt: at,
          lastUpdated: at,
        },
      ],
    },
  });
  put(join(claude, 'settings.json'), {
    enabledPlugins: { 'lamp-kit@lantern-market': true, 'orphan-kit@gone-market': false },
  });
  put(join(shop, '.claude', 'settings.json'), {
    enabledPlugins: { 'pinned-kit@lantern-market': true },
  });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const listing = () => readPlugins(places);
const plugin = (id: string): PluginSummary => {
  const p = listing().plugins.find((x) => x.id === id);
  if (!p) throw new Error(`no plugin ${id}`);
  return p;
};
const ran = (): { argv: string[]; cwd: string }[] =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
    : [];

describe('a plugin no settings file names', () => {
  test('is off, as Claude Code reads it; managed settings decide over the rest', () => {
    const source = (id: string) => findSkills(places).sources.find((s) => s.key === `plugin:${id}`);
    expect(source('quiet-kit@lantern-market')?.plugin?.enabled).toBeNull();
    const index = skillIndex(db, places);
    const hush = [...index.summaries.values()].find((s) => s.invocation === 'quiet-kit:hush');
    expect(hush?.off).toBe(true);
    expect(hush?.listingChars).toBe(0);
    const trim = [...index.summaries.values()].find((s) => s.invocation === 'lamp-kit:trim-wick');
    expect(trim?.off).toBe(false);
    expect(plugin('quiet-kit@lantern-market').state).toBe('off');

    put(managedSettings, {
      enabledPlugins: { 'quiet-kit@lantern-market': true, 'lamp-kit@lantern-market': false },
    });
    expect(source('quiet-kit@lantern-market')?.plugin?.enabled).toBe(true);
    expect(source('lamp-kit@lantern-market')?.plugin?.enabled).toBe(false);
    expect(plugin('lamp-kit@lantern-market').state).toBe('off');
  });
});

describe('the marketplaces and what they offer', () => {
  test('each marketplace with its catalogue, a broken one, and one only an install names', () => {
    const { marketplaces } = listing();
    expect(marketplaces.map((m) => [m.name, m.known, m.problem, m.plugins])).toEqual([
      ['broken-market', true, 'unreadable', 0],
      ['lantern-market', true, null, 9],
      ['gone-market', false, 'missing', 0],
    ]);
    expect(marketplaces[1]).toMatchObject({
      source: 'directory',
      from: lantern,
      location: lantern,
      description: 'Invented plugins for lamps',
      owner: 'Lantern Works',
      updatedAt: Date.parse('2026-12-01T10:00:00.000Z'),
    });
  });

  test('each plugin’s state, version, origin and whether an install is behind', () => {
    const plugins = listing().plugins;
    expect(plugins.map((p) => `${p.id} ${p.state}${p.update ? ' update' : ''}`)).toEqual([
      'orphan-kit@gone-market off',
      'entry-kit@lantern-market available',
      'escape-kit@lantern-market available',
      'ghost-kit@lantern-market available',
      'lamp-kit@lantern-market on update',
      'pinned-kit@lantern-market on update',
      'quiet-kit@lantern-market off',
      'stray-kit@lantern-market available',
      'strict-kit@lantern-market available',
      'wick-tools@lantern-market available',
    ]);
    const lamp = plugin('lamp-kit@lantern-market');
    expect(lamp).toMatchObject({
      version: '1.1.0',
      description: 'Lamp care: a skill, hooks and servers',
      author: 'Lantern Works',
      category: 'tools',
      tags: ['lamps'],
      origin: { kind: 'path', path: './plugins/lamp-kit' },
      listed: true,
    });
    expect(lamp.installs).toEqual([
      expect.objectContaining({ scope: 'user', version: '1.0.0', enabled: true, update: true }),
    ]);
    expect(plugin('pinned-kit@lantern-market').installs[0]).toMatchObject({
      scope: 'project',
      project: 'shop',
      enabled: true,
      update: true,
    });
    expect(plugin('wick-tools@lantern-market')).toMatchObject({
      version: '2.0.0',
      author: 'Wick Co',
      homepage: 'https://wick.example',
      origin: { kind: 'github', repo: 'lantern/wick-tools', ref: 'main' },
    });
    expect(plugin('orphan-kit@gone-market')).toMatchObject({ listed: false, update: false });
    expect(parsePluginId('lamp-kit@lantern-market')).toEqual({
      name: 'lamp-kit',
      marketplace: 'lantern-market',
    });
    for (const bad of ['-x@m', 'a@b@c', 'a', '../a@m', 'a@..', 'a b@m', 'a@m;rm']) {
      expect(parsePluginId(bad)).toBeNull();
    }
  });
});

describe('what a plugin brings', () => {
  const contents = (id: string) => {
    const l = listing();
    return pluginContents(l, id, findSkills(places).skills);
  };

  test('its skills and their listing size, commands, agents, and what runs code', () => {
    const { contents: c, readme } = contents('lamp-kit@lantern-market');
    expect(c?.from).toBe('catalogue');
    expect(c?.skills.map((s) => [s.invocation, s.kind, s.description])).toEqual([
      ['lamp-kit:trim-wick', 'skill', 'Trims the wick.'],
      ['lamp-kit:polish', 'command', 'Polishes the glass.'],
    ]);
    expect(c?.listingChars).toBe('Trims the wick.'.length + 'Polishes the glass.'.length);
    // The installed skill links to its page on the Skills page.
    const installed = findSkills(places).skills.find((s) => s.invocation === 'lamp-kit:trim-wick');
    expect(c?.skills[0]?.skillId).toBe(installed?.id ?? 'missing');
    expect(c?.agents).toEqual([{ name: 'keeper', description: 'Keeps the lamp.' }]);
    expect(c?.hooks).toEqual([
      { event: 'SessionStart', matcher: null, type: 'command', run: 'echo lamp-lit' },
      { event: 'PreToolUse', matcher: 'Bash', type: 'command', run: './bin/check' },
    ]);
    expect(c?.mcpServers).toEqual([
      {
        name: 'beacon',
        transport: 'stdio',
        command: 'node',
        args: [SERVER_JS],
        url: null,
        env: ['BEACON_TOKEN'],
      },
      {
        name: 'harbour',
        transport: 'http',
        command: null,
        args: [],
        url: 'https://harbour.example/mcp',
        env: ['Authorization'],
      },
    ]);
    expect(JSON.stringify(c)).not.toContain('secret-value');
    expect(c?.lspServers.map((s) => [s.name, s.command])).toEqual([['wickls', 'wickls']]);
    expect(c?.monitors.map((s) => [s.name, s.command, s.transport])).toEqual([
      ['oil', './bin/oil-level', 'always'],
    ]);
    expect(c?.executables).toEqual(['lamp']);
    expect(c?.problems).toEqual([]);
    expect(readme).toContain('Keeps lamps lit.');
  });

  test('without plugin.json its entry is the manifest; a non-strict entry that adds parts is refused', () => {
    const entry = contents('entry-kit@lantern-market').contents;
    expect(entry?.skills.map((s) => s.invocation)).toEqual(['entry-kit:glow']);
    expect(entry?.hooks).toEqual([
      { event: 'Stop', matcher: null, type: 'command', run: 'echo bye' },
    ]);
    expect(entry?.mcpServers.map((s) => s.name)).toEqual(['glowd']);
    expect(contents('strict-kit@lantern-market').contents?.problems).toEqual([
      'both plugin.json and the marketplace entry declare commands: Claude Code does not load it',
    ]);
  });

  test('paths that lead out of the plugin are not followed; a remote one is known only once installed', () => {
    const stray = contents('stray-kit@lantern-market').contents;
    expect(stray?.skills).toEqual([]);
    expect(stray?.hooks).toEqual([]);
    expect(stray?.problems).toEqual([
      'skills: ./../lamp-kit/skills is not a path inside the plugin',
      'commands: ../escape.md is not a path inside the plugin',
      'hooks: ./hooks/elsewhere.json leads out of the plugin',
    ]);
    expect(contents('escape-kit@lantern-market').contents).toBeNull();
    expect(contents('wick-tools@lantern-market').contents).toBeNull();
    // Installed from a marketplace no longer known: read from the installed copy.
    const orphan = contents('orphan-kit@gone-market').contents;
    expect(orphan?.from).toBe('install');
    expect(orphan?.skills.map((s) => s.invocation)).toEqual(['orphan-kit:lost']);
  });
});

describe('the API', () => {
  const TOKEN = 'c'.repeat(64);
  const app = createApp({
    db,
    hub: new ChangeHub(1),
    webRoot: join(root, 'web'),
    findSession: async () => null,
    skillPlaces: () => places,
    skillToken: () => TOKEN,
  });
  const local = { requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 1 }) };
  const call = (
    method: string,
    path: string,
    { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {},
  ) =>
    app.request(
      path,
      {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      local as unknown as Record<string, unknown>,
    );
  const signed = { 'X-Vitrine-Token': TOKEN };
  const path = (id: string) => `/api/skills/plugins/${encodeURIComponent(id)}`;
  const records = () =>
    JSON.parse(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8')).plugins;
  const userSettings = () => JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8'));

  test('the listing, one plugin, and a name that is not one', async () => {
    const list = (await (await call('GET', '/api/skills/plugins')).json()) as PluginsResponse;
    expect(list.marketplaces.map((m) => m.name)).toEqual([
      'broken-market',
      'lantern-market',
      'gone-market',
    ]);
    expect(list.plugins).toHaveLength(10);
    expect(list.projects.map((p) => p.key)).toEqual(['project:p-shop']);
    expect(list.command).toBe(fake);
    const one = (await (
      await call('GET', path('lamp-kit@lantern-market'))
    ).json()) as PluginResponse;
    expect(one.plugin.id).toBe('lamp-kit@lantern-market');
    expect(one.marketplace?.name).toBe('lantern-market');
    expect(one.contents?.hooks).toHaveLength(2);
    expect((await call('GET', path('nothing@lantern-market'))).status).toBe(404);
    expect((await call('GET', path('../x@lantern-market'))).status).toBe(404);
    // A skill's own routes still answer.
    expect((await call('GET', '/api/skills')).status).toBe(200);
  });

  test('nothing runs without the token, for a name that is not one, or a scope that is not one', async () => {
    const attempts = [
      call('POST', `${path('wick-tools@lantern-market')}/install`, { body: { scope: 'user' } }),
      call('POST', `${path('wick-tools@lantern-market')}/install`, {
        body: { scope: 'user' },
        headers: { 'X-Vitrine-Token': 'd'.repeat(64) },
      }),
      call('POST', `${path('lamp-kit@lantern-market')}/uninstall`, { body: { install: 0 } }),
      call('POST', '/api/skills/marketplaces/lantern-market/refresh'),
    ];
    for (const r of await Promise.all(attempts)) expect(r.status).toBe(403);
    const refused = [
      [`${path('--help@lantern-market')}/install`, { scope: 'user' }, 404],
      [`${path('nothing@lantern-market')}/install`, { scope: 'user' }, 404],
      [`${path('wick-tools@lantern-market')}/install`, { scope: 'everywhere' }, 400],
      [`${path('wick-tools@lantern-market')}/install`, { scope: 'project', project: '/tmp' }, 400],
      [`${path('orphan-kit@gone-market')}/install`, { scope: 'user' }, 409],
      [`${path('lamp-kit@lantern-market')}/uninstall`, { install: 3 }, 400],
      [`${path('lamp-kit@lantern-market')}/update`, { install: '0' }, 400],
      ['/api/skills/marketplaces/--all/refresh', {}, 404],
      ['/api/skills/marketplaces/gone-market/refresh', {}, 404],
    ] as const;
    for (const [url, body, status] of refused) {
      expect((await call('POST', url, { body, headers: signed })).status).toBe(status);
    }
    expect(ran()).toEqual([]);
    expect(records()['wick-tools@lantern-market']).toBeUndefined();
  });

  test('install, update and uninstall through claude, with the exact arguments and folder', async () => {
    const install = (await (
      await call('POST', `${path('lamp-kit@lantern-market')}/install`, {
        body: { scope: 'local', project: 'project:p-shop' },
        headers: signed,
      })
    ).json()) as PluginActionResponse;
    expect(install).toMatchObject({
      ok: true,
      action: 'install',
      message: 'Successfully installed plugin: lamp-kit@lantern-market (scope: local)',
      command: 'claude plugin install lamp-kit@lantern-market --scope local --json',
    });
    expect(ran()).toEqual([
      {
        argv: ['plugin', 'install', 'lamp-kit@lantern-market', '--scope', 'local', '--json'],
        cwd: shop,
      },
    ]);
    expect(install.plugin?.installs.map((i) => [i.scope, i.version, i.enabled])).toEqual([
      ['user', '1.0.0', true],
      ['local', '1.1.0', true],
    ]);
    expect(
      JSON.parse(readFileSync(join(shop, '.claude', 'settings.local.json'), 'utf8')).enabledPlugins,
    ).toEqual({ 'lamp-kit@lantern-market': true });

    const update = (await (
      await call('POST', `${path('lamp-kit@lantern-market')}/update`, {
        body: { install: 0 },
        headers: signed,
      })
    ).json()) as PluginActionResponse;
    expect(update).toMatchObject({ ok: true, from: '1.0.0', to: '1.1.0' });
    expect(ran()[1]).toEqual({
      argv: ['plugin', 'update', 'lamp-kit@lantern-market', '--scope', 'user', '--json'],
      cwd: home,
    });
    expect(update.plugin?.update).toBe(false);

    const removed = (await (
      await call('POST', `${path('lamp-kit@lantern-market')}/uninstall`, {
        body: { install: 1 },
        headers: signed,
      })
    ).json()) as PluginActionResponse;
    expect(removed).toMatchObject({ ok: true, action: 'uninstall' });
    expect(ran()[2]).toEqual({
      argv: ['plugin', 'uninstall', 'lamp-kit@lantern-market', '--scope', 'local', '--json'],
      cwd: shop,
    });
    expect(removed.plugin?.installs.map((i) => i.scope)).toEqual(['user']);
    expect(userSettings().enabledPlugins['lamp-kit@lantern-market']).toBe(true);

    const refreshed = (await (
      await call('POST', '/api/skills/marketplaces/lantern-market/refresh', { headers: signed })
    ).json()) as PluginActionResponse;
    expect(refreshed).toMatchObject({
      ok: true,
      action: 'refresh',
      command: 'claude plugin marketplace update lantern-market --json',
    });
    expect(ran()[3]?.argv).toEqual(['plugin', 'marketplace', 'update', 'lantern-market', '--json']);
  });

  test('a command that fails answers what it printed, and changes nothing', async () => {
    const before = readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8');
    const failed = (await (
      await call('POST', `${path('ghost-kit@lantern-market')}/install`, {
        body: { scope: 'user' },
        headers: signed,
      })
    ).json()) as PluginActionResponse;
    expect(failed.ok).toBe(false);
    expect(failed.message).toBe(
      `Source path does not exist: ${join(lantern, 'plugins', 'ghost-kit')}`,
    );
    expect(failed.output).toContain('✘ Failed to install plugin "ghost-kit@lantern-market"');
    expect(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8')).toBe(before);
    // A project install whose folder is gone: refused before anything runs.
    rmSync(shop, { recursive: true, force: true });
    const gone = await call('POST', `${path('pinned-kit@lantern-market')}/uninstall`, {
      body: { install: 0 },
      headers: signed,
    });
    expect(gone.status).toBe(409);
    expect(ran().map((r) => r.argv[1])).toEqual(['install']);
  });
});
