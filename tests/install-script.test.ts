// install.sh as a whole on a Linux machine, against fakes: a temporary checkout whose built vitrine
// is a stub, a home folder of its own, and `uname`, `systemctl`, `launchctl`, `claude` and
// `tailscale` first on PATH. Nothing here builds, starts a service or touches this machine's own
// install. The desktop app (--desktop) with the real desktop/build and a Tauri command that is a
// stub: it writes the file a build would.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { child } from './run-cli.ts';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-install-')));
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

const program = (path: string, body: string) => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

/** A built checkout and a Linux machine whose user service manager answers, or does not. */
function machine(name: string, manager: 'answers' | 'silent') {
  const base = join(HOME, name);
  const root = join(base, 'vitrine');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  for (const dir of ['dist', 'web/dist', 'skills/demo']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  mkdirSync(home);
  mkdirSync(bin);
  copyFileSync(resolve(import.meta.dir, '../install.sh'), join(root, 'install.sh'));
  writeFileSync(join(root, 'web/dist/index.html'), '');
  program(join(root, 'dist/vitrine'), 'exit 0');
  symlinkSync(process.execPath, join(bin, 'bun'));
  program(join(bin, 'uname'), 'echo Linux');
  // Never reached here; no real one could be, whatever the script asks for.
  for (const real of ['launchctl', 'claude', 'tailscale']) {
    program(join(bin, real), `echo "${real} $*" >> '${join(base, 'real.log')}'\nexit 1`);
  }
  const asked = join(base, 'systemctl.log');
  program(
    join(bin, 'systemctl'),
    manager === 'answers'
      ? `echo "$*" >> '${asked}'`
      : `echo "$*" >> '${asked}'\necho 'Failed to connect to bus: No medium found' >&2\nexit 1`,
  );
  const units = join(home, '.config/systemd/user');
  return {
    root,
    home,
    units,
    /** What systemctl was asked, one line per call. */
    asked: () => (existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n') : []),
    /** The machine's own programs it reached for: none. */
    reached: () => existsSync(join(base, 'real.log')),
    // Without the block and the hooks: neither is this file's, and both need the real sources.
    install: (...args: string[]) =>
      child(['/bin/sh', join(root, 'install.sh'), ...args, '--no-instructions', '--no-hooks'], {
        cwd: base,
        env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
      }),
  };
}

const linked = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

describe('install.sh on Linux', () => {
  test('a service manager that answers: both units are written and started', async () => {
    const m = machine('answers', 'answers');
    const ran = await m.install('--no-build', '--yes');
    expect(ran.err).not.toContain('install.sh:');
    expect(ran.code).toBe(0);
    expect(existsSync(join(m.units, 'vitrine.service'))).toBe(true);
    expect(existsSync(join(m.units, 'vitrine-sessions.service'))).toBe(true);
    expect(m.asked()[0]).toBe('--user show-environment');
    expect(m.asked()).toContain('--user restart vitrine.service');
    expect(m.reached()).toBe(false);
    expect(ran.out).toContain('Open the board: http://localhost:4747');
    expect(ran.out).not.toContain('Run the server yourself');
  }, 30_000);

  test('systemctl with no user session: a whole install without services, saying why', async () => {
    const m = machine('silent', 'silent');
    const ran = await m.install('--no-build', '--yes');
    expect(ran.code).toBe(0);
    // Asked once, before anything is written, and never again.
    expect(m.asked()).toEqual(['--user show-environment']);
    expect(existsSync(m.units)).toBe(false);
    expect(linked(join(m.home, '.local/bin/vitrine'))).toBe(true);
    const lines = ran.out.split('\n');
    const server = lines.find((l) => l.includes('Run the server yourself: vitrine serve'));
    expect(server).toContain("your user's service manager does not answer");
    expect(ran.out).toContain('Run the session daemon yourself: vitrine session daemon');
    // Said in the list too, before the question.
    const listed = lines.findIndex((l) => l.startsWith('  no server or session daemon: '));
    expect(listed).toBeGreaterThan(-1);
    expect(listed).toBeLessThan(lines.findIndex((l) => l.startsWith('changed: ')));
    expect(ran.out).toContain('Start the server with vitrine serve');
  }, 30_000);

  test('an uninstall there removes the units and their start at login, and says what may still run', async () => {
    const m = machine('uninstall', 'silent');
    const wants = join(m.units, 'default.target.wants');
    mkdirSync(wants, { recursive: true });
    for (const unit of ['vitrine.service', 'vitrine-sessions.service']) {
      writeFileSync(join(m.units, unit), `ExecStart="${join(m.root, 'dist/vitrine')}" serve\n`);
      symlinkSync(join(m.units, unit), join(wants, unit));
    }
    const ran = await m.install('--uninstall', '--yes');
    expect(ran.code).toBe(0);
    expect(m.asked()).toEqual(['--user show-environment']);
    for (const unit of ['vitrine.service', 'vitrine-sessions.service']) {
      expect(existsSync(join(m.units, unit))).toBe(false);
      expect(linked(join(wants, unit))).toBe(false);
    }
    expect(ran.out).toContain('what still runs of vitrine.service and vitrine-sessions.service');
    expect(ran.out).toContain('it was not stopped');
  }, 30_000);
});

/** The folders a login may have moved, back at their defaults under the home folder. */
const XDG = { XDG_CONFIG_HOME: '', XDG_DATA_HOME: '', XDG_CACHE_HOME: '' };

/** A machine as above that can build the desktop app, or has no Rust; `mac`: a Mac without services. */
function desktopMachine(name: string, { rust = true, mac = false } = {}) {
  const m = machine(name, 'answers');
  const base = join(HOME, name);
  const bin = join(base, 'bin');
  const desktop = join(m.root, 'desktop');
  const cli = join(desktop, 'node_modules/@tauri-apps/cli');
  for (const dir of [cli, join(desktop, 'src-tauri/icons'), join(m.root, 'scripts')]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const file of ['build', 'package.json', 'src-tauri/Cargo.toml']) {
    copyFileSync(resolve(import.meta.dir, '../desktop', file), join(desktop, file));
  }
  writeFileSync(join(desktop, 'src-tauri/icons/icon.png'), 'icon');
  const pin = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
  const version = pin.devDependencies['@tauri-apps/cli'];
  writeFileSync(join(cli, 'package.json'), `${JSON.stringify({ version }, null, 2)}\n`);
  const builds = join(base, 'builds.log');
  writeFileSync(
    join(cli, 'tauri.js'),
    `const fs = require('node:fs');
const out = 'src-tauri/target/release';
const app = out + '/bundle/macos/Vitrine.app/Contents';
fs.appendFileSync(${JSON.stringify(builds)}, process.argv.slice(2).join(' ') + '\\n');
fs.mkdirSync(app, { recursive: true });
fs.writeFileSync(out + '/vitrine-desktop', 'app');
fs.writeFileSync(app + '/Info.plist', '<string>app.vitrine.desktop</string>');
`,
  );
  // The main build does nothing; every other use of Bun is the real one.
  rmSync(join(bin, 'bun'));
  program(join(bin, 'bun'), `[ "$1" != install ] || exit 0\nexec '${process.execPath}' "$@"`);
  program(join(m.root, 'scripts/pinned-bun'), 'exit 0');
  program(join(bin, 'cargo'), 'exit 0');
  program(join(bin, 'rustc'), rust ? 'echo "rustc 1.94.0 (0123abcd 2026-03-05)"' : 'exit 1');
  program(join(bin, 'pkg-config'), 'exit 0');
  program(join(bin, 'xcode-select'), 'exit 0');
  if (mac) program(join(bin, 'uname'), 'echo Darwin');
  const applications = join(base, 'Applications');
  return {
    ...m,
    desktop,
    applications,
    /** What the Tauri command was asked, one line per build. */
    builds: () => (existsSync(builds) ? readFileSync(builds, 'utf8').trim().split('\n') : []),
    config: () => JSON.parse(readFileSync(join(m.root, 'data/config.json'), 'utf8')),
    install: (...args: string[]) =>
      child(['/bin/sh', join(m.root, 'install.sh'), ...args, '--no-instructions', '--no-hooks'], {
        cwd: base,
        env: {
          HOME: m.home,
          PATH: `${bin}:/usr/bin:/bin`,
          VITRINE_APP_DIR: applications,
          CARGO_HOME: join(base, 'cargo'),
          ...XDG,
        },
      }),
  };
}

describe('install.sh --desktop', () => {
  const OFFER = './install.sh --desktop';

  test('a plain install builds no app, asks for nothing new and says it is there', async () => {
    const m = desktopMachine('plain', { rust: false });
    const ran = await m.install('--yes');
    expect(ran.code).toBe(0);
    expect(m.builds()).toEqual([]);
    expect(ran.out.split('\n').filter((l) => l.includes(OFFER))).toHaveLength(1);
    expect(`${ran.out}${ran.err}`).not.toContain('Rust 1');
    expect(m.config()).not.toHaveProperty('desktop');
  }, 30_000);

  test('builds and installs it, and an update builds again only when desktop/ changed', async () => {
    const m = desktopMachine('linux');
    const app = join(m.home, '.local/bin/vitrine-desktop');
    const first = await m.install('--desktop', '--yes');
    expect(first.err).not.toContain('note: the desktop app');
    expect(first.code).toBe(0);
    // In the list, before anything outside the folder is written.
    const lines = first.out.split('\n');
    const listed = lines.findIndex((l) => l.includes(`install it: ${app}`));
    expect(listed).toBeGreaterThan(-1);
    expect(listed).toBeLessThan(lines.findIndex((l) => l.startsWith('changed: link ')));
    expect(first.out).not.toContain(OFFER);
    expect(m.builds()).toEqual(['build --no-bundle']);
    expect(readFileSync(app, 'utf8')).toBe('app');
    const entry = join(m.home, '.local/share/applications/vitrine-desktop.desktop');
    expect(readFileSync(entry, 'utf8')).toContain(`Exec="${app}" %u`);
    expect(readFileSync(entry, 'utf8')).toContain('MimeType=x-scheme-handler/vitrine;');
    const settings = join(m.home, '.config/app.vitrine.desktop/install.json');
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({
      address: 'http://localhost:4747',
      root: m.root,
    });
    expect(m.config().desktop).toBe(true);

    // Remembered, and nothing to do.
    const again = await m.install('--yes');
    expect(again.code).toBe(0);
    expect(again.out).not.toContain('desktop app');
    expect(m.builds()).toHaveLength(1);

    writeFileSync(join(m.desktop, 'src-tauri/icons/icon.png'), 'another icon');
    const update = await m.install('--yes');
    expect(update.out).toContain(`changed: the desktop app (${app})`);
    expect(m.builds()).toHaveLength(2);

    // One the person removed stays removed until it is asked for again.
    rmSync(app);
    const gone = await m.install('--yes');
    expect(gone.out).toContain('not installed any more; ./install.sh --desktop');
    expect(existsSync(app)).toBe(false);
    expect((await m.install('--desktop', '--yes')).code).toBe(0);
    expect(existsSync(app)).toBe(true);
    expect(m.builds()).toHaveLength(2);

    const removed = await m.install('--uninstall', '--yes');
    expect(removed.code).toBe(0);
    expect(removed.out).toContain(`remove the desktop app ${app} and its settings folder`);
    for (const path of [app, entry, join(settings, '..')]) expect(existsSync(path)).toBe(false);
  }, 90_000);

  test('without Rust it says what is missing, and the rest is installed', async () => {
    const m = desktopMachine('no-rust', { rust: false });
    const ran = await m.install('--desktop', '--yes');
    expect(ran.code).toBe(0);
    expect(ran.err).toContain('note: the desktop app was not built. It needs:');
    expect(ran.err).toContain('Rust 1.94 or newer');
    expect(m.builds()).toEqual([]);
    expect(linked(join(m.home, '.local/bin/vitrine'))).toBe(true);
    expect(m.asked()).toContain('--user restart vitrine.service');
  }, 30_000);

  test('a dry run builds and writes nothing', async () => {
    const m = desktopMachine('dry');
    const ran = await m.install('--desktop', '--dry-run');
    expect(ran.code).toBe(0);
    expect(ran.out).toContain('would change: the desktop app');
    expect(m.builds()).toEqual([]);
    expect(existsSync(join(m.root, 'data/config.json'))).toBe(false);
  }, 30_000);

  test('on a Mac it goes into Applications, never over another program', async () => {
    const m = desktopMachine('mac', { mac: true });
    const app = join(m.applications, 'Vitrine.app');
    const info = join(app, 'Contents/Info.plist');
    mkdirSync(join(app, 'Contents'), { recursive: true });
    writeFileSync(info, '<string>com.example.vitrine</string>');
    const refused = await m.install('--desktop', '--no-service', '--yes');
    expect(refused.code).toBe(0);
    expect(refused.err).toContain('is another program, so it is left alone');
    expect(refused.err).toContain('note: the desktop app was not built or installed');
    expect(readFileSync(info, 'utf8')).toContain('com.example.vitrine');

    rmSync(app, { recursive: true });
    expect((await m.install('--desktop', '--no-service', '--yes')).code).toBe(0);
    expect(m.builds()).toEqual(['build --bundles app']);
    expect(readFileSync(info, 'utf8')).toContain('app.vitrine.desktop');
    const settings = join(m.home, 'Library/Application Support/app.vitrine.desktop');
    expect(existsSync(join(settings, 'install.json'))).toBe(true);

    expect((await m.install('--uninstall', '--no-service', '--yes')).code).toBe(0);
    expect(existsSync(app)).toBe(false);
    expect(existsSync(settings)).toBe(false);
    expect(m.reached()).toBe(false);
  }, 60_000);
});
