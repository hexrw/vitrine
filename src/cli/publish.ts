// Commands that publish to a session's page, and the ones to look at and tidy it.
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { open } from '../core/db.ts';
import { baseUrl, sessionUrl } from '../core/paths.ts';
import { syncLive } from '../core/sessions.ts';
import {
  addItem,
  deleteItem,
  guessMime,
  kindFor,
  listSessions,
  sessionItems,
  setSession,
} from '../core/store.ts';
import { ITEM_KINDS, type ItemKind } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import {
  CAPTION,
  isFile,
  openSession,
  printView,
  report,
  SECTION,
  sessionId,
  TITLE,
  textOrStdin,
} from './common.ts';

const toKind = (text: string | undefined): ItemKind | undefined =>
  ITEM_KINDS.find((k) => k === text);

function add(input: Input): void {
  const files = input.strs('files');
  sessionId(input);
  for (const path of files) if (!isFile(path)) die(`no such file: ${path}`);
  const { db, sid } = openSession(input);
  const caption = input.str('caption') ?? null;
  const section = input.str('section') ?? null;
  for (const path of files) {
    const kind = toKind(input.str('kind')) ?? kindFor(path, guessMime(path));
    const title = files.length === 1 && input.str('title') ? input.str('title') : basename(path);
    const diagram = kind === 'diagram';
    const id = addItem(db, sid, {
      kind,
      title,
      caption,
      section,
      src: diagram ? null : path,
      body: diagram ? readFileSync(path, 'utf8') : null,
      meta: { source: resolve(path) },
    });
    report(sid, id, kind, title);
  }
}

async function diagram(input: Input): Promise<void> {
  const source = input.str('source') ?? '-';
  sessionId(input);
  if (source !== '-' && !isFile(source)) die(`no such file: ${source}`);
  const body = source === '-' ? await Bun.stdin.text() : readFileSync(source, 'utf8');
  if (!body.trim()) die('empty diagram');
  const { db, sid } = openSession(input);
  const title = input.str('title');
  const id = addItem(db, sid, {
    kind: 'diagram',
    title,
    caption: input.str('caption') ?? null,
    section: input.str('section') ?? null,
    body,
  });
  report(sid, id, 'diagram', title);
}

function link(input: Input): void {
  const { db, sid } = openSession(input);
  const url = input.str('url') ?? '';
  const title = input.str('title') || url;
  const id = addItem(db, sid, {
    kind: 'link',
    title,
    caption: input.str('caption') ?? null,
    section: input.str('section') ?? null,
    url,
  });
  report(sid, id, 'link', title);
}

async function note(input: Input): Promise<void> {
  sessionId(input);
  const body = await textOrStdin(input.str('text') ?? '');
  const { db, sid } = openSession(input);
  const title = input.str('title') ?? null;
  const id = addItem(db, sid, { kind: 'note', title, section: input.str('section') ?? null, body });
  report(sid, id, 'note', title || body.slice(0, 40));
}

async function summary(input: Input): Promise<void> {
  sessionId(input);
  const text = await textOrStdin(input.str('text') ?? '');
  const { db, sid } = openSession(input);
  setSession(db, sid, { summary: text.trim() });
  console.log('summary saved');
  printView(sid);
}

function set(input: Input): void {
  const { db, sid } = openSession(input);
  setSession(db, sid, {
    name: input.str('name'),
    ticket: input.str('ticket'),
    prUrl: input.str('pr'),
    branch: input.str('branch'),
    project: input.str('project'),
  });
  printView(sid);
}

function ls(input: Input): void {
  if (input.flag('all')) {
    const db = open();
    syncLive(db);
    const cards = listSessions(db).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    for (const s of cards) {
      const total = Object.values(s.counts).reduce((sum, n) => sum + (n ?? 0), 0);
      const label = s.name || s.cwd || '';
      console.log(
        `${s.id.slice(0, 8)}  ${s.status.padEnd(7)} ${String(total).padStart(3)}  ${label}`,
      );
    }
    return;
  }
  const sid = sessionId(input);
  for (const item of sessionItems(open(), sid)) {
    const label = item.title || item.url || (item.body ?? '').slice(0, 50);
    const section = item.section ? `  [${item.section}]` : '';
    console.log(`#${String(item.id).padEnd(4)} ${item.kind.padEnd(8)} ${label}${section}`);
  }
  printView(sid);
}

function rm(input: Input): void {
  const db = open();
  for (const id of input.nums('ids')) {
    console.log(deleteItem(db, id) ? `removed #${id}` : `no item #${id}`);
  }
}

function url(input: Input): void {
  console.log(input.flag('board') ? baseUrl() : sessionUrl(sessionId(input)));
}

function openPage(input: Input): void {
  const target = input.flag('board') ? baseUrl() : sessionUrl(sessionId(input));
  const opener = Bun.which('open') ?? Bun.which('xdg-open');
  if (opener) Bun.spawnSync([opener, target], { stdio: ['ignore', 'inherit', 'inherit'] });
  console.log(target);
}

