// `vitrine uninstall` (src/cli/uninstall.ts): refused inside a session and without a terminal to
// ask on; the checkout's script run with the right arguments (a stub install.sh in a temporary
// checkout); what is left said afterwards; --delete-data only once the folder's name is typed.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { CliError } from '../src/cli/args.ts';
import {
  onlyLeftover,
  REMOTE_OFF_LINE,
  remoteOff,
  removeLeftovers,
  sizeText,
  type UninstallIo,
  uninstall,
} from '../src/cli/uninstall.ts';
import { readStored } from '../src/server/remote/switch.ts';
import { OFF_BY_HAND } from '../src/server/remote/tailscale.ts';
import { refusal, type WayIn } from '../src/server/remote/way-in.ts';
import { child, makeCli } from './run-cli.ts';

const cli = makeCli('vitrine-uninstall-', 'session-uninstall-1');
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

/** A checkout whose install.sh saves its arguments and exits with `code`. */
function checkout(name: string, code = 0): { root: string; args: () => string[] | null } {
  const root = join(cli.home, name);
  mkdirSync(root, { recursive: true });
  const script = join(root, 'install.sh');
  writeFileSync(
    script,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "$(dirname "$0")/args"\necho "Left in place:"\nexit ${code}\n`,
  );
  chmodSync(script, 0o755);
  const saved = join(root, 'args');
  return {
    root,
    args: () => (existsSync(saved) ? readFileSync(saved, 'utf8').trim().split('\n') : null),
  };
}

const owner = (root: string) => ({ CLAUDE_CODE_SESSION_ID: '', VITRINE_ROOT: root });

describe('vitrine uninstall', () => {
  test('inside a Claude Code session it is refused and runs nothing', async () => {
    const c = checkout('in-session');
    const run = await cli.run(['uninstall', '--yes'], { env: { VITRINE_ROOT: c.root } });
    expect(run.code).toBe(2);
    expect(run.err).toContain('for the owner');
    expect(c.args()).toBeNull();
    const terminal = await cli.run(['uninstall', '--yes'], {
      env: { ...owner(c.root), VITRINE_TERMINAL: '1' },
    });
    expect(terminal.code).toBe(2);
    expect(c.args()).toBeNull();
  });

  test('without a terminal and without --yes it stops with 2 and runs nothing', async () => {
    const c = checkout('no-terminal');
    const run = await cli.run(['uninstall'], { env: owner(c.root) });
    expect(run.code).toBe(2);
    expect(run.err).toContain('--yes');
    expect(c.args()).toBeNull();
  });

  test('--delete-data without a terminal stops with 2, --yes or not, and deletes nothing', async () => {
    const c = checkout('delete-no-terminal');
    const run = await cli.run(['uninstall', '--yes', '--delete-data'], { env: owner(c.root) });
    expect(run.code).toBe(2);
    expect(run.err).toContain('type its name');
    expect(c.args()).toBeNull();
    expect(existsSync(cli.home)).toBe(true);
  });

  test('with --yes it runs the checkout’s install.sh --uninstall --yes, then says what is left', async () => {
    const c = checkout('yes');
    const run = await cli.run(['uninstall', '--yes'], { env: owner(c.root) });
    expect(run.code).toBe(0);
    expect(c.args()).toEqual(['--uninstall', '--yes']);
    expect(run.out).toContain('Left in place:');
    expect(run.out).toContain('To remove what is left:');
    expect(run.out).toContain(`your data (database, files, settings), `);
    // As they are on disk (a temporary folder on macOS is under /private).
    expect(run.out).toContain(`rm -rf '${realpathSync(cli.home)}'`);
    expect(run.out).toContain(
      `the checkout, with the vitrine binary: rm -rf '${realpathSync(c.root)}'`,
    );
  });

  test('a script that stops (a "no", a failure) passes its exit status on and says nothing more', async () => {
    const c = checkout('stopped', 1);
    const run = await cli.run(['uninstall', '--yes'], { env: owner(c.root) });
    expect(run.code).toBe(1);
    expect(c.args()).toEqual(['--uninstall', '--yes']);
    expect(run.out).not.toContain('To remove what is left');
  });

  test('a checkout without install.sh is said so', async () => {
    const root = join(cli.home, 'no-script');
    mkdirSync(root, { recursive: true });
    const run = await cli.run(['uninstall', '--yes'], { env: owner(root) });
    expect(run.code).toBe(1);
    expect(run.err).toContain('no install.sh');
  });

  test('--help names the script, the question and what stays', async () => {
    const run = await cli.run(['uninstall', '--help'], { env: { CLAUDE_CODE_SESSION_ID: '' } });
    expect(run.code).toBe(0);
    const help = run.out.replace(/\s+/g, ' ');
    for (const text of ['install.sh --uninstall', 'Continue? [y/N]', '--delete-data', '--yes']) {
      expect(help).toContain(text);
    }
  });
});

describe('--delete-data on a terminal', () => {
  const io = (typed: string, said: string[], ran: string[][]): UninstallIo => ({
    terminal: true,
    ask: async (prompt) => {
      said.push(prompt);
      return typed;
    },
    run: async (argv) => {
      ran.push(argv);
      return 0;
    },
    say: (line) => said.push(line),
  });
  const setup = (name: string) => {
    const c = checkout(name);
    const data = join(cli.home, `${name}-data`);
    mkdirSync(join(data, 'files'), { recursive: true });
    writeFileSync(join(data, 'vitrine.db'), 'x'.repeat(2048));
    return { root: c.root, data, yes: false, deleteData: true };
  };

  test('a wrong name keeps the folder (exit 1); its name deletes it', async () => {
    const opts = setup('typed');
    const said: string[] = [];
    const ran: string[][] = [];
    expect(await uninstall(opts, io('data', said, ran))).toBe(1);
    expect(ran).toEqual([['/bin/sh', join(opts.root, 'install.sh'), '--uninstall']]);
    expect(existsSync(opts.data)).toBe(true);
    expect(said.join('\n')).toContain(`Type the folder's name, typed-data, to delete it`);
    expect(said.join('\n')).toContain('Kept');
    expect(await uninstall(opts, io(' typed-data\n', said, ran))).toBe(0);
    expect(existsSync(opts.data)).toBe(false);
  });

  test('--yes never answers the typed question', async () => {
    const opts = { ...setup('yes-typed'), yes: true };
    const said: string[] = [];
    const ran: string[][] = [];
    expect(await uninstall(opts, io('', said, ran))).toBe(1);
    expect(ran[0]).toEqual(['/bin/sh', join(opts.root, 'install.sh'), '--uninstall', '--yes']);
    expect(existsSync(opts.data)).toBe(true);
  });

  test('a folder that holds the checkout is never deleted', async () => {
    const opts = setup('holds');
    const said: string[] = [];
    expect(await uninstall({ ...opts, data: cli.home }, io('', said, []))).toBe(1);
    expect(existsSync(cli.home)).toBe(true);
    expect(said.join('\n')).toContain('holds the checkout');
  });

  test('without a terminal it is refused before the script runs', async () => {
    const ran: string[][] = [];
    const opts = setup('refused');
    const promise = uninstall({ ...opts, yes: true }, { ...io('', [], ran), terminal: false });
    await expect(promise).rejects.toBeInstanceOf(CliError);
    expect(ran).toEqual([]);
  });

  test('sizes read as people read them', () => {
    expect(sizeText(512)).toBe('512 B');
    expect(sizeText(2048)).toBe('2.0 kB');
    expect(sizeText(340_000_000)).toBe('340 MB');
    expect(sizeText(1_200_000_000)).toBe('1.2 GB');
  });
});

