// install.sh as a whole on a Linux machine, against fakes: a temporary checkout whose built vitrine
// is a stub, a home folder of its own, and `uname`, `systemctl`, `launchctl`, `claude` and
// `tailscale` first on PATH. Nothing here builds, starts a service or touches this machine's own
// install.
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