export const PUBLISH: CommandSpec[] = [
  {
    name: 'add',
    group: 'publish',
    summary: 'Attach existing files: screenshots, videos, PDFs, logs, anything',
    details: [
      'The kind is detected from each file: video, image, PDF, HTML page (shown in a frame), ' +
        'text and logs (shown inline), .mmd Mermaid diagram, anything else as a download. ' +
        'Each file becomes its own item. Videos get a poster and their length, images a ' +
        'thumbnail and their size, when ffmpeg is installed.',
    ],
    session: true,
    args: [{ name: 'files', count: '+', help: 'files to attach; each is copied into the store' }],
    options: [
      { ...TITLE, help: 'short label shown in the UI (with several files: their file names)' },
      CAPTION,
      SECTION,
      { name: 'kind', type: 'string', choices: ITEM_KINDS, help: 'override the detected kind' },
    ],
    examples: [
      'vitrine add report.pdf -t "Generated contract" -c "Page 3 has the new signature block."',
      'vitrine add before.png after.png --section "Cart header"',
    ],
    run: add,
  },
  {
    name: 'diagram',
    group: 'publish',
    summary: 'Attach a Mermaid diagram (file, or - for stdin)',
    details: [
      'Mermaid draws it in the browser; the syntax is not checked here. Keep to flowchart, ' +
        'sequenceDiagram, stateDiagram-v2 or erDiagram and quote labels with punctuation.',
    ],
    session: true,
    args: [{ name: 'source', help: 'a Mermaid file, or - to read it from standard input' }],
    options: [{ ...TITLE, required: true }, CAPTION, SECTION],
    examples: [
      'vitrine diagram flow.mmd -t "Request path"',
      'printf \'flowchart LR\\n  A-->B\\n\' | vitrine diagram - -t "Save request"',
    ],
    run: diagram,
  },
  {
    name: 'link',
    group: 'publish',
    summary: 'Attach a link (PR, ticket, deployed page, dashboard)',
    session: true,
    args: [{ name: 'url', help: 'the address' }],
    options: [
      { ...TITLE, help: 'short label shown in the UI (default: the URL)' },
      CAPTION,
      SECTION,
    ],
    examples: ['vitrine link https://github.com/org/repo/pull/1 -t "Pull request"'],
    run: link,
  },
  {
    name: 'note',
    group: 'publish',
    summary: 'Attach a short text note (- for stdin)',
    session: true,
    args: [{ name: 'text', help: 'the note, or - to read it from standard input' }],
    options: [{ ...TITLE, help: 'short label shown in the UI' }, SECTION],
    examples: ['vitrine note "Blocked on the staging migration." -t "Open point"'],
    run: note,
  },
  {
    name: 'summary',
    group: 'publish',
    summary: "Set the session's two-or-three sentence summary",
    details: [
      'Replaces the previous summary. It is shown at the top of the page and on the board.',
    ],
    session: true,
    args: [{ name: 'text', help: 'the summary, or - to read it from standard input' }],
    examples: ['vitrine summary "The cart total now updates when a coupon is removed."'],
    run: summary,
  },
  {
    name: 'set',
    group: 'publish',
    summary: 'Set session details',
    details: ['Only the options given change; an empty value clears a field.'],
    session: true,
    options: [
      { name: 'name', type: 'string', help: 'session name shown on the board' },
      { name: 'ticket', type: 'string', help: 'ticket key, such as SHOP-152' },
      { name: 'pr', type: 'string', metavar: 'URL', help: 'pull request URL' },
      { name: 'branch', type: 'string', help: 'git branch' },
      { name: 'project', type: 'string', help: 'project name (default: from the folder)' },
    ],
    examples: ['vitrine set --ticket SHOP-152 --pr https://github.com/org/repo/pull/123'],
    run: set,
  },
  {
    name: 'ls',
    group: 'look',
    summary: "List this session's items (--all: every session)",
    details: ['Each line is #id, kind and title, with the section in brackets.'],
    session: true,
    options: [{ name: 'all', type: 'boolean', help: 'list every session instead, newest first' }],
    run: ls,
  },
  {
    name: 'rm',
    group: 'look',
    summary: 'Remove items by id',
    details: ['Removes the items and their stored files. `vitrine ls` shows the ids.'],
    args: [{ name: 'ids', count: '+', type: 'int', help: 'item ids, as shown by vitrine ls' }],
    examples: ['vitrine rm 12 13'],
    run: rm,
  },
  {
    name: 'url',
    group: 'look',
    summary: "Print the URL of this session's page",
    session: true,
    options: [{ name: 'board', type: 'boolean', help: "the board's URL instead" }],
    run: url,
  },
  {
    name: 'open',
    group: 'look',
    summary: "Open this session's page in the browser",
    session: true,
    options: [{ name: 'board', type: 'boolean', help: 'open the board instead' }],
    run: openPage,
  },
];
