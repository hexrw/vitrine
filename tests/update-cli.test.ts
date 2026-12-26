// `vitrine update` (src/cli/update.ts): refused inside a session and in a checkout it must not
// touch; what would come shown, one question, then the pull, the checkout's install.sh and the new
// version, in that order; --check only fetches. git and install.sh are fakes that note how they
// were called; once a real git pulls from a repository beside it. Nothing here meets a network.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError } from '../src/cli/args.ts';
import { EXIT_WAITS, type UpdateIo, update } from '../src/cli/update.ts';
import { child, makeCli } from './run-cli.ts';

// The command runs as a child process, with a few of its own.
setDefaultTimeout(30_000);

const cli = makeCli('vitrine-update-', 'session-update-1');
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

const VERSION = 'vitrine 0.9.0 (1a2b3c4d), built with Bun 1.3.14';

const program = (path: string, body: string) => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

/** The two programs of a checkout the command runs, noting it in `log`. */
function programs(root: string, log: string, code = 0) {
  mkdirSync(join(root, 'dist'), { recursive: true });
  program(join(root, 'install.sh'), `echo "install.sh $*" >> '${log}'\nexit ${code}`);
  program(join(root, 'dist', 'vitrine'), `echo '${VERSION}'`);
}

/** What a checkout's git answers, by the first word of the command; null fails. */
interface Answers {
  branch?: string | null;
  upstream?: string | null;
  status?: string | null;
  counts?: string | null;
  log?: string;
}

const LINES = ['aaaaaaa1 Show the week', 'aaaaaaa2 Fix the clock'];

