// install.sh in an unpacked release (docs/releasing.md, "A release"): no Bun on the PATH, no git, no
// sources. The program is a stub that is also the Bun, as the real one is with BUN_BE_BUN=1; `uname`,
// `systemctl`, `launchctl`, `claude` and `tailscale` are fakes and the home folder is a temporary one.
// The Claude Agent SDK comes from an archive made here. A checkout's install: install-script.test.ts.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { releaseText } from '../src/core/release.ts';
import { child } from './run-cli.ts';

const REPO = resolve(import.meta.dir, '..');
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-release-install-')));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const program = (path: string, body: string) => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

async function machine(name: string) {
  const base = join(TMP, name);
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  const own = join(home, '.vitrine');
  for (const dir of [home, bin, join(base, 'sdk/package')]) mkdirSync(dir, { recursive: true });
  // The SDK as the registry packs it.
  writeFileSync(join(base, 'sdk/package/sdk.mjs'), 'export const version = 1;\n');
  const sdk = join(base, 'sdk.tgz');
  await child(['tar', '-czf', sdk, '-C', join(base, 'sdk'), 'package']);
  const sha512 = new Bun.CryptoHasher('sha512').update(readFileSync(sdk)).digest('hex');

  program(join(bin, 'uname'), 'echo Linux');
  for (const real of ['launchctl', 'claude', 'tailscale']) {
    program(join(bin, real), `echo "${real} $*" >> '${join(base, 'real.log')}'\nexit 1`);
  }
  const asked = join(base, 'systemctl.log');
  program(
    join(bin, 'systemctl'),
    `echo "$*" >> '${asked}'
case "$*" in
  "--user is-active "*) for unit; do :; done; grep -qxF -e "--user restart $unit" '${asked}' ;;
  "--user is-enabled "*) for unit; do :; done; ! grep -qxF -e "--user enable $unit" '${asked}' || echo enabled ;;
esac`,
  );
  // A program that runs a stand-in for "bun" must not find one: only the release's own.
  program(join(bin, 'bun'), `echo bun >> '${join(base, 'real.log')}'\nexit 1`);

  /** Unpacks a release into ~/.vitrine/versions, or elsewhere. */
  const unpack = (version: string, { sum = sha512, at = join(own, 'versions', version) } = {}) => {
    for (const dir of ['dist', 'web/dist', 'src/hooks', 'skills/demo']) {
      mkdirSync(join(at, dir), { recursive: true });
    }
    for (const file of [
      'install.sh',
      'src/hooks/instructions.ts',
      'instructions.md',
      'instructions-short.md',
    ]) {
      copyFileSync(join(REPO, file), join(at, file));
    }
    writeFileSync(join(at, 'web/dist/index.html'), '');
    program(
      join(at, 'dist/vitrine'),
      `if [ "\${BUN_BE_BUN:-}" = 1 ]; then exec '${process.execPath}' "$@"; fi
case "$*" in
  --version) echo 'vitrine ${version} (1a2b3c4), built with Bun 1.3.14' ;;
  "doctor --server") echo 'Vitrine answers at http://localhost:4747' ;;
  "settings get instructions") echo full ;;
  "settings get "*) exit 2 ;;
esac`,
    );
    writeFileSync(
      join(at, '.release'),
      releaseText({
        version,
        commit: '1a2b3c4',
        platform: 'linux-x64',
        sdk: '0.3.1',
        fetch: { url: sdk, sha512: sum },
      }),
    );
    return at;
  };
  const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` };
  return {
    base,
    home,
    own,
    unpack,
    current: join(own, 'current'),
    data: join(own, 'data'),
    units: join(home, '.config/systemd/user'),
    memory: join(home, '.claude/CLAUDE.md'),
    command: join(home, '.local/bin/vitrine'),
    asked: () => readFileSync(asked, 'utf8').trim().split('\n'),
    /** Both services run and start at login, and nothing was asked since. */
    settled: () =>
      writeFileSync(
        asked,
        ['vitrine.service', 'vitrine-sessions.service']
          .map((unit) => `--user enable ${unit}\n--user restart ${unit}\n`)
          .join(''),
      ),
    /** What it reached for of the machine: a Bun, launchd. */
    reached: () =>
      existsSync(join(base, 'real.log')) ? readFileSync(join(base, 'real.log'), 'utf8') : '',
    install: (at: string, args: string[], more: Record<string, string> = {}) =>
      child(['/bin/sh', join(at, 'install.sh'), ...args], { cwd: base, env: { ...env, ...more } }),
  };
}

describe('install.sh in a release', () => {
  test('builds nothing, and everything outside points at the link to the version in use', async () => {
    const m = await machine('first');
    const at = m.unpack('0.4.0');
    const ran = await m.install(at, ['--yes', '--no-hooks']);
    expect(ran.err).toBe('');
    expect(ran.code).toBe(0);
    expect(ran.out).not.toContain('build');
    expect(readlinkSync(m.current)).toBe(at);
    expect(readlinkSync(m.command)).toBe(join(m.current, 'dist/vitrine'));
    expect(readlinkSync(join(m.home, '.claude/skills/demo'))).toBe(join(m.current, 'skills/demo'));
    for (const unit of ['vitrine.service', 'vitrine-sessions.service']) {
      const text = readFileSync(join(m.units, unit), 'utf8');
      expect(text).toContain(`ExecStart="${join(m.current, 'dist/vitrine')}"`);
      expect(text).toContain(`VITRINE_ROOT=${m.current}"`);
      expect(text).toContain(`VITRINE_HOME=${m.data}"`);
      expect(text).not.toContain('0.4.0');
    }
    // The program finds the data without the variable.
    expect(readlinkSync(join(at, 'data'))).toBe(m.data);
    expect(JSON.parse(readFileSync(join(m.data, 'config.json'), 'utf8')).port).toBe(4747);
    expect(readFileSync(m.memory, 'utf8')).toContain('<!-- vitrine:start');
    expect(m.reached()).not.toContain('bun');
  });

  test('the Agent SDK is fetched and checked; with another checksum it is thrown away and said', async () => {
    const m = await machine('sdk');
    const at = m.unpack('0.4.0');
    const sdk = (folder: string) =>
      join(folder, 'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs');
    const ran = await m.install(at, ['--yes', '--no-hooks']);
    expect(ran.out).toContain('Anthropic');
    expect(readFileSync(sdk(at), 'utf8')).toContain('version = 1');
    expect((await m.install(at, ['--yes', '--no-hooks'])).out).toContain('nothing to change');

    const bad = m.unpack('0.5.0', { sum: 'ab'.repeat(64) });
    const other = await m.install(bad, ['--yes', '--no-hooks']);
    expect(other.code).toBe(0);
    expect(other.err).toContain('another checksum');
    expect(other.err).toContain(`To try again: ${join(m.current, 'install.sh')}`);
    expect(existsSync(sdk(bad))).toBe(false);
    expect(existsSync(join(bad, '.sdk-new'))).toBe(false);
  });

  test('an update moves the link alone: the server restarts, the session daemon goes on', async () => {
    const m = await machine('update');
    await m.install(m.unpack('0.4.0'), ['--yes', '--no-hooks']);
    const units = ['vitrine.service', 'vitrine-sessions.service'].map((u) => join(m.units, u));
    const before = units.map((unit) => readFileSync(unit, 'utf8'));
    m.settled();
    const next = m.unpack('0.5.0');
    // No --yes and no terminal: nothing outside ~/.vitrine changes, so nothing is asked.
    const ran = await m.install(next, ['--no-hooks']);
    expect(ran.err).toBe('');
    expect(ran.code).toBe(0);
    expect(readlinkSync(m.current)).toBe(next);
    expect(units.map((unit) => readFileSync(unit, 'utf8'))).toEqual(before);
    expect(m.asked()).toContain('--user restart vitrine.service');
    expect(m.asked().filter((l) => l === '--user restart vitrine-sessions.service')).toHaveLength(
      1,
    );
    expect(ran.out).toContain(`${join(m.current, 'install.sh')} --restart-sessions applies`);
    // Run through the link, it is the same install.
    expect((await m.install(m.current, ['--no-hooks'])).out).toContain('nothing to change');
  });

  test('a data folder named once stays the one, also for the next version', async () => {
    const m = await machine('data');
    const elsewhere = join(m.base, 'elsewhere');
    await m.install(m.unpack('0.4.0'), ['--yes', '--no-hooks'], { VITRINE_HOME: elsewhere });
    const next = m.unpack('0.5.0');
    const ran = await m.install(next, ['--no-hooks']);
    expect(ran.code).toBe(0);
    expect(readlinkSync(join(next, 'data'))).toBe(elsewhere);
    expect(existsSync(m.data)).toBe(false);
  });

  test('--plan names the kind and the version, and changes nothing', async () => {
    const m = await machine('plan');
    const at = m.unpack('0.4.0');
    const ran = await m.install(at, ['--plan', '--no-hooks']);
    expect(ran.code).toBe(0);
    expect(ran.out).toContain(`this is a release: 0.4.0 for linux-x64, in ${at}`);
    expect(ran.out).toContain('would change:');
    expect(ran.out).toContain(`To install: ${join(at, 'install.sh')}`);
    expect(existsSync(m.current)).toBe(false);
    expect(existsSync(m.command)).toBe(false);
    expect(existsSync(m.data)).toBe(false);
    expect(existsSync(join(at, 'node_modules'))).toBe(false);
  });

  test('a release unpacked elsewhere is installed from where it is', async () => {
    const m = await machine('elsewhere');
    const at = m.unpack('0.4.0', { at: join(m.home, 'programs/vitrine-0.4.0') });
    expect((await m.install(at, ['--yes', '--no-hooks'])).code).toBe(0);
    expect(readlinkSync(m.command)).toBe(join(at, 'dist/vitrine'));
    expect(existsSync(m.current)).toBe(false);
    expect(existsSync(join(m.data, 'config.json'))).toBe(true);
  });

  test('an uninstall takes what it wrote outside, and says where the program and the data are', async () => {
    const m = await machine('uninstall');
    const at = m.unpack('0.4.0');
    await m.install(at, ['--yes', '--no-hooks']);
    const ran = await m.install(m.current, ['--uninstall', '--yes', '--no-hooks']);
    expect(ran.code).toBe(0);
    expect(existsSync(m.command)).toBe(false);
    expect(existsSync(join(m.units, 'vitrine.service'))).toBe(false);
    expect(existsSync(join(m.home, '.claude/skills/demo'))).toBe(false);
    expect(ran.out).toContain(`the program, each version that was installed: ${m.own}/versions`);
    expect(existsSync(join(m.data, 'config.json'))).toBe(true);
  });

  test('stops, with a sentence, beside an install from a clone, for a build, and for a program that does not start', async () => {
    const m = await machine('stops');
    const at = m.unpack('0.4.0');
    for (const flag of ['--rebuild', '--desktop']) {
      const ran = await m.install(at, ['--yes', flag]);
      expect(ran.code).toBe(2);
      expect(ran.err).toContain('a release has no sources');
    }
    const clone = join(m.home, 'vitrine/dist/vitrine');
    mkdirSync(join(m.home, 'vitrine/dist'), { recursive: true });
    mkdirSync(join(m.home, '.local/bin'), { recursive: true });
    program(clone, 'exit 0');
    symlinkSync(clone, m.command);
    const beside = await m.install(at, ['--yes']);
    expect(beside.code).toBe(1);
    expect(beside.err).toContain(`already, from ${join(m.home, 'vitrine')}`);
    expect(readlinkSync(m.command)).toBe(clone);
    rmSync(m.command);
    program(join(at, 'dist/vitrine'), 'echo "cannot execute" >&2; exit 126');
    const broken = await m.install(at, ['--yes']);
    expect(broken.code).toBe(1);
    expect(broken.err).toContain('does not start here (cannot execute)');
    expect(existsSync(m.current)).toBe(false);
  });
});

test('--plan in a checkout and in a folder without git says so', async () => {
  const m = await machine('kinds');
  const folder = join(m.base, 'sources');
  cpSync(m.unpack('0.4.0'), folder, { recursive: true });
  rmSync(join(folder, '.release'));
  // A checkout needs a Bun of the machine's.
  rmSync(join(m.base, 'bin/bun'));
  symlinkSync(process.execPath, join(m.base, 'bin/bun'));
  const args = ['--plan', '--no-build', '--no-hooks', '--no-instructions'];
  const env = { GIT_CEILING_DIRECTORIES: m.base };
  expect((await m.install(folder, args, env)).out).toContain(
    `this is a folder with the sources and no git, ${folder}`,
  );
  const git = (...words: string[]) =>
    child(['git', '-c', 'user.name=me', '-c', 'user.email=me@example.com', ...words], {
      cwd: folder,
      env: { HOME: m.home, PATH: '/usr/bin:/bin' },
    });
  await git('init', '-q');
  await git('commit', '-q', '--allow-empty', '-m', 'one');
  expect((await m.install(folder, args, env)).out).toMatch(/this is a checkout at [0-9a-f]+, in /);
});
