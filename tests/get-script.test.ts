// get.sh against a release made up here, in a folder laid out as GitHub's releases are
// (VITRINE_RELEASES): which archive it takes, the checksum before anything is unpacked, a second
// run, a refusal, and that it writes nothing outside the home folder. The archive's installer is a
// stub that notes how it was called; the real one is in install-release.test.ts. No network.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { archiveName, folderName, sumsText } from '../scripts/release-lib.ts';
import { child } from './run-cli.ts';

const SCRIPT = resolve(import.meta.dir, '../get.sh');
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-get-')));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const program = (path: string, body: string) => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

/** A Linux machine on Intel, with a home folder and a releases page of its own. */
function machine(name: string, system = { os: 'Linux', cpu: 'x86_64' }) {
  const base = join(TMP, name);
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  const releases = join(base, 'releases');
  for (const dir of [home, bin, releases]) mkdirSync(dir, { recursive: true });
  program(join(bin, 'uname'), `case $1 in -m) echo ${system.cpu} ;; *) echo ${system.os} ;; esac`);
  program(join(bin, 'ldd'), 'echo "ldd (GNU libc) 2.39"');
  program(join(bin, 'id'), 'echo 501');
  const log = join(base, 'installs.log');
  /** Puts a release there; the newest of them is the one asked for last. */
  const publish = async (version: string, platform = 'linux-x64', exit = 0) => {
    const work = join(base, 'work', version);
    const top = join(work, folderName(version));
    mkdirSync(join(top, 'dist'), { recursive: true });
    writeFileSync(join(top, '.release'), `version=${version}\nplatform=${platform}\n`);
    program(join(top, 'dist/vitrine'), 'exit 0');
    program(
      join(top, 'install.sh'),
      `echo "${version} $*" >> '${log}'
[ ${exit} -ne 0 ] || ln -sfn "$(cd "$(dirname "$0")" && pwd -P)" "$HOME/.vitrine/current"
exit ${exit}`,
    );
    const at = join(releases, 'download', `v${version}`);
    mkdirSync(at, { recursive: true });
    const archive = join(at, archiveName(version, platform));
    const packed = await child(['tar', '-czf', archive, '-C', work, folderName(version)]);
    expect(packed.code).toBe(0);
    const sha256 = new Bun.CryptoHasher('sha256').update(readFileSync(archive)).digest('hex');
    const sums = sumsText([{ name: archiveName(version, platform), sha256 }]);
    writeFileSync(join(at, 'SHA256SUMS'), sums);
    mkdirSync(join(releases, 'latest/download'), { recursive: true });
    writeFileSync(join(releases, 'latest/download/SHA256SUMS'), sums);
    return { archive, at };
  };
  return {
    base,
    home,
    bin,
    releases,
    publish,
    versions: join(home, '.vitrine/versions'),
    installs: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    get: (...args: string[]) =>
      child(['/bin/sh', SCRIPT, ...args], {
        cwd: base,
        env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, VITRINE_RELEASES: releases },
      }),
  };
}

