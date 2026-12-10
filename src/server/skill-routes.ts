// The Skills page's endpoints (src/shared/types.ts, skills): every Claude Code skill on this
// machine, one skill, one file of its folder, a search of their text; and the few changes the
// owner makes: a skill's switch, a copy or a move, a delete into Vitrine's skills trash and a
// restore from it. The Plugins view's endpoints (plugin-routes.ts) are mounted here too. Skill text is the owner's own and may be private, so every request must also
// name this server in its Host header (a page that rebinds its own name to 127.0.0.1 cannot) and
// come from this server's own pages (Origin, when sent, is this server; a browser's
// Sec-Fetch-Site is not cross-site).
//
// The changes rewrite what steers every Claude session, so a POST or DELETE must also come from
// this machine directly (a loopback peer, no proxy headers), come from this server's own page
// (Sec-Fetch-Site same-origin or none) and carry the per-install terminal token in
// X-Vitrine-Token, as the hosted sessions' endpoints require. Without them nothing changes.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { baseUrl, listenHost } from '../core/paths.ts';
import { getSettings } from '../core/settings.ts';
import {
  OVERRIDES,
  readSkillSettings,
  SkillSettingsError,
  setSkillSwitch,
  skillSwitch,
} from '../core/skill-settings.ts';
import {
  readSkillFile,
  SkillFileError,
  type SkillPlaces,
  searchSkills,
  skillDetail,
  skillIndex,
  skillPlaces,
  skillsResponse,
} from '../core/skills.ts';
import {
  deleteSkill,
  emptySkillsTrashEntry,
  listSkillsTrash,
  moveSkill,
  planMove,
  restoreSkill,
  SkillActionError,
  skillActions,
  skillDestinations,
  skillsTrashCount,
  skillsTrashDir,
} from '../core/skills-manage.ts';
import { sameToken, terminalToken } from '../daemon/paths.ts';
import type {
  SkillOverride,
  SkillSearchResponse,
  SkillSwitchResponse,
  SkillsResponse,
  SkillTrashResponse,
} from '../shared/types.ts';
import { pluginRoutes } from './plugin-routes.ts';

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '::1']);
const SKILL_ID = /^[0-9a-f]{16}$/;
const ENTRY_ID = /^\d{13}-[0-9a-f]{8}$/;
/** Headers a proxy adds: a request carrying one did not come from this machine directly. */
export const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-real-ip', 'tailscale-user-login'];

/** The host name of a Host header, without the port or an IPv6 address's brackets. */
function hostName(header: string): string {
  const v6 = /^\[([^\]]+)\]/.exec(header);
  if (v6?.[1]) return v6[1].toLowerCase();
  return header.replace(/:\d+$/, '').toLowerCase();
}

/** The names this server answers to: loopback, the address it listens on, the one people open. */
function ownName(name: string): boolean {
  if (LOOPBACK_NAMES.has(name)) return true;
  if (name === listenHost().toLowerCase()) return true;
  try {
    return new URL(baseUrl()).hostname.toLowerCase().replace(/^\[|\]$/g, '') === name;
  } catch {
    return false;
  }
}

/**
 * Why a read of private text is refused, or null: not this server's name in Host, another
 * Origin, or a cross-site request. The Activity panel's reads use it too (call-routes.ts).
 */
export function refused(req: Request): string | null {
  const url = new URL(req.url);
  const host = req.headers.get('Host') ?? url.host;
  if (!ownName(hostName(host))) return `not this server's name: ${hostName(host)}`;
  const origin = req.headers.get('Origin');
  if (origin !== null) {
    let same = false;
    try {
      same = new URL(origin).host.toLowerCase() === host.toLowerCase();
    } catch {
      same = false;
    }
    if (!same) return 'cross-origin request refused';
  }
  if (req.headers.get('Sec-Fetch-Site') === 'cross-site') return 'cross-site request refused';
  return null;
}

export const isLoopback = (address: string): boolean =>
  address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');

/** The peer's address, from the Bun server the app is fetched with (`app.fetch(req, server)`). */
export function peerOf(c: Context): string | null {
  const env = c.env as { requestIP?: (req: Request) => { address: string } | null } | undefined;
  try {
    return env?.requestIP?.(c.req.raw)?.address ?? null;
  } catch {
    return null;
  }
}

/** Why a change is refused, or null. */
function writeRefused(c: Context, token: () => string): string | null {
  const req = c.req.raw;
  const site = req.headers.get('Sec-Fetch-Site');
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    return 'only this board may change skills (cross-site request refused)';
  }
  const peer = peerOf(c);
  if (peer === null || !isLoopback(peer) || PROXY_HEADERS.some((h) => req.headers.has(h))) {
    return 'skills change only from this machine';
  }
  if (!sameToken(req.headers.get('X-Vitrine-Token'), token())) {
    return 'missing or wrong terminal token';
  }
  return null;
}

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

export interface SkillRouteOptions {
  /** The per-install terminal token the changes must carry; the data folder's when not given. */
  token?: () => string;
}

