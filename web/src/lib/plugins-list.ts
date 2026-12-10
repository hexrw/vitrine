// The Plugins view's list: which plugins show (the text filter, the marketplaces and the states),
// in what order, under which marketplace's heading, how many have an update, and how the view is
// remembered; plus what a plugin's page and dialogs work out before they ask the server. Plain data
// in, plain data out; loaded with the Skills page only.
import type {
  PluginContents,
  PluginInstallInfo,
  PluginMarketplace,
  PluginSummary,
  SkillDestination,
} from '@shared/types';
import { lastPart } from './skills-manage';

/** What the state filter offers: the three states, and "has an update". */
export type PluginStateFilter = 'update' | 'on' | 'off' | 'available';
export const PLUGIN_STATE_FILTERS: readonly PluginStateFilter[] = [
  'update',
  'on',
  'off',
  'available',
];

export interface PluginFilters {
  query: string;
  /** Marketplace names; none: every marketplace. */
  marketplaces: string[];
  /** States; none: every state. A plugin shows when it is in any of them. */
  states: PluginStateFilter[];
}

export interface PluginView {
  filters: PluginFilters;
  /** Marketplaces the owner folded. */
  collapsed: string[];
}

export const NO_PLUGIN_FILTERS: PluginFilters = { query: '', marketplaces: [], states: [] };
export const DEFAULT_PLUGIN_VIEW: PluginView = { filters: NO_PLUGIN_FILTERS, collapsed: [] };

/** The name a plugin is shown by: the one its author gave for display, else its name. */
export const pluginLabel = (p: Pick<PluginSummary, 'name' | 'displayName'>): string =>
  p.displayName ?? p.name;

const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

export const inState = (p: PluginSummary, state: PluginStateFilter): boolean =>
  state === 'update' ? p.update : p.state === state;

export const hasPluginFilters = (f: PluginFilters): boolean =>
  f.query.trim() !== '' || f.marketplaces.length > 0 || f.states.length > 0;

const words = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** The words a plugin is found by: its names, description, author, marketplace and tags. */
function rowText(p: PluginSummary): string {
  return [p.name, p.displayName, p.description, p.author, p.marketplace, p.category, ...p.tags]
    .filter((v): v is string => Boolean(v))
    .join('\n')
    .toLowerCase();
}

/** The plugins the filters let through, in the given order. */
export function filterPlugins(
  plugins: readonly PluginSummary[],
  filters: PluginFilters,
): PluginSummary[] {
  const w = words(filters.query);
  const markets = new Set(filters.marketplaces);
  return plugins.filter(
    (p) =>
      (markets.size === 0 || markets.has(p.marketplace)) &&
      (filters.states.length === 0 || filters.states.some((s) => inState(p, s))) &&
      (w.length === 0 || w.every((x) => rowText(p).includes(x))),
  );
}

/** By name, as shown. */
export const sortPlugins = (plugins: readonly PluginSummary[]): PluginSummary[] =>
  [...plugins].sort((a, b) => byName(pluginLabel(a), pluginLabel(b)) || byName(a.id, b.id));

/** How many plugins have an install behind their catalogue. */
export const updateCount = (plugins: readonly PluginSummary[]): number =>
  plugins.filter((p) => p.update).length;

/** How many plugins are in each state, filters aside. */
export function stateCounts(plugins: readonly PluginSummary[]): Record<PluginStateFilter, number> {
  const out: Record<PluginStateFilter, number> = { update: 0, on: 0, off: 0, available: 0 };
  for (const p of plugins) {
    out[p.state]++;
    if (p.update) out.update++;
  }
  return out;
}

export interface MarketplaceChoice {
  key: string;
  label: string;
  count: number;
}

/** Every marketplace that offers or installed a plugin, with how many, in the server's order. */
export function marketplaceChoices(
  plugins: readonly PluginSummary[],
  marketplaces: readonly PluginMarketplace[],
): MarketplaceChoice[] {
  const counts = new Map<string, number>();
  for (const p of plugins) counts.set(p.marketplace, (counts.get(p.marketplace) ?? 0) + 1);
  return marketplaces
    .filter((m) => (counts.get(m.name) ?? 0) > 0)
    .map((m) => ({ key: m.name, label: m.name, count: counts.get(m.name) ?? 0 }));
}

export interface PluginGroup {
  /** The marketplace's name. */
  key: string;
  marketplace: PluginMarketplace | null;
  plugins: PluginSummary[];
  /** Plugins in it with an update. */
  updates: number;
  collapsed: boolean;
}