describe('get.sh', () => {
  test('downloads the newest release into its own folder and hands over to its installer', async () => {
    const m = machine('first');
    await m.publish('0.4.0');
    const ran = await m.get('--yes', '--no-hooks');
    expect(ran.err).toBe('');
    expect(ran.code).toBe(0);
    expect(m.installs()).toEqual(['0.4.0 --yes --no-hooks']);
    expect(readdirSync(m.versions)).toEqual(['0.4.0']);
    // Nothing but ~/.vitrine.
    expect(readdirSync(m.home)).toEqual(['.vitrine']);
  });

  test('a second run downloads nothing and installs again; a newer release is an update beside it', async () => {
    const m = machine('again');
    const first = await m.publish('0.4.0');
    await m.get('--yes');
    rmSync(first.archive);
    expect((await m.get('--yes')).out).toContain('is here already');
    await m.publish('0.10.0');
    expect((await m.get('--yes')).out).toContain('(0.4.0 is installed)');
    expect(m.installs()).toEqual(['0.4.0 --yes', '0.4.0 --yes', '0.10.0 --yes']);
    expect(readdirSync(m.versions).sort()).toEqual(['0.10.0', '0.4.0']);
  });

  test('the newest release is older than what is here: nothing to do, unless it is named', async () => {
    const m = machine('older');
    await m.publish('0.10.0');
    await m.get('--yes');
    await m.publish('0.9.1');
    const ran = await m.get('--yes');
    expect(ran.code).toBe(0);
    expect(ran.out).toContain('To go back to it: --version 0.9.1');
    expect(m.installs()).toHaveLength(1);
    expect((await m.get('--yes', '--version', 'v0.9.1')).code).toBe(0);
    expect(m.installs().at(-1)).toBe('0.9.1 --yes');
  });

  test('another checksum: nothing is unpacked, nothing stays, and it says what to do', async () => {
    const m = machine('checksum');
    const { archive } = await m.publish('0.4.0');
    appendFileSync(archive, 'x');
    const ran = await m.get('--yes');
    expect(ran.code).toBe(1);
    expect(ran.err).toContain('does not match the release’s checksum'.replace('’', "'"));
    expect(ran.err).toContain('Run this again');
    expect(m.installs()).toEqual([]);
    expect(readdirSync(m.versions)).toEqual([]);
  });

  test('an archive that holds another version or platform is not installed', async () => {
    const m = machine('other');
    const { at } = await m.publish('0.4.0');
    // The archive of 0.4.0, offered as 0.5.0.
    const sums = readFileSync(join(at, 'SHA256SUMS'), 'utf8').replaceAll('0.4.0', '0.5.0');
    mkdirSync(join(m.releases, 'download/v0.5.0'));
    writeFileSync(join(m.releases, 'latest/download/SHA256SUMS'), sums);
    writeFileSync(
      join(m.releases, 'download/v0.5.0', archiveName('0.5.0', 'linux-x64')),
      readFileSync(join(at, archiveName('0.4.0', 'linux-x64'))),
    );
    const ran = await m.get('--yes');
    expect(ran.code).toBe(1);
    expect(ran.err).toContain('is not Vitrine 0.5.0 for linux-x64');
    expect(readdirSync(m.versions)).toEqual([]);
  });

  test('a list that names a path for a version has no archive in it', async () => {
    const m = machine('path');
    mkdirSync(join(m.releases, 'latest/download'), { recursive: true });
    const line = `${'a'.repeat(64)}  vitrine-../../x-linux-x64.tar.gz\n`;
    writeFileSync(join(m.releases, 'latest/download/SHA256SUMS'), line);
    expect((await m.get('--yes')).err).toContain('has no archive for linux-x64');
    expect(existsSync(join(m.home, '.vitrine'))).toBe(false);
  });

  test('a first install the person declines leaves nothing behind; an update keeps what was there', async () => {
    const m = machine('declined');
    await m.publish('0.4.0', 'linux-x64', 1);
    const first = await m.get('--yes');
    expect(first.code).toBe(1);
    expect(first.err).toContain('was not installed, and its download is deleted');
    expect(readdirSync(m.home)).toEqual([]);
    await m.publish('0.5.0');
    await m.get('--yes');
    await m.publish('0.6.0', 'linux-x64', 1);
    expect((await m.get('--yes')).err).toContain('0.5.0 stays');
    expect(readdirSync(m.versions)).toEqual(['0.5.0']);
  });

  test('a server that does not answer is passed on as it is, and the version stays', async () => {
    const m = machine('silent');
    await m.publish('0.4.0');
    await m.get('--yes');
    program(join(m.versions, '0.4.0/install.sh'), 'exit 3');
    expect((await m.get('--yes')).code).toBe(3);
    expect(readdirSync(m.versions)).toEqual(['0.4.0']);
  });

  test('--plan says what would come and from where, and writes nothing', async () => {
    const m = machine('plan');
    await m.publish('0.4.0');
    const ran = await m.get('--plan');
    expect(ran.code).toBe(0);
    expect(ran.out).toContain('This machine: linux-x64. Installed: no release.');
    expect(ran.out).toContain(`download/v0.4.0/${archiveName('0.4.0', 'linux-x64')}`);
    expect(readdirSync(m.home)).toEqual([]);
  });
});

