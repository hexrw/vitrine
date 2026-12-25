// The project page's Sections (src/shared/types.ts, project sections): a project's sections with
// their instructions, and the owner's changes to them. The instructions are the owner's own text
// and are given to every session of the project, so reads take the Skills page's read check
// (Origin, Sec-Fetch-Site) and every change takes its change check: this machine directly (a
// loopback peer, no proxy headers), this server's own page (Sec-Fetch-Site same-origin or none)
// and the per-install terminal token in X-Vitrine-Token. A session's command has no way to change
// them (docs/project-sections.md, "Who can change them").
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import {
  addSection,
  changeSection,
  orderSections,
  removeSection,
  SectionError,
  sectionsResponse,
} from '../core/project-sections.ts';
import { sameToken, terminalToken } from '../daemon/paths.ts';
import { EXPECTED } from '../shared/project-sections.ts';
import type {
  ProjectSectionInput,
  ProjectSectionPatch,
  ProjectSectionsResponse,
  SectionExpected,
} from '../shared/types.ts';
import { callerOf, refusalFor } from './gate.ts';
import { refused } from './skill-routes.ts';

const ID = /^[\w-]{1,64}$/;

/** Why a change is refused, or null: the Skills page's change check. */
export function sectionChangeRefused(c: Context, token: () => string): string | null {
  const req = c.req.raw;
  const site = req.headers.get('Sec-Fetch-Site');
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    return "only this board may change a project's sections (cross-site request refused)";
  }
  // Only this machine, as the gate decided: no paired device, no board access token.
  const caller = callerOf(c);
  if (caller.kind !== 'local')
    return refusalFor(caller, "a project's sections change only from this machine");
  if (!sameToken(req.headers.get('X-Vitrine-Token'), token())) {
    return 'missing or wrong terminal token';
  }
  return null;
}

type Body = Record<string, unknown>;

async function body(c: Context): Promise<Body | null> {
  try {
    const data: unknown = await c.req.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Body) : null;
  } catch {
    return null;
  }
}

/** The options and fields a body gives, checked for their types; a string naming what is wrong. */
function fields(b: Body, required: boolean): ProjectSectionPatch | string {
  const out: ProjectSectionPatch = {};
  for (const [key, value] of Object.entries(b)) {
    switch (key) {
      case 'title':
      case 'instructions':
      case 'base':
        if (typeof value !== 'string') return `${key}: text`;
        out[key] = value;
        break;
      case 'enabled':
      case 'summaryRequired':
      case 'itemRequired':
        if (typeof value !== 'boolean') return `${key}: true or false`;
        out[key] = value;
        break;
      case 'summaryMin':
      case 'summaryMax':
        if (value !== null && (typeof value !== 'number' || !Number.isInteger(value))) {
          return `${key}: a whole number or null`;
        }
        out[key] = value as number | null;
        break;
      case 'expected':
        if (!EXPECTED.includes(value as SectionExpected)) return 'expected: always or done';
        out.expected = value as SectionExpected;
        break;
      default:
        return `unknown field ${key}`;
    }
  }
  if (required && (out.title === undefined || out.instructions === undefined)) {
    return 'a new section needs a title and instructions';
  }
  return out;
}

export interface SectionRouteOptions {
  /** The token changes must carry; the per-install terminal token when not given. */
  token?: () => string;
  /** Tells open pages (the project's and its sessions'). */
  notify: () => void;
}

export function sectionRoutes(
  app: Hono,
  db: Db,
  { token = terminalToken, notify }: SectionRouteOptions,
): void {
  for (const path of ['/api/projects/:id/sections', '/api/projects/:id/sections/*']) {
    app.use(path, async (c, next) => {
      const why = refused(c.req.raw);
      if (why) return c.json({ error: why }, 403);
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
        const no = sectionChangeRefused(c, token);
        if (no) return c.json({ error: no }, 403);
      }
      await next();
    });
  }

  /** Runs a read or a change on a project, answering its sections as they are after it. */
  const answer = (c: Context, change?: (project: string) => void) => {
    const project = c.req.param('id') ?? '';
    if (!ID.test(project)) return c.json({ error: 'no such project' }, 404);
    try {
      if (change) {
        change(project);
        notify();
      }
      return c.json(sectionsResponse(db, project) satisfies ProjectSectionsResponse);
    } catch (error) {
      if (error instanceof SectionError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };
  const sectionId = (c: Context) => {
    const id = c.req.param('section') ?? '';
    return ID.test(id) ? id : null;
  };

  app.get('/api/projects/:id/sections', (c) => answer(c));

  app.post('/api/projects/:id/sections', async (c) => {
    const b = await body(c);
    const given = b ? fields(b, true) : 'expected a JSON object';
    if (typeof given === 'string') return c.json({ error: given }, 400);
    return answer(c, (project) => addSection(db, project, given as ProjectSectionInput));
  });

  app.put('/api/projects/:id/sections/order', async (c) => {
    const b = await body(c);
    const ids = b?.ids;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && ID.test(id))) {
      return c.json({ error: 'expected { ids: [section ids] }' }, 400);
    }
    return answer(c, (project) => orderSections(db, project, ids as string[]));
  });

  app.patch('/api/projects/:id/sections/:section', async (c) => {
    const id = sectionId(c);
    if (!id) return c.json({ error: 'no such section' }, 404);
    const b = await body(c);
    const given = b ? fields(b, false) : 'expected a JSON object';
    if (typeof given === 'string') return c.json({ error: given }, 400);
    return answer(c, (project) => changeSection(db, project, id, given));
  });

  app.delete('/api/projects/:id/sections/:section', (c) => {
    const id = sectionId(c);
    if (!id) return c.json({ error: 'no such section' }, 404);
    return answer(c, (project) => removeSection(db, project, id));
  });
}
