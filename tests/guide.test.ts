// The user guide (guide/): every page's front matter, its links, the setting keys and the labels
// it quotes, kept true against the code; the index, search and read the helper and the master use
// (src/core/guide.ts, src/server/guide-tools.ts); the guidance in their prompts; `vitrine guide`.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { ToolRefusal } from '../src/core/agent/driver.ts';
import {
  guideDirFor,
  guideIndex,
  guideMap,
  MAP_MAX,
  READ_MAX,
  readGuide,
  searchGuide,
  sectionsOf,
} from '../src/core/guide.ts';
import { GUIDE_RULE, guidanceFor, guideRules, guideTools } from '../src/server/guide-tools.ts';
import { SETTING_GROUPS, SETTINGS } from '../src/shared/settings-registry.ts';
import type { HelperStep } from '../src/shared/types.ts';
import { child, MAIN } from './run-cli.ts';

const ROOT = resolve(import.meta.dir, '..');
const GUIDE = join(ROOT, 'guide');
const PAIRING = 'remote/pair-a-device';
const index = guideIndex(GUIDE);
const temp = mkdtempSync(join(tmpdir(), 'vitrine-guide-'));

afterAll(() => rmSync(temp, { recursive: true, force: true }));

/** Every page's text outside code fences and inline code, with its file. */
const pages = index.pages.map((page) => {
  const file = join(GUIDE, `${page.id}.md`);
  const prose = page.body.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '');
  return { page, file, prose };
});

/** String literals of a TypeScript or Swift file, comments left out; a template's fixed parts. */
function literals(source: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      let text = '';
      while (j < source.length && source[j] !== c) {
        if (source[j] === '\\') {
          text += source.charAt(j + 1);
          j += 2;
          continue;
        }
        text += source.charAt(j);
        j++;
      }
      out.push(...text.split(/\$\{[^}]*\}|\\\([^)]*\)/));
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}

