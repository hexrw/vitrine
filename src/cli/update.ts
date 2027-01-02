// `vitrine update`: the checkout this vitrine was built in brought up to date and installed again
// (git pull --ff-only, then its install.sh), from wherever the command is linked. It shows what
// would come and asks once; install.sh then lists what it changes outside the checkout and asks
// itself. --check only fetches and says whether an update waits. Nothing here runs by itself: the
// one network call is the fetch a person asked for. The owner's command: an update restarts the
// server, so inside a Claude Code session it only says what to run. A release (core/release.ts) has
// no checkout to pull into: there it says which line fetches the next one.
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { gitAct, gitEnv, gitRead, gitReadEnv, gitTreeEnv, SUBMODULES_SHUT } from '../core/git.ts';
import { rootDir } from '../core/paths.ts';
import { INSTALL_LINE, releaseAt } from '../core/release.ts';
import { runCommand } from '../core/run.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession } from './common.ts';

const EXIT_FAILED = 1;
const EXIT_REFUSED = 2;
/** install.sh's exit when all is installed and its server does not answer (server_answers there). */
const INSTALLED_SILENT = 3;
/** --check's exit while an update waits. */
export const EXIT_WAITS = 10;

const OWNER_ONLY =
  "vitrine update is for the owner, in their own terminal, since it restarts Vitrine's server: " +
  'inside a Claude Code session it is refused. The command to run there: vitrine update';

/** The most commits shown of what would come. */
const SHOWN = 10;

const READ_MS = 30_000;
/** A pull over a slow network, with a password or a key's passphrase asked for. */
const PULL_MS = 10 * 60_000;
/** The build, and install.sh's own question waiting for its answer. */
const INSTALL_MS = 60 * 60_000;

/** What the command meets: a terminal or not, the person's answer, git and the install's script. */
export interface UpdateIo {
  /** A person can answer here: standard input is a terminal. */
  terminal: boolean;
  /** Asks on the terminal; the line typed. */
  ask(prompt: string): Promise<string>;
  /** A git command that only reads, in the checkout: what it printed, null when it failed. */
  read(args: string[]): Promise<string | null>;
  /** A git command that is the owner's own act (a fetch, a pull), the terminal shared; its exit code. */
  act(args: string[]): Promise<number>;
  /** The checkout's install.sh with the terminal shared; its exit code. */
  install(args: string[]): Promise<number>;
  /** What the built command says of its version; null when it does not run. */
  version(): Promise<string | null>;
  say(line: string): void;
}

export interface UpdateOptions {
  /** The checkout this vitrine was built in. */
  root: string;
  yes: boolean;
  /** Only fetch, and say whether an update waits. */
  check: boolean;
}

const commits = (n: number) => `${n} commit${n === 1 ? '' : 's'}`;

/** The remote branch the checkout follows, or a refusal that says what to do about it. */
async function followed(root: string, io: UpdateIo): Promise<{ branch: string; from: string }> {
  // A folder without one of its own could still lie inside another repository.
  if (!existsSync(join(root, '.git'))) {
    die(`${root} is not a git clone, so there is nothing to pull into it.`, EXIT_REFUSED);
  }
  const branch = await io.read(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!branch) {
    die(
      `${root} is on no branch. Switch to the one it was cloned with (git switch main), then run vitrine update again.`,
      EXIT_REFUSED,
    );
  }
  const upstream = await io.read(['rev-parse', '--symbolic-full-name', '@{upstream}']);
  const from = upstream?.startsWith('refs/remotes/') ? upstream.slice('refs/remotes/'.length) : '';
  if (!from) {
    die(
      `${root} is on the branch ${branch}, which follows no branch of a remote. Switch to one that does (git switch main), then run vitrine update again.`,
      EXIT_REFUSED,
    );
  }
  return { branch, from };
}

/** Refuses a checkout with changes to files git tracks; a new file of the owner's is no matter. */
async function unchanged(root: string, io: UpdateIo): Promise<void> {
  const status = await io.read(['status', '--porcelain', '--untracked-files=no', SUBMODULES_SHUT]);
  if (status === null) die(`git could not read the state of ${root}.`, EXIT_FAILED);
  const files = status.split('\n').filter((line) => line.trim() !== '').length;
  if (files === 0) return;
  die(
    `${root} has local changes (${files} file${files === 1 ? '' : 's'}; git status there lists them). Commit them, or put them away with git stash, then run vitrine update again.`,
    EXIT_REFUSED,
  );
}