export function skillRoutes(
  app: Hono,
  db: Db,
  places: () => SkillPlaces = () => skillPlaces(db),
  { token = terminalToken }: SkillRouteOptions = {},
): void {
  for (const path of ['/api/skills', '/api/skills/*']) {
    app.use(path, async (c, next) => {
      const why = refused(c.req.raw);
      if (why) return c.json({ error: why }, 403);
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
        const no = writeRefused(c, token);
        if (no) return c.json({ error: no }, 403);
      }
      await next();
    });
  }

  // Before /api/skills/:id, which would take `plugins` for a skill's id.
  pluginRoutes(app, places);

  const index = (where = places()) => skillIndex(db, where);
  const id = (c: Context): string | null => {
    const value = c.req.param('id') ?? '';
    return SKILL_ID.test(value) ? value : null;
  };
  const trashDays = () => getSettings(db).skillsTrashDays ?? 30;
  /** Runs a change; a refusal answers 409 with its reason, a missing skill 404. */
  const change = async (c: Context, run: () => object) => {
    try {
      return c.json(await run());
    } catch (error) {
      if (error instanceof SkillActionError) {
        return c.json({ error: error.message, refusal: error.refusal }, error.status);
      }
      if (error instanceof SkillSettingsError) return c.json({ error: error.message }, 409);
      throw error;
    }
  };

  app.get('/api/skills', (c) => {
    const where = places();
    return c.json({
      ...skillsResponse(index(where)),
      destinations: skillDestinations(where),
      trash: skillsTrashCount(),
    } satisfies SkillsResponse);
  });

  app.get('/api/skills/search', (c) => {
    const query = (c.req.query('q') ?? '').slice(0, 200);
    return c.json({ query, ids: searchSkills(index(), query) } satisfies SkillSearchResponse);
  });

  // ------------------------------------------------------------------- trash

  app.get('/api/skills/trash', (c) => {
    const days = trashDays();
    return c.json({
      entries: listSkillsTrash(days),
      days,
      folder: skillsTrashDir(),
      now: Date.now(),
    } satisfies SkillTrashResponse);
  });

  app.post('/api/skills/trash/:entry/restore', (c) => {
    const entry = c.req.param('entry');
    if (!ENTRY_ID.test(entry)) return c.json({ error: 'no such entry in the trash' }, 404);
    return change(c, () => restoreSkill(places(), entry));
  });

  app.delete('/api/skills/trash/:entry', (c) => {
    const entry = c.req.param('entry');
    if (!ENTRY_ID.test(entry)) return c.json({ error: 'no such entry in the trash' }, 404);
    return change(c, () => {
      emptySkillsTrashEntry(entry);
      return { ok: true };
    });
  });

  // -------------------------------------------------------------- one skill

  app.get('/api/skills/:id', (c) => {
    const skill = id(c);
    const where = places();
    const idx = index(where);
    const detail = skill ? skillDetail(idx, skill) : null;
    const found = idx.found.find((f) => f.id === skill);
    if (!detail || !found) return c.json({ error: 'no such skill' }, 404);
    return c.json({
      ...detail,
      switch: skillSwitch(found, idx.found, where, readSkillSettings(where)),
      actions: skillActions(found, where),
    });
  });

  app.get('/api/skills/:id/file', (c) => {
    const skill = id(c);
    if (!skill) return c.json({ error: 'no such skill' }, 404);
    try {
      return c.json(readSkillFile(index(), skill, c.req.query('path') ?? ''));
    } catch (error) {
      if (error instanceof SkillFileError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  const checkout = (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1000 ? v : 0;

  app.get('/api/skills/:id/plan', (c) => {
    const skill = id(c);
    if (!skill) return c.json({ error: 'no such skill' }, 404);
    const action = c.req.query('action') === 'move' ? 'move' : 'copy';
    const to = (c.req.query('to') ?? '').slice(0, 200);
    const where = places();
    return change(c, () =>
      planMove(index(where), where, skill, action, to, checkout(Number(c.req.query('checkout')))),
    );
  });

  app.post('/api/skills/:id/switch', async (c) => {
    const skill = id(c);
    if (!skill) return c.json({ error: 'no such skill' }, 404);
    const b = await body(c);
    let request: { on: boolean } | { value: SkillOverride | boolean | null };
    if (typeof b.on === 'boolean') request = { on: b.on };
    else if (b.value === null || typeof b.value === 'boolean') request = { value: b.value };
    else {
      const value = OVERRIDES.find((o) => o === b.value);
      if (!value) return c.json({ error: 'expected { on } or { value }' }, 400);
      request = { value };
    }
    const where = places();
    const idx = index(where);
    const found = idx.found.find((f) => f.id === skill);
    if (!found) return c.json({ error: 'no such skill' }, 404);
    return change(c, () => {
      const { previous } = setSkillSwitch(found, idx.found, where, request);
      const after = index(where);
      const now = after.found.find((f) => f.id === skill);
      return {
        id: skill,
        switch: now ? skillSwitch(now, after.found, where, readSkillSettings(where)) : null,
        previous,
      } satisfies SkillSwitchResponse;
    });
  });

  for (const action of ['copy', 'move'] as const) {
    app.post(`/api/skills/:id/${action}`, async (c) => {
      const skill = id(c);
      if (!skill) return c.json({ error: 'no such skill' }, 404);
      const b = await body(c);
      const to = typeof b.to === 'string' ? b.to.slice(0, 200) : '';
      const where = places();
      return change(c, () =>
        moveSkill(index(where), where, skill, action, to, checkout(b.checkout)),
      );
    });
  }

  app.delete('/api/skills/:id', (c) => {
    const skill = id(c);
    if (!skill) return c.json({ error: 'no such skill' }, 404);
    const where = places();
    return change(c, () => ({ entry: deleteSkill(index(where), where, skill, trashDays()) }));
  });
}
