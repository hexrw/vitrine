import { describe, expect, test } from 'bun:test';
import type {
  PluginContents,
  PluginInstallInfo,
  PluginMarketplace,
  PluginSummary,
  SkillDestination,
} from '@shared/types';
import {
  codeParts,
  DEFAULT_PLUGIN_VIEW,
  filterPlugins,
  groupPlugins,
  hasPluginFilters,
  installedThere,
  installProject,
  marketplaceChoices,
  NO_PLUGIN_FILTERS,
  ownInstalls,
  type PluginView,
  parsePluginView,
  pluginLabel,
  pluginTopics,
  pluginViewWord,
  safeHref,
  sortPlugins,
  stateCounts,
  updateCount,
  visiblePluginIds,
} from './plugins-list';

function market(name: string, fields: Partial<PluginMarketplace> = {}): PluginMarketplace {
  return {
    name,
    source: 'github',
    from: `owner/${name}`,
    location: `/claude/plugins/marketplaces/${name}`,
    description: null,
    owner: null,
    updatedAt: null,
    autoUpdate: null,
    plugins: 0,
    problem: null,
    known: true,
    ...fields,
  };
}

function install(fields: Partial<PluginInstallInfo> = {}): PluginInstallInfo {
  return {
    scope: 'user',
    projectPath: null,
    version: '1.0.0',
    path: '/claude/plugins/cache/x/1.0.0',
    enabled: true,
    project: null,
    updatedAt: null,
    update: false,
    ...fields,
  };
}

function plugin(id: string, fields: Partial<PluginSummary> = {}): PluginSummary {
  const [name = id, marketplace = 'lantern'] = id.split('@');
  return {
    id,
    name,
    marketplace,
    displayName: null,
    description: `What ${name} does`,
    author: null,
    category: null,
    tags: [],
    version: null,
    homepage: null,
    repository: null,
    origin: { kind: 'path', path: `./plugins/${name}` },
    state: 'available',
    installs: [],
    update: false,
    listed: true,
    ...fields,
  };
}

const MARKETS = [market('lantern'), market('broken', { problem: 'unreadable' }), market('wick')];
const PLUGINS = [
  plugin('lamp-kit@lantern', {
    state: 'on',
    installs: [install({ update: true })],
    update: true,
    author: 'Lantern Works',
    tags: ['lamps'],
  }),
  plugin('quiet-kit@lantern', { state: 'off', installs: [install({ enabled: false })] }),
  plugin('beacon@wick', { displayName: 'Beacon tools', description: 'Signals ships' }),
  plugin('anchor@wick'),
];

describe('filters', () => {
  test('text, marketplaces and states, several states meaning any of them', () => {
    const ids = (f: Partial<typeof NO_PLUGIN_FILTERS>) =>
      filterPlugins(PLUGINS, { ...NO_PLUGIN_FILTERS, ...f }).map((p) => p.id);
    expect(ids({})).toHaveLength(4);
    expect(ids({ query: 'lantern works' })).toEqual(['lamp-kit@lantern']);
    expect(ids({ query: 'SHIPS' })).toEqual(['beacon@wick']);
    expect(ids({ query: 'lamps' })).toEqual(['lamp-kit@lantern']);
    expect(ids({ marketplaces: ['wick'] })).toEqual(['beacon@wick', 'anchor@wick']);
    expect(ids({ states: ['update'] })).toEqual(['lamp-kit@lantern']);
    expect(ids({ states: ['off', 'available'] })).toEqual([
      'quiet-kit@lantern',
      'beacon@wick',
      'anchor@wick',
    ]);
    expect(ids({ states: ['on'], marketplaces: ['wick'] })).toEqual([]);
    expect(hasPluginFilters(NO_PLUGIN_FILTERS)).toBe(false);
    expect(hasPluginFilters({ ...NO_PLUGIN_FILTERS, states: ['on'] })).toBe(true);
    expect(hasPluginFilters({ ...NO_PLUGIN_FILTERS, query: '  ' })).toBe(false);
  });

  test('the counts: states, updates and marketplaces', () => {
    expect(stateCounts(PLUGINS)).toEqual({ update: 1, on: 1, off: 1, available: 2 });
    expect(updateCount(PLUGINS)).toBe(1);
    expect(marketplaceChoices(PLUGINS, MARKETS)).toEqual([
      { key: 'lantern', label: 'lantern', count: 2 },
      { key: 'wick', label: 'wick', count: 2 },
    ]);
  });
});

