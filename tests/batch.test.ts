// `vitrine batch`: many items from one manifest, run as a child process against a temporary store.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import * as store from '../src/core/store.ts';
import { child } from './run-cli.ts';

const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-batch-'));
const IN = join(HOME, 'in');
const SHOTS = join(HOME, 'qa');
const BASE = 'http://vitrine.test';
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
mkdirSync(IN, { recursive: true });
mkdirSync(SHOTS, { recursive: true });
/** The working folder as the command sees it, symlinks resolved (/var is /private/var on macOS). */
const CWD = realpathSync(IN);

// Each test awaits vitrine as a child process (several in some): more than the default 5 s on a
// slow machine.
setDefaultTimeout(30_000);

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

async function cli(args: string[], sid: string, stdin?: string): Promise<Run> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITRINE_') && key !== 'CLAUDE_CODE_SESSION_ID') {
      env[key] = value;
    }
  }
  Object.assign(env, {
    VITRINE_HOME: HOME,
    CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
    VITRINE_URL: BASE,
    CLAUDE_CODE_SESSION_ID: sid,
  });
  const proc = await child([process.execPath, MAIN, ...args], {
    cwd: IN,
    env,
    stdin: stdin === undefined ? 'ignore' : Buffer.from(stdin),
  });
  return { code: proc.code ?? -1, out: proc.out, err: proc.err };
}

function file(path: string, content: string | Uint8Array): string {
  writeFileSync(path, content);
  return path;
}

const added = (out: string) => [...out.matchAll(/^added #(\d+) /gm)].map((m) => Number(m[1]));
const items = (sid: string) => store.sessionItems(store$(), sid);

describe('batch', () => {
  test('publishes every item of a manifest file, then one view line', async () => {
    file(join(SHOTS, 'cart.png'), PNG);
    file(join(SHOTS, 'flow.mmd'), 'flowchart LR\n  A-->B\n');
    const manifest = file(
      join(SHOTS, 'manifest.json'),
      JSON.stringify({
        summary: 'The cart total now updates when a coupon is removed.',
        section: 'After',
        items: [
          {
            file: 'cart.png',
            title: 'Cart total after removing a coupon',
            caption: 'The total row drops from 42.00 to 35.70.',
          },
          { file: 'flow.mmd', title: 'Coupon removal', caption: 'The dashed step is new.' },
          {
            diagram: 'sequenceDiagram\n  UI->>API: PATCH /cart/42\n',
            title: 'Save request',
            caption: 'One request per change.',
            section: 'API',
          },
          { url: 'https://github.com/org/shop/pull/123', title: 'Pull request' },
          { note: 'Checked on a cart with three items.', title: 'Test data' },
          { file: 'cart.png', kind: 'file', title: 'Raw capture', caption: 'For download.' },
        ],
      }),
    );
    const run = await cli(['batch', manifest], 'batch-file');
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    const ids = added(run.out);
    expect(run.out.trimEnd().split('\n')).toEqual([
      `added #${ids[0]} image "Cart total after removing a coupon"`,
      `added #${ids[1]} diagram "Coupon removal"`,
      `added #${ids[2]} diagram "Save request"`,
      `added #${ids[3]} link "Pull request"`,
      `added #${ids[4]} note "Test data"`,
      `added #${ids[5]} file "Raw capture"`,
      'summary saved',
      "pr: https://github.com/org/shop/pull/123 is now this session's pull request",
      `view: ${BASE}/s/batch-file`,
    ]);
    const list = items('batch-file');
    expect(list.map((i) => [i.kind, i.section])).toEqual([
      ['image', 'After'],
      ['diagram', 'After'],
      ['diagram', 'API'],
      ['link', 'After'],
      ['note', 'After'],
      ['file', 'After'],
    ]);
    expect(list[0]).toMatchObject({
      caption: 'The total row drops from 42.00 to 35.70.',
      meta: { source: join(SHOTS, 'cart.png') },
    });
    expect(list[1]?.body).toBe('flowchart LR\n  A-->B\n');
    expect(list[3]?.url).toBe('https://github.com/org/shop/pull/123');
    expect(list[4]?.body).toBe('Checked on a cart with three items.');
    expect(store.getSession(store$(), 'batch-file')).toMatchObject({
      summary: 'The cart total now updates when a coupon is removed.',
      prUrl: 'https://github.com/org/shop/pull/123',
    });
  });

  test('reads a plain list from standard input, files relative to the working folder', async () => {
    file(join(IN, 'header.png'), PNG);
    const manifest = JSON.stringify([
      { file: 'header.png', title: 'Header on a phone', caption: 'The badge no longer wraps.' },
    ]);
    const run = await cli(['batch', '-'], 'batch-stdin', manifest);
    expect(run.code).toBe(0);
    expect(items('batch-stdin')[0]).toMatchObject({
      kind: 'image',
      title: 'Header on a phone',
      meta: { source: join(CWD, 'header.png') },
    });
  });

  test('a manifest with problems lists them all and stores nothing', async () => {
    const manifest = JSON.stringify({
      pr: 'not a url',
      items: [
        { file: 'missing.png', title: 'Gone' },
        { url: 'https://example.com', note: 'two sources', title: 'Both' },
        { file: 'header.png' },
        { file: 'header.png', title: 'Typo', captoin: 'x' },
        { file: 'header.png', title: 'Odd kind', kind: 'movie' },
        'not an object',
      ],
    });
    const run = await cli(['batch', '-'], 'batch-bad', manifest);
    expect(run.code).toBe(2);
    expect(run.out).toBe('');
    expect(run.err).toBe(
      [
        'vitrine: batch: 7 problems in the manifest, nothing published:',
        '  pr: not a URL',
        `  items[0]: no such file: ${join(CWD, 'missing.png')}`,
        '  items[1]: give exactly one of file, url, diagram or note',
        '  items[2]: needs a title',
        "  items[3]: unknown field 'captoin'",
        '  items[4]: kind must be one of video, image, diagram, pdf, html, text, file',
        '  items[5]: expected an object',
        '',
      ].join('\n'),
    );
    expect(store.getSession(store$(), 'batch-bad')).toBeNull();
  });

  test('refuses what is not a manifest', async () => {
    expect((await cli(['batch', '-'], 'batch-bad', '{')).err).toStartWith(
      'vitrine: batch: the manifest is not valid JSON',
    );
    expect((await cli(['batch', '-'], 'batch-bad', '{"items": []}')).err).toBe(
      'vitrine: batch: the manifest lists no items\n',
    );
    expect((await cli(['batch', join(IN, 'nope.json')], 'batch-bad')).err).toBe(
      `vitrine: no such file: ${join(IN, 'nope.json')}\n`,
    );
    expect((await cli(['batch', '--help'], 'batch-bad')).out).toContain('"items"');
  });
});