describe('the steps', () => {
  /** The update over stand-ins: its exit code, its lines, and what ran in order. */
  async function runs(
    name: string,
    {
      git = {},
      yes = false,
      check = false,
      terminal = true,
      answer = 'y',
      fails = '',
      installs = 0,
    }: {
      git?: Answers;
      yes?: boolean;
      check?: boolean;
      terminal?: boolean;
      answer?: string;
      /** The git command that fails. */
      fails?: string;
      installs?: number;
    } = {},
  ) {
    const root = join(cli.home, name);
    mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, 'install.sh'), '');
    const {
      branch = 'main',
      upstream = 'refs/remotes/origin/main',
      status = '',
      counts = '0\t2',
      log = LINES.join('\n'),
    } = git;
    const said: string[] = [];
    const did: string[] = [];
    const answers: Record<string, string | null> = {
      'symbolic-ref': branch,
      'rev-parse': upstream,
      status,
      'rev-list': counts,
      log,
    };
    const io: UpdateIo = {
      terminal,
      ask: async (prompt) => {
        did.push(prompt);
        return answer;
      },
      read: async (args) => answers[args[0] ?? ''] ?? null,
      act: async (args) => {
        did.push(`git ${args.join(' ')}`);
        return args[0] === fails ? 1 : 0;
      },
      install: async (args) => {
        did.push(['install.sh', ...args].join(' '));
        return installs;
      },
      version: async () => VERSION,
      say: (line) => said.push(line),
    };
    let code: number;
    let refused = '';
    try {
      code = await update({ root, yes, check }, io);
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      code = error.code;
      refused = error.message;
    }
    return { code, said, did, refused };
  }

  test('shows what comes, asks once, pulls, installs, and ends with the version', async () => {
    const ran = await runs('all');
    expect(ran.code).toBe(0);
    expect(ran.did).toEqual([
      'git fetch --quiet',
      'Update now? [y/N] ',
      'git pull --ff-only',
      'install.sh',
    ]);
    expect(ran.said.slice(0, 3)).toEqual([
      '2 commits to come from origin/main:',
      ...LINES.map((line) => `  ${line}`),
    ]);
    expect(ran.said.at(-1)).toBe(VERSION);
  });

  test('--yes asks nothing, and tells install.sh so', async () => {
    const ran = await runs('yes', { yes: true, terminal: false });
    expect(ran.code).toBe(0);
    expect(ran.did).toEqual(['git fetch --quiet', 'git pull --ff-only', 'install.sh --yes']);
  });

  test('any other answer, and no terminal to ask on, change nothing', async () => {
    const no = await runs('no', { answer: '' });
    expect([no.code, no.did.length, no.said.at(-1)]).toEqual([1, 2, 'Nothing was changed.']);
    const nobody = await runs('nobody', { terminal: false });
    expect(nobody.code).toBe(2);
    expect(nobody.refused).toContain('--yes');
    expect(nobody.did).toEqual(['git fetch --quiet']);
  });

  test('more than ten commits: ten lines and how many more', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `bbbbbbb${i} Change ${i}`).join('\n');
    const ran = await runs('many', { git: { counts: '0\t14', log: ten }, answer: 'n' });
    expect(ran.said[0]).toBe('14 commits to come from origin/main:');
    expect(ran.said[11]).toBe('  and 4 more');
  });

  test('nothing new: no question, no pull', async () => {
    const ran = await runs('none', { git: { counts: '0\t0' } });
    expect(ran.code).toBe(0);
    expect(ran.said[0]).toBe('Nothing new on origin/main.');
    expect(ran.did).toEqual(['git fetch --quiet']);
  });

  test('--check only fetches: 10 while an update waits, else 0, with local changes too', async () => {
    const waits = await runs('check', { check: true, git: { status: ' M README.md' } });
    expect([waits.code, waits.did]).toEqual([EXIT_WAITS, ['git fetch --quiet']]);
    expect(waits.said[0]).toBe('2 commits to come from origin/main:');
    const none = await runs('check-none', { check: true, git: { counts: '0\t0' } });
    expect([none.code, none.said]).toEqual([0, ['Nothing new on origin/main.']]);
  });

  test('a checkout it must not touch is refused in plain words, before the fetch', async () => {
    const changed = await runs('changed', { git: { status: ' M README.md\n M install.sh' } });
    expect(changed.code).toBe(2);
    expect(changed.refused).toContain('has local changes (2 files');
    const detached = await runs('detached', { git: { branch: null } });
    expect(detached.refused).toContain('is on no branch');
    const own = await runs('own', { git: { branch: 'mine', upstream: null } });
    expect(own.refused).toContain('on the branch mine, which follows no branch of a remote');
    const local = await runs('local', { git: { upstream: 'refs/heads/main' } });
    expect(local.refused).toContain('follows no branch of a remote');
    for (const ran of [changed, detached, own, local]) expect(ran.did).toEqual([]);
  });

  test('a branch with commits of its own is not moved on', async () => {
    const ran = await runs('apart', { git: { counts: '1\t2' } });
    expect(ran.code).toBe(2);
    expect(ran.refused).toContain('has 1 commit of its own');
    expect(ran.did).toEqual(['git fetch --quiet']);
  });

  test('a failed fetch or pull installs nothing; a failed install says how to finish', async () => {
    const fetch = await runs('no-fetch', { fails: 'fetch' });
    expect([fetch.code, fetch.did]).toEqual([1, ['git fetch --quiet']]);
    const pull = await runs('no-pull', { fails: 'pull' });
    expect(pull.code).toBe(1);
    expect(pull.did).not.toContain('install.sh');
    const install = await runs('no-install', { installs: 1 });
    expect(install.code).toBe(1);
    expect(install.said.at(-1)).toContain('is not installed: run ./install.sh there');
    expect(install.said.at(-1)).toContain('until then it runs the version it had');
    expect(install.said).not.toContain(VERSION);
  });

  test('an install whose server does not answer is loud, and not called unfinished', async () => {
    const silent = await runs('silent', { installs: 3 });
    expect(silent.code).toBe(3);
    expect(silent.said.at(-1)).toContain('is installed, but NO SERVER ANSWERS');
    expect(silent.said.join('\n')).not.toContain('is not installed');
    expect(silent.said).not.toContain(VERSION);
  });
});

