// The Resume tab's search (GET /api/hosted-sessions/resumable/search): every session of the
// Resume list (src/core/resumable.ts), found by what it said and did, through the board's
// full-text index (src/core/search.ts). Each session has its own documents there, kind `resume`:
//
//   names    its names: Claude Code's set and generated titles, the board's, Vitrine's terminal's
//   place    its ticket key, worktree, folder, branch (and the one its gone worktree had), project
//   reports  every report the board read from it (a turn's last substantial reply); for a session
//            the board never read, the last such reply in its transcript's tail
//   summary  its summary, the board's recap and Claude Code's recaps (away summaries)
//   pulls    the titles of its pull requests
//   prompts  the prompts typed in it (Claude Code's prompt history), else its first prompt
//
// A search is words (every one must be found, in any of a session's documents), "quoted phrases"
// (found as typed), and its last word taken as the start of one while it is typed. An exact
// ticket key or id ranks first, then a title, folder or branch, then a report, summary or pull
// request, then a prompt; the latest worked in first within a rank. The documents are written
// again only where they changed, at most every two seconds.
//
// A row found by what it said shows the words around them: the index's snippet, read as words
// (plainSnippet: Markdown's marks dropped, never a word cut), at most two lines of the dialog.
// Every session found is counted per project, so the dialog's totals are whole when the page of
// matches sent is not.
import { basename } from 'node:path';
import { fitSnippet, type Snippet } from '../shared/snippet.ts';
import type {
  HostedResumableCount,
  HostedResumableHeld,
  HostedResumableMatch,
  HostedResumableSearchResponse,
  HostedResumableSource,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { type CatalogueEntry, resumableCatalogue } from './resumable.ts';
import { type OwnDoc, RESUME_KIND, type SearchEngine, searchEngine } from './search.ts';

/** Where a document's words count: what the person is told, and the rank (lower first). */
const SOURCES: Record<string, { source: HostedResumableSource; rank: number }> = {
  names: { source: 'title', rank: 1 },
  place: { source: 'place', rank: 1 },
  reports: { source: 'report', rank: 2 },
  summary: { source: 'summary', rank: 2 },
  pulls: { source: 'pull-request', rank: 2 },
  prompts: { source: 'prompt', rank: 3 },
};

export const SEARCH_LIMIT = 50;
export const SEARCH_MAX = 200;
const TERMS_MAX = 12;
const SYNC_EVERY_MS = 2000;
const REPORTS_CHARS = 100_000;

/** One part of a search: a word or a quoted phrase, as an FTS5 query of its own. */
export interface Term {
  text: string;
  /** The FTS5 phrase: quoted, a star after it when it is the start of a word still typed. */
  fts: string;
  /** Reads as a session id or its start. */
  idLike: boolean;
  /** Reads as a ticket key (KIO-7). */
  keyLike: boolean;
}

/**
 * What the person typed as terms: "quoted phrases" whole, other words one by one; the last one,
 * when typing goes on (no space or closing quote after it), a prefix. At most twelve.
 */
export function parseQuery(query: string): Term[] {
  const parts = [...query.matchAll(/"([^"]*)("?)|([^\s"]+)/g)];
  const terms: Term[] = [];
  for (const [i, m] of parts.entries()) {
    const last = i === parts.length - 1;
    const quoted = m[1] !== undefined;
    const text = (quoted ? (m[1] ?? '') : (m[3] ?? '')).trim().replace(/\s+/g, ' ');
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    const typing = last && (quoted ? m[2] === '' : !/\s$/.test(query));
    terms.push({
      text,
      fts: `"${text}"${typing ? '*' : ''}`,
      idLike: !quoted && /^[0-9a-f]{8}[0-9a-f-]{0,28}$/i.test(text),
      keyLike: !quoted && /^[A-Za-z][A-Za-z0-9]{0,15}-\d{1,9}$/.test(text),
    });
  }
  return terms.slice(0, TERMS_MAX);
}

const docKey = (source: string, id: string) => `${RESUME_KIND}:${source}:${id}`;

// ---------------------------------------------------------------- snippets

/** A snippet's length at most: two lines of the dialog's list. */
export const SNIPPET_MAX = 130;
const ELLIPSIS = '…';

