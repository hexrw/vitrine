// The vitrine command, run as a child process against a temporary store.
// No browser here: shot and record are covered by a manual capture run.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import * as store from '../src/core/store.ts';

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

/** Runs `vitrine <args>` as the session SID unless env says otherwise. */
function cli(args: string[], opts: { stdin?: string; env?: Record<string, string> } = {}): Run {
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
      CLAUDE_CODE_SESSION_ID: SID,
    },
    opts.env,
  );
  for (const key of Object.keys(env)) if (env[key] === '') delete env[key];
  const proc = Bun.spawnSync([process.execPath, MAIN, ...args], {
    cwd: IN,
    env,
    stdin: opts.stdin === undefined ? 'ignore' : Buffer.from(opts.stdin),
  });
  return { code: proc.exitCode ?? -1, out: proc.stdout.toString(), err: proc.stderr.toString() };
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
  test('vitrine --help lists every command', () => {
    for (const args of [['--help'], ['-h'], []]) {
      const run = cli(args);
      expect(run.code).toBe(0);
      for (const name of [
        'add',
        'shot',
        'record',
        'diagram',
        'link',
        'note',
        'summary',
        'set',
        'ls',
        'rm',
        'url',
        'open',
        'serve',
        'sync',
        'import-history',
        'reindex',
        'setup-browser',
        'doctor',
      ]) {
        expect(run.out).toMatch(new RegExp(`^  ${name} `, 'm'));
      }
      expect(run.out).toContain('$CLAUDE_CODE_SESSION_ID');
    }
  });

  test('each command explains its arguments, options and defaults', () => {
    const add = cli(['add', '--help']);
    expect(add.code).toBe(0);
    expect(add.out).toStartWith('usage: vitrine add');
    expect(add.out).toContain('--section NAME');
    expect(add.out.replace(/\s+/g, ' ')).toContain(
      'one of: video, image, diagram, pdf, html, text, file, link, note',
    );
    const record = cli(['record', '-h']);
    expect(record.code).toBe(0);
    for (const text of ['--crop-selector CSS', 'step(text)', '(default 1280x800)', '(required)']) {
      expect(record.out).toContain(text);
    }
    expect(cli(['help', 'shot']).out).toContain('--selector CSS');
  });

  test('an unknown command or option fails with a usage line', () => {
    const unknown = cli(['frobnicate']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain("vitrine: unknown command 'frobnicate'");
    const option = cli(['add', '--nope', 'x']);
    expect(option.code).toBe(2);
    expect(option.err).toStartWith('usage: vitrine add');
    expect(option.err).toContain("vitrine: add: unknown option '--nope'");
  });
});

describe('session id', () => {
  test('without one, publishing fails and writes nothing', () => {
    const path = file('orphan.log', 'x');
    const run = cli(['add', path], { env: { CLAUDE_CODE_SESSION_ID: '' } });
    expect(run.code).toBe(2);
    expect(run.out).toBe('');
    expect(run.err).toStartWith('vitrine: no session id: pass --session ID');
    expect(store.listSessions(store$())).toEqual([]);
  });

  test('--session wins over $VITRINE_SESSION, which wins over $CLAUDE_CODE_SESSION_ID', () => {
    expect(cli(['url']).out).toBe(`${BASE}/s/${SID}\n`);
    expect(cli(['url'], { env: { VITRINE_SESSION: 'from-env' } }).out).toBe(`${BASE}/s/from-env\n`);
    const flag = cli(['url', '--session', 'from-flag'], { env: { VITRINE_SESSION: 'from-env' } });
    expect(flag.out).toBe(`${BASE}/s/from-flag\n`);
    expect(cli(['url', '--board']).out).toBe(`${BASE}\n`);
  });

  test('an id that is not a plain name is refused', () => {
    const run = cli(['note', 'x', '--session', '../escape']);
    expect(run.code).toBe(2);
    expect(run.err).toContain('not a usable session id');
  });
});

describe('add', () => {
  test('several files become one item each, of the detected kind, titled by file name', () => {
    const paths = [
      file('run.log', '0123456789'.repeat(10)),
      file('page.html', '<!doctype html><p>hi</p>'),
      file('spec.pdf', '%PDF-1.4\n'),
      file('flow.mmd', 'flowchart LR\n  A-->B\n'),
      file('shot.png', PNG),
      file('bundle.bin', 'binary'),
    ];
    const run = cli(['add', ...paths, '-t', 'ignored with several files', '-c', 'Shared caption']);
    expect(run.code).toBe(0);
    expect(run.err).toBe('');
    const ids = added(run.out);
    const lines = run.out.trimEnd().split('\n');
    expect(lines).toEqual(
      ['text', 'html', 'pdf', 'diagram', 'image', 'file'].flatMap((kind, n) => [
        `added #${ids[n]} ${kind} "${['run.log', 'page.html', 'spec.pdf', 'flow.mmd', 'shot.png', 'bundle.bin'][n]}"`,
        `view: ${BASE}/s/${SID}`,
      ]),
    );
    const [log, , , diagram, image] = ids.map((id) => item(id)!);
    expect(log).toMatchObject({ size: 100, caption: 'Shared caption', meta: { source: paths[0] } });
    expect(log?.objectKey).toMatch(new RegExp(`^${SID}/\\d{8}-\\d{6}-run-log\\.log$`));
    expect(diagram).toMatchObject({ objectKey: null, body: 'flowchart LR\n  A-->B\n' });
    if (HAVE_FFMPEG) expect(image).toMatchObject({ width: 1, height: 1 });
    expect(store.getSession(store$(), SID)?.cwd).toEndWith('/in');
  });

  test('one file takes -t, --kind overrides the detected kind, --section groups it', () => {
    const path = file('notes.data', 'plain words');
    const run = cli(['add', path, '-t', 'Notes', '--kind', 'text', '--section', 'Before']);
    expect(run.code).toBe(0);
    const [id] = added(run.out);
    expect(run.out).toStartWith(`added #${id} text "Notes"\n`);
    expect(item(id!)).toMatchObject({ kind: 'text', title: 'Notes', section: 'Before' });
  });

  test('a missing file fails before anything is stored', () => {
    const before = items().length;
    const run = cli(['add', file('real.log', 'x'), '/nonexistent/file.png']);
    expect(run.code).toBe(2);
    expect(run.err).toBe('vitrine: no such file: /nonexistent/file.png\n');
    expect(items().length).toBe(before);
  });

  test('an unknown --kind is refused', () => {
    const run = cli(['add', file('k.log', 'x'), '--kind', 'movie']);
    expect(run.code).toBe(2);
    expect(run.err).toContain('--kind must be one of');
  });
});

