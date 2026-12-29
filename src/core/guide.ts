// The user guide (guide/ at the checkout's root): one Markdown page per task, with front matter,
// read at run time from the checkout, as skills/ and instructions.md are (rootDir(): the checkout
// in development, the folder holding dist/vitrine on an install, which is the same checkout).
// The index lives in memory, built at first use and again when a page's file time changes. Search
// ranks with no model: title, keywords, headings, summary, then body words, with a small list of
// synonyms for the commonest mismatches. Pages are read only by an id the index holds, never by a
// path made from someone's words (docs/guide.md).
import { type Dirent, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { type ComputerWord, sayComputer } from '../shared/computer-word.ts';
import { rootDir } from './paths.ts';
import { COMPUTER_WORD } from './say.ts';

/**
 * Where the guide is, for code at `here` (this file's folder): in the compiled binary, where
 * `here` is inside the binary's own file system, `<root>/guide`, the install's checkout (rootDir():
 * VITRINE_ROOT, or the folder holding dist/vitrine); from source the guide beside the code, so the
 * guide read is always the one that goes with the code that runs, whatever VITRINE_ROOT names.
 */
export function guideDirFor(here: string, root: () => string): string {
  const compiled = here.startsWith('/$bunfs') || here.startsWith('B:\\~BUN');
  return compiled ? join(root(), 'guide') : resolve(here, '../../guide');
}

/** The checkout's guide/ (guideDirFor). */
export function guideDir(): string {
  return guideDirFor(import.meta.dir, rootDir);
}

/** The folder's own README says what the guide is; it is no page. */
const NOT_PAGES = new Set(['README.md']);
/** Most results search_guide gives. */
export const SEARCH_MAX = 8;
/** Most characters read_guide gives. */
export const READ_MAX = 6_000;
/** Most characters of the map in the agents' prompts. */
export const MAP_MAX = 1_800;

export interface GuideHeading {
  text: string;
  level: number;
  /** Where its line starts in the page's body, and where its part ends. */
  start: number;
  end: number;
}

export interface GuidePage {
  /** Its path under guide/, without `.md`, with forward slashes: `remote/pair-a-device`. */
  id: string;
  title: string;
  summary: string;
  section: string;
  order: number;
  keywords: string[];
  since: string | null;
  headings: GuideHeading[];
  /** The text after the front matter. */
  body: string;
}

export interface GuideIndex {
  dir: string;
  pages: GuidePage[];
  byId: Map<string, GuidePage>;
  /** Files that could not be read as a page, with why: for the tests and `vitrine guide`. */
  problems: { file: string; problem: string }[];
}

// ------------------------------------------------------------------ front matter

export type FrontMatter = Record<string, string | string[]>;

const unquote = (value: string) => {
  const v = value.trim();
  return v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0] ? v.slice(1, -1) : v;
};

/** The front matter (`key: value`, a list as `[a, b]`) and the text after it, or null without one. */
export function splitFrontMatter(text: string): { fields: FrontMatter; body: string } | null {
  const lines = text.split('\n');
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
  if (end < 0) return null;
  const fields: FrontMatter = {};
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) return null;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    fields[key] =
      value.startsWith('[') && value.endsWith(']')
        ? value
            .slice(1, -1)
            .split(',')
            .map(unquote)
            .filter((v) => v.length > 0)
        : unquote(value);
  }
  return { fields, body: lines.slice(end + 1).join('\n') };
}

const REQUIRED = ['title', 'summary', 'section', 'order', 'keywords'] as const;

/** What is wrong with a page's front matter, or null; the page as the index keeps it otherwise. */
export function readPage(
  id: string,
  text: string,
): { page: GuidePage; problem: null } | { page: null; problem: string } {
  const split = splitFrontMatter(text);
  if (!split) return { page: null, problem: 'no front matter (--- lines with key: value)' };
  const f = split.fields;
  for (const key of REQUIRED) {
    if (f[key] === undefined || f[key] === '') return { page: null, problem: `no ${key}` };
  }
  const known = new Set<string>([...REQUIRED, 'since']);
  const extra = Object.keys(f).find((k) => !known.has(k));
  if (extra) return { page: null, problem: `unknown field ${extra}` };
  const { title, summary, section, order, keywords, since } = f;
  if (typeof title !== 'string' || typeof summary !== 'string' || typeof section !== 'string') {
    return { page: null, problem: 'title, summary and section are single lines' };
  }
  if (typeof order !== 'string' || !/^\d+$/.test(order)) {
    return { page: null, problem: 'order is a whole number' };
  }
  if (!Array.isArray(keywords) || keywords.length === 0) {
    return { page: null, problem: 'keywords is a list: [pair, connect phone]' };
  }
  if (since !== undefined && typeof since !== 'string') {
    return { page: null, problem: 'since is a single value' };
  }
  return {
    problem: null,
    page: {
      id,
      title,
      summary,
      section,
      order: Number(order),
      keywords,
      since: since ?? null,
      headings: headingsOf(split.body),
      body: split.body,
    },
  };
}

