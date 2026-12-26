// Commands that publish to a session's page, and the ones to look at and tidy it.
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { buildCard, type Card } from '../core/card.ts';
import { open } from '../core/db.ts';
import { publicUrl, sessionUrl } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import { syncLive } from '../core/sessions.ts';
import {
  addItem,
  guessMime,
  kindFor,
  listSessions,
  patchItem,
  sessionItems,
  setSession,
  trashItem,
} from '../core/store.ts';
import { endOfWorkNote } from '../hooks/sections.ts';
import { claim } from '../hooks/state.ts';
import { ITEM_KINDS, type ItemKind } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import {
  adoptPullRequest,
  attachEvidence,
  browserOpener,
  CAPTION,
  FOR,
  forRecords,
  hintGaps,
  insideSession,
  isFile,
  missingLine,
  namedSession,
  openSession,
  printAdded,
  printHints,
  printView,
  SECTION,
  sessionId,
  TITLE,
  textOrStdin,
  warn,
} from './common.ts';

const toKind = (text: string | undefined): ItemKind | undefined =>
  ITEM_KINDS.find((k) => k === text);

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function add(input: Input): Promise<void> {
  const files = input.strs('files');
  const titles = input.strs('title');
  const captions = input.strs('caption');
  sessionId(input);
  const have = counted(files.length, 'file');
  if (titles.length > 0 && titles.length !== files.length) {
    die(
      `add: ${have} but ${counted(titles.length, 'title')}: give one -t per file, in the same ` +
        'order, or none',
    );
  }
  if (captions.length > 1 && captions.length !== files.length) {
    die(
      `add: ${have} but ${counted(captions.length, 'caption')}: give one -c per file, in the ` +
        'same order, one for all, or none',
    );
  }
  for (const path of files) if (!isFile(path)) die(`no such file: ${path}`);
  const { db, sid } = openSession(input);
  const records = forRecords(db, sid, input);
  const section = input.str('section') ?? null;
  const ids: number[] = [];
  for (const [n, path] of files.entries()) {
    const kind = toKind(input.str('kind')) ?? kindFor(path, guessMime(path));
    const title = titles[n] ?? basename(path);
    const caption = (captions.length === 1 ? captions[0] : captions[n]) ?? null;
    const diagram = kind === 'diagram';
    const id = await addItem(db, sid, {
      kind,
      title,
      caption,
      section,
      src: diagram ? null : path,
      body: diagram ? readFileSync(path, 'utf8') : null,
      meta: { source: resolve(path) },
    });
    printAdded(id, kind, title);
    ids.push(id);
  }
  attachEvidence(db, records, ids);
  printView(sid);
  hintGaps(db, sid, ids);
}

async function diagram(input: Input): Promise<void> {
  const source = input.str('source') ?? '-';
  sessionId(input);
  if (source !== '-' && !isFile(source)) die(`no such file: ${source}`);
  const body = source === '-' ? await Bun.stdin.text() : readFileSync(source, 'utf8');
  if (!body.trim()) die('empty diagram');
  const { db, sid } = openSession(input);
  const records = forRecords(db, sid, input);
  const title = input.str('title');
  const id = await addItem(db, sid, {
    kind: 'diagram',
    title,
    caption: input.str('caption') ?? null,
    section: input.str('section') ?? null,
    body,
  });
  printAdded(id, 'diagram', title);
  attachEvidence(db, records, [id]);
  printView(sid);
  hintGaps(db, sid, [id]);
}

async function link(input: Input): Promise<void> {
  const { db, sid } = openSession(input);
  const records = forRecords(db, sid, input);
  const url = input.str('url') ?? '';
  const title = input.str('title') || url;
  const id = await addItem(db, sid, {
    kind: 'link',
    title,
    caption: input.str('caption') ?? null,
    section: input.str('section') ?? null,
    url,
  });
  printAdded(id, 'link', title);
  const pr = adoptPullRequest(db, sid, url);
  if (pr) console.log(pr);
  attachEvidence(db, records, [id]);
  printView(sid);
}

