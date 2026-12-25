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
  mkdirSync(join(root, 'src/hooks'), { recursive: true });
  for (const file of [
    'install.sh',
    'src/hooks/instructions.ts',
    'instructions.md',
    'instructions-short.md',
  ]) {
    copyFileSync(resolve(import.meta.dir, '..', file), join(root, file));
  }
  writeFileSync(join(root, 'web/dist/index.html'), '');
  // The built command: it keeps the setting of the block's form, and knows no other.
  const form = join(base, 'form');
  program(
    join(root, 'dist/vitrine'),
    `case "$*" in
  "settings get instructions") cat '${form}' 2>/dev/null || echo full ;;
  "settings set instructions "*) echo "$4" > '${form}' ;;
  "settings get "*) exit 2 ;;
esac`,
  );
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
  const run = (...args: string[]) =>
    child(['/bin/sh', join(root, 'install.sh'), ...args], {
      cwd: base,
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
    });
  return {
    root,
    home,
    units,
    /** What systemctl was asked, one line per call. */
    asked: () => (existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n') : []),
    /** The machine's own programs it reached for: none. */
    reached: () => existsSync(join(base, 'real.log')),
    // Without the block and the hooks: the hooks need the real command.
    install: (...args: string[]) => run(...args, '--no-instructions', '--no-hooks'),
    run,
    /** Claude Code's global instructions on this machine. */
    memory: join(home, '.claude/CLAUDE.md'),
    /** What the setting "Instructions for Claude" holds, as the stub keeps it; null: unset. */
    form: () => (existsSync(form) ? readFileSync(form, 'utf8').trim() : null),
    /** The setting as the owner chose it, in a store that is there. */
    choose: (value: string) => {
      mkdirSync(join(root, 'data'), { recursive: true });
      writeFileSync(join(root, 'data/vitrine.db'), '');
      writeFileSync(form, `${value}\n`);
    },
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

describe("Vitrine's block in Claude Code's instructions", () => {
  const OWN = '# My rules\n\nKeep it short.\n';
  const short = readFileSync(resolve(import.meta.dir, '../instructions-short.md'), 'utf8');
  const HEADING = short.split('\n')[0] ?? '';
  const args = ['--no-build', '--no-service', '--no-hooks', '--yes'];
  /** A machine whose owner has instructions of their own. */
  const owned = (name: string) => {
    const m = machine(name, 'silent');
    mkdirSync(join(m.home, '.claude'), { recursive: true });
    writeFileSync(m.memory, OWN);
    return m;
  };
  const listed = (out: string, words: string) =>
    out.split('\n').some((l) => l.startsWith('  ') && l.includes(words));

  test('full by default, and the list says so before it is written', async () => {
    const m = owned('block-full');
    const ran = await m.run(...args);
    expect(ran.code).toBe(0);
    expect(listed(ran.out, `a Vitrine block added to ${m.memory}, in its full form`)).toBe(true);
    const text = readFileSync(m.memory, 'utf8');
    expect(text).toStartWith(OWN);
    expect(text).toContain('## Vitrine: show the work instead of describing it');
    // Again: nothing to write, so nothing is listed.
    expect((await m.run(...args)).out).not.toContain('Vitrine block');
  }, 30_000);

  test('the setting decides the form: short rewrites the block, off takes it out', async () => {
    const m = owned('block-forms');
    await m.run(...args);
    m.choose('short');
    const shortened = await m.run(...args);
    expect(listed(shortened.out, 'updated, in its short form')).toBe(true);
    const text = readFileSync(m.memory, 'utf8');
    expect(text).toContain(`\n${HEADING}\n`);
    expect(text).not.toContain('show the work instead of describing it');
    m.choose('off');
    const off = await m.run(...args);
    expect(listed(off.out, `remove the Vitrine block from ${m.memory}`)).toBe(true);
    expect(readFileSync(m.memory, 'utf8')).toBe(OWN);
  }, 30_000);

  test('--no-instructions turns the setting off, so an update without it writes no block', async () => {
    const m = owned('block-none');
    const ran = await m.run(...args, '--no-instructions');
    expect(ran.code).toBe(0);
    expect(m.form()).toBe('off');
    expect(ran.out).toContain('changed: the setting "Instructions for Claude": off');
    expect(readFileSync(m.memory, 'utf8')).toBe(OWN);
    // The store is there from now on (the stub makes none itself).
    m.choose('off');
    const update = await m.run(...args);
    expect(update.out).not.toContain('Vitrine block');
    expect(readFileSync(m.memory, 'utf8')).toBe(OWN);
  }, 30_000);

  test('--no-instructions with a block there: the list says it goes before it does', async () => {
    const m = owned('block-gone');
    await m.run(...args);
    // No answer to its question: what it listed is all that happened.
    const asked = await m.run('--no-build', '--no-service', '--no-hooks', '--no-instructions');
    expect(asked.code).toBe(2);
    expect(listed(asked.out, `remove the Vitrine block from ${m.memory}`)).toBe(true);
    expect(readFileSync(m.memory, 'utf8')).toContain('<!-- vitrine:start');
    expect(m.form()).toBeNull();
    const ran = await m.run(...args, '--no-instructions');
    expect(ran.code).toBe(0);
    expect(readFileSync(m.memory, 'utf8')).toBe(OWN);
    expect(m.form()).toBe('off');
  }, 30_000);

  test('a dry run with --no-instructions changes neither the setting nor the file', async () => {
    const m = owned('block-dry');
    await m.run(...args);
    const before = readFileSync(m.memory, 'utf8');
    const ran = await m.run(
      '--no-build',
      '--no-service',
      '--no-hooks',
      '--dry-run',
      '--no-instructions',
    );
    expect(ran.out).toContain('would change: the setting "Instructions for Claude": off');
    expect(m.form()).toBeNull();
    expect(readFileSync(m.memory, 'utf8')).toBe(before);
  }, 30_000);

  test('--uninstall --no-instructions leaves the block that is there', async () => {
    const m = owned('block-kept');
    await m.run(...args);
    const before = readFileSync(m.memory, 'utf8');
    await m.run('--uninstall', '--yes', '--no-service', '--no-hooks', '--no-instructions');
    expect(readFileSync(m.memory, 'utf8')).toBe(before);
  }, 30_000);
});
