// `vitrine shot` and `vitrine record` against a fake capture runner: what the command
// hands the runner, what it publishes, and what --dry-run keeps. The real runner and
// its browser are covered by a manual capture round.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import * as store from '../src/core/store.ts';
import { child } from './run-cli.ts';

const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-capture-'));
const ROOT = join(HOME, 'root');
const IN = join(HOME, 'in');
const OPTS = join(HOME, 'opts.json');
const BASE = 'http://vitrine.test';
const HAVE_NODE = Bun.which('node') !== null;
const HAVE_FFMPEG = Bun.which('ffmpeg') !== null;
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
mkdirSync(join(ROOT, 'capture'), { recursive: true });
mkdirSync(IN, { recursive: true });
writeFileSync(join(IN, 'flow.mjs'), 'export default async () => {};\n');
/** The working folder as the command sees it, symlinks resolved (/var is /private/var on macOS). */
const CWD = realpathSync(IN);

// Each test awaits vitrine as a child process (several in some): more than the default 5 s on a
// slow machine.
setDefaultTimeout(30_000);

// Stands in for capture/run.mjs: records the options it was given, prints a line the
// way a script's console.log does, and leaves a screenshot (and a video) behind.
writeFileSync(
  join(ROOT, 'capture', 'run.mjs'),
  `import fs from 'node:fs';
import path from 'node:path';
const opts = JSON.parse(process.argv[2]);
fs.writeFileSync(process.env.FAKE_OPTS, JSON.stringify(opts));
console.log('measured: header is 64px tall');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');
const shot = path.join(opts.outDir, 'shot-1.png');
fs.writeFileSync(shot, png);
const record = opts.mode === 'record';
const video = record ? path.join(opts.outDir, 'page.webm') : null;
if (video) fs.writeFileSync(video, 'not really a video');
fs.writeFileSync(path.join(opts.outDir, 'result.json'), JSON.stringify({
  ok: true,
  shots: [record
    ? { path: shot, title: 'Cart after the change', caption: null, what: '1280x800 window' }
    : { path: shot, title: opts.title, caption: null, what: 'element header' }],
  chapters: record ? [{ t: 1.5, label: 'Open the cart' }, { t: 3, label: 'Remove the coupon' }] : [],
  video,
  lead: record ? 1.2 : 0,
  seconds: record ? 8.5 : 1,
  viewport: { width: opts.width, height: opts.height },
  browser: 'fake',
}));
`,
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

async function cli(args: string[], sid: string): Promise<Run> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITRINE_') && key !== 'CLAUDE_CODE_SESSION_ID') {
      env[key] = value;
    }
  }
  Object.assign(env, {
    VITRINE_HOME: HOME,
    VITRINE_ROOT: ROOT,
    CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
    VITRINE_URL: BASE,
    CLAUDE_CODE_SESSION_ID: sid,
    FAKE_OPTS: OPTS,
  });
  rmSync(OPTS, { force: true });
  const proc = await child([process.execPath, MAIN, ...args], { cwd: IN, env });
  return { code: proc.code ?? -1, out: proc.out, err: proc.err };
}