describe('remote access at an uninstall', () => {
  const stored = (on: boolean) =>
    `${JSON.stringify({ on, name: 'mac.example.ts.net', login: 'ana@example.com', since: 1, warned: true, offReason: null }, null, 2)}\n`;
  const file = join(cli.home, 'remote.json');

  /** A way in that notes what was asked of it; `fails`: its Off does not go through. */
  function fakeWay(fails = false) {
    const calls: string[] = [];
    const why = refusal('failed', 'The fake way did not stop.');
    const way: WayIn = {
      label: 'Fake way',
      offByHand: 'fake-way off',
      async check() {
        return { ok: false, refusal: refusal('not-running', 'The fake way is not running.') };
      },
      async status() {
        return { state: 'ours', name: 'mac.example.ts.net' };
      },
      async on() {
        calls.push('on');
        return { ok: false, refusal: why };
      },
      async off(port) {
        calls.push(`off ${port}`);
        return fails ? { ok: false, refusal: why } : { ok: true, value: null };
      },
    };
    return { way, calls };
  }

  test('on: the switch goes off and the way in is stopped once', async () => {
    writeFileSync(file, stored(true));
    const { way, calls } = fakeWay();
    expect(await remoteOff({ way, file })).toEqual({ ok: true, value: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toStartWith('off ');
    expect(readStored(file).on).toBe(false);
    // Off now: asked again, it does nothing.
    expect(await remoteOff({ way, file })).toBeNull();
    expect(calls).toHaveLength(1);
  });

  test('off, or never turned on: nothing is asked of the way in', async () => {
    const { way, calls } = fakeWay();
    writeFileSync(file, stored(false));
    expect(await remoteOff({ way, file })).toBeNull();
    rmSync(file);
    expect(await remoteOff({ way, file })).toBeNull();
    expect(calls).toEqual([]);
  });

  test('a way in that does not stop answers why', async () => {
    writeFileSync(file, stored(true));
    const { way, calls } = fakeWay(true);
    const off = await remoteOff({ way, file });
    expect(off?.ok === false && off.refusal.words).toBe('The fake way did not stop.');
    expect(calls).toHaveLength(1);
  });

  /** A program in place of tailscale's: it serves this port until its off form is run. */
  function fakeProgram(offExit: number): { bin: string; ran: () => string[] } {
    const bin = join(cli.home, 'fake-tailscale');
    const log = join(cli.home, 'tailscale.log');
    rmSync(log, { force: true });
    const serving = JSON.stringify({
      TCP: { '443': { HTTPS: true } },
      Web: {
        'mac.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4747' } } },
      },
    });
    writeFileSync(
      bin,
      `#!/bin/sh\necho "$*" >> '${log}'\ncase "$*" in\n` +
        `  'serve status --json') echo '${serving}' ;;\n` +
        `  'serve --https=443 off') echo 'no' >&2; exit ${offExit} ;;\n  *) exit 1 ;;\nesac\n`,
    );
    chmodSync(bin, 0o755);
    return {
      bin,
      ran: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    };
  }
  const env = (bin: string) => ({
    CLAUDE_CODE_SESSION_ID: '',
    VITRINE_PORT: '4747',
    VITRINE_TAILSCALE_BIN: bin,
  });

  test('vitrine uninstall --remote-only: one line when it did, 1 when it could not, silence when off', async () => {
    const works = fakeProgram(0);
    writeFileSync(file, stored(true));
    const did = await cli.run(['uninstall', '--remote-only'], { env: env(works.bin) });
    expect(did).toMatchObject({ code: 0, out: `${REMOTE_OFF_LINE}\n` });
    expect(works.ran().filter((line) => line === 'serve --https=443 off')).toHaveLength(1);

    const quiet = fakeProgram(0);
    const off = await cli.run(['uninstall', '--remote-only'], { env: env(quiet.bin) });
    expect(off).toMatchObject({ code: 0, out: '', err: '' });
    expect(quiet.ran()).toEqual([]);

    const fails = fakeProgram(1);
    writeFileSync(file, stored(true));
    const no = await cli.run(['uninstall', '--remote-only'], { env: env(fails.bin) });
    expect(no.code).toBe(1);
    expect(no.out).toBe('');
    expect(no.err).toStartWith('vitrine: ');

    writeFileSync(file, stored(true));
    const inside = await cli.run(['uninstall', '--remote-only'], {
      env: { VITRINE_TAILSCALE_BIN: fails.bin },
    });
    expect(inside.code).toBe(2);
  }, 30_000);

  test("install.sh's step: the command to run by hand when it fails or there is no binary, nothing when off", async () => {
    const source = readFileSync(resolve(import.meta.dir, '../install.sh'), 'utf8');
    const fn =
      /^REMOTE_BY_HAND=[\s\S]*?^remote_off\(\) \{\n[\s\S]*?\n\}\n/m.exec(source)?.[0] ?? '';
    expect(fn).toContain(`REMOTE_BY_HAND='${OFF_BY_HAND}'`);
    const bin = join(cli.home, 'fake-vitrine');
    const step = async (exits: number | null, dry = '') => {
      rmSync(bin, { force: true });
      if (exits !== null) {
        writeFileSync(bin, `#!/bin/sh\necho "said $*"\nexit ${exits}\n`);
        chmodSync(bin, 0o755);
      }
      const script = join(cli.home, 'step.sh');
      writeFileSync(
        script,
        `set -eu\nDATA='${cli.home}' BINARY='${bin}'\nchange() { echo "changed: $1"; }\n${fn}remote_off\necho "left: $REMOTE_LEFT"\n`,
      );
      return child(['/bin/sh', script], { env: { PATH: '/usr/bin:/bin', DRY: dry } });
    };
    writeFileSync(file, stored(true));
    expect(await step(0)).toMatchObject({
      code: 0,
      out: 'changed: said uninstall --remote-only\nleft: \n',
    });
    const failed = await step(1);
    expect(failed.out).toBe('left: 1\n');
    expect(failed.err).toContain('remote access was not turned off: said');
    expect((await step(null)).out).toBe('left: 1\n');
    expect((await step(0, '1')).out).toBe('changed: remote access turned off\nleft: \n');
    writeFileSync(file, stored(false));
    expect((await step(1)).out).toBe('left: \n');
    rmSync(file);
    expect((await step(1)).out).toBe('left: \n');
  });
});

