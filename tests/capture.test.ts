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
import { convertArgs, parseWidths } from '../src/cli/capture.ts';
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
if (video && process.env.FAKE_VIDEO) fs.copyFileSync(process.env.FAKE_VIDEO, video);
else if (video) fs.writeFileSync(video, 'not really a video');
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
  band: record && opts.band && process.env.FAKE_BAND ? {
    width: opts.width,
    height: 20,
    segments: [
      { start: 1.5, end: 3, image: process.env.FAKE_BAND },
      { start: 3, end: null, image: process.env.FAKE_BAND },
    ],
    cut: ['A subtitle far too long for the band'],
  } : null,
}));
`,
);

// A real (tiny) video for the runner to hand over, so a dry run can convert it as a real run
// does, and a band image to lay over it.
const VIDEO = join(HOME, 'tiny.webm');
const BAND = join(HOME, 'band.png');
if (HAVE_FFMPEG) {
  const color = ['-f', 'lavfi', '-i', 'color=c=white:s=64x48:d=9'];
  await child(['ffmpeg', '-v', 'error', '-y', ...color, '-c:v', 'libvpx', '-b:v', '50k', VIDEO]);
  const strip = ['-f', 'lavfi', '-i', 'color=c=0x1c1c1e:s=64x20'];
  await child(['ffmpeg', '-v', 'error', '-y', ...strip, '-frames:v', '1', BAND]);
}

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
  if (existsSync(VIDEO)) env.FAKE_VIDEO = VIDEO;
  if (existsSync(BAND)) env.FAKE_BAND = BAND;
  rmSync(OPTS, { force: true });
  const proc = await child([process.execPath, MAIN, ...args], { cwd: IN, env });
  return { code: proc.code ?? -1, out: proc.out, err: proc.err };
}

const given = (): Record<string, unknown> => JSON.parse(readFileSync(OPTS, 'utf8'));
const added = (out: string) => [...out.matchAll(/^added #(\d+) /gm)].map((m) => Number(m[1]));
const keptIn = (out: string) =>
  /^dry run: nothing published; the captures are in (.+)$/m.exec(out)?.[1];

test('the conversion pads the band above the page and lays each subtitle over it in turn', () => {
  const band = {
    width: 800,
    height: 64,
    segments: [
      { start: 0.5, end: 1, image: '/b/1.png' },
      { start: 1, end: 4, image: '/b/2.png' },
      { start: 4, end: null, image: '/b/1.png' },
    ],
    cut: [],
  };
  const crop = { x: 10, y: 20, w: 301, h: 201 };
  const how = { lead: 1.5, crop: null, band, viewport: { width: 800, height: 500 } };
  expect(convertArgs('in.webm', 'out.mp4', how).slice(0, 10)).toEqual([
    '-ss',
    '1.50',
    '-i',
    'in.webm',
    '-i',
    '/b/1.png',
    '-i',
    '/b/2.png',
    '-filter_complex',
    // the first subtitle ended in the cut lead-in; the others keep their time on the cut video
    "[0:v]pad=800:564:0:64:color=0x1c1c1e[v0];[v0][2:v]overlay=0:0:enable='between(t,0.000,2.500)'[v1];" +
      "[v1][1:v]overlay=0:0:enable='gte(t,2.500)'[v2]",
  ]);
  // the video ends where the run ended, not when the browser stopped recording
  expect(convertArgs('in.webm', 'out.mp4', { ...how, seconds: 9.25 })).toContain('7.75');
  const cropped = convertArgs('in.webm', 'out.mp4', {
    ...how,
    crop,
    band: { ...band, width: 300 },
  });
  expect(cropped[9]).toStartWith('[0:v]crop=300:200:10:20,pad=300:264:0:64:color=0x1c1c1e[v0]');
  expect(convertArgs('in.webm', 'out.mp4', { ...how, crop, band: null }).slice(4, 6)).toEqual([
    '-vf',
    'crop=300:200:10:20',
  ]);
});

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

  test('--widths takes the shot at each width and publishes one titled set', async () => {
    const sid = 'cap-widths';
    const args = ['shot', 'http://app.test/cart', '-t', 'Cart overview', '--widths', '1440,400'];
    const run = await cli([...args, '--viewport', '1280x700', '-c', 'The badge wraps.'], sid);
    expect(run.code).toBe(0);
    // The last run: the page given as the argument, its width in place of --viewport's.
    expect(given()).toMatchObject({
      url: 'http://app.test/cart',
      script: null,
      width: 400,
      height: 700,
    });
    const [wide, narrow] = added(run.out);
    expect(run.out).toBe(
      'measured: header is 64px tall\n'.repeat(2) +
        `added #${wide} image "Cart overview (1440 px)" (element header)\n` +
        `added #${narrow} image "Cart overview (400 px)" (element header)\n` +
        `view: ${BASE}/s/${sid}\n`,
    );
    const items = store.sessionItems(store$(), sid);
    expect(items.map((i) => [i.section, i.caption, i.meta.viewport?.width])).toEqual([
      ['Cart overview', 'The badge wraps.', 1440],
      ['Cart overview', 'The badge wraps.', 400],
    ]);
    expect(items.map((i) => i.meta.widths)).toEqual([
      [1440, 400],
      [1440, 400],
    ]);
  });

  test('--widths: one width is a plain shot; a section given is kept; a dry run lists each', async () => {
    await cli(['shot', '--url', 'http://app.test', '-t', 'Cart', '--widths', '400'], 'cap-one');
    const [one] = store.sessionItems(store$(), 'cap-one');
    expect(one).toMatchObject({ title: 'Cart', section: null });
    expect(one?.meta).toEqual({ viewport: { width: 400, height: 800 } });
    const dry = await cli(
      [
        'shot',
        '--url',
        'http://app.test',
        '-t',
        'Cart',
        '--widths',
        '900,400',
        '--section',
        'After',
        '--dry-run',
      ],
      'cap-dry-widths',
    );
    expect(dry.out).toContain('would add image "Cart (900 px)" [After] (element header)');
    expect(dry.out).toContain('would add image "Cart (400 px)" [After] (element header)');
    const dirs = [...dry.out.matchAll(/the captures are in (.+)$/gm)].map((m) => m[1] ?? '');
    expect(dirs).toHaveLength(2);
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  test('widths are whole numbers from 320 to 2560, four at most, each once', () => {
    expect(parseWidths('1440, 400,400')).toEqual([1440, 400]);
    for (const bad of ['', '1440,', '300', '3000', 'wide', '400.5', '320,400,800,1200,1600']) {
      expect(() => parseWidths(bad)).toThrow('--widths: at most 4 widths from 320 to 2560');
    }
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
      // converted as a real run converts it, and kept as the MP4 it would publish
      const cut = await cli([...args, '--dry-run'], 'cap-rec');
      const kept = keptIn(cut.out);
      expect(cut.out).toContain(
        `(about 7.3 s once the 1.2 s lead-in is cut, 2 chapters): ${kept}/video.mp4`,
      );
      rmSync(kept!, { recursive: true, force: true });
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
        `added #${video} video "Removing a coupon" (${HAVE_FFMPEG ? '9 s' : 'length unknown'}, 2 chapters)\n` +
        `added #${image} image "Cart after the change" (1280x800 window)\n` +
        `view: ${BASE}/s/cap-pub\n`,
    );
    const [stored] = store.sessionItems(store$(), 'cap-pub');
    expect(stored?.meta.chapters).toHaveLength(2);
  });

  test('the pointer, marks and band switches reach the runner', async () => {
    const args = ['record', 'flow.mjs', '--url', 'http://app.test', '-t', 'T', '--dry-run'];
    const defaults = await cli([...args, '--raw'], 'cap-opts');
    expect(given()).toMatchObject({
      pointer: true,
      marks: true,
      band: false,
      pace: 450,
      crop: null,
    });
    rmSync(keptIn(defaults.out)!, { recursive: true, force: true });
    const off = await cli(
      [...args, '--no-pointer', '--no-marks', '--no-band', '--pace', '0', '--crop', '0,0,40,30'],
      'cap-opts',
    );
    expect(given()).toMatchObject({
      pointer: false,
      marks: false,
      band: false,
      pace: 0,
      crop: { x: 0, y: 0, w: 40, h: 30 },
    });
    rmSync(keptIn(off.out)!, { recursive: true, force: true });
    const older = await cli([...args, '--raw', '--no-cursor'], 'cap-opts');
    expect(given()).toMatchObject({ pointer: false });
    rmSync(keptIn(older.out)!, { recursive: true, force: true });
  });

  test.skipIf(!HAVE_FFMPEG)(
    'record lays the band over the video and stores its height',
    async () => {
      const run = await cli(
        ['record', 'flow.mjs', '--url', 'http://app.test', '-t', 'Banded', '--viewport', '64x48'],
        'cap-band',
      );
      expect(run.code).toBe(0);
      expect(given()).toMatchObject({ band: true });
      expect(run.err).toContain(
        'subtitle cut to fit the band (keep subtitles under about 90 characters): ' +
          'A subtitle far too long for the band',
      );
      const [stored] = store.sessionItems(store$(), 'cap-band');
      expect(stored?.meta.band).toBe(20);
      expect(stored?.meta.chapters).toEqual([
        { t: 0.3, label: 'Open the cart' },
        { t: 1.8, label: 'Remove the coupon' },
      ]);
    },
  );
});