async function note(input: Input): Promise<void> {
  sessionId(input);
  const body = await textOrStdin(input.str('text') ?? '');
  const { db, sid } = openSession(input);
  const records = forRecords(db, sid, input);
  const title = input.str('title') ?? null;
  const id = await addItem(db, sid, {
    kind: 'note',
    title,
    section: input.str('section') ?? null,
    body,
  });
  printAdded(id, 'note', title || body.slice(0, 40));
  attachEvidence(db, records, [id]);
  printView(sid);
}

async function summary(input: Input): Promise<void> {
  sessionId(input);
  const text = await textOrStdin(input.str('text') ?? '');
  const { db, sid } = openSession(input);
  setSession(db, sid, { summary: text.trim() });
  console.log('summary saved');
  printView(sid);
  const reminder = summaryReminder(buildCard(db, sid));
  if (reminder && claim(sid, 'told-summary')) warn(reminder);
  // The project's sections it still owes and the improvements' line, once across the end-of-work moments.
  for (const line of endOfWorkNote(db, sid)?.split('\n') ?? [])
    warn(line.replace(/^Vitrine: /, ''));
}

/**
 * Once a summary is set, the work is usually being reported done: one line, once per session,
 * on how it was confirmed. Nothing for a session the hints do not apply to, or with no checks.
 */
export function summaryReminder(card: Card): string | null {
  if (card.hints.length > 0) {
    return (
      `worth a look before reporting: ${card.hints.map((h) => h.text).join('; ')} ` +
      '(vitrine card). End the reply with what vitrine verified prints.'
    );
  }
  const checks = card.records.some((r) => r.kind === 'verification');
  return checks && card.gated
    ? 'end the reply that reports this done with what vitrine verified prints, in your own words.'
    : null;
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
  const sid = sessionId(input, 'ls');
  const db = open();
  for (const item of sessionItems(db, sid)) {
    const label = item.title || item.url || (item.body ?? '').slice(0, 50);
    const section = item.section ? `  [${item.section}]` : '';
    console.log(`#${String(item.id).padEnd(4)} ${item.kind.padEnd(8)} ${label}${section}`);
  }
  printHints(buildCard(db, sid));
  printView(sid);
  console.log(missingLine(db, sid));
}

interface ItemRef {
  sid: string;
  kind: string;
  title: string | null;
}

function edit(input: Input): void {
  const id = input.num('id') ?? 0;
  const title = input.str('title');
  const caption = input.str('caption');
  const section = input.str('section');
  if (title === undefined && caption === undefined && section === undefined) {
    die('edit: give -t, -c or --section to change');
  }
  const db = open();
  const find = () =>
    db.sqlite
      .query('SELECT session_id AS sid, kind, title FROM items WHERE id = ?')
      .get(id) as ItemRef | null;
  const before = find();
  if (!before) die(`no item #${id}`, 1);
  const own = namedSession(input);
  if (own && own !== before.sid) {
    die(
      insideSession()
        ? `item #${id} belongs to session ${before.sid}: a session edits only its own page’s items; the owner can, in their own terminal`
        : `item #${id} belongs to session ${before.sid}; pass --session ${before.sid} to edit it`,
    );
  }
  patchItem(db, id, { title, caption, section });
  const after = find() ?? before;
  console.log(`edited #${id} ${after.kind} "${after.title ?? ''}"`);
  printView(after.sid);
}

function rm(input: Input): void {
  const db = open();
  for (const id of input.nums('ids')) {
    console.log(trashItem(db, id) ? `removed #${id}` : `no item #${id}`);
  }
}

function url(input: Input): void {
  console.log(input.flag('board') ? publicUrl() : sessionUrl(sessionId(input, 'url')));
}