describe('groups', () => {
  test('by marketplace in the server’s order, by the name shown, folded ones kept out of the keys', () => {
    const groups = groupPlugins(sortPlugins(PLUGINS), MARKETS, ['lantern']);
    expect(groups.map((g) => [g.key, g.plugins.map((p) => p.id), g.updates, g.collapsed])).toEqual([
      ['lantern', ['lamp-kit@lantern', 'quiet-kit@lantern'], 1, true],
      ['wick', ['anchor@wick', 'beacon@wick'], 0, false],
    ]);
    expect(visiblePluginIds(groups)).toEqual(['anchor@wick', 'beacon@wick']);
  });

  test('a marketplace whose catalogue could not be read keeps its heading; an unknown one gets its own', () => {
    const stray = plugin('lost@gone', { state: 'off', installs: [install()] });
    const groups = groupPlugins([...PLUGINS, stray], MARKETS, [], true);
    expect(groups.map((g) => [g.key, g.plugins.length, g.marketplace?.problem ?? null])).toEqual([
      ['lantern', 2, null],
      ['broken', 0, 'unreadable'],
      ['wick', 2, null],
      ['gone', 1, null],
    ]);
  });
});

describe('a plugin’s page', () => {
  test('its label, its links and the parts that run code', () => {
    expect(pluginLabel(PLUGINS[2] as PluginSummary)).toBe('Beacon tools');
    expect(pluginLabel(PLUGINS[0] as PluginSummary)).toBe('lamp-kit');
    expect(safeHref('https://lamps.example/docs')).toBe('https://lamps.example/docs');
    expect(safeHref('http://lamps.example')).toBe('http://lamps.example');
    for (const bad of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,x',
      '//x',
      null,
    ]) {
      expect(safeHref(bad)).toBeNull();
    }
    const contents: PluginContents = {
      from: 'catalogue',
      path: '/m/plugins/lamp-kit',
      name: 'lamp-kit',
      skills: [],
      agents: [],
      hooks: [{ event: 'SessionStart', matcher: null, type: 'command', run: 'echo hi' }],
      mcpServers: [
        { name: 'beacon', transport: 'stdio', command: 'node', args: [], url: null, env: [] },
      ],
      lspServers: [],
      monitors: [],
      executables: ['lamp'],
      listingChars: 0,
      problems: [],
    };
    expect(codeParts(contents)).toBe(3);
  });

  test('installs it can act on, and whether one is already where an install would go', () => {
    const projects: SkillDestination[] = [
      {
        key: 'project:p1',
        kind: 'project',
        name: 'shop',
        checkouts: ['/work/shop', '/work/shop-2'],
      },
    ];
    const p = plugin('lamp-kit@lantern', {
      installs: [
        install({ scope: 'managed' }),
        install({ scope: 'local', projectPath: '/work/shop' }),
      ],
    });
    expect(ownInstalls(p).map((x) => [x.install.scope, x.index])).toEqual([['local', 1]]);
    expect(installProject({ project: 'shop', projectPath: '/work/shop-2' })).toBe('shop');
    expect(installProject({ project: null, projectPath: '/work/garden/' })).toBe('garden');
    expect(installProject({ project: null, projectPath: null })).toBeNull();
    expect(pluginTopics({ category: 'tools', tags: ['lamps', 'tools'] })).toEqual([
      'tools',
      'lamps',
    ]);
    expect(installedThere(p, { scope: 'user', project: null, checkout: 0 }, projects)).toBe(false);
    expect(
      installedThere(p, { scope: 'local', project: 'project:p1', checkout: 0 }, projects),
    ).toBe(true);
    expect(
      installedThere(p, { scope: 'local', project: 'project:p1', checkout: 1 }, projects),
    ).toBe(false);
    expect(
      installedThere(p, { scope: 'project', project: 'project:p1', checkout: 0 }, projects),
    ).toBe(false);
  });
});

describe('remembering the view', () => {
  test('round trip; anything unknown falls back', () => {
    const view: PluginView = {
      filters: { query: 'lamp', marketplaces: ['wick'], states: ['update', 'on'] },
      collapsed: ['lantern'],
    };
    expect(parsePluginView(pluginViewWord(view))).toEqual(view);
    expect(parsePluginView(null)).toEqual(DEFAULT_PLUGIN_VIEW);
    expect(parsePluginView('not json')).toEqual(DEFAULT_PLUGIN_VIEW);
    expect(
      parsePluginView(JSON.stringify({ filters: { states: ['loud', 'off'], query: 3 } })),
    ).toEqual({ filters: { query: '', marketplaces: [], states: ['off'] }, collapsed: [] });
  });
});
