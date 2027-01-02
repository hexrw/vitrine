// The vitrine command, run as a child process against a temporary store.
// No browser here: shot and record are covered by a manual capture run.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { browserOpener } from '../src/cli/common.ts';
import { type Db, open } from '../src/core/db.ts';
import * as store from '../src/core/store.ts';
import { child, sessionNamed } from './run-cli.ts';

// Child processes, and doctor waits up to 3 s for a server at VITRINE_URL that is not there:
// more than the default 5 s on a slow machine.
setDefaultTimeout(20_000);

const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-cli-'));
const IN = join(HOME, 'in');
const BASE = 'http://vitrine.test';
const SID = '11111111-2222-3333-4444-555555555555';
const HAVE_FFMPEG = Bun.which('ffmpeg') !== null && Bun.which('ffprobe') !== null;
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
mkdirSync(IN, { recursive: true });

// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let db: Db | null = null;
const store$ = () => {
  db ??= open();
  return db;
};

afterAll(() => {
  db?.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

interface Run {
  code: number;
  out: string;
  err: string;
}

/** Runs `vitrine <args>` as the session SID, or the one --session names, unless env says otherwise. */
async function cli(
  args: string[],
  opts: { stdin?: string; env?: Record<string, string> } = {},
): Promise<Run> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITRINE_') && key !== 'CLAUDE_CODE_SESSION_ID') {
      env[key] = value;
    }
  }
  Object.assign(
    env,
    {
      VITRINE_HOME: HOME,
      CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
      VITRINE_URL: BASE,
      // The listen port nothing answers on: a command's probe of this machine's server (doctor,
      // restore: paths.ts localUrl) reaches no real one.
      VITRINE_PORT: '9',
      CLAUDE_CODE_SESSION_ID: sessionNamed(args, SID),
    },
    opts.env,
  );
  for (const key of Object.keys(env)) if (env[key] === '') delete env[key];
  const proc = await child([process.execPath, MAIN, ...args], {
    cwd: IN,
    env,
    stdin: opts.stdin === undefined ? 'ignore' : Buffer.from(opts.stdin),
  });
  return { code: proc.code ?? -1, out: proc.out, err: proc.err };
}

function file(name: string, content: string | Uint8Array): string {
  const path = join(IN, name);
  writeFileSync(path, content);
  return path;
}

