// The icons' endpoints (docs/icons.md): the drawings of the names a page shows, in one request
// for the rows on screen; search across the offered sets; icons that fit a session or a project;
// the sets and their licences; a session's mark as a picture, for its notifications; and the
// owner's choice of a session's or a project's icon. Pages
// ask only this server: it fetches a set from the CDN on first need and keeps it
// (src/core/icon-source.ts).

import { eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import type { IconSource } from '../core/icon-source.ts';
import {
  checkChoice,
  letSessionChoose,
  setProjectIcon,
  setSessionIcon,
} from '../core/icon-store.ts';
import { sessionText, suggestIcons } from '../core/icon-suggest.ts';
import * as t from '../core/schema.ts';
import { PICTURE_SIZES, pictureFile } from '../core/session-picture.ts';
import { getSettings } from '../core/settings.ts';
import { ICON_SETS } from '../shared/icon-sets.ts';
import type { IconSearchResponse, IconSuggestResponse, IconsResponse } from '../shared/types.ts';

const ID = /^[\w.-]{1,64}$/;
/** The most names one drawing request may ask for. */
const NAMES_MAX = 100;
/** How long a drawing request waits for a set being fetched before it answers without it. */
const DRAW_WAIT_MS = 4000;
/** How long a search waits for sets being fetched: the picker asks again while some are missing. */
const SEARCH_WAIT_MS = 1500;

async function choiceOf(c: Context): Promise<{ name: string; color: string } | string> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return 'expected { name, color }';
  }
  const { name, color } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const why = checkChoice(name, color);
  return why ?? { name: String(name), color: String(color) };
}

export function iconRoutes(
  app: Hono,
  db: Db,
  icons: IconSource,
  { notify }: { notify: (sessions?: string[]) => void },
): void {
  app.get('/api/icons', async (c) => {
    const names = [...new Set((c.req.query('names') ?? '').split(',').filter(Boolean))].slice(
      0,
      NAMES_MAX,
    );
    const { icons: found, pending } = await icons.icons(names, DRAW_WAIT_MS);
    const res = c.json({ icons: Object.fromEntries(found), pending } satisfies IconsResponse);
    // Every name drawn: these names draw the same for good (a set's version never changes), so
    // the browser keeps the answer. Otherwise it is asked again (the /api rule: no-store).
    if (pending.length === 0 && [...found.values()].every(Boolean)) {
      res.headers.set('Cache-Control', 'private, max-age=604800, immutable');
    }
    return res;
  });

  app.get('/api/icons/search', async (c) => {
    const query = (c.req.query('q') ?? '').slice(0, 100);
    const asked = (c.req.query('set') ?? '').split(',').filter(Boolean);
    const prefixes = ICON_SETS.map((s) => s.prefix).filter(
      (p) => asked.length === 0 || asked.includes(p),
    );
    const limit = Math.min(Math.max(Number(c.req.query('limit')) || 60, 1), 200);
    const found = await icons.search(query, { prefixes, limit, waitMs: SEARCH_WAIT_MS });
    return c.json({
      ...found,
      offline: getSettings(db).iconFetch === false,
    } satisfies IconSearchResponse);
  });

  app.get('/api/icons/suggest', async (c) => {
    const session = c.req.query('session') ?? '';
    const project = c.req.query('project') ?? '';
    let text = '';
    let projectId: string | null = null;
    if (ID.test(session)) {
      text = sessionText(db, session);
      projectId =
        db
          .select({ projectId: t.sessions.projectId })
          .from(t.sessions)
          .where(eq(t.sessions.id, session))
          .get()?.projectId ?? null;
    } else if (ID.test(project)) {
      const row = db
        .select({ name: t.projects.name, repoPath: t.projects.repoPath })
        .from(t.projects)
        .where(eq(t.projects.id, project))
        .get();
      text = [row?.name, row?.repoPath].filter(Boolean).join(' ').replace(/[/_-]/g, ' ');
      projectId = project;
    }
    const found = await suggestIcons(db, icons, text, {
      projectId,
      sessionId: ID.test(session) ? session : null,
      limit: 12,
      colors: 13,
    });
    return c.json(found satisfies IconSuggestResponse);
  });

  app.get('/api/sessions/:id/icon.png', async (c) => {
    const id = c.req.param('id');
    const size = PICTURE_SIZES.find((one) => String(one) === (c.req.query('size') ?? '128'));
    if (!size) return c.json({ error: `size: ${PICTURE_SIZES.join(', ')}` }, 400);
    const file = ID.test(id) ? await pictureFile(db, icons, id, size) : null;
    if (!file) return c.json({ error: 'no such session' }, 404);
    return c.body(await Bun.file(file).arrayBuffer(), 200, { 'Content-Type': 'image/png' });
  });

  app.put('/api/sessions/:id/icon', async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const choice = await choiceOf(c);
    if (typeof choice === 'string') return c.json({ error: choice }, 400);
    if (setSessionIcon(db, id, choice, 'owner') === 'no-session') {
      return c.json({ error: 'no such session' }, 404);
    }
    notify([id]);
    return c.json({ ok: true });
  });

  // The owner lets go: the session's own pick shows again, else the default.
  app.delete('/api/sessions/:id/icon', (c) => {
    const id = c.req.param('id');
    if (!ID.test(id) || letSessionChoose(db, id) === 'no-session') {
      return c.json({ error: 'no such session' }, 404);
    }
    notify([id]);
    return c.json({ ok: true });
  });

  app.put('/api/projects/:id/icon', async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return c.json({ error: 'no such project' }, 404);
    const choice = await choiceOf(c);
    if (typeof choice === 'string') return c.json({ error: choice }, 400);
    if (!setProjectIcon(db, id, choice)) return c.json({ error: 'no such project' }, 404);
    notify();
    return c.json({ ok: true });
  });

  app.delete('/api/projects/:id/icon', (c) => {
    const id = c.req.param('id');
    if (!ID.test(id) || !setProjectIcon(db, id, null)) {
      return c.json({ error: 'no such project' }, 404);
    }
    notify();
    return c.json({ ok: true });
  });
}
