// The Skills page's Plugins view (src/shared/types.ts, plugins): the marketplaces Claude Code knows
// and what they offer, one plugin and what it brings, and the changes, each run through Claude
// Code's own command (src/core/plugin-commands.ts). Mounted by skillRoutes, under /api/skills, so
// every request has the skills' checks: this server's name and pages, and for a change the
// per-install token from this machine directly. A plugin is named by an id the server finds in
// its own listing, a marketplace by a name it knows, a project by a key of its own; nothing else
// from a request reaches the command line.
import type { Context, Hono } from 'hono';
import {
  claudeProgram,
  type PluginCommand,
  PluginCommandError,
  runPluginCommand,
} from '../core/plugin-commands.ts';
import { parsePluginId, pluginContents, readPlugins, validName } from '../core/plugins.ts';
import { findSkills, type SkillPlaces } from '../core/skills.ts';
import { skillDestinations } from '../core/skills-manage.ts';
import type {
  PluginActionResponse,
  PluginResponse,
  PluginSummary,
  PluginsResponse,
} from '../shared/types.ts';

const SCOPES = ['user', 'project', 'local'] as const;

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await c.req.json();
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const index = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1000 ? v : null;

export function pluginRoutes(app: Hono, places: () => SkillPlaces): void {
  const projects = (where: SkillPlaces) =>
    skillDestinations(where).filter((d) => d.kind === 'project');

  /** The plugin `:id` names, from the listing as it is now; null when it is not there. */
  const lookup = (c: Context, where: SkillPlaces) => {
    const id = c.req.param('id') ?? '';
    if (!parsePluginId(id)) return null;
    const listing = readPlugins(where);
    const plugin = listing.plugins.find((p) => p.id === id);
    return plugin ? { listing, plugin } : null;
  };

  /** Runs a change and answers what it did, with the plugin as it is afterwards. */
  const run = async (c: Context, where: SkillPlaces, id: string | null, command: PluginCommand) => {
    try {
      const done = await runPluginCommand(where, command);
      const after: PluginSummary | null = id
        ? (readPlugins(where).plugins.find((p) => p.id === id) ?? null)
        : null;
      return c.json({ ...done, plugin: after } satisfies PluginActionResponse);
    } catch (error) {
      if (error instanceof PluginCommandError)
        return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  app.get('/api/skills/plugins', (c) => {
    const where = places();
    const { marketplaces, plugins } = readPlugins(where);
    return c.json({
      marketplaces,
      plugins,
      projects: projects(where),
      command: claudeProgram(),
      now: Date.now(),
    } satisfies PluginsResponse);
  });

  app.get('/api/skills/plugins/:id', (c) => {
    const where = places();
    const found = lookup(c, where);
    if (!found) return c.json({ error: 'no such plugin' }, 404);
    const { contents, readme } = pluginContents(
      found.listing,
      found.plugin.id,
      findSkills(where).skills,
    );
    return c.json({
      plugin: found.plugin,
      marketplace:
        found.listing.marketplaces.find((m) => m.name === found.plugin.marketplace) ?? null,
      contents,
      readme,
      now: Date.now(),
    } satisfies PluginResponse);
  });

  app.post('/api/skills/plugins/:id/install', async (c) => {
    const where = places();
    const found = lookup(c, where);
    if (!found) return c.json({ error: 'no such plugin' }, 404);
    const { plugin } = found;
    const market = found.listing.marketplaces.find((m) => m.name === plugin.marketplace);
    if (!plugin.listed || !market?.known) {
      return c.json({ error: 'its marketplace no longer offers it' }, 409);
    }
    const b = await body(c);
    const scope = SCOPES.find((s) => s === b.scope);
    if (!scope) return c.json({ error: 'expected a scope: user, project or local' }, 400);
    let cwd: string | null = null;
    if (scope !== 'user') {
      const project = projects(where).find((p) => p.key === b.project);
      const checkout = project?.checkouts[index(b.checkout ?? 0) ?? -1];
      if (!project || !checkout) return c.json({ error: 'not a project Vitrine knows' }, 400);
      cwd = checkout;
    }
    return run(c, where, plugin.id, {
      action: 'install',
      args: ['plugin', 'install', plugin.id, '--scope', scope, '--json'],
      cwd,
    });
  });

  for (const action of ['update', 'uninstall'] as const) {
    app.post(`/api/skills/plugins/:id/${action}`, async (c) => {
      const where = places();
      const found = lookup(c, where);
      if (!found) return c.json({ error: 'no such plugin' }, 404);
      const { plugin } = found;
      const at = index((await body(c)).install);
      const install = at === null ? undefined : plugin.installs[at];
      if (!install) return c.json({ error: 'no such install of it' }, 400);
      const scope = SCOPES.find((s) => s === install.scope);
      if (!scope) {
        return c.json({ error: 'your organisation’s managed settings installed it' }, 409);
      }
      if (action === 'update' && !plugin.listed) {
        return c.json({ error: 'its marketplace no longer offers it' }, 409);
      }
      if (scope !== 'user' && !install.projectPath) {
        return c.json({ error: 'its record names no project folder' }, 409);
      }
      return run(c, where, plugin.id, {
        action,
        args: ['plugin', action, plugin.id, '--scope', scope, '--json'],
        cwd: scope === 'user' ? null : install.projectPath,
      });
    });
  }

  app.post('/api/skills/marketplaces/:name/refresh', (c) => {
    const where = places();
    const name = c.req.param('name') ?? '';
    const known = validName(name)
      ? readPlugins(where).marketplaces.find((m) => m.name === name && m.known)
      : undefined;
    if (!known) return c.json({ error: 'no such marketplace' }, 404);
    return run(c, where, null, {
      action: 'refresh',
      args: ['plugin', 'marketplace', 'update', known.name, '--json'],
      cwd: null,
    });
  });
}
