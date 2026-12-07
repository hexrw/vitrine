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
import { basename } from 'node:path';
import type {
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
  if (terms.length === 0) return { query, total: 0, matches: [], ms: 0 };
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
    return {
      id: r.id,
      rank: r.rank,
      source: r.why.source,
      snippet: shown?.snippet || null,
      highlights: shown?.highlights ?? [],
    };
  });
  return {
    query,
    total: results.length,
    matches,
    ms: Math.round(performance.now() - started),
  };
}