const norm = (s: string) =>
  s
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(…|\.\.\.|[.:])$/, '')
    // The words before a count: "Stop all (3)…" is quoted as Stop all.
    .replace(/ \($/, '')
    .trim()
    .toLowerCase();

/** Every label the web app, the command, the settings registry and the iPhone app show. */
const LABELS = (() => {
  const lib = join(ROOT, 'web/src/lib');
  const files = readdirSync(lib)
    .filter((f) => /^glossary.*\.ts$/.test(f) && !f.endsWith('.test.ts'))
    .map((f) => join(lib, f));
  files.push(join(ROOT, 'src/shared/worktree-words.ts')); // the page's and the command's
  files.push(join(ROOT, 'src/shared/limit-state.ts')); // the same, of the plan's limits
  files.push(join(ROOT, 'src/shared/blocked-words.ts')); // the same, of who refused
  files.push(join(ROOT, 'ios/VitrineKit/Sources/VitrineKit/Words.swift'));
  const words = files.flatMap((f) => literals(readFileSync(f, 'utf8')));
  for (const def of SETTINGS) {
    words.push(def.label);
    if (def.section) words.push(def.section);
    if (def.type === 'choice') words.push(...def.options.map((o) => o.label));
  }
  words.push(...SETTING_GROUPS.map((g) => g.label));
  return new Set(words.map(norm).filter(Boolean));
})();

const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

describe('the pages', () => {
  test('no section folder has a name .gitignore would leave out of the repository', () => {
    // A folder such as guide/data is ignored by the root's `data/` rule: its pages exist where
    // they were written and are missing from every checkout and install.
    const ignored = readFileSync(join(ROOT, '.gitignore'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'))
      .map((line) => line.replace(/^\//, '').replace(/\/$/, ''))
      .filter((line) => /^[\w.-]+$/.test(line));
    const folders = readdirSync(GUIDE, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(folders.filter((name) => ignored.includes(name))).toEqual([]);
  });

  test('every page has valid front matter, a sub-folder of its section and a unique title', () => {
    expect(index.problems).toEqual([]);
    expect(index.pages.length).toBeGreaterThan(5);
    const titles = new Map<string, string>();
    const sectionOfFolder = new Map<string, string>();
    for (const { page } of pages) {
      expect(titles.get(page.title.toLowerCase())).toBeUndefined();
      titles.set(page.title.toLowerCase(), page.id);
      const folder = dirname(page.id);
      expect(folder).not.toBe('.');
      expect(sectionOfFolder.get(folder) ?? page.section).toBe(page.section);
      sectionOfFolder.set(folder, page.section);
      expect(page.summary).toMatch(/[.!?]$/);
      expect(page.summary.length).toBeLessThan(300);
      expect(page.keywords.length).toBeGreaterThan(0);
    }
  });

  test('every internal link resolves, to a page and to a heading of it', () => {
    const broken: string[] = [];
    for (const { page, file, prose } of pages) {
      for (const m of prose.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const target = m[1] ?? '';
        if (/^(https?:|mailto:)/.test(target)) continue;
        const [path = '', anchor] = target.split('#');
        const to = path ? resolve(dirname(file), path) : file;
        const inside = !relative(GUIDE, to).startsWith('..');
        if (!inside || !existsSync(to)) {
          broken.push(`${page.id}: ${target}`);
          continue;
        }
        if (anchor) {
          const id = relative(GUIDE, to).replace(/\.md$/, '');
          const heads = index.byId.get(id)?.headings.map((h) => slug(h.text)) ?? [];
          if (!heads.includes(anchor)) broken.push(`${page.id}: ${target}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  test('every setting key the guide names is in the registry', () => {
    const keys = new Set<string>(SETTINGS.map((s) => s.key));
    const unknown: string[] = [];
    for (const { page, prose } of pages) {
      for (const m of prose.matchAll(/`([a-z][a-zA-Z0-9]+)`/g)) {
        const word = m[1] ?? '';
        if (word === 'vitrine' || word === 'claude') continue;
        if (!keys.has(word)) unknown.push(`${page.id}: ${word}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  test('every label the guide quotes in bold is one the app shows', () => {
    const unknown: string[] = [];
    for (const { page, prose } of pages) {
      const text = prose.replace(/`[^`\n]*`/g, '');
      for (const m of text.matchAll(/\*\*([^*\n]+)\*\*/g)) {
        const label = m[1] ?? '';
        if (!LABELS.has(norm(label))) unknown.push(`${page.id}: ${label}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  test('the marking is checked: a label the app does not have is caught', () => {
    expect(LABELS.has(norm('Pair a device'))).toBe(true);
    expect(LABELS.has(norm('Scan the QR code'))).toBe(false);
  });
});

/** What people ask, and the page that answers it: first or second in the search. */
const ASKED: [query: string, page: string][] = [
  ['how to pair a device', PAIRING],
  ['connect my phone', PAIRING],
  ['link iphone', PAIRING],
  ['pairing code', PAIRING],
  ['use vitrine on my phone', 'remote/vitrine-on-a-phone'],
  ['turn on remote access', 'remote/turn-on-remote-access'],
  ['keep the mac awake', 'remote/keep-this-mac-awake'],
  ['link a computer', 'remote/link-two-computers'],
  ['see the sessions on my server', 'remote/link-two-computers'],
  ['pair a server', 'remote/link-two-computers'],
  ['why did my session stop when the mac slept', 'scheduling/after-the-mac-slept'],
  ['start a session with bypass permissions', 'sessions/start-a-session'],
  ['save a prompt', 'chat/prepared-and-saved-prompts'],
  ['dictate a prompt', 'chat/send-a-message'],
  ['delete a session', 'sessions/remove-a-session'],
  ['what is the heavy slot', 'slot/the-heavy-slot'],
  ['update vitrine', 'start/install-update-remove'],
  ['how do I uninstall vitrine', 'start/install-update-remove'],
  ['first steps', 'start/start-here'],
  ['how do I bring in older sessions', 'start/install-update-remove'],
  ['import history', 'start/install-update-remove'],
  ['which subscription can I use now', 'usage/plan-limits'],
  ['when do my limits reset', 'usage/plan-limits'],
];

describe('search and read', () => {
  test('the owner’s ways of asking to pair find the pairing page first', () => {
    for (const query of ['how to pair a device', 'connect my phone', 'link iphone']) {
      expect(searchGuide(index, query)[0]?.id).toBe(PAIRING);
    }
  });

  test('somebody new finds Start here first, at its numbered steps', () => {
    for (const query of ['how do I begin', 'beginner', 'first ten minutes']) {
      expect(searchGuide(index, query)[0]?.id).toBe('start/start-here');
    }
    const start = index.byId.get('start/start-here');
    const steps = start?.headings[0];
    expect(steps?.text).toBe('Your first ten minutes');
    const text = start?.body.slice(steps?.start, steps?.end) ?? '';
    const numbered = text.split('\n').filter((line) => /^\d\. /.test(line));
    expect(numbered).toHaveLength(6);
    // Every step leads to its page.
    for (const step of numbered) expect(step).toMatch(/\]\([^)]+\.md/);
  });

  test('what people ask finds its page first or second', () => {
    const missed = ASKED.filter(
      ([query, page]) => !searchGuide(index, query, 2).some((hit) => hit.id === page),
    ).map(
      ([query, page]) =>
        `${query} -> ${searchGuide(index, query, 2).map((h) => h.id)}, not ${page}`,
    );
    expect(missed).toEqual([]);
  });

  test('without the guide, both tools say it is not installed, never that nothing matched', async () => {
    const [search, read] = guideTools({ dir: join(temp, 'no-guide') });
    await expect(search?.run({ query: 'pair a device' })).rejects.toThrow(
      'The guide is not installed',
    );
    await expect(read?.run({ id: PAIRING })).rejects.toThrow('The guide is not installed');
  });

  test('the compiled binary reads the guide in the install’s root; from source the one beside the code', () => {
    const root = () => '/opt/vitrine';
    expect(guideDirFor('/$bunfs/root', root)).toBe('/opt/vitrine/guide');
    expect(guideDirFor('B:\\~BUN\\root', root)).toBe('/opt/vitrine/guide');
    expect(guideDirFor(join(ROOT, 'src/core'), root)).toBe(GUIDE);
  });

  test('search_guide: at most 8 results, each with id, title, summary and a heading', async () => {
    const steps: HelperStep[] = [];
    const [search] = guideTools({ dir: GUIDE, record: (step) => steps.push(step) });
    const answer = (await search?.run({ query: 'session' })) as {
      pages: { id: string; title: string; summary: string; heading: string | null }[];
    };
    expect(answer.pages.length).toBeGreaterThan(0);
    expect(answer.pages.length).toBeLessThanOrEqual(8);
    for (const hit of answer.pages) {
      expect(Object.keys(hit).sort()).toEqual(['heading', 'id', 'summary', 'title']);
      expect(index.byId.has(hit.id)).toBe(true);
    }
    const none = (await search?.run({ query: 'zzqx' })) as { pages: unknown[]; note?: string };
    expect(none.pages).toEqual([]);
    expect(none.note).toBeDefined();
    // Recorded as the agents' other reads are: one step a call.
    expect(steps).toEqual([
      { tool: 'search_guide', count: answer.pages.length, subject: 'session' },
      { tool: 'search_guide', count: 0, subject: 'zzqx' },
    ]);
  });

  test('read_guide: the pairing page with its numbered steps and the labels the page shows', async () => {
    const read = guideTools({ dir: GUIDE })[1];
    const page = (await read?.run({ id: PAIRING })) as { text: string; title: string };
    expect(page.title).toBe('Pair a phone or another device');
    expect(page.text).toMatch(/^1\. On the Mac, open \*\*Settings\*\*/m);
    expect(page.text).toMatch(/^2\. Press \*\*Pair a device\*\*/m);
    expect(page.text).toMatch(/^6\. Press \*\*Pair\*\*\./m);
    expect(page.text.length).toBeLessThanOrEqual(READ_MAX);
    const part = (await read?.run({ id: PAIRING, heading: 'If it does not work' })) as {
      text: string;
    };
    expect(part.text.startsWith('## If it does not work')).toBe(true);
    expect(part.text).not.toContain('## Pair it');
  });

  test('read_guide refuses an id outside the index, and never reads a path', async () => {
    const read = guideTools({ dir: GUIDE })[1];
    for (const id of [
      'remote/nothing',
      '../README',
      '../../package.json',
      '/etc/hosts',
      'README',
    ]) {
      await expect(read?.run({ id })).rejects.toBeInstanceOf(ToolRefusal);
    }
    await expect(read?.run({ id: PAIRING, heading: 'No such part' })).rejects.toBeInstanceOf(
      ToolRefusal,
    );
  });

  test('a long page is cut at a line, naming the parts left out', () => {
    const read = readGuide(index, PAIRING, null, 900);
    expect(read.text.length).toBeLessThanOrEqual(900);
    expect(read.text).toMatch(/… more under: .*If it does not work/);
    expect(read.more).toContain('If it does not work');
  });

  test('the index is built again when a page changes', () => {
    const dir = join(temp, 'rebuild', 'area');
    mkdirSync(dir, { recursive: true });
    const page = (title: string) =>
      `---\ntitle: ${title}\nsummary: A page.\nsection: Area\norder: 1\nkeywords: [thing]\n---\n\n## Part\n\nText.\n`;
    const file = join(dir, 'page.md');
    writeFileSync(file, page('First'));
    utimesSync(file, new Date(1_000_000), new Date(1_000_000));
    expect(guideIndex(join(temp, 'rebuild')).byId.get('area/page')?.title).toBe('First');
    writeFileSync(file, page('Second'));
    utimesSync(file, new Date(2_000_000), new Date(2_000_000));
    expect(guideIndex(join(temp, 'rebuild')).byId.get('area/page')?.title).toBe('Second');
    writeFileSync(join(dir, 'bad.md'), 'no front matter\n');
    expect(guideIndex(join(temp, 'rebuild')).problems.map((p) => p.problem)).toEqual([
      'no front matter (--- lines with key: value)',
    ]);
  });
});

describe('what the agents are told', () => {
  test('the map lists every section, within its size', () => {
    const map = guideMap(index);
    expect(map.length).toBeLessThanOrEqual(MAP_MAX);
    for (const { section } of sectionsOf(index)) expect(map).toContain(`- ${section}`);
    // Cut by page titles, never by sections.
    const small = guideMap(index, 300);
    for (const { section } of sectionsOf(index)) expect(small).toContain(`- ${section}`);
  });

  test('the guidance: the map, the rule and the app’s nouns, under 1,200 characters besides the map', () => {
    for (const agent of ['helper', 'master'] as const) {
      const rules = guideRules(agent);
      expect(rules.length).toBeLessThan(1_200);
      expect(rules).toContain(GUIDE_RULE);
      expect(rules).toContain('how do I pair my phone');
      const all = guidanceFor(agent, GUIDE);
      expect(all).toContain(guideMap(index));
      expect(all.endsWith(rules)).toBe(true);
    }
    expect(guideRules('helper')).toContain('outside what you do');
    expect(guideRules('master')).toContain('a question for a session');
    expect(guidanceFor('helper', join(temp, 'none'))).toContain('not on this install');
  });
});

describe('vitrine guide', () => {
  test('prints the best pages for words, and a page by its id', async () => {
    // Allowed inside a session: it only reads.
    const inside = { ...process.env, CLAUDE_CODE_SESSION_ID: 'guide-test', VITRINE_TERMINAL: '1' };
    const found = await child(['bun', MAIN, 'guide', 'connect', 'my', 'phone'], { env: inside });
    expect(found.code).toBe(0);
    expect(found.out.split('\n')[0]).toStartWith(`${PAIRING}  `);
    const read = await child(['bun', MAIN, 'guide', '--read', PAIRING]);
    expect(read.out).toContain('Press **Pair a device**');
    const missing = await child(['bun', MAIN, 'guide', '--read', '../package']);
    expect(missing.code).toBe(1);
  });
});
