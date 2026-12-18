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
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { CliError } from '../src/cli/args.ts';
import { sizeText, type UninstallIo, uninstall } from '../src/cli/uninstall.ts';
import { makeCli } from './run-cli.ts';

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