const given = (): Record<string, unknown> => JSON.parse(readFileSync(OPTS, 'utf8'));
const added = (out: string) => [...out.matchAll(/^added #(\d+) /gm)].map((m) => Number(m[1]));
const keptIn = (out: string) =>
  /^dry run: nothing published; the captures are in (.+)$/m.exec(out)?.[1];

describe.skipIf(!HAVE_NODE)('shot and record', () => {
  test('hand the runner default timeouts and no profile', async () => {
    const run = await cli(
      ['shot', '--url', 'http://app.test', '-t', 'Header', '--dry-run'],
      'cap-a',
    );
    expect(run.code).toBe(0);
    expect(given()).toMatchObject({
      profile: null,
      storageState: null,
      navTimeout: 45_000,
      actionTimeout: 15_000,
      timeout: 180,
    });
  });

  test('shot --dry-run passes the script output through, keeps the capture, publishes nothing', async () => {
    const run = await cli(
      ['shot', '--url', 'http://app.test', '-t', 'Header', '--selector', 'header', '--dry-run'],
      'cap-dry',
    );
    expect(run.code).toBe(0);
    const dir = keptIn(run.out);
    expect(dir).toBeDefined();
    expect(run.out).toBe(
      [
        'measured: header is 64px tall',
        `would add image "Header" (element header): ${dir}/shot-1.png`,
        `dry run: nothing published; the captures are in ${dir}`,
        '',
      ].join('\n'),
    );
    expect(existsSync(join(dir!, 'shot-1.png'))).toBe(true);
    expect(store.getSession(store$(), 'cap-dry')).toBeNull();
    rmSync(dir!, { recursive: true, force: true });
  });

  test('--profile, --nav-timeout and --action-timeout reach the runner; the run publishes', async () => {
    const run = await cli(
      [
        'shot',
        '--url',
        'http://app.test',
        '-t',
        'Header',
        '--profile',
        'profiles/qa',
        '--nav-timeout',
        '200',
        '--action-timeout',
        '30',
      ],
      'cap-profile',
    );
    expect(run.code).toBe(0);
    expect(given()).toMatchObject({
      profile: join(CWD, 'profiles/qa'),
      navTimeout: 200_000,
      actionTimeout: 30_000,
      timeout: 320,
    });
    const [id] = added(run.out);
    expect(run.out).toBe(
      'measured: header is 64px tall\n' +
        `added #${id} image "Header" (element header)\n` +
        `view: ${BASE}/s/cap-profile\n`,
    );
    expect(store.sessionItems(store$(), 'cap-profile')).toHaveLength(1);
  });

  test('--profile and --storage-state do not mix', async () => {
    const run = await cli(
      [
        'shot',
        '--url',
        'http://app.test',
        '-t',
        'H',
        '--profile',
        'p',
        '--storage-state',
        's.json',
      ],
      'cap-mix',
    );
    expect(run.code).toBe(2);
    expect(run.err).toContain('give --profile or --storage-state, not both');
    expect(existsSync(OPTS)).toBe(false);
  });

  test('record --dry-run says what the video and its screenshots would be', async () => {
    const args = ['record', 'flow.mjs', '--url', 'http://app.test', '-t', 'Removing a coupon'];
    const raw = await cli([...args, '--section', 'After', '--raw', '--dry-run'], 'cap-rec');
    expect(raw.code).toBe(0);
    const dir = keptIn(raw.out);
    expect(raw.out).toBe(
      [
        'measured: header is 64px tall',
        `would add video "Removing a coupon" [After] (about 8.5 s, 2 chapters): ${dir}/page.webm`,
        `would add image "Cart after the change" [After] (1280x800 window): ${dir}/shot-1.png`,
        `dry run: nothing published; the captures are in ${dir}`,
        '',
      ].join('\n'),
    );
    expect(given()).toMatchObject({ mode: 'record', script: join(CWD, 'flow.mjs') });
    if (HAVE_FFMPEG) {
      const cut = await cli([...args, '--dry-run'], 'cap-rec');
      expect(cut.out).toContain('(about 7.3 s once the 1.2 s lead-in is cut, 2 chapters)');
      rmSync(keptIn(cut.out)!, { recursive: true, force: true });
    }
    expect(store.getSession(store$(), 'cap-rec')).toBeNull();
    rmSync(dir!, { recursive: true, force: true });
  });

  test('record publishes the video, then its screenshots, then one view line', async () => {
    const run = await cli(
      ['record', 'flow.mjs', '--url', 'http://app.test', '-t', 'Removing a coupon', '--raw'],
      'cap-pub',
    );
    expect(run.code).toBe(0);
    const [video, image] = added(run.out);
    expect(run.out).toBe(
      'measured: header is 64px tall\n' +
        `added #${video} video "Removing a coupon" (length unknown, 2 chapters)\n` +
        `added #${image} image "Cart after the change" (1280x800 window)\n` +
        `view: ${BASE}/s/cap-pub\n`,
    );
    const [stored] = store.sessionItems(store$(), 'cap-pub');
    expect(stored?.meta.chapters).toHaveLength(2);
  });
});