describe('what the uninstall leaves with nothing in it', () => {
  test('a file holds nothing: empty, or {} for a settings file; anything else is somebody’s', () => {
    for (const text of ['', '\n', ' \n\t\n']) {
      expect(onlyLeftover('/Users/me/.claude/CLAUDE.md', text)).toBe(true);
      expect(onlyLeftover('/Users/me/.claude/settings.json', text)).toBe(true);
    }
    expect(onlyLeftover('/Users/me/.claude/settings.json', '{}\n')).toBe(true);
    expect(onlyLeftover('/Users/me/.claude/settings.json', '{\n  \n}\n')).toBe(true);
    for (const text of ['{ "model": "opus" }', '{ "hooks": {} }', '{ /* mine */ }', '[]', '{']) {
      expect(onlyLeftover('/Users/me/.claude/settings.json', text)).toBe(false);
    }
    expect(onlyLeftover('/Users/me/.claude/CLAUDE.md', '# Mine\n')).toBe(false);
    expect(onlyLeftover('/Users/me/.claude/CLAUDE.md', '{}')).toBe(false);
  });

  /** A home folder's four places, as an uninstall leaves them. */
  function left(name: string) {
    const base = join(cli.home, name);
    const at = {
      memory: join(base, 'claude/CLAUDE.md'),
      settings: join(base, 'claude/settings.json'),
      skills: join(base, 'claude/skills'),
      bin: join(base, 'bin'),
    };
    mkdirSync(at.skills, { recursive: true });
    mkdirSync(at.bin);
    writeFileSync(at.memory, '');
    writeFileSync(at.settings, '{}\n');
    return at;
  }

  test('empty ones go; one with anything in it, a link and a missing one stay', async () => {
    const empty = left('left-empty');
    const all = Object.values(empty);
    expect(await removeLeftovers([...all, join(cli.home, 'no-such')])).toEqual(all);
    for (const path of all) expect(existsSync(path)).toBe(false);
    expect(existsSync(join(cli.home, 'left-empty/claude'))).toBe(true);

    const kept = left('left-kept');
    writeFileSync(kept.memory, '# My rules\n');
    writeFileSync(kept.settings, '{ "model": "opus" }\n');
    mkdirSync(join(kept.skills, 'mine'));
    writeFileSync(join(kept.bin, 'tool'), '');
    expect(await removeLeftovers(Object.values(kept))).toEqual([]);
    expect(readFileSync(kept.settings, 'utf8')).toBe('{ "model": "opus" }\n');
    for (const path of Object.values(kept)) expect(existsSync(path)).toBe(true);

    // Kept elsewhere by its owner (a dotfiles folder), empty or not.
    const real = left('left-linked');
    const links = [join(cli.home, 'linked.md'), join(cli.home, 'linked-skills')] as const;
    symlinkSync(real.memory, links[0]);
    symlinkSync(real.skills, links[1]);
    expect(await removeLeftovers(links)).toEqual([]);
    expect(existsSync(real.memory)).toBe(true);
  });

  test('vitrine uninstall --leftover prints what went and runs no script', async () => {
    const c = checkout('leftover');
    const at = left('left-cli');
    writeFileSync(at.memory, 'Mine.\n');
    const args = [at.memory, at.settings, at.bin].flatMap((path) => ['--leftover', path]);
    const run = await cli.run(['uninstall', ...args], { env: owner(c.root) });
    expect(run).toMatchObject({ code: 0, out: `${at.settings}\n${at.bin}\n` });
    expect(c.args()).toBeNull();
    const inside = await cli.run(['uninstall', '--leftover', at.skills], {
      env: { VITRINE_ROOT: c.root },
    });
    expect(inside.code).toBe(2);
    expect(existsSync(at.skills)).toBe(true);
  });
});
