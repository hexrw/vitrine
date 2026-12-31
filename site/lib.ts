// The docs site's pure parts: addresses, links, anchors, the sidebar's order and the colours taken
// from the app. Plain data in and out; `build.ts` reads and writes the files (docs/releasing.md,
// "The docs site"). What the app already decides is imported from it: which files are pages and in
// what order (src/core/guide.ts), how one page names another and a heading (web/src/lib/guide.ts).
import { type GuideIndex, type GuidePage, sectionsOf } from '../src/core/guide.ts';
import { guideLink, partOf } from '../web/src/lib/guide.ts';

export const ORIGIN = 'https://vitrine.hexrw.com';
export const SOURCE = 'https://github.com/hexrw/vitrine';

/** Shown on every page's foot and on the first page; empty shows no licence line at all. */
export const LICENSE_NAME: string = 'PolyForm Noncommercial License 1.0.0';
export const LICENSE_URL = `${SOURCE}/blob/main/LICENSE`;

/** A guide page's address on the site. */
export const pageUrl = (id: string): string => `/guide/${id}/`;

export const editUrl = (id: string): string => `${SOURCE}/edit/main/guide/${id}.md`;

/** One id per heading, in order, by the rule the guide's links follow; a repeat gets a number. */
export function anchorsOf(headings: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return headings.map((heading) => {
    const base = partOf(heading) || 'part';
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  });
}

/** Where a link of a page leads on the site: an address, words alone, or a mistake to fix. */
export type SiteLink =
  | { to: string; outside: boolean }
  /** A place inside the app, which a reader of the site has not open: what stands after the words. */
  | { place: string }
  | { problem: string };

/** What the links are checked against. */
export interface LinkWorld {
  index: GuideIndex;
  /** The changelog's anchors. */
  changelog: readonly string[];
  /** Whether the repository holds a file or folder of this path. */
  inRepository: (path: string) => boolean;
}

/** `a/b/../c.md` from a folder of the repository; null when it leads out of it. */
function pathFrom(folder: string, path: string): string | null {
  const out = folder ? folder.split('/') : [];
  for (const step of path.split('/')) {
    if (step === '' || step === '.') continue;
    if (step !== '..') out.push(step);
    else if (out.pop() === undefined) return null;
  }
  return out.join('/');
}

function toGuide(page: string, part: string | undefined, world: LinkWorld): SiteLink {
  const target = world.index.byId.get(page);
  if (!target) return { problem: `no guide page ${page}` };
  if (part && !anchorsOf(target.headings.map((h) => h.text)).includes(part)) {
    return { problem: `${page} has no heading #${part}` };
  }
  return { to: pageUrl(page) + (part ? `#${part}` : ''), outside: false };
}

/** A file of the repository: its page on the site when it has one, else the file at its source. */
function toFile(path: string, part: string | undefined, world: LinkWorld): SiteLink {
  if (path === 'CHANGELOG.md') {
    if (part && !world.changelog.includes(part)) {
      return { problem: `the changelog has no heading #${part}` };
    }
    return { to: `/changelog/${part ? `#${part}` : ''}`, outside: false };
  }
  const page = /^guide\/(.+)\.md$/.exec(path)?.[1];
  if (page && page !== 'README') return toGuide(page, part, world);
  if (!world.inRepository(path)) return { problem: `no file ${path} in the repository` };
  return { to: `${SOURCE}/blob/main/${path}${part ? `#${part}` : ''}`, outside: true };
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).replace(/-/g, ' ');

/** `from` is a guide page's id, or null for a file at the repository's root (the changelog). */
export function siteLink(from: string | null, href: string, world: LinkWorld): SiteLink {
  const app = /^(?:https?:\/\/localhost(?::\d+)?)?(\/[^#?]*)?/.exec(href);
  if (href.startsWith('/') || /^https?:\/\/localhost\b/.test(href)) {
    const steps = (app?.[1] ?? '').split('/').filter(Boolean).map(capital);
    return { place: steps.length > 0 ? `in Vitrine: ${steps.join(', ')}` : 'in Vitrine' };
  }
  const [path = '', part] = href.split('#', 2);
  const own = path.startsWith(`${SOURCE}/blob/main/`) ? path.slice(`${SOURCE}/blob/main/`.length) : null;
  if (own && (own === 'CHANGELOG.md' || own.startsWith('guide/'))) return toFile(own, part, world);
  if (/^(?:https?:|mailto:)/.test(href)) return { to: href, outside: true };
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) return { problem: `an address the site does not open: ${href}` };
  if (from !== null) {
    const link = guideLink(from, href);
    if (link?.page) return toGuide(link.page, link.part, world);
  } else if (!path) {
    return part && world.changelog.includes(part)
      ? { to: `#${part}`, outside: false }
      : { problem: `the changelog has no heading #${part ?? ''}` };
  }
  const folder = from === null ? '' : `guide/${from}`.split('/').slice(0, -1).join('/');
  const file = pathFrom(folder, path);
  return file ? toFile(file, part, world) : { problem: `leads out of the repository: ${href}` };
}

export interface SideSection {
  section: string;
  /** Whether the page being read is in it. */
  open: boolean;
  pages: { id: string; title: string; url: string; here: boolean }[];
}

/** The sidebar: the guide's own sections and order, with the page being read marked. */
export const sidebarOf = (index: GuideIndex, here: string | null): SideSection[] =>
  sectionsOf(index).map(({ section, pages }) => ({
    section,
    open: pages.some((p) => p.id === here),
    pages: pages.map((p) => ({
      id: p.id,
      title: p.title,
      url: pageUrl(p.id),
      here: p.id === here,
    })),
  }));

/** The pages before and after one, in the sidebar's order. */
export function neighbours(
  index: GuideIndex,
  id: string,
): { previous: GuidePage | null; next: GuidePage | null } {
  const pages = sectionsOf(index).flatMap((s) => s.pages);
  const at = pages.findIndex((p) => p.id === id);
  return {
    previous: at > 0 ? (pages[at - 1] ?? null) : null,
    next: at >= 0 ? (pages[at + 1] ?? null) : null,
  };
}

/** The custom properties of the first block of `css` that opens with exactly this selector. */
export function tokensOf(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  const out = new Map<string, string>();
  if (start < 0) return out;
  const block = css.slice(start, css.indexOf('\n}', start)).replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    if (m[1] && m[2]) out.set(m[1], m[2].replace(/\s+/g, ' ').trim());
  }
  return out;
}

export const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Markdown as the words a reader sees: for a description. */
export const plainWords = (markdown: string): string =>
  markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The line over the first page's stack of sessions, for how many still wait. */
export function waitingWords(n: number): string {
  if (n <= 0) return 'Nothing waits on you. All five are at work.';
  const many = ['', 'One', 'Two', 'Three'][n] ?? String(n);
  return `${many} of these ${n === 1 ? 'waits' : 'wait'} on you. Answer the one in front.`;
}