async function openPage(input: Input): Promise<void> {
  // The owner at a shell, outside any session, means the board.
  const sid = input.flag('board') ? null : namedSession(input, 'open');
  const target = sid ? sessionUrl(sid) : publicUrl();
  console.log(target);
  const opener = browserOpener(process.platform, process.env, (command) => Bun.which(command));
  if (!opener) {
    warn('no display here: open the address above in a browser');
    return;
  }
  // In this terminal's process group, as before; an opener still running after 30 s is stopped
  // (the browser it started is left alone) and the command returns.
  const done = await runCommand([opener, target], {
    timeoutMs: 30_000,
    stdout: 'inherit',
    stderr: 'inherit',
    group: false,
  });
  if (done.code !== 0 && !done.timedOut) {
    warn('could not open a browser: open the address above yourself');
  }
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
      'Titles and captions with several files: give -t once per file, matched to the files in ' +
        'order (without -t each file is titled by its name). Give -c once per file in the same ' +
        'way, or once for all of them. Any other count is an error and nothing is stored.',
      'A good title says what the item shows and in what state ("Cart total after removing a ' +
        'coupon", not "shot-3.png"); the caption says what to look at. Items still missing ' +
        'either are named on stderr; fix them with vitrine edit. For many items, or when ' +
        'chained commands are refused, use vitrine batch.',
    ],
    session: true,
    args: [{ name: 'files', count: '+', help: 'files to attach; each is copied into the store' }],
    options: [
      {
        ...TITLE,
        multiple: true,
        help: 'what the item shows, as a short label; one per file, in order',
      },
      {
        ...CAPTION,
        multiple: true,
        help: 'what to look at, in a sentence or two; one per file, or one for all',
      },
      SECTION,
      { name: 'kind', type: 'string', choices: ITEM_KINDS, help: 'override the detected kind' },
      FOR,
    ],
    examples: [
      'vitrine add report.pdf -t "Generated contract" -c "Page 3 has the new signature block."',
      'vitrine add before.png after.png -t "Cart total before the fix" -t "Cart total after ' +
        'the fix" -c "The total row at the bottom."',
      'vitrine add test-run.log -t "Cart tests after the fix" -c "All 14 pass." --for v2',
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
    options: [{ ...TITLE, required: true }, CAPTION, SECTION, FOR],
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
    details: [
      "A GitHub pull request or GitLab merge request link also becomes the session's PR when " +
        'none is set yet, and the output says so (`pr: ...`). To change a PR already set, use ' +
        'vitrine set --pr URL.',
    ],
    session: true,
    args: [{ name: 'url', help: 'the address' }],
    options: [
      { ...TITLE, help: 'short label shown in the UI (default: the URL)' },
      CAPTION,
      SECTION,
      FOR,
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
    options: [{ ...TITLE, help: 'short label shown in the UI' }, SECTION, FOR],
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
    summary: "List this session's items and what the page still lacks (--all: every session)",
    details: [
      'Each line is #id, kind and title, with the section in brackets. After the view line, a ' +
        'last line names what the page still lacks: items, a summary, a PR link, titles (a ' +
        'file name is no title) and captions (links and notes need none), with the commands ' +
        "that add them, or 'missing: nothing'. For a session with a task type it also names " +
        'what the card still expects (vitrine card shows the records). Run it before ' +
        'reporting the work done.',
    ],
    session: true,
    options: [{ name: 'all', type: 'boolean', help: 'list every session instead, newest first' }],
    run: ls,
  },
  {
    name: 'edit',
    group: 'look',
    summary: "Change an item's title, caption or section",
    details: [
      'Only the options given change; an empty value clears one, such as --section= to ' +
        'ungroup. The item must belong to this session. `vitrine ls` shows the ids.',
    ],
    session: true,
    args: [{ name: 'id', type: 'int', help: 'item id, as shown by vitrine ls' }],
    options: [TITLE, CAPTION, SECTION],
    examples: [
      'vitrine edit 12 -t "Cart total after removing a coupon" -c "The total row drops by 15%."',
      'vitrine edit 13 --section After',
    ],
    run: edit,
  },
  {
    name: 'rm',
    group: 'look',
    summary: 'Remove items by id',
    details: [
      'Moves the items to the trash: they leave the page, their files stay until the trash is ' +
        'emptied in the app or its retention runs out. `vitrine ls` shows the ids.',
    ],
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
    summary: "Open this session's page in the browser; outside a session, the board",
    details: [
      'Prints the address, then opens it. Without a display (a server over SSH) it only ' +
        'prints it.',
    ],
    session: true,
    options: [{ name: 'board', type: 'boolean', help: 'open the board instead' }],
    run: openPage,
  },
];
