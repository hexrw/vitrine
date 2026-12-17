// `vitrine batch`: many items from one JSON manifest. The whole manifest is checked
// before anything is stored, so a run publishes everything or nothing.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { refOf } from '../core/card.ts';
import { addEvidence } from '../core/records.ts';
import { addItem, guessMime, kindFor, type NewItem, setSession } from '../core/store.ts';
import {
  createSuggestion,
  IMPROVEMENTS_OFF,
  improvementsOn,
  type NewSuggestion,
  suggestionRefusal,
} from '../core/suggestions.ts';
import { ITEM_KINDS, type ItemKind, type WorkRecord } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import {
  adoptPullRequest,
  guardSections,
  hintGaps,
  isFile,
  openSession,
  printAdded,
  printView,
  resolveRef,
  sessionId,
  warn,
} from './common.ts';
import { EXIT_REFUSED, filedLines, readWords, recorded, type Words } from './suggest.ts';

const SOURCES = ['file', 'url', 'diagram', 'note'] as const;
const ITEM_FIELDS = new Set<string>([...SOURCES, 'kind', 'title', 'caption', 'section', 'for']);
const TOP_FIELDS = new Set(['items', 'summary', 'pr', 'section', 'for', 'suggest']);
const SUGGEST_FIELDS = new Set(['change', 'what', 'target', 'why', 'from', 'cmd', 'replaces']);
const FILE_KINDS: readonly ItemKind[] = ITEM_KINDS.filter((k) => k !== 'link' && k !== 'note');

interface Planned {
  item: NewItem;
  title: string;
  /** Records (c1, v2) this item is evidence of. */
  for: string[];
}

interface Plan {
  items: Planned[];
  summary: string | null;
  pr: string | null;
  /** Improvements for future sessions (vitrine suggest), filed with the items. */
  suggestions: Words[];
}

/** "for": a short name or a list of them. */
function refList(value: unknown, at: string, problems: string[]): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  if (list.some((v) => typeof v !== 'string' || !v.trim())) {
    problems.push(`${at}for must be a record name such as "c1", or a list of them`);
    return [];
  }
  return list.map((v) => String(v).trim());
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Reads one entry of the items list; adds what is wrong with it to problems. */
function planItem(
  entry: unknown,
  at: string,
  base: string,
  section: string | null,
  problems: string[],
): Planned | null {
  if (!isRecord(entry)) {
    problems.push(`${at}: expected an object`);
    return null;
  }
  const before = problems.length;
  for (const key of Object.keys(entry)) {
    if (!ITEM_FIELDS.has(key)) problems.push(`${at}: unknown field '${key}'`);
  }
  const refs = refList(entry.for, `${at}: `, problems);
  const text: Record<string, string | undefined> = {};
  for (const key of ITEM_FIELDS) {
    if (key === 'for') continue;
    const value = entry[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'string') text[key] = value;
    else problems.push(`${at}: ${key} must be a string`);
  }
  const sources = SOURCES.filter((key) => text[key] !== undefined);
  if (sources.length !== 1) problems.push(`${at}: give exactly one of file, url, diagram or note`);
  const title = text.title?.trim() ?? '';
  if (!title) problems.push(`${at}: needs a title`);
  const kind = text.kind;
  if (kind !== undefined) {
    if (!FILE_KINDS.some((k) => k === kind)) {
      problems.push(`${at}: kind must be one of ${FILE_KINDS.join(', ')}`);
    } else if (text.file === undefined) {
      problems.push(`${at}: kind goes with file only`);
    }
  }
  let path: string | null = null;
  if (text.file !== undefined) {
    path = isAbsolute(text.file) ? text.file : resolve(base, text.file);
    if (!isFile(path)) problems.push(`${at}: no such file: ${path}`);
  }
  for (const key of ['url', 'diagram', 'note'] as const) {
    if (text[key] !== undefined && !text[key]?.trim()) problems.push(`${at}: empty ${key}`);
  }
  if (problems.length > before) return null;

  const shared = {
    title,
    caption: text.caption ?? null,
    section: text.section ?? section,
  };
  if (path) {
    const fileKind = FILE_KINDS.find((k) => k === kind) ?? kindFor(path, guessMime(path));
    const diagram = fileKind === 'diagram';
    return {
      title,
      for: refs,
      item: {
        ...shared,
        kind: fileKind,
        src: diagram ? null : path,
        body: diagram ? readFileSync(path, 'utf8') : null,
        meta: { source: path },
      },
    };
  }
  if (text.url !== undefined) {
    return { title, for: refs, item: { ...shared, kind: 'link', url: text.url } };
  }
  if (text.diagram !== undefined) {
    return { title, for: refs, item: { ...shared, kind: 'diagram', body: text.diagram } };
  }
  return { title, for: refs, item: { ...shared, kind: 'note', body: text.note ?? '' } };
}