/** The `##` and `###` headings outside code fences, each with the span of its part. */
export function headingsOf(body: string): GuideHeading[] {
  const found: GuideHeading[] = [];
  let fenced = false;
  let at = 0;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const m = fenced ? null : /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    const marks = m?.[1];
    const text = m?.[2];
    if (marks && text) found.push({ text, level: marks.length, start: at, end: body.length });
    at += line.length + 1;
  }
  for (const [i, h] of found.entries()) {
    const next = found.slice(i + 1).find((n) => n.level <= h.level);
    if (next) h.end = next.start;
  }
  return found;
}

// ------------------------------------------------------------------ the index

function markdownFiles(dir: string, base = dir): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...markdownFiles(path, base));
    else if (e.isFile() && e.name.endsWith('.md') && !(dir === base && NOT_PAGES.has(e.name))) {
      out.push(path);
    }
  }
  return out;
}

/** The ids of every page file under `dir`, with their file times: what the cached index is of. */
function stampOf(dir: string): { files: string[]; stamp: string } {
  const files = markdownFiles(dir);
  const times = files.map((f) => {
    try {
      return `${f}:${statSync(f).mtimeMs}`;
    } catch {
      return `${f}:gone`;
    }
  });
  return { files, stamp: times.join('\n') };
}

const idOf = (dir: string, file: string) =>
  relative(dir, file).split(sep).join('/').replace(/\.md$/, '');

const cache = new Map<string, { stamp: string; index: GuideIndex }>();

/**
 * What Vitrine's iPhone app says on its screens and in the phone's Settings (ios/), where a page
 * quotes it: in bold or in quotes. One app serves every Vitrine, and its word is "Mac".
 */
const IPHONE_APP_SAYS =
  /\*\*(?:Cannot reach your Mac|Your Mac's address)\*\*|"(?:Mac's address|Only an https address works\. Type the address the Mac shows\.|The address has no Mac name in it\.|The Mac did not answer in time\.|The Mac is awake\.|Remote access is on in the Mac's Settings\.)"/g;

/**
 * A page said with the word for this computer (docs/web.md): its title, summary and body, and the
 * links to a heading that names it, and the example address. Its keywords stay: a person may still
 * search for "Mac". So do the iPhone app's own words.
 */
function pageSaid(page: GuidePage, word: ComputerWord): GuidePage {
  if (word === 'Mac') return page;
  const body = sayComputer(page.body, IPHONE_APP_SAYS)
    .replace(
      /(\]\([^()\s#]*#)([^()\s]+)(?=\))/g,
      (_, link: string, anchor: string) =>
        link + anchor.replace(/(?<![^-])mac(s?)(?![^-])/g, 'computer$1'),
    )
    .replaceAll('mac.example.ts.net', 'computer.example.ts.net');
  return {
    ...page,
    title: sayComputer(page.title),
    summary: sayComputer(page.summary),
    headings: headingsOf(body),
    body,
  };
}

/** The index of the guide in `dir`, built at first use and again when a file's time changes. */
export function guideIndex(
  dir: string = guideDir(),
  word: ComputerWord = COMPUTER_WORD,
): GuideIndex {
  const kept = `${word} ${dir}`;
  const { files, stamp } = stampOf(dir);
  const held = cache.get(kept);
  if (held && held.stamp === stamp) return held.index;
  const pages: GuidePage[] = [];
  const problems: GuideIndex['problems'] = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      problems.push({ file, problem: 'cannot be read' });
      continue;
    }
    const read = readPage(idOf(dir, file), text);
    if (read.page) pages.push(pageSaid(read.page, word));
    else problems.push({ file, problem: read.problem });
  }
  pages.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const index = { dir, pages, byId: new Map(pages.map((p) => [p.id, p])), problems };
  cache.set(kept, { stamp, index });
  return index;
}

/** The sections in the order of their first page, each with its pages in order. */
export function sectionsOf(index: GuideIndex): { section: string; pages: GuidePage[] }[] {
  const out: { section: string; pages: GuidePage[] }[] = [];
  for (const page of index.pages) {
    const held = out.find((s) => s.section === page.section);
    if (held) held.pages.push(page);
    else out.push({ section: page.section, pages: [page] });
  }
  return out;
}

// ------------------------------------------------------------------ search

// biome-ignore format: a list
const STOP = new Set([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'is', 'are', 'am', 'be', 'it', 'its', 'this',
  'that', 'with', 'and', 'or', 'from', 'at', 'as', 'by', 'if', 'into', 'so', 'how', 'do', 'does',
  'did', 'i', 'me', 'my', 'mine', 'we', 'our', 'you', 'your', 'can', 'could', 'should', 'would',
  'will', 'what', 'where', 'why', 'when', 'which', 'who', 'there', 'here', 'get', 'got', 'vitrine',
  'please', 'want', 'need', 'way', 'some', 'any', 'one', 'about', 'up',
]);

/** The commonest mismatches between the owner's words and the pages'. */
// biome-ignore format: a list
const SYNONYMS = [
  ['pair', 'connect', 'link'],
  ['phone', 'device', 'mobile', 'iphone', 'ipad', 'tablet'],
  ['remove', 'delete'],
  ['wake', 'resume'],
];

/** A word's plain form, so "pairing", "paired" and "pairs" meet "pair". */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0);

