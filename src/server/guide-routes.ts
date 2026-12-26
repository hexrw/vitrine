// The user guide for the Guide page (docs/guide.md): its pages by section, the same search
// `vitrine guide` and the agents run, and one page's text. Reading only, so a paired device may
// (src/server/mac-only.ts). A page is read by an id the index holds, never by a path.
import type { Hono } from 'hono';
import { guideDir, guideIndex, searchGuide, sectionsOf } from '../core/guide.ts';
import type {
  GuidePageRef,
  GuidePageResponse,
  GuideResponse,
  GuideSearchResponse,
} from '../shared/types.ts';

/** The longest search read: a sentence is enough. */
const QUERY_CHARS = 200;

const refOf = ({ id, title, summary }: GuidePageRef): GuidePageRef => ({ id, title, summary });

export function guideRoutes(app: Hono, { dir = guideDir }: { dir?: () => string } = {}): void {
  app.get('/api/guide', (c) => {
    const sections = sectionsOf(guideIndex(dir())).map(({ section, pages }) => ({
      section,
      pages: pages.map(refOf),
    }));
    return c.json({ sections } satisfies GuideResponse);
  });

  app.get('/api/guide/search', (c) => {
    const words = (c.req.query('q') ?? '').slice(0, QUERY_CHARS).trim();
    const found = words ? searchGuide(guideIndex(dir()), words) : [];
    const hits = found.map((hit) => ({ ...refOf(hit), heading: hit.heading }));
    return c.json({ hits } satisfies GuideSearchResponse);
  });

  app.get('/api/guide/page', (c) => {
    const page = guideIndex(dir()).byId.get(c.req.query('id') ?? '');
    if (!page) return c.json({ error: 'The guide has no such page.' }, 404);
    const { section, body } = page;
    return c.json({ ...refOf(page), section, body: body.trim() } satisfies GuidePageResponse);
  });
}