describe('get.sh stops before it downloads', () => {
  test('on a system or a processor there is no archive for', async () => {
    const other = machine('freebsd', { os: 'FreeBSD', cpu: 'amd64' });
    expect((await other.get('--yes')).err).toContain('there is no Vitrine for FreeBSD');
    const old = machine('arm32', { os: 'Linux', cpu: 'armv7l' });
    expect((await old.get('--yes')).err).toContain('no archive for the processor armv7l');
    const mac = machine('mac', { os: 'Darwin', cpu: 'arm64' });
    await mac.publish('0.4.0');
    expect((await mac.get('--yes')).err).toContain('the release has no archive for darwin-arm64');
    const musl = machine('musl');
    program(join(musl.bin, 'ldd'), 'echo "musl libc (x86_64)" >&2; exit 1');
    expect((await musl.get('--yes')).err).toContain('this Linux uses musl');
  });

  test('a shell under Rosetta on an Apple processor takes the archive for that processor', async () => {
    const m = machine('rosetta', { os: 'Darwin', cpu: 'x86_64' });
    program(join(m.bin, 'sysctl'), 'echo 1');
    await m.publish('0.4.0', 'darwin-arm64');
    expect((await m.get('--plan')).out).toContain('This machine: darwin-arm64.');
  });

  test('before the first release, as root, and beside an install from a clone', async () => {
    const none = machine('none');
    const ran = await none.get('--yes');
    expect(ran.code).toBe(1);
    expect(ran.err).toContain('install from a clone instead');

    const root = machine('root');
    program(join(root.bin, 'id'), 'echo 0');
    expect((await root.get('--yes')).err).toContain('run it as yourself, without sudo');

    const clone = machine('clone');
    await clone.publish('0.4.0');
    mkdirSync(join(clone.home, 'vitrine/dist'), { recursive: true });
    mkdirSync(join(clone.home, '.local/bin'), { recursive: true });
    program(join(clone.home, 'vitrine/dist/vitrine'), 'exit 0');
    symlinkSync(join(clone.home, 'vitrine/dist/vitrine'), join(clone.home, '.local/bin/vitrine'));
    const beside = await clone.get('--yes');
    expect(beside.code).toBe(1);
    expect(beside.err).toContain(`already, from ${join(clone.home, 'vitrine')}: update it with`);
    expect(existsSync(clone.versions)).toBe(false);
  });

  test('without curl for an https address, whatever else could fetch; a folder needs neither', async () => {
    const m = machine('no-curl');
    await m.publish('0.4.0');
    for (const tool of ['cat', 'cut', 'grep', 'head', 'readlink', 'sed', 'shasum', 'tar']) {
      symlinkSync(Bun.which(tool) ?? '', join(m.bin, tool));
    }
    const asked = join(m.base, 'wget.log');
    program(join(m.bin, 'wget'), `echo "$*" >> '${asked}'; exit 1`);
    const plan = (from: string) =>
      child(['/bin/sh', SCRIPT, '--plan'], {
        cwd: m.base,
        env: { HOME: m.home, PATH: m.bin, VITRINE_RELEASES: from },
      });
    const ran = await plan('https://releases.example.com');
    expect(ran.code).toBe(1);
    expect(ran.err).toContain('it needs curl to download');
    expect(existsSync(asked)).toBe(false);
    const folder = await plan(m.releases);
    expect(folder).toMatchObject({ code: 0, err: '' });
    expect(folder.out).toContain('Would download');
  });

  test('an option it does not know, and an address that is not https', async () => {
    const m = machine('options');
    expect((await m.get('--force')).code).toBe(2);
    const ran = await child(['/bin/sh', SCRIPT, '--yes'], {
      env: {
        HOME: m.home,
        PATH: `${m.bin}:/usr/bin:/bin`,
        VITRINE_RELEASES: 'http://releases.example',
      },
    });
    expect(ran.err).toContain('neither an https address nor a folder');
  });
});