describe('diagram, link, note', () => {
  test('a diagram is read from standard input', () => {
    const body = 'sequenceDiagram\n  UI->>API: PATCH /cart/42\n';
    const run = cli(['diagram', '-', '-t', 'Save request', '--section', 'After'], { stdin: body });
    expect(run.code).toBe(0);
    const [id] = added(run.out);
    expect(run.out).toBe(`added #${id} diagram "Save request"\nview: ${BASE}/s/${SID}\n`);
    expect(item(id!)).toMatchObject({ kind: 'diagram', body, section: 'After', objectKey: null });
  });

  test('a diagram needs a title and some text', () => {
    expect(cli(['diagram', '-'], { stdin: 'flowchart LR\n' }).err).toContain('--title is required');
    const empty = cli(['diagram', '-', '-t', 'Empty'], { stdin: '  \n' });
    expect(empty.code).toBe(2);
    expect(empty.err).toBe('vitrine: empty diagram\n');
  });

  test('a link is titled by its URL unless given a title', () => {
    const bare = cli(['link', 'https://example.com/a']);
    expect(bare.out).toStartWith(`added #${added(bare.out)[0]} link "https://example.com/a"\n`);
    const titled = cli(['link', 'https://example.com/b', '-t', 'Staging', '--section', 'Staging']);
    const [id] = added(titled.out);
    expect(item(id!)).toMatchObject({
      kind: 'link',
      title: 'Staging',
      url: 'https://example.com/b',
      section: 'Staging',
    });
  });

  test('a note comes from the argument or standard input', () => {
    const text = 'Blocked on the staging database until the migration runs.';
    const plain = cli(['note', text]);
    expect(plain.out).toStartWith(`added #${added(plain.out)[0]} note "${text.slice(0, 40)}"\n`);
    const piped = cli(['note', '-', '-t', 'Open point', '--section', 'Later'], { stdin: 'piped' });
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
  test('summary saves trimmed text, from the argument or standard input', () => {
    const run = cli(['summary', '  It works.  ']);
    expect(run.out).toBe(`summary saved\nview: ${BASE}/s/${SID}\n`);
    expect(store.getSession(store$(), SID)?.summary).toBe('It works.');
    cli(['summary', '-'], { stdin: 'From stdin.\n' });
    expect(store.getSession(store$(), SID)?.summary).toBe('From stdin.');
  });

  test('set changes only the fields given, and an empty value clears one', () => {
    const run = cli(['set', '--ticket', 'SHOP-152', '--pr', 'https://github.com/o/r/pull/1']);
    expect(run.out).toBe(`view: ${BASE}/s/${SID}\n`);
    cli(['set', '--name', 'Coupon fix', '--branch', 'fix/coupon']);
    expect(store.getSession(store$(), SID)).toMatchObject({
      ticket: 'SHOP-152',
      prUrl: 'https://github.com/o/r/pull/1',
      name: 'Coupon fix',
      branch: 'fix/coupon',
      summary: 'From stdin.',
    });
    cli(['set', '--pr=']);
    expect(store.getSession(store$(), SID)?.prUrl).toBeNull();
  });
});

describe('ls, rm', () => {
  test('ls lists the items with their sections, ls --all the sessions', () => {
    const run = cli(['ls']);
    expect(run.code).toBe(0);
    const lines = run.out.trimEnd().split('\n');
    expect(lines.at(-1)).toBe(`view: ${BASE}/s/${SID}`);
    expect(lines.length - 1).toBe(items().length);
    const notes = items().find((i) => i.title === 'Notes')!;
    expect(lines).toContain(`#${String(notes.id).padEnd(4)} text     Notes  [Before]`);
    const all = cli(['ls', '--all']);
    expect(all.out).toContain(
      `${SID.slice(0, 8)}  ended   ${String(items().length).padStart(3)}  Coupon fix`,
    );
  });

  test('rm removes items and their files, and says which ids it did not find', () => {
    const [id] = added(cli(['add', file('gone.log', 'bye')]).out);
    const path = store.objectPath(item(id!)!.objectKey!)!;
    expect(existsSync(path)).toBe(true);
    const run = cli(['rm', String(id), '999999']);
    expect(run.code).toBe(0);
    expect(run.out).toBe(`removed #${id}\nno item #999999\n`);
    expect(existsSync(path)).toBe(false);
    expect(item(id!)).toBeUndefined();
    expect(cli(['rm', 'twelve']).code).toBe(2);
  });
});