const stems = (text: string) => wordsOf(text).map(stem);

const SYNONYM_STEMS = SYNONYMS.map((group) => new Set(group.map(stem)));

/** The other forms a query word also matches, at a lower weight. */
function alsoOf(term: string): Set<string> {
  const out = new Set<string>();
  for (const group of SYNONYM_STEMS) {
    if (group.has(term)) for (const s of group) if (s !== term) out.add(s);
  }
  return out;
}

/** The query's words that carry meaning, as stems; all of them when every word is a stop word. */
export function queryTerms(query: string): string[] {
  const words = wordsOf(query);
  const kept = words.filter((w) => !STOP.has(w));
  return [...new Set((kept.length > 0 ? kept : words).map(stem))];
}

const W = { title: 10, keyword: 8, heading: 4, summary: 3, body: 1, phrase: 6 } as const;
const ALSO = 0.7;

/** 1 for the word itself, ALSO for a synonym, 0 for neither. */
function hit(field: ReadonlySet<string>, term: string, also: ReadonlySet<string>): number {
  if (field.has(term)) return 1;
  for (const s of also) if (field.has(s)) return ALSO;
  return 0;
}

function countIn(list: readonly string[], term: string, also: ReadonlySet<string>): number {
  let n = 0;
  for (const s of list) {
    if (s === term) n += 1;
    else if (also.has(s)) n += ALSO;
  }
  return n;
}

export interface GuideHit {
  id: string;
  title: string;
  summary: string;
  /** The heading whose part best matches the words, or null. */
  heading: string | null;
  score: number;
}

function bestHeading(page: GuidePage, terms: readonly string[]): string | null {
  let best: { text: string; score: number } | null = null;
  for (const h of page.headings) {
    const own = new Set(stems(h.text));
    const part = stems(page.body.slice(h.start, h.end));
    let score = 0;
    for (const term of terms) {
      const also = alsoOf(term);
      score += 3 * hit(own, term, also) + Math.min(countIn(part, term, also), 3) * 0.5;
    }
    if (score > 0 && (!best || score > best.score)) best = { text: h.text, score };
  }
  return best?.text ?? null;
}

function scorePage(page: GuidePage, terms: readonly string[]): number {
  if (terms.length === 0) return 0;
  const title = new Set(stems(page.title));
  const keywords = new Set(page.keywords.flatMap(stems));
  const headings = new Set(page.headings.flatMap((h) => stems(h.text)));
  const summary = new Set(stems(page.summary));
  const body = stems(page.body);
  let score = 0;
  let matched = 0;
  for (const term of terms) {
    const also = alsoOf(term);
    const part =
      W.title * hit(title, term, also) +
      W.keyword * hit(keywords, term, also) +
      W.heading * hit(headings, term, also) +
      W.summary * hit(summary, term, also) +
      W.body * Math.min(countIn(body, term, also), 3);
    if (part > 0) matched++;
    score += part;
  }
  // A keyword phrase every word of which the query holds ("connect phone", "link iphone").
  let phrases = 0;
  for (const keyword of page.keywords) {
    const words = stems(keyword);
    if (words.length < 2) continue;
    const all = words.every((w) => terms.some((t) => t === w || alsoOf(t).has(w)));
    if (all) phrases++;
  }
  score += W.phrase * Math.min(phrases, 2);
  return score * (0.4 + 0.6 * (matched / terms.length));
}