/** The commits only the checkout has, and those only its remote branch has. */
async function apart(io: UpdateIo): Promise<{ ahead: number; behind: number } | null> {
  const counts = await io.read(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']);
  const [ahead, behind] = (counts ?? '').trim().split(/\s+/).map(Number);
  return Number.isInteger(ahead) && Number.isInteger(behind)
    ? { ahead: ahead ?? 0, behind: behind ?? 0 }
    : null;
}

/** The update; its exit code. */
export async function update({ root, yes, check }: UpdateOptions, io: UpdateIo): Promise<number> {
  if (!existsSync(join(root, 'install.sh'))) {
    die(`no install.sh in ${root}: this vitrine is not run from a checkout`, EXIT_FAILED);
  }
  const release = releaseAt(root);
  if (release) {
    die(
      `This Vitrine is a release (${release.version}, in ${root}), which has no checkout to update. Run the line that installed it again, in your own terminal; it fetches a newer release when there is one: ${INSTALL_LINE}`,
      EXIT_REFUSED,
    );
  }
  const { branch, from } = await followed(root, io);
  if (!check) await unchanged(root, io);
  if ((await io.act(['fetch', '--quiet'])) !== 0) {
    die(`git fetch failed in ${root}. Nothing was changed.`, EXIT_FAILED);
  }
  const counts = await apart(io);
  if (counts === null) die(`git could not compare ${branch} with ${from}.`, EXIT_FAILED);
  const { ahead, behind } = counts;
  if (behind === 0) {
    io.say(`Nothing new on ${from}.`);
    if (!check) {
      io.say(`If the last update was not installed to its end, run ./install.sh in ${root}.`);
    }
    return 0;
  }
  io.say(`${commits(behind)} to come from ${from}:`);
  const log = await io.read([
    'log',
    '--oneline',
    '--no-decorate',
    `--max-count=${SHOWN}`,
    'HEAD..@{upstream}',
  ]);
  for (const line of (log ?? '').split('\n')) if (line) io.say(`  ${line}`);
  if (behind > SHOWN) io.say(`  and ${behind - SHOWN} more`);
  if (check) return EXIT_WAITS;
  if (ahead > 0) {
    die(
      `The branch ${branch} has ${commits(ahead)} of its own that ${from} has not, so it cannot simply be moved on. Bring the two together by hand (git rebase or git merge), then run ./install.sh in ${root}.`,
      EXIT_REFUSED,
    );
  }
  if (!yes) {
    if (!io.terminal) {
      die(
        'there is no terminal to ask on. Nothing was changed. Run it again with --yes to go ahead.',
        EXIT_REFUSED,
      );
    }
    const answer = await io.ask('Update now? [y/N] ');
    if (!/^y(es)?$/i.test(answer.trim())) {
      io.say('Nothing was changed.');
      return EXIT_FAILED;
    }
  }
  if ((await io.act(['pull', '--ff-only'])) !== 0) {
    die(`git pull failed in ${root}, so nothing was installed.`, EXIT_FAILED);
  }
  const code = await io.install(yes ? ['--yes'] : []);
  if (code === INSTALLED_SILENT) {
    io.say('');
    io.say(
      'The new version is installed, but NO SERVER ANSWERS: the lines above say how to find out why. Until it runs, the page is down.',
    );
    return code;
  }
  if (code !== 0) {
    io.say('');
    io.say(
      `The new version is in ${root} but is not installed: run ./install.sh there. The server restarts only at the install's end: until then it runs the version it had.`,
    );
    return code;
  }
  io.say('');
  const version = await io.version();
  if (version === null) {
    io.say(`${join(root, 'dist', 'vitrine')} does not say its version: run vitrine doctor.`);
    return EXIT_FAILED;
  }
  io.say(version);
  return 0;
}

/** The checkout as it is on disk. */
function onDisk(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The real git, script and terminal, in the checkout `root`. */
function realIo(root: string): UpdateIo {
  const terminal = process.stdin.isTTY === true;
  /** With the terminal shared, so a question is answered on it and Ctrl-C reaches the command. */
  const shared = async (
    argv: string[],
    timeoutMs: number,
    env?: Record<string, string>,
  ): Promise<number> => {
    const ran = await runCommand(argv, {
      cwd: root,
      timeoutMs,
      env,
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
      group: false,
    });
    if (ran.failed) die(`could not run ${argv[0]}: ${ran.failed}`, EXIT_FAILED);
    if (ran.timedOut)
      die(`${argv.join(' ')} had not finished after ${timeoutMs / 60_000} minutes`, EXIT_FAILED);
    return ran.code ?? EXIT_FAILED;
  };
  return {
    terminal,
    // The line is read by a shell, as install.sh reads its own: this process never opens the
    // terminal's input, so nothing of what is typed later is taken from git or the script.
    async ask(prompt) {
      process.stdout.write(prompt);
      const ran = await runCommand(['/bin/sh', '-c', 'read -r line; printf %s "$line"'], {
        timeoutMs: INSTALL_MS,
        stdin: 'inherit',
        group: false,
      });
      return ran.out;
    },
    async read(args) {
      // `status` reads the files, which git puts through the filters the configuration names.
      const env = args[0] === 'status' ? await gitTreeEnv(root) : gitReadEnv();
      if (env === null) return null;
      const ran = await runCommand(gitRead(args), {
        cwd: root,
        env,
        timeoutMs: READ_MS,
        stderr: 'ignore',
      });
      return ran.code === 0 && !ran.timedOut ? ran.out.trimEnd() : null;
    },
    // At a terminal git may ask for a login or a key's passphrase.
    act: (args) =>
      shared(gitAct(args), PULL_MS, { ...gitEnv(), GIT_TERMINAL_PROMPT: terminal ? '1' : '0' }),
    install: (args) => shared(['/bin/sh', join(root, 'install.sh'), ...args], INSTALL_MS),
    async version() {
      const ran = await runCommand([join(root, 'dist', 'vitrine'), '--version'], {
        timeoutMs: READ_MS,
        stderr: 'ignore',
      });
      return ran.code === 0 ? ran.out.trim() || null : null;
    },
    say: (line) => console.log(line),
  };
}

async function run(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_ONLY, EXIT_REFUSED);
  const root = onDisk(rootDir());
  process.exitCode = await update(
    { root, yes: input.flag('yes'), check: input.flag('check') },
    realIo(root),
  );
}

export const UPDATE: CommandSpec[] = [
  {
    name: 'update',
    group: 'run',
    summary: 'Bring Vitrine up to date: pull the newest version into its folder and install it',
    details: [
      'Works in the checkout this vitrine was built in. It fetches, shows the commits that would ' +
        'come (ten at most, and how many there are) and asks "Update now? [y/N]"; then git pull ' +
        '--ff-only and ./install.sh, which lists what it changes outside the checkout, asks when ' +
        'there is something, and keeps a copy of the database before it changes its schema. The ' +
        'last line is the new version. The server restarts; the sessions in its terminals go on.',
      'Refused when the checkout has local changes, is on no branch, or its branch follows none of ' +
        'a remote: the message says what to do. install.sh runs without flags, so an install made ' +
        'with one (--no-hooks, --no-service) is updated by hand: git pull, then ./install.sh with ' +
        'that flag.',
      'In an install from a release it is refused and prints the line that fetches the next one.',
      'The owner’s command: refused inside a Claude Code session. Exit status: 0 done or nothing ' +
        'new, 1 stopped or failed, 2 refused; with --check 10 while an update waits.',
    ],
    options: [
      {
        name: 'yes',
        type: 'boolean',
        help: 'go ahead without asking, install.sh included (no terminal needed)',
      },
      {
        name: 'check',
        type: 'boolean',
        help: 'only fetch and say whether an update waits: exit status 0 none, 10 some',
      },
    ],
    examples: ['vitrine update', 'vitrine update --check', 'vitrine update --yes'],
    run,
  },
];