/** "suggest": one suggestion or a list, each with vitrine suggest's fields. */
function planSuggestions(value: unknown, problems: string[]): Words[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  const out: Words[] = [];
  list.forEach((entry, n) => {
    const at = `suggest[${n}]`;
    if (!isRecord(entry)) {
      problems.push(`${at}: expected an object with "change", "what" and "target"`);
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!SUGGEST_FIELDS.has(key)) problems.push(`${at}: unknown field '${key}'`);
    }
    const text = (key: string): string | null => {
      const v = entry[key];
      if (v === undefined || v === null) return null;
      if (typeof v === 'string') return v;
      problems.push(`${at}: ${key} must be a string`);
      return null;
    };
    const from = entry.from;
    const origins = from === undefined || from === null ? [] : Array.isArray(from) ? from : [from];
    if (origins.some((o) => typeof o !== 'string'))
      problems.push(`${at}: from must be a string or a list`);
    const words = readWords({
      text: text('change') ?? '',
      what: text('what') ?? '',
      target: text('target') ?? '',
      why: text('why'),
      from: origins.filter((o): o is string => typeof o === 'string'),
      cmd: text('cmd'),
      replaces: text('replaces'),
    });
    if ('error' in words) problems.push(`${at}: ${words.error}`);
    else out.push(words);
  });
  return out;
}

/** Checks the whole manifest; dies listing every problem, or returns what to publish. */
function plan(raw: unknown, base: string): Plan {
  if (!isRecord(raw) && !Array.isArray(raw)) {
    die('batch: the manifest must be a JSON object with "items", or a list of items');
  }
  const top: Record<string, unknown> = Array.isArray(raw) ? { items: raw } : raw;
  const problems: string[] = [];
  for (const key of Object.keys(top)) {
    if (!TOP_FIELDS.has(key)) problems.push(`unknown field '${key}'`);
  }
  const optional = (key: string): string | null => {
    const value = top[key];
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') return value;
    problems.push(`${key} must be a string`);
    return null;
  };
  const summary = optional('summary');
  const pr = optional('pr');
  if (pr !== null && !/^https?:\/\/\S+$/.test(pr.trim())) problems.push('pr: not a URL');
  const section = optional('section');
  const shared = refList(top.for, '', problems);
  const suggestions = planSuggestions(top.suggest, problems);
  const entries = top.items ?? [];
  if (!Array.isArray(entries) || (entries.length === 0 && top.suggest === undefined)) {
    die('batch: the manifest lists no items');
  }
  const items = entries.map((entry, n) => planItem(entry, `items[${n}]`, base, section, problems));
  if (problems.length > 0) {
    die(
      `batch: ${counted(problems.length, 'problem')} in the manifest, nothing published:\n  ` +
        problems.join('\n  '),
    );
  }
  return {
    items: items
      .filter((p): p is Planned => p !== null)
      .map((p) => ({ ...p, for: [...new Set([...shared, ...p.for])] })),
    summary: summary?.trim() || null,
    pr: pr?.trim() || null,
    suggestions,
  };
}