/** Lines that are only Markdown: a table's rule, a horizontal rule, a code fence. */
const RULE_LINE =
  /^\s*(?:\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?|([-*_])(?:\s*\1){2,}|(?:`{3,}|~{3,})[\w-]*)\s*$/;
/** What starts a line as Markdown: heading marks, quote marks, a list's bullet and task box. */
const LINE_MARK = /^\s*(?:#{1,6}\s+|(?:>\s*)+|[-*+]\s+(?:\[[ xX]\]\s+)?)/;
const LINK = /!?\[([^\]\n]*)\]\(([^)\s]*)((?:\s+"[^"\n]*")?)(\)|$)/g;
/** The end of a link the snippet starts in: `](address)`. */
const LINK_END = /\]\(([^)\s]*)\)/g;
const AUTOLINK = /<(https?:\/\/[^>\s]+)>/g;
const STRONG = /\*{2,}|~~|(?<![\p{L}\p{N}])_{2,}|_{2,}(?![\p{L}\p{N}])/gu;
const EMPHASIS =
  /(?<![\p{L}\p{N}*\\])\*(?=[^\s*])[^*\n]*?[^\s*\\]\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_\\])_(?=[^\s_])[^_\n]*?[^\s_\\]_(?![\p{L}\p{N}_])/gu;
const ESCAPE = /\\(?=[\\`*_{}[\]()#+\-.!|>~])/g;

/**
 * The index's snippet (line breaks kept, the words found at `highlights`) as words: Markdown's
 * table rules and pipes, emphasis, code ticks and fences, heading, quote and list marks and link
 * syntax dropped (a link's address stays only while a word found is in it), whitespace collapsed.
 * Where the index cut the text (an ellipsis at that end) the word there may be cut too: it goes,
 * unless it was found. Then at most SNIPPET_MAX characters, cut at spaces.
 */
export function plainSnippet(raw: string, highlights: readonly [number, number][]): Snippet {
  // What becomes of each character: itself, a space, or nothing (null); and whether a rule took it.
  const out: (string | null)[] = Array.from({ length: raw.length }, (_, i) => raw[i] ?? null);
  const taken = new Uint8Array(raw.length);
  const set = (from: number, to: number, value: string | null) => {
    for (let i = from; i < to; i++) {
      out[i] = value;
      taken[i] = 1;
    }
  };
  const drop = (from: number, to: number) => set(from, to, null);
  const blank = (from: number, to: number) => set(from, to, ' ');
  const found = (from: number, to: number) => highlights.some(([a, b]) => a < to && b > from);
  const free = (from: number, to: number) => !taken.slice(from, to).some((t) => t === 1);

  let at = 0;
  for (const line of raw.split('\n')) {
    if (RULE_LINE.test(line)) blank(at, at + line.length);
    else {
      const mark = LINE_MARK.exec(line);
      if (mark) blank(at, at + mark[0].length);
    }
    at += line.length + 1;
  }
  for (const m of raw.matchAll(LINK)) {
    const start = m.index;
    const text = m[1] ?? '';
    const open = start + (m[0].startsWith('!') ? 1 : 0);
    const close = open + 1 + text.length;
    const address = close + 2;
    const end = address + (m[2] ?? '').length;
    if (!free(start, start + m[0].length)) continue;
    drop(start, open + 1);
    if (found(address, end)) {
      // The word found is in the address: it stays, after the link's words.
      blank(close, close + 1);
      drop(end, end + (m[3] ?? '').length);
    } else drop(close, start + m[0].length);
  }
  for (const m of raw.matchAll(LINK_END)) {
    const end = m.index + m[0].length;
    if (!free(m.index, end)) continue;
    if (found(m.index, end)) blank(m.index, m.index + 1);
    else drop(m.index, end);
  }
  for (const m of raw.matchAll(AUTOLINK)) {
    drop(m.index, m.index + 1);
    drop(m.index + m[0].length - 1, m.index + m[0].length);
  }
  for (const m of raw.matchAll(/`+/g)) drop(m.index, m.index + m[0].length);
  for (const m of raw.matchAll(STRONG)) drop(m.index, m.index + m[0].length);
  for (const m of raw.matchAll(EMPHASIS)) {
    drop(m.index, m.index + 1);
    drop(m.index + m[0].length - 1, m.index + m[0].length);
  }
  for (const m of raw.matchAll(ESCAPE)) drop(m.index, m.index + 1);
  for (const m of raw.matchAll(/\|/g)) if (free(m.index, m.index + 1)) blank(m.index, m.index + 1);

  // Whitespace collapsed, each place in `raw` mapped to its place in the text.
  let text = '';
  const map = new Array<number>(raw.length + 1);
  for (let i = 0; i < raw.length; i++) {
    map[i] = text.length;
    const c = out[i];
    if (c === null || c === undefined) continue;
    if (/\s/.test(c)) {
      if (text && !text.endsWith(' ')) text += ' ';
    } else text += c;
  }
  map[raw.length] = text.length;
  if (text.endsWith(' ')) text = text.slice(0, -1);
  let marks = highlights
    .map(
      ([a, b]) => [map[a] ?? 0, Math.min(map[b] ?? text.length, text.length)] as [number, number],
    )
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);

  // The index's cuts: the word at a cut end may be part of a longer one.
  if (text.startsWith(ELLIPSIS)) {
    const space = text.indexOf(' ');
    if (space > 0 && !marks.some(([a]) => a < space)) {
      const cut = space + 1 - ELLIPSIS.length;
      text = `${ELLIPSIS}${text.slice(space + 1)}`;
      marks = marks.map(([a, b]) => [a - cut, b - cut]);
    }
  }
  if (text.endsWith(ELLIPSIS) && text.length > ELLIPSIS.length) {
    const space = text.lastIndexOf(' ');
    if (space > 0 && !marks.some(([, b]) => b > space)) {
      text = `${text.slice(0, space)}${ELLIPSIS}`;
    }
  }
  return fitSnippet(text, marks, SNIPPET_MAX);
}

/** Every session's documents, from the list and what the board holds of them. */
function documents(db: Db, entries: readonly CatalogueEntry[]): OwnDoc[] {
  const reports = new Map<string, string[]>();
  for (const r of db.sqlite
    .query('SELECT session_id AS id, text FROM activity_reports ORDER BY at')
    .all() as { id: string; text: string }[]) {
    const list = reports.get(r.id) ?? [];
    list.push(r.text);
    reports.set(r.id, list);
  }
  const recaps = new Map(
    (
      db.sqlite
        .query('SELECT session_id AS id, recap FROM activity WHERE recap IS NOT NULL')
        .all() as {
        id: string;
        recap: string;
      }[]
    ).map((r) => [r.id, r.recap]),
  );
  const pulls = new Map<string, string[]>();
  for (const p of db.sqlite
    .query(
      `SELECT l.session_id AS id, p.title AS title FROM session_pull_requests l
         JOIN pull_requests p ON p.id = l.pull_request_id WHERE p.title IS NOT NULL`,
    )
    .all() as { id: string; title: string }[]) {
    const list = pulls.get(p.id) ?? [];
    list.push(p.title);
    pulls.set(p.id, list);
  }

  const docs: OwnDoc[] = [];
  for (const e of entries) {
    const s = e.session;
    const at = s.lastAt;
    const add = (source: string, parts: (string | null | undefined)[]) => {
      const body = [...new Set(parts.map((p) => p?.trim()).filter((p): p is string => !!p))].join(
        '\n\n',
      );
      if (body)
        docs.push({ key: docKey(source, s.id), sessionId: s.id, heading: source, body, at });
    };
    add('names', s.names);
    add('place', [
      s.ticket,
      s.worktree,
      s.cwd ? basename(s.cwd) : null,
      s.gone ? basename(s.gone) : null,
      s.branch,
      e.goneBranch,
      s.project,
    ]);
    const read = reports.get(s.id);
    add('reports', read?.length ? [read.join('\n\n').slice(-REPORTS_CHARS)] : [e.facts.reply]);
    add('summary', [s.summary, e.summary, recaps.get(s.id), ...e.facts.recaps]);
    add('pulls', pulls.get(s.id) ?? []);
    add('prompts', e.typed.length ? e.typed : [s.firstPrompt]);
  }
  return docs;
}

const synced = new WeakMap<SearchEngine, number>();

function syncDocs(db: Db, engine: SearchEngine, entries: readonly CatalogueEntry[]): void {
  const at = synced.get(engine) ?? 0;
  if (Date.now() - at < SYNC_EVERY_MS) return;
  engine.syncOwn(documents(db, entries));
  synced.set(engine, Date.now());
}

interface Best {
  rank: number;
  source: HostedResumableSource;
  key: string | null;
}

const better = (a: Best | undefined, b: Best) => !a || b.rank < a.rank;

/** GET .../resumable/search?q=Q&limit=N: the sessions found, the best first. */
export async function searchResumable(
  db: Db,
  query: string,
  limit = SEARCH_LIMIT,
): Promise<HostedResumableSearchResponse> {
  const started = performance.now();
  const terms = parseQuery(query);
  const n = Math.max(1, Math.min(SEARCH_MAX, Math.trunc(limit) || SEARCH_LIMIT));
  if (terms.length === 0) return { query, total: 0, matches: [], ms: 0, counts: [] };
  const entries = await resumableCatalogue(db);
  const engine = searchEngine(db);
  syncDocs(db, engine, entries);

  // For each term, the sessions it is found in, and where best.
  const found = terms.map((term) => {
    const best = new Map<string, Best>();
    for (const m of engine.matchDocs(term.fts, { kinds: [RESUME_KIND] })) {
      const where = m.heading ? SOURCES[m.heading] : undefined;
      if (!m.sessionId || !where) continue;
      const hit = { rank: where.rank, source: where.source, key: m.key };
      if (better(best.get(m.sessionId), hit)) best.set(m.sessionId, hit);
    }
    const wanted = term.text.toLowerCase();
    for (const { session: s } of entries) {
      if (term.idLike && s.id.toLowerCase().startsWith(wanted)) {
        best.set(s.id, { rank: 0, source: 'id', key: null });
      } else if (term.keyLike && s.ticket?.toLowerCase() === wanted) {
        best.set(s.id, { rank: 0, source: 'ticket', key: null });
      }
    }
    return best;
  });

  const lastAt = new Map(entries.map((e) => [e.session.id, e.session.lastAt ?? 0]));
  const [first, ...rest] = found;
  const results: { id: string; rank: number; why: Best }[] = [];
  for (const [id] of first ?? []) {
    if (!rest.every((m) => m.has(id))) continue;
    const per = found.map((m) => m.get(id)).filter((b): b is Best => !!b);
    const exact = per.find((b) => b.rank === 0);
    // Ranked by the term found in the weakest place; that place is the one to show.
    const why = exact ?? per.reduce((a, b) => (b.rank > a.rank ? b : a));
    results.push({ id, rank: why.rank, why });
  }
  results.sort((a, b) => a.rank - b.rank || (lastAt.get(b.id) ?? 0) - (lastAt.get(a.id) ?? 0));

  // The words in their place, for the page of results whose match is not in a name.
  const page = results.slice(0, n);
  const keys = page
    .map((r) => r.why.key)
    .filter((k): k is string => !!k && !k.startsWith(`${RESUME_KIND}:names:`));
  const any = terms.map((t) => t.fts).join(' OR ');
  const snippets = new Map(
    engine
      .matchDocs(any, { kinds: [RESUME_KIND], keys, snippets: true })
      .map((m) => [m.key, m] as const),
  );
  const matches: HostedResumableMatch[] = page.map((r) => {
    const shown = r.why.key ? snippets.get(r.why.key) : undefined;
    const plain = shown?.snippet ? plainSnippet(shown.snippet, shown.highlights) : null;
    return {
      id: r.id,
      rank: r.rank,
      source: r.why.source,
      snippet: plain?.snippet || null,
      highlights: plain?.highlights ?? [],
    };
  });
  return {
    query,
    total: results.length,
    matches,
    ms: Math.round(performance.now() - started),
    counts: countByProject(
      entries,
      results.map((r) => r.id),
    ),
  };
}

/** The sessions found, all of them, per project: offered, and held back by reason. */
function countByProject(
  entries: readonly CatalogueEntry[],
  found: readonly string[],
): HostedResumableCount[] {
  const sessions = new Map(entries.map((e) => [e.session.id, e.session]));
  const per = new Map<string | null, { offered: number; held: Map<HostedResumableHeld, number> }>();
  for (const id of found) {
    const s = sessions.get(id);
    if (!s) continue;
    const count = per.get(s.projectId) ?? { offered: 0, held: new Map() };
    if (s.held) count.held.set(s.held, (count.held.get(s.held) ?? 0) + 1);
    else count.offered++;
    per.set(s.projectId, count);
  }
  return [...per].map(([projectId, c]) => ({
    projectId,
    offered: c.offered,
    held: [...c.held]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count),
  }));
}
