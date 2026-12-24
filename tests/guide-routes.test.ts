// The Guide page's routes (src/server/guide-routes.ts) on a small guide of their own: the pages by
// section, the search `vitrine guide` runs, one page's text, and an id that is no page.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { guideIndex, searchGuide } from '../src/core/guide.ts';
import { guideRoutes } from '../src/server/guide-routes.ts';
import type { GuidePageResponse, GuideResponse, GuideSearchResponse } from '../src/shared/types.ts';

const root = mkdtempSync(join(tmpdir(), 'vitrine-guide-routes-'));
const dir = join(root, 'guide');

const page = (id: string, title: string, section: string, order: number, body: string) => {
  mkdirSync(join(dir, id, '..'), { recursive: true });
  writeFileSync(
    join(dir, `${id}.md`),
    `---\ntitle: ${title}\nsummary: About ${title.toLowerCase()}.\nsection: ${section}\norder: ${order}\nkeywords: [${title.toLowerCase()}]\n---\n\n${body}\n`,
  );
};
page('remote/pair-a-device', 'Pair a phone', 'Remote access', 20, '## Steps\n\n1. Scan the code.');
page('start/first-steps', 'First steps', 'Start', 10, 'See [Pair](../remote/pair-a-device.md).');
page('remote/revoke-a-device', 'Revoke a device', 'Remote access', 30, 'It stops at once.');
writeFileSync(join(root, 'secret.md'), 'not a page');

const app = new Hono();
guideRoutes(app, { dir: () => dir });
const get = async <T>(path: string) => {
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as T };
};

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the guide’s routes', () => {
  test('every page, by section, in the guide’s order', async () => {
    const { body } = await get<GuideResponse>('/api/guide');
    expect(body.sections.map((s) => [s.section, s.pages.map((p) => p.id)])).toEqual([
      ['Start', ['start/first-steps']],
      ['Remote access', ['remote/pair-a-device', 'remote/revoke-a-device']],
    ]);
    expect(body.sections[0]?.pages[0]).toEqual({
      id: 'start/first-steps',
      title: 'First steps',
      summary: 'About first steps.',
    });
  });

  test('the search is the command’s; no words find nothing', async () => {
    const { body } = await get<GuideSearchResponse>('/api/guide/search?q=pair%20a%20phone');
    expect(body.hits.map((h) => h.id)).toEqual(
      searchGuide(guideIndex(dir), 'pair a phone').map((h) => h.id),
    );
    expect(body.hits[0]).toMatchObject({ id: 'remote/pair-a-device', title: 'Pair a phone' });
    expect((await get<GuideSearchResponse>('/api/guide/search')).body.hits).toEqual([]);
  });

  test('one page’s text without its front matter; only a page the guide has', async () => {
    const { body } = await get<GuidePageResponse>('/api/guide/page?id=remote/pair-a-device');
    expect(body).toEqual({
      id: 'remote/pair-a-device',
      title: 'Pair a phone',
      summary: 'About pair a phone.',
      section: 'Remote access',
      body: '## Steps\n\n1. Scan the code.',
    });
    for (const id of ['', 'nope', '../secret', 'remote/../../secret']) {
      const gone = await get<{ error: string }>(`/api/guide/page?id=${encodeURIComponent(id)}`);
      expect(gone.status).toBe(404);
    }
  });
});
