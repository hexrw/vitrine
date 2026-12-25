// The pinned Bun (package.json devDependencies.bun; README.md, Development): one exact version,
// the one CI sets up, the lockfile holds, Ansible installs and scripts/pinned-bun runs; and what
// vitrine --version and doctor say about the Bun a binary was built with.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  builtFrom,
  bunLines,
  bunOfVersionLine,
  daemonBunLine,
  HANGS_AT_STARTUP,
  isCompiled,
  pinnedBun,
  versionLine,
} from '../src/core/bun-version.ts';
import { child } from './run-cli.ts';

// Child processes: more than the default 5 s on a slow machine.
setDefaultTimeout(20_000);

const ROOT = resolve(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const PIN = pinnedBun(ROOT) ?? '';
const IN_CI = process.env.GITHUB_ACTIONS === 'true';
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-bun-pin-'));
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

/** Runs a command from the checkout as an awaited child with a deadline (see child). */
const run = (cmd: string[], env: Record<string, string> = {}) =>
  child(cmd, { cwd: ROOT, env: { ...process.env, ...env } });

interface Step {
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}

describe('the pin', () => {
  test('is one exact release, and not one known to hang', () => {
    expect(PIN).toMatch(/^\d+\.\d+\.\d+$/);
    expect(HANGS_AT_STARTUP[PIN]).toBeUndefined();
  });

  test('the lockfile holds the same Bun', () => {
    const lock = read('bun.lock');
    expect(lock).toContain(`"bun": "${PIN}"`);
    expect(lock).toContain(`"bun": ["bun@${PIN}"`);
    const pkg = JSON.parse(read('package.json')) as { trustedDependencies?: string[] };
    expect(pkg.trustedDependencies).toContain('bun');
  });

  test('every job in CI sets up the pinned Bun, read from package.json', () => {
    const ci = Bun.YAML.parse(read('.github/workflows/ci.yml')) as {
      jobs: Record<string, { steps: Step[] }>;
    };
    const jobs = Object.entries(ci.jobs);
    expect(jobs.length).toBeGreaterThan(0);
    for (const [name, job] of jobs) {
      const setup = job.steps.findIndex((s) => s.uses?.startsWith('oven-sh/setup-bun@'));
      expect({ name, setup: setup >= 0 }).toEqual({ name, setup: true });
      const pin = job.steps.findIndex((s) => s.id === 'bun');
      expect({ name, readsThePin: pin >= 0 && pin < setup }).toEqual({ name, readsThePin: true });
      expect(job.steps[pin]?.run).toContain(`'.devDependencies.bun'`);
      expect(job.steps[pin]?.run).toContain('package.json');
      for (const step of job.steps.filter((s) => s.uses?.startsWith('oven-sh/setup-bun@'))) {
        expect({ name, with: step.with }).toEqual({
          name,
          // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
          with: { 'bun-version': '${{ steps.bun.outputs.version }}' },
        });
      }
    }
  });

  test('Ansible installs the pinned Bun', () => {
    const defaults = read('ansible/roles/vitrine/defaults/main.yml');
    const line = defaults.split('\n').find((l) => l.startsWith('vitrine_bun_version:'));
    expect(line).toContain("/../package.json') | from_json).devDependencies.bun");
  });

  test('scripts/pinned-bun reads the same pin', async () => {
    const r = await run(['sh', 'scripts/pinned-bun', '--pin']);
    expect([r.code, r.out.trim()]).toEqual([0, PIN]);
  });

  test.if(IN_CI)('CI runs on the pinned Bun, and bun install put it in node_modules', async () => {
    expect(Bun.version).toBe(PIN);
    const r = await run(['sh', 'scripts/pinned-bun', '--version']);
    expect([r.code, r.out.trim()]).toEqual([0, PIN]);
  });
});

describe('the Bun a vitrine was built with', () => {
  test('--version names it', async () => {
    const r = await run([process.execPath, 'src/cli/main.ts', '--version']);
    expect(r.code).toBe(0);
    expect(r.out.trim()).toMatch(
      new RegExp(`^vitrine \\S+ from source, run by Bun ${Bun.version}$`),
    );
    expect(versionLine('1.3.14', true)).toMatch(/^vitrine \S+, built with Bun 1\.3\.14$/);
    expect(bunOfVersionLine(versionLine('1.3.14', true))).toBe('1.3.14');
    expect(bunOfVersionLine(r.out)).toBe(Bun.version);
    // an older vitrine has no --version: its answer names no Bun
    expect(bunOfVersionLine('1')).toBeNull();
    expect(bunOfVersionLine("vitrine: unknown command '--version'")).toBeNull();
  });

  test('--version names the commit the binary was built from, when it has one', () => {
    expect(versionLine('1.3.14', true, '1a2b3c4d')).toMatch(
      /^vitrine \d+\.\d+\.\d+ \(1a2b3c4d\), built with Bun 1\.3\.14$/,
    );
    const changed = versionLine('1.3.14', true, '1a2b3c4d+changes');
    expect(changed).toMatch(/^vitrine \S+ \(1a2b3c4d\+changes\), built with Bun 1\.3\.14$/);
    // the Bun is still read from the line, as doctor reads the installed binary's
    expect(bunOfVersionLine(changed)).toBe('1.3.14');
    // built outside a git checkout, and run from source: the version alone
    expect(versionLine('1.3.14', true, null)).toMatch(/^vitrine \S+, built with Bun 1\.3\.14$/);
    expect(builtFrom()).toBeNull();
    expect(versionLine('1.3.14', false, '1a2b3c4d')).not.toContain('1a2b3c4d');
  });

  test('the build passes the commit into the binary under the name the code reads', () => {
    expect(read('scripts/build-bin')).toContain('--define "VITRINE_COMMIT=');
    expect(read('src/core/bun-version.ts')).toContain('typeof VITRINE_COMMIT');
  });

  test('the compiled binary is told from bun itself', () => {
    expect(isCompiled('/home/me/vitrine/dist/vitrine')).toBe(true);
    expect(isCompiled('/usr/local/bin/bun')).toBe(false);
    expect(isCompiled('/home/me/vitrine/node_modules/bun/bin/bun.exe')).toBe(false);
  });

  test('doctor warns about a Bun known to hang and a binary built with another than the pin', () => {
    expect(bunLines({ running: '1.3.14', compiled: true, pinned: '1.3.14' })).toEqual([
      'this vitrine was built with Bun 1.3.14',
    ]);
    const hung = bunLines({ running: '1.3.8', compiled: true, pinned: '1.3.14' });
    expect(hung[0]).toBe('this vitrine was built with Bun 1.3.8');
    expect(hung[1]).toStartWith('Bun 1.3.8 is known to hang: ');
    expect(hung[1]).toContain('microsoft/mimalloc#1206');
    expect(hung[1]).toEndWith('; the checkout pins Bun 1.3.14: ./install.sh rebuilds with it');
    expect(hung).toHaveLength(2);
    expect(bunLines({ running: '1.3.13', compiled: true, pinned: '1.3.14' })).toEqual([
      'this vitrine was built with Bun 1.3.13',
      'the checkout pins Bun 1.3.14 (package.json): ./install.sh rebuilds with it',
    ]);
    const source = bunLines({ running: '1.3.8', compiled: false, pinned: '1.3.14' });
    expect(source[0]).toBe('this vitrine runs from source on Bun 1.3.8');
    expect(source[1]).toEndWith('; run it with the pinned Bun (scripts/pinned-bun)');
  });

  test('doctor says when the session daemon was built with another Bun than the installed binary', () => {
    const installed = { path: '/v/dist/vitrine', bun: '1.3.14' };
    expect(daemonBunLine('1.3.14', installed)).toBeNull();
    expect(daemonBunLine('1.3.8', { ...installed, bun: null })).toBeNull();
    expect(daemonBunLine('1.3.8', installed)).toBe(
      'the daemon was built with Bun 1.3.8, /v/dist/vitrine with Bun 1.3.14: ' +
        './install.sh --restart-sessions moves it on (every terminal ends, sessions sleep)',
    );
    expect(daemonBunLine(undefined, installed)).toBe(
      'the daemon does not say which Bun built it (a build from before it did); ' +
        '/v/dist/vitrine is built with Bun 1.3.14: ./install.sh --restart-sessions moves it on ' +
        '(every terminal ends, sessions sleep)',
    );
  });

  test('doctor names the Bun', async () => {
    const r = await run([process.execPath, 'src/cli/main.ts', 'doctor'], {
      VITRINE_HOME: HOME,
      CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
      VITRINE_URL: 'http://127.0.0.1:9',
      VITRINE_PORT: '9',
      VITRINE_CLASSIFIER_MODEL: 'off',
      VITRINE_TOKEN_HELPERS: 'off',
      VITRINE_CLAUDE_BIN: join(HOME, 'no-claude'),
    });
    expect(r.out).toContain(`bun        this vitrine runs from source on Bun ${Bun.version}\n`);
  });
});