/**
 * The sorted plugins under their marketplace's heading, marketplaces in the server's order (the
 * known ones first, by name). With `withEmpty`, a marketplace that offers nothing still has its
 * heading, so a catalogue that could not be read is seen.
 */
export function groupPlugins(
  sorted: readonly PluginSummary[],
  marketplaces: readonly PluginMarketplace[],
  collapsed: readonly string[],
  withEmpty = false,
): PluginGroup[] {
  const folded = new Set(collapsed);
  const byMarket = new Map<string, PluginSummary[]>();
  for (const p of sorted) {
    const list = byMarket.get(p.marketplace) ?? [];
    list.push(p);
    byMarket.set(p.marketplace, list);
  }
  const known = new Set(marketplaces.map((m) => m.name));
  const groups: PluginGroup[] = marketplaces.flatMap((m) => {
    const list = byMarket.get(m.name) ?? [];
    if (list.length === 0 && !(withEmpty && m.problem !== null)) return [];
    return [
      {
        key: m.name,
        marketplace: m,
        plugins: list,
        updates: updateCount(list),
        collapsed: folded.has(m.name),
      },
    ];
  });
  // A plugin of a marketplace the server did not list (an older server): its own heading.
  for (const [key, list] of byMarket) {
    if (known.has(key)) continue;
    groups.push({
      key,
      marketplace: null,
      plugins: list,
      updates: updateCount(list),
      collapsed: folded.has(key),
    });
  }
  return groups;
}

/** The ids the keys move through: every plugin in an open group, top to bottom. */
export const visiblePluginIds = (groups: readonly PluginGroup[]): string[] =>
  groups.flatMap((g) => (g.collapsed ? [] : g.plugins.map((p) => p.id)));

// ------------------------------------------------------------ its page

/** How many of a plugin's parts run code: hooks, MCP and language servers, monitors, executables. */
export const codeParts = (c: PluginContents): number =>
  c.hooks.length +
  c.mcpServers.length +
  c.lspServers.length +
  c.monitors.length +
  c.executables.length;

/** A link from a catalogue, opened only when it is a plain http(s) address; null otherwise. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  return /^https?:\/\/[^\s"'<>\\]+$/i.test(trimmed) ? trimmed : null;
}

/** About four characters to a token, as the Skills page estimates them. */
export const tokensOf = (chars: number): number => Math.round(chars / 4);

/** The project an install belongs to: the name Vitrine knows it by, else its folder's. */
export const installProject = (i: Pick<PluginInstallInfo, 'project' | 'projectPath'>) =>
  i.project ?? (i.projectPath ? lastPart(i.projectPath) : null);

/** A category and tags, each once. */
export const pluginTopics = (p: Pick<PluginSummary, 'category' | 'tags'>): string[] => [
  ...new Set([p.category, ...p.tags].filter((t): t is string => Boolean(t))),
];

/** The installs an update or a removal can act on: all but those managed settings made. */
export const ownInstalls = (p: PluginSummary): { install: PluginInstallInfo; index: number }[] =>
  p.installs.flatMap((install, index) => (install.scope === 'managed' ? [] : [{ install, index }]));

export type InstallScope = 'user' | 'project' | 'local';

export interface ScopeChoice {
  scope: InstallScope;
  /** A project's key; null for user. */
  project: string | null;
  checkout: number;
}

/** Whether an install already holds the plugin where `choice` would put it. */
export function installedThere(
  p: PluginSummary,
  choice: ScopeChoice,
  projects: readonly SkillDestination[],
): boolean {
  if (choice.scope === 'user') return p.installs.some((i) => i.scope === 'user');
  const path = projects.find((d) => d.key === choice.project)?.checkouts[choice.checkout];
  return p.installs.some((i) => i.scope === choice.scope && i.projectPath === path);
}

// ------------------------------------------------------------ remembering it

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** The view as stored ("vitrine.plugins.view"); anything unknown falls back to the default. */
export function parsePluginView(raw: string | null): PluginView {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = {};
  }
  const filters =
    data.filters && typeof data.filters === 'object' && !Array.isArray(data.filters)
      ? (data.filters as Record<string, unknown>)
      : {};
  return {
    filters: {
      query: typeof filters.query === 'string' ? filters.query : '',
      marketplaces: strings(filters.marketplaces),
      states: strings(filters.states).flatMap((s) => PLUGIN_STATE_FILTERS.filter((x) => x === s)),
    },
    collapsed: strings(data.collapsed),
  };
}

export const pluginViewWord = (view: PluginView): string => JSON.stringify(view);
