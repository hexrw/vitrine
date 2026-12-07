// The Skills page's endpoints (src/shared/types.ts, skills): every Claude Code skill on this
// machine, one skill, one file of its folder, and a search of their text. Read-only. Skill text is
// the owner's own and may be private, so every request must also name this server in its Host
// header (a page that rebinds its own name to 127.0.0.1 cannot) and come from this server's own
// pages (Origin, when sent, is this server; a browser's Sec-Fetch-Site is not cross-site).
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { baseUrl, listenHost } from '../core/paths.ts';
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
import type { SkillSearchResponse } from '../shared/types.ts';

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '::1']);
const SKILL_ID = /^[0-9a-f]{16}$/;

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

/** Why a request is refused, or null. */
function refused(req: Request): string | null {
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

export function skillRoutes(
  app: Hono,
  db: Db,
  places: () => SkillPlaces = () => skillPlaces(db),
): void {
  for (const path of ['/api/skills', '/api/skills/*']) {
    app.use(path, async (c, next) => {
      const why = refused(c.req.raw);
      if (why) return c.json({ error: why }, 403);
      await next();
    });
  }

  const index = () => skillIndex(db, places());
  const id = (c: Context): string | null => {
    const value = c.req.param('id') ?? '';
    return SKILL_ID.test(value) ? value : null;
  };

  app.get('/api/skills', (c) => c.json(skillsResponse(index())));

  app.get('/api/skills/search', (c) => {
    const query = (c.req.query('q') ?? '').slice(0, 200);
    return c.json({ query, ids: searchSkills(index(), query) } satisfies SkillSearchResponse);
  });

  app.get('/api/skills/:id', (c) => {
    const skill = id(c);
    const detail = skill ? skillDetail(index(), skill) : null;
    if (!detail) return c.json({ error: 'no such skill' }, 404);
    return c.json(detail);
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
}