/** At most SEARCH_MAX pages for the words, best first, with no model. */
export function searchGuide(index: GuideIndex, query: string, limit = SEARCH_MAX): GuideHit[] {
  const terms = queryTerms(query);
  return index.pages
    .map((page) => ({ page, score: scorePage(page, terms) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.page.order - b.page.order)
    .slice(0, Math.min(limit, SEARCH_MAX))
    .map(({ page, score }) => ({
      id: page.id,
      title: page.title,
      summary: page.summary,
      heading: bestHeading(page, terms),
      score: Math.round(score * 10) / 10,
    }));
}

// ------------------------------------------------------------------ reading

export class GuideRefusal extends Error {}

export interface GuideRead {
  id: string;
  title: string;
  section: string;
  text: string;
  /** The headings whose parts were cut off, when the text was. */
  more: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

/**
 * A page as text, or one heading's part, at most READ_MAX characters, cut at a line with "more
 * under:" naming the headings left out. Only an id the index holds is read.
 */
export function readGuide(
  index: GuideIndex,
  id: string,
  heading?: string | null,
  max = READ_MAX,
): GuideRead {
  const page = index.byId.get(id.trim());
  if (!page)
    throw new GuideRefusal(`No guide page has the id "${id}"; search_guide gives the ids.`);
  // The text, and where its first body character and its end sit in the page's body.
  let text: string;
  let header = 0;
  let from = 0;
  let to = page.body.length;
  if (heading?.trim()) {
    const want = norm(heading.replace(/^#+\s*/, ''));
    const h =
      page.headings.find((x) => norm(x.text) === want) ??
      page.headings.find((x) => norm(x.text).includes(want));
    if (!h) {
      const names = page.headings.map((x) => x.text).join('; ') || 'none';
      throw new GuideRefusal(
        `The page "${page.title}" has no heading "${heading}". Its headings: ${names}.`,
      );
    }
    from = h.start;
    to = h.end;
    text = page.body.slice(h.start, h.end).trimEnd();
  } else {
    const start = `# ${page.title}\n\n${page.summary}\n\n`;
    header = start.length;
    from = page.body.length - page.body.trimStart().length;
    text = `${start}${page.body.trim()}`;
  }
  const whole = { id: page.id, title: page.title, section: page.section };
  if (text.length <= max) return { ...whole, text, more: [] };
  const room = max - 200;
  const line = text.lastIndexOf('\n', room);
  const cut = line > room / 2 ? line : room;
  const kept = text.slice(0, cut).trimEnd();
  // The parts not given whole: each heading in the text whose part ends past the cut.
  const cutInBody = from + Math.max(0, cut - header);
  const more = page.headings
    .filter((h) => h.start >= from && h.start < to && h.end > cutInBody)
    .map((h) => h.text);
  const tail = more.length > 0 ? `more under: ${more.join('; ')}` : 'more follows on this page';
  return { ...whole, text: `${kept}\n\n… ${tail}`, more };
}

// ------------------------------------------------------------------ the map

/**
 * Each section with its pages' titles, at most `max` characters: pages are left out (from the
 * section that has the most) until it fits, never a section.
 */
export function guideMap(index: GuideIndex, max = MAP_MAX): string {
  const sections = sectionsOf(index).map((s) => ({
    section: s.section,
    titles: s.pages.map((p) => p.title),
    cut: false,
  }));
  const render = () =>
    sections
      .map((s) => {
        const list = s.titles.join('; ');
        const rest = s.cut ? (list ? `; …` : '…') : '';
        return `- ${s.section}${list || rest ? `: ${list}${rest}` : ''}`;
      })
      .join('\n');
  let text = render();
  while (text.length > max) {
    const most = sections.reduce<(typeof sections)[number] | null>(
      (a, s) => (s.titles.length > 0 && (!a || s.titles.length > a.titles.length) ? s : a),
      null,
    );
    if (!most) break;
    most.titles.pop();
    most.cut = true;
    text = render();
  }
  return text;
}