/** The ids in `added #N` lines. */
const added = (out: string) => [...out.matchAll(/^added #(\d+) /gm)].map((m) => Number(m[1]));
const items = (sid = SID) => store.sessionItems(store$(), sid);
const item = (id: number, sid = SID) => items(sid).find((i) => i.id === id);

describe('help', () => {
  test('vitrine --help lists every command', async () => {
    for (const args of [['--help'], ['-h'], []]) {
      const run = await cli(args);
      expect(run.code).toBe(0);
      for (const name of [
        'add',
        'shot',
        'record',
        'batch',
        'diagram',
        'link',
        'note',
        'summary',
        'set',
        'goal',
        'criterion',
        'decision',
        'verify',
        'untracked',
        'question',
        'blocked',
        'human',
        'mark',
        'type',
        'card',
        'charter',
        'lesson',
        'worktrees',
        'next',
        'team',
        'ls',
        'edit',
        'rm',
        'url',
        'open',
        'issue-keys',
        'serve',
        'sync',
        'import-history',
        'reindex',
        'setup-browser',
        'doctor',
        'daemon status',
        'daemon restart',
        'limits',
        'usage',
        'update',
        'uninstall',
        'hooks',
        'hook',
        'classify',
      ]) {
        expect(run.out).toMatch(new RegExp(`^  ${name} `, 'm'));
      }
      expect(run.out).toContain('$CLAUDE_CODE_SESSION_ID');
    }
  });

  test('vitrine --help opens with what a person runs first, each command once', async () => {
    const { out } = await cli(['--help']);
    const lines = out.split('\n');
    const start = lines.indexOf('start here (for you, in a terminal):');
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThan(10);
    const names = lines.slice(start + 1, lines.indexOf('', start)).flatMap((line) => {
      const name = /^ {2}(\S+)/.exec(line)?.[1];
      return name ? [name] : [];
    });
    expect(names).toEqual(['open', 'doctor', 'import-history', 'setup-browser', 'serve']);
    for (const name of names) {
      expect(lines.filter((line) => line.startsWith(`  ${name} `))).toHaveLength(1);
    }
    expect(out).not.toContain('local board');
  });

  test('each command explains its arguments, options and defaults', async () => {
    const add = await cli(['add', '--help']);
    expect(add.code).toBe(0);
    expect(add.out).toStartWith('usage: vitrine add');
    expect(add.out).toContain('--section NAME');
    expect(add.out.replace(/\s+/g, ' ')).toContain(
      'one of: video, image, diagram, pdf, html, text, file, link, note',
    );
    const record = await cli(['record', '-h']);
    expect(record.code).toBe(0);
    for (const text of ['--crop-selector CSS', 'step(text)', '(default 1280x800)', '(required)']) {
      expect(record.out).toContain(text);
    }
    expect((await cli(['help', 'shot'])).out).toContain('--selector CSS');
  });

  test('an unknown command or option fails with a usage line', async () => {
    const unknown = await cli(['frobnicate']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain("vitrine: unknown command 'frobnicate'");
    const option = await cli(['add', '--nope', 'x']);
    expect(option.code).toBe(2);
    expect(option.err).toStartWith('usage: vitrine add');
    expect(option.err).toContain("vitrine: add: unknown option '--nope'");
  });
});

describe('session id', () => {
  test('without one, publishing fails and writes nothing', async () => {
    const path = file('orphan.log', 'x');
    const run = await cli(['add', path], { env: { CLAUDE_CODE_SESSION_ID: '' } });
    expect(run.code).toBe(2);
    expect(run.out).toBe('');
    expect(run.err).toStartWith('vitrine: no session id: pass --session ID');
    expect(store.listSessions(store$())).toEqual([]);
  });

  test('--session wins over $VITRINE_SESSION, which wins over $CLAUDE_CODE_SESSION_ID', async () => {
    expect((await cli(['url'])).out).toBe(`${BASE}/s/${SID}\n`);
    expect((await cli(['url'], { env: { VITRINE_SESSION: 'from-env' } })).out).toBe(
      `${BASE}/s/from-env\n`,
    );
    const flag = await cli(['url', '--session', 'from-flag'], {
      env: { VITRINE_SESSION: 'from-env' },
    });
    expect(flag.out).toBe(`${BASE}/s/from-flag\n`);
    expect((await cli(['url', '--board'])).out).toBe(`${BASE}\n`);
  });

  test('an id that is not a plain name is refused', async () => {
    const run = await cli(['note', 'x', '--session', '../escape']);
    expect(run.code).toBe(2);
    expect(run.err).toContain('not a usable session id');
  });
});

describe('add', () => {
  test('several files become one item each, of the detected kind, titled by file name', async () => {
    const paths = [
      file('run.log', '0123456789'.repeat(10)),
      file('page.html', '<!doctype html><p>hi</p>'),
      file('spec.pdf', '%PDF-1.4\n'),
      file('flow.mmd', 'flowchart LR\n  A-->B\n'),
      file('shot.png', PNG),
      file('bundle.bin', 'binary'),
    ];
    const run = await cli(['add', ...paths, '-c', 'Shared caption']);
    expect(run.code).toBe(0);
    const ids = added(run.out);
    const lines = run.out.trimEnd().split('\n');
    const names = ['run.log', 'page.html', 'spec.pdf', 'flow.mmd', 'shot.png', 'bundle.bin'];
    expect(lines).toEqual([
      ...['text', 'html', 'pdf', 'diagram', 'image', 'file'].map(
        (kind, n) => `added #${ids[n]} ${kind} "${names[n]}"`,
      ),
      `view: ${BASE}/s/${SID}`,
    ]);
    // titled by file name only: the command says which items still need a title
    expect(run.err).toBe(
      `vitrine: missing title on ${ids.map((id) => `#${id}`).join(' ')}; ` +
        'add it: vitrine edit ID -t "what it shows" -c "what to look at"\n',
    );
    const [log, , , diagram, image] = ids.map((id) => item(id)!);
    expect(log).toMatchObject({ size: 100, caption: 'Shared caption', meta: { source: paths[0] } });
    expect(log?.objectKey).toMatch(new RegExp(`^${SID}/\\d{8}-\\d{6}-run-log\\.log$`));
    expect(diagram).toMatchObject({ objectKey: null, body: 'flowchart LR\n  A-->B\n' });
    if (HAVE_FFMPEG) expect(image).toMatchObject({ width: 1, height: 1 });
    expect(store.getSession(store$(), SID)?.cwd).toEndWith('/in');
  });

  test('one file takes -t, --kind overrides the detected kind, --section groups it', async () => {
    const path = file('notes.data', 'plain words');
    const run = await cli(['add', path, '-t', 'Notes', '--kind', 'text', '--section', 'Before']);
    expect(run.code).toBe(0);
    const [id] = added(run.out);
    expect(run.out).toStartWith(`added #${id} text "Notes"\n`);
    expect(item(id!)).toMatchObject({ kind: 'text', title: 'Notes', section: 'Before' });
  });

  test('several files take one -t and one -c each, matched in order', async () => {
    const paths = [file('before.png', PNG), file('after.png', PNG)];
    const run = await cli([
      'add',
      ...paths,
      '-t',
      'Cart total before the fix',
      '-c',
      'The total ignores the coupon.',
      '-t',
      'Cart total after the fix',
      '-c',
      'The total drops by 15%.',
    ]);
    expect(run.code).toBe(0);
    expect(run.err).toBe('');
    const [first, second] = added(run.out).map((id) => item(id)!);
    expect(first).toMatchObject({
      title: 'Cart total before the fix',
      caption: 'The total ignores the coupon.',
    });
    expect(second).toMatchObject({
      title: 'Cart total after the fix',
      caption: 'The total drops by 15%.',
    });
  });

  test('one -c is shared by every file; titles still need one each', async () => {
    const paths = [file('a.log', 'a'), file('b.log', 'b')];
    const run = await cli(['add', ...paths, '-t', 'Log A', '-t', 'Log B', '-c', 'Same run.']);
    expect(run.code).toBe(0);
    const ids = added(run.out);
    expect(ids.map((id) => item(id)?.caption)).toEqual(['Same run.', 'Same run.']);
    expect(ids.map((id) => item(id)?.title)).toEqual(['Log A', 'Log B']);
  });

  test('titles or captions that do not match the files fail before anything is stored', async () => {
    const before = items().length;
    const paths = [file('x.log', 'x'), file('y.log', 'y'), file('z.log', 'z')];
    const one = await cli(['add', ...paths, '-t', 'Only one']);
    expect(one.code).toBe(2);
    expect(one.err).toContain(
      'vitrine: add: 3 files but 1 title: give one -t per file, in the same order, or none',
    );
    const two = await cli(['add', ...paths, '-c', 'one', '-c', 'two']);
    expect(two.code).toBe(2);
    expect(two.err).toContain(
      'vitrine: add: 3 files but 2 captions: give one -c per file, in the same order, one for all, or none',
    );
    expect(items().length).toBe(before);
  });

  test('a missing file fails before anything is stored', async () => {
    const before = items().length;
    const run = await cli(['add', file('real.log', 'x'), '/nonexistent/file.png']);
    expect(run.code).toBe(2);
    expect(run.err).toBe('vitrine: no such file: /nonexistent/file.png\n');
    expect(items().length).toBe(before);
  });

  test('an unknown --kind is refused', async () => {
    const run = await cli(['add', file('k.log', 'x'), '--kind', 'movie']);
    expect(run.code).toBe(2);
    expect(run.err).toContain('--kind must be one of');
  });
});

describe('diagram, link, note', () => {
  test('a diagram is read from standard input', async () => {
    const body = 'sequenceDiagram\n  UI->>API: PATCH /cart/42\n';
    const run = await cli(['diagram', '-', '-t', 'Save request', '--section', 'After'], {
      stdin: body,
    });
    expect(run.code).toBe(0);
    const [id] = added(run.out);
    expect(run.out).toBe(`added #${id} diagram "Save request"\nview: ${BASE}/s/${SID}\n`);
    expect(item(id!)).toMatchObject({ kind: 'diagram', body, section: 'After', objectKey: null });
  });

  test('a diagram needs a title and some text', async () => {
    expect((await cli(['diagram', '-'], { stdin: 'flowchart LR\n' })).err).toContain(
      '--title is required',
    );
    const empty = await cli(['diagram', '-', '-t', 'Empty'], { stdin: '  \n' });
    expect(empty.code).toBe(2);
    expect(empty.err).toBe('vitrine: empty diagram\n');
  });

  test('a link is titled by its URL unless given a title', async () => {
    const bare = await cli(['link', 'https://example.com/a']);
    expect(bare.out).toStartWith(`added #${added(bare.out)[0]} link "https://example.com/a"\n`);
    const titled = await cli([
      'link',
      'https://example.com/b',
      '-t',
      'Staging',
      '--section',
      'Staging',
    ]);
    const [id] = added(titled.out);
    expect(item(id!)).toMatchObject({
      kind: 'link',
      title: 'Staging',
      url: 'https://example.com/b',
      section: 'Staging',
    });
  });

  test('a note comes from the argument or standard input', async () => {
    const text = 'Blocked on the staging database until the migration runs.';
    const plain = await cli(['note', text]);
    expect(plain.out).toStartWith(`added #${added(plain.out)[0]} note "${text.slice(0, 40)}"\n`);
    const piped = await cli(['note', '-', '-t', 'Open point', '--section', 'Later'], {
      stdin: 'piped',
    });
    const [id] = added(piped.out);
    expect(item(id!)).toMatchObject({
      kind: 'note',
      title: 'Open point',
      body: 'piped',
      section: 'Later',
    });
  });
});

describe('session details', () => {
  test('summary saves trimmed text, from the argument or standard input', async () => {
    const run = await cli(['summary', '  It works.  ']);
    expect(run.out).toBe(`summary saved\nview: ${BASE}/s/${SID}\n`);
    expect(store.getSession(store$(), SID)?.summary).toBe('It works.');
    await cli(['summary', '-'], { stdin: 'From stdin.\n' });
    expect(store.getSession(store$(), SID)?.summary).toBe('From stdin.');
  });

  test('set changes only the fields given, and an empty value clears one', async () => {
    const run = await cli(['set', '--ticket', 'SHOP-152', '--pr', 'https://github.com/o/r/pull/1']);
    expect(run.out).toBe(`view: ${BASE}/s/${SID}\n`);
    await cli(['set', '--name', 'Coupon fix', '--branch', 'fix/coupon']);
    expect(store.getSession(store$(), SID)).toMatchObject({
      ticket: 'SHOP-152',
      prUrl: 'https://github.com/o/r/pull/1',
      name: 'Coupon fix',
      branch: 'fix/coupon',
      summary: 'From stdin.',
    });
    await cli(['set', '--pr=']);
    expect(store.getSession(store$(), SID)?.prUrl).toBeNull();
  });
});

describe('ls, rm', () => {
  test('ls lists the items with their sections, ls --all the sessions', async () => {
    const run = await cli(['ls']);
    expect(run.code).toBe(0);
    const lines = run.out.trimEnd().split('\n');
    expect(lines.at(-2)).toBe(`view: ${BASE}/s/${SID}`);
    expect(lines.at(-1)).toStartWith('missing: PR link, title on #');
    expect(lines.length - 2).toBe(items().length);
    const notes = items().find((i) => i.title === 'Notes')!;
    expect(lines).toContain(`#${String(notes.id).padEnd(4)} text     Notes  [Before]`);
    const all = await cli(['ls', '--all']);
    expect(all.out).toContain(
      `${SID.slice(0, 8)}  ended   ${String(items().length).padStart(3)}  Coupon fix`,
    );
  });

  test('rm moves items to the trash, keeping their files, and says which ids it did not find', async () => {
    const [id] = added((await cli(['add', file('gone.log', 'bye')])).out);
    const path = store.objectPath(item(id!)!.objectKey!)!;
    expect(existsSync(path)).toBe(true);
    const run = await cli(['rm', String(id), '999999']);
    expect(run.code).toBe(0);
    expect(run.out).toBe(`removed #${id}\nno item #999999\n`);
    expect(existsSync(path)).toBe(true);
    expect(item(id!)).toBeUndefined();
    expect(store.trashedItems(store$()).map((i) => i.id)).toContain(id!);
    expect((await cli(['rm', 'twelve'])).code).toBe(2);
  });
});

describe('pull request links', () => {
  const pr = (sid: string) => store.getSession(store$(), sid)?.prUrl ?? null;

  test("a GitHub pull request link also becomes the session's PR when none is set", async () => {
    const s = ['--session', 'pr-github'];
    const run = await cli([
      'link',
      'https://github.com/org/shop/pull/123/files',
      '-t',
      'Pull request',
      ...s,
    ]);
    expect(run.code).toBe(0);
    const [id] = added(run.out);
    expect(run.out).toBe(
      `added #${id} link "Pull request"\n` +
        "pr: https://github.com/org/shop/pull/123 is now this session's pull request\n" +
        `view: ${BASE}/s/pr-github\n`,
    );
    expect(pr('pr-github')).toBe('https://github.com/org/shop/pull/123');
    const again = await cli(['link', 'https://github.com/org/shop/pull/123', ...s]);
    expect(again.out).not.toContain('pr:');
    const other = await cli(['link', 'https://github.com/org/shop/pull/124', ...s]);
    expect(other.out).toContain(
      'pr: kept https://github.com/org/shop/pull/123 (vitrine set --pr URL changes it)\n',
    );
    expect(pr('pr-github')).toBe('https://github.com/org/shop/pull/123');
  });

  test('a GitLab merge request counts too; other links do not', async () => {
    const mr = await cli([
      'link',
      'https://gitlab.example.com/group/sub/shop/-/merge_requests/7/diffs',
      '--session',
      'pr-gitlab',
    ]);
    expect(mr.out).toContain('pr: https://gitlab.example.com/group/sub/shop/-/merge_requests/7 is');
    expect(pr('pr-gitlab')).toBe('https://gitlab.example.com/group/sub/shop/-/merge_requests/7');
    const issue = await cli([
      'link',
      'https://github.com/org/shop/issues/5',
      '--session',
      'pr-none',
    ]);
    expect(issue.code).toBe(0);
    expect(issue.out).not.toContain('pr:');
    expect(pr('pr-none')).toBeNull();
  });
});

describe('edit', () => {
  test('changes the title, caption or section of an item; an empty value clears one', async () => {
    const [id] = added((await cli(['add', file('edit.log', 'x')])).out);
    const run = await cli([
      'edit',
      String(id),
      '-t',
      'API log during the save',
      '-c',
      'Line 3 has the 500.',
      '--section',
      'Before',
    ]);
    expect(run.code).toBe(0);
    expect(run.out).toBe(`edited #${id} text "API log during the save"\nview: ${BASE}/s/${SID}\n`);
    expect(item(id!)).toMatchObject({
      title: 'API log during the save',
      caption: 'Line 3 has the 500.',
      section: 'Before',
    });
    await cli(['edit', String(id), '--section=']);
    expect(item(id!)).toMatchObject({ title: 'API log during the save', section: null });
  });

  test('refuses an unknown id, an item of another session, and an empty change', async () => {
    const missing = await cli(['edit', '999999', '-t', 'x']);
    expect(missing.code).toBe(1);
    expect(missing.err).toBe('vitrine: no item #999999\n');
    const [id] = added((await cli(['note', 'elsewhere', '--session', 'edit-other'])).out);
    const foreign = await cli(['edit', String(id), '-t', 'x']);
    expect(foreign.code).toBe(2);
    expect(foreign.err).toBe(
      `vitrine: item #${id} belongs to session edit-other: a session edits only its own page’s items; the owner can, in their own terminal\n`,
    );
    // At a shell where $VITRINE_SESSION names a session, --session names the other.
    const owner = await cli(['edit', String(id), '-t', 'x'], {
      env: { CLAUDE_CODE_SESSION_ID: '', VITRINE_SESSION: SID },
    });
    expect(owner.err).toBe(
      `vitrine: item #${id} belongs to session edit-other; pass --session edit-other to edit it\n`,
    );
    const nothing = await cli(['edit', String(id), '--session', 'edit-other']);
    expect(nothing.code).toBe(2);
    expect(nothing.err).toContain('give -t, -c or --section');
  });
});

describe('page check', () => {
  const s = ['--session', 'check-page'];
  const last = (run: Run) => run.out.trimEnd().split('\n').at(-1);

  test('ls ends with what the page still lacks, and how to add it', async () => {
    const empty = await cli(['ls', ...s]);
    expect(empty.out).toBe(
      `view: ${BASE}/s/check-page\n` +
        'missing: items, summary, PR link (vitrine summary, vitrine set --pr URL)\n',
    );
    const [shot] = added((await cli(['add', file('c1.png', PNG), ...s])).out);
    await cli(['link', 'https://github.com/o/r/pull/9', '-t', 'Pull request', ...s]);
    const [log] = added((await cli(['add', file('c2.log', 'x'), '-t', 'Server log', ...s])).out);
    await cli(['note', 'No caption needed on a note.', ...s]);
    expect(last(await cli(['ls', ...s]))).toBe(
      `missing: summary, title on #${shot}, caption on #${shot} #${log} ` +
        '(vitrine summary, vitrine edit ID -t -c)',
    );
    await cli(['summary', 'Done.', ...s]);
    await cli(['edit', String(shot), '-t', 'Cart total', '-c', 'The total row.', ...s]);
    await cli(['edit', String(log), '-c', 'Line 2 is the retry.', ...s]);
    expect(last(await cli(['ls', ...s]))).toBe('missing: nothing');
  });

  test('doctor shows the same check for the session', async () => {
    const run = await cli(['doctor', ...s]);
    expect(run.out).toMatch(/^schema +\d+, this build's own$/m);
    expect(run.out).toMatch(/^links +\d+ links?: /m);
    expect(run.out).toMatch(/^page {7}4 items, missing: nothing$/m);
  });
});

describe('issue-keys', () => {
  test('lists the projects with a repository, sets a prefix, refuses what it cannot set', async () => {
    const now = Date.now();
    store$()
      .sqlite.query(
        `INSERT INTO projects (id, name, forge, forge_host, repo_path, created_at, updated_at)
         VALUES ('p-shop', 'shop', 'github', 'github.com', 'acme/shop', ?, ?)`,
      )
      .run(now, now);
    expect((await cli(['issue-keys'])).out).toContain(
      "shop: no ticket keys known for github.com/acme/shop's issues",
    );
    const set = await cli(['issue-keys', 'shop', 'shp']);
    expect(set.code).toBe(0);
    expect(set.out.trim()).toBe('shop: SHP-<n> is github.com/acme/shop issue #<n> (owner)');
    expect((await cli(['doctor'])).out).toContain(
      'shop: SHP-<n> is github.com/acme/shop issue #<n> (owner)',
    );
    const off = await cli(['issue-keys', 'shop', 'none']);
    expect(off.out.trim()).toBe("shop: no ticket keys for github.com/acme/shop's issues (owner)");
    expect((await cli(['issue-keys', 'nope', 'SHP'])).code).toBe(2);
    expect((await cli(['issue-keys', 'shop', 'x-1'])).err).toContain('is not a key prefix');
  });
});

describe('open', () => {
  const found: Record<string, string> = { open: '/usr/bin/open', 'xdg-open': '/usr/bin/xdg-open' };
  const which = (cmd: string) => found[cmd] ?? null;

  test('uses no opener on Linux without a display', () => {
    expect(browserOpener('linux', {}, which)).toBeNull();
    expect(browserOpener('linux', { DISPLAY: ':0' }, which)).toBe('/usr/bin/xdg-open');
    expect(browserOpener('linux', { WAYLAND_DISPLAY: 'wayland-0' }, which)).toBe(
      '/usr/bin/xdg-open',
    );
    expect(browserOpener('linux', { DISPLAY: ':0' }, () => null)).toBeNull();
    expect(browserOpener('darwin', {}, which)).toBe('/usr/bin/open');
  });

  test("a session's page inside one, the board outside any", async () => {
    // Nothing on PATH, so no browser of this machine opens.
    const opened = (sid: string, ...args: string[]) =>
      cli(['open', ...args], { env: { CLAUDE_CODE_SESSION_ID: sid, PATH: HOME } });
    expect((await opened(SID)).out).toBe(`${BASE}/s/${SID}\n`);
    expect((await opened(SID, '--board')).out).toBe(`${BASE}\n`);
    const outside = await opened('');
    expect(outside.code).toBe(0);
    expect(outside.out).toBe(`${BASE}\n`);
  });
});