describe('vitrine update', () => {
  /** A checkout and a fake git first on PATH; both note their calls in one file. */
  function checkout(name: string) {
    const root = join(cli.home, name);
    const bin = join(root, 'bin');
    const log = join(root, 'log');
    mkdirSync(join(root, '.git'), { recursive: true });
    mkdirSync(bin);
    programs(root, log);
    // The options before the command are the helpers' (src/core/git.ts); they are left out here.
    program(
      join(bin, 'git'),
      `while :; do case $1 in -c) shift 2 ;; --no-pager) shift ;; *) break ;; esac; done
case $1 in
  symbolic-ref) echo main ;;
  rev-parse) echo refs/remotes/origin/main ;;
  status) ;;
  config) exit 1 ;;
  rev-list) printf '0\\t2\\n' ;;
  log) printf '%s\\n' '${LINES.join("' '")}' ;;
  *) echo "git $*" >> '${log}' ;;
esac`,
    );
    return {
      env: {
        CLAUDE_CODE_SESSION_ID: '',
        VITRINE_ROOT: root,
        PATH: `${bin}:${process.env.PATH}`,
      },
      did: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    };
  }

  test('inside a Claude Code session it names the command and runs nothing', async () => {
    const c = checkout('in-session');
    for (const args of [
      ['update', '--yes'],
      ['update', '--check'],
    ]) {
      const run = await cli.run(args, {
        env: { ...c.env, CLAUDE_CODE_SESSION_ID: 'session-update-1' },
      });
      expect(run.code).toBe(2);
      expect(run.err).toContain('The command to run there: vitrine update');
    }
    expect(c.did()).toEqual([]);
  });

  test('--yes: the fetch, the pull, the install, and the new version last', async () => {
    const c = checkout('whole');
    const run = await cli.run(['update', '--yes'], { env: c.env });
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(c.did()).toEqual(['git fetch --quiet', 'git pull --ff-only', 'install.sh --yes']);
    expect(run.out).toContain('2 commits to come from origin/main:');
    expect(run.out.trimEnd().split('\n').at(-1)).toBe(VERSION);
  });

  test('--check exits 10 while an update waits; without a terminal the update itself stops', async () => {
    const c = checkout('waits');
    expect((await cli.run(['update', '--check'], { env: c.env })).code).toBe(EXIT_WAITS);
    const run = await cli.run(['update'], { env: c.env });
    expect(run.code).toBe(2);
    expect(run.err).toContain('there is no terminal to ask on');
    expect(c.did()).toEqual(['git fetch --quiet', 'git fetch --quiet']);
  });

  test('with the real git: a clone behind its origin is pulled, one with changes is left', async () => {
    const base = join(cli.home, 'real');
    const origin = join(base, 'origin');
    const root = join(base, 'clone');
    const log = join(base, 'log');
    mkdirSync(origin, { recursive: true });
    const git = async (cwd: string, ...args: string[]) => {
      const who = ['-c', 'user.name=Me', '-c', 'user.email=me@example.com'];
      const ran = await child(['git', ...who, '-c', 'commit.gpgsign=false', ...args], { cwd });
      if (ran.code !== 0) throw new Error(`git ${args.join(' ')}: ${ran.err}`);
      return ran.out.trim();
    };
    const commit = async (subject: string) => {
      await git(origin, 'add', '-A');
      await git(origin, 'commit', '-q', '--no-verify', '-m', subject);
    };
    await git(origin, 'init', '-q', '-b', 'main');
    writeFileSync(join(origin, '.gitignore'), 'dist/\n');
    writeFileSync(join(origin, 'notes.txt'), 'one\n');
    programs(origin, log);
    await commit('First');
    await git(base, 'clone', '-q', origin, root);
    programs(root, log);
    writeFileSync(join(origin, 'notes.txt'), 'two\n');
    await commit('Say two');
    const env = { CLAUDE_CODE_SESSION_ID: '', VITRINE_ROOT: root };

    const waits = await cli.run(['update', '--check'], { env });
    expect(waits.code).toBe(EXIT_WAITS);
    expect(waits.out).toContain('1 commit to come from origin/main:');
    expect(waits.out).toContain('Say two');
    expect(readFileSync(join(root, 'notes.txt'), 'utf8')).toBe('one\n');

    writeFileSync(join(root, 'notes.txt'), 'mine\n');
    const changed = await cli.run(['update', '--yes'], { env });
    expect(changed.code).toBe(2);
    expect(changed.err).toContain('has local changes (1 file;');
    await git(root, 'checkout', '-q', '--', 'notes.txt');

    const run = await cli.run(['update', '--yes'], { env });
    expect(run.code).toBe(0);
    expect(readFileSync(join(root, 'notes.txt'), 'utf8')).toBe('two\n');
    expect(readFileSync(log, 'utf8')).toBe('install.sh --yes\n');
    expect(await git(root, 'rev-parse', 'HEAD')).toBe(await git(origin, 'rev-parse', 'HEAD'));
    expect((await cli.run(['update', '--check'], { env })).out).toBe(
      'Nothing new on origin/main.\n',
    );
  });
});
