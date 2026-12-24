// The Guide page's address and the links in a page's text (docs/guide.md, "The page"). Plain data
// in and out: guide pages name each other as files do ("../todo/the-inbox.md#dismiss"), and the
// page opens them by their id, which is that path without `.md`.

/** The Guide's address: the page open, the part of it to show, the words searched for. */
export interface GuideSearch {
  page?: string;
  part?: string;
  q?: string;
}

/** A page's id: folders and a name, as the server's index holds them. */
const PAGE_ID = /^[\w-]+(?:\/[\w-]+)*$/;

const text = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

export function parseGuideSearch(raw: Record<string, unknown>): GuideSearch {
  const search: GuideSearch = {};
  const page = text(raw.page);
  if (PAGE_ID.test(page)) search.page = page;
  if (search.page && text(raw.part)) search.part = text(raw.part);
  if (text(raw.q).trim()) search.q = text(raw.q);
  return search;
}

/** The section a page is in; null for a page the guide does not have, or none. */
export const sectionOf = (
  sections: readonly { section: string; pages: readonly { id: string }[] }[],
  page: string | null,
): string | null => sections.find((s) => s.pages.some((p) => p.id === page))?.section ?? null;

/** A heading as a link names it, by GitHub's rule: "Threads: a session" is `threads-a-session`. */
export const partOf = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/**
 * The guide page a link in page `from` leads to: another page's file, by its path from this one's
 * folder, or a part of this page. Null for anything else (a web address, a file that is no page).
 */
export function guideLink(from: string, href: string): GuideSearch | null {
  const [path = '', part = ''] = href.split('#', 2);
  const at = part ? { part } : {};
  if (!path) return part ? { page: from, ...at } : null;
  if (!path.endsWith('.md') || path.startsWith('/') || path.includes(':')) return null;
  const folder = from.split('/').slice(0, -1);
  for (const step of path.slice(0, -'.md'.length).split('/')) {
    if (step === '.' || step === '') continue;
    if (step !== '..') folder.push(step);
    else if (folder.pop() === undefined) return null;
  }
  const page = folder.join('/');
  return PAGE_ID.test(page) ? { page, ...at } : null;
}