async function batch(input: Input): Promise<void> {
  const source = input.str('manifest') ?? '-';
  sessionId(input);
  if (source !== '-' && !isFile(source)) die(`no such file: ${source}`);
  const text = source === '-' ? await Bun.stdin.text() : readFileSync(source, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    die(`batch: the manifest is not valid JSON (${reason})`);
  }
  const base = source === '-' ? process.cwd() : dirname(resolve(source));
  const { items, summary, pr, suggestions } = plan(raw, base);

  const { db, sid } = openSession(input);
  guardSections(
    db,
    sid,
    items.map((p) => p.item.section),
  );
  // Every record named is checked before anything is published.
  const records = new Map<string, WorkRecord>();
  for (const ref of new Set(items.flatMap((p) => p.for)))
    records.set(ref, resolveRef(db, sid, ref));
  // Every suggestion is checked against the caps, with those before it, before anything is published.
  // While improvements are off they are left out with a word, and the rest is published.
  const now = Date.now();
  const filing: NewSuggestion[] = [];
  const on = suggestions.length === 0 || improvementsOn(db);
  if (!on) warn(`batch: ${IMPROVEMENTS_OFF}; the rest is published`);
  for (const [n, words] of on ? suggestions.entries() : []) {
    const s: NewSuggestion = { ...recorded(db, sid, words.from ?? []), ...words };
    const refused = suggestionRefusal(db, s, now, filing);
    if (refused) {
      die(
        `batch: suggest[${n}] refused: ${refused.error}; nothing published`,
        refused.cap ? EXIT_REFUSED : 1,
      );
    }
    filing.push(s);
  }
  const proofs = new Map<string, number[]>();
  const ids: number[] = [];
  for (const { item, title, for: refs } of items) {
    const id = await addItem(db, sid, item);
    printAdded(id, item.kind, title);
    for (const ref of refs) proofs.set(ref, [...(proofs.get(ref) ?? []), id]);
    ids.push(id);
  }
  for (const [ref, proof] of proofs) {
    const record = records.get(ref);
    const updated = record ? addEvidence(db, record.id, proof, 'agent') : null;
    if (updated)
      console.log(`evidence: ${proof.map((id) => `#${id}`).join(' ')} -> ${refOf(updated)}`);
  }
  if (summary) {
    setSession(db, sid, { summary });
    console.log('summary saved');
  }
  if (pr) {
    setSession(db, sid, { prUrl: pr });
    console.log(`pr: ${pr} is now this session's pull request`);
  } else {
    for (const { item } of items) {
      const line = item.url ? adoptPullRequest(db, sid, item.url) : null;
      if (line) console.log(line);
    }
  }
  for (const s of filing)
    for (const line of filedLines(createSuggestion(db, s, now))) console.log(line);
  printView(sid);
  hintGaps(db, sid, ids);
}

export const BATCH: CommandSpec[] = [
  {
    name: 'batch',
    group: 'publish',
    summary: 'Publish many items at once from a JSON manifest (file, or - for stdin)',
    details: [
      'For a set of captures from one QA run, and for agents whose chained vitrine commands ' +
        'are refused. The manifest is a JSON object, or just its list of items. Top level: ' +
        '"items" (required unless "suggest" is given), "summary" (sets the session summary), "pr" (sets the session PR), ' +
        '"section" (the default section of every item), "for" (records every item is ' +
        'evidence of) and "suggest" (an improvement for future sessions, or a list: "change", ' +
        '"what", "target" and optionally "why", "from", "cmd", "replaces", as vitrine suggest ' +
        'takes them; with it, "items" may be left out).',
      'Each item has exactly one source: "file" (a path, relative to the manifest\'s folder, ' +
        'or to the working folder when the manifest comes from stdin), "url" (a link), ' +
        '"diagram" (Mermaid source) or "note" (text). Then "title" (required: what it shows), ' +
        '"caption" (what to look at), "section", "for" (a record such as "c1", or a list, ' +
        'that the item is evidence of) and for a file "kind" to override the detected kind.',
      'The whole manifest is checked first. Any problem is listed, every one of them, and ' +
        'nothing is published. Otherwise it prints one added line per item and one view line. ' +
        "A pull request link becomes the session's PR when none is set.",
    ],
    session: true,
    args: [{ name: 'manifest', help: 'the manifest file, or - to read it from standard input' }],
    examples: [
      'vitrine batch qa/manifest.json',
      'vitrine batch - < manifest.json',
      '',
      'manifest.json:',
      '{',
      '  "summary": "The cart total now updates when a coupon is removed.",',
      '  "section": "After",',
      '  "items": [',
      '    { "file": "cart.png", "title": "Cart total after removing a coupon",',
      '      "caption": "The total row drops from 42.00 to 35.70." },',
      '    { "file": "checkout.webm", "title": "Checkout with a coupon removed",',
      '      "caption": "The total updates before the payment step." },',
      '    { "diagram": "flowchart LR\\n  Cart-->API", "title": "Save request" },',
      '    { "url": "https://github.com/org/shop/pull/123", "title": "Pull request" }',
      '  ]',
      '}',
    ],
    run: batch,
  },
];
