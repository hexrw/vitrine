// Two computers' checkouts of one repository, for the tests of a session's move: a bare origin,
// a clone "here" and a clone "there", in a temporary folder with a home and git settings of its own.
// Every test file asks for that folder at its top (`moveFolder`) and removes it at its end
// (`cleanUp`): the files of one `bun test` share this module, so none can be made as it loads.
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runCommand } from '../src/core/run.ts';

let root = '';
let home = '';
let ownHome: string | undefined;

/** A new temporary folder, with the home that git and this process have until `cleanUp`. */
export function moveFolder(): { testRoot: string; testHome: string } {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-move-git-')));
  home = join(root, 'home');
  mkdirSync(home);
  // The code under test reads the machine's settings too (`git` below does not). Where Git LFS is
  // set up for every user, its filter would call a file the tests commit without it changed.
  writeFileSync(
    join(home, '.gitconfig'),
    `[user]
\tname = Test
\temail = test@example.com
[init]
\tdefaultBranch = main
[filter "lfs"]
\tclean =
\tsmudge =
\tprocess =
\trequired = false
`,
  );
  ownHome = process.env.HOME;
  process.env.HOME = home;
  return { testRoot: root, testHome: home };
}
export function cleanUp(): void {
  if (ownHome === undefined) delete process.env.HOME;
  else process.env.HOME = ownHome;
  rmSync(root, { recursive: true, force: true });
}

/** What git prints; throws when it fails. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
  const ran = await runCommand(['git', ...args], { cwd, env, timeoutMs: 20_000 });
  if (ran.code !== 0) throw new Error(`git ${args.join(' ')}: ${ran.err || ran.failed}`);
  return ran.out;
}

/** Writes files under a folder, by path; `null` is no file's content. */
export function write(folder: string, files: Record<string, string | Uint8Array>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

let serial = 0;

/** A repository with one pushed commit, cloned on both computers. */
export async function twoCheckouts() {
  const base = join(root, `r${++serial}`);
  mkdirSync(base);
  const origin = join(base, 'origin.git');
  await git(base, 'init', '--quiet', '--bare', origin);
  const here = join(base, 'here', 'shop');
  const there = join(base, 'there', 'code', 'shop');
  await git(base, 'clone', '--quiet', origin, here);
  write(here, {
    'README.md': '# Shop\n',
    'src/cart.ts': 'export const cart = [];\n',
    'src/footer.ts': 'export const footer = 1;\n',
    'src/old.ts': 'gone soon\n',
    'src/kept.ts': 'kept\n',
    'notes/plan.md': 'a plan\n',
    '.gitignore': 'node_modules/\n.env*\n*.log\n',
  });
  await git(here, 'add', '-A');
  await git(here, 'commit', '--quiet', '-m', 'Start');
  await git(here, 'push', '--quiet', 'origin', 'main');
  await git(base, 'clone', '--quiet', origin, there);
  return { base, origin, here, there };
}

/** Work of every kind: a commit not pushed, staged, changed, removed, moved and new files. */
export async function dirtyWork(folder: string): Promise<void> {
  await git(folder, 'checkout', '--quiet', '-b', 'feature/footer');
  write(folder, { 'src/footer.ts': 'export const footer = 2;\n' });
  await git(folder, 'commit', '--quiet', '-am', 'A footer nobody has pushed');
  // Staged; staged and changed again; changed; removed; removed from the index; made to run.
  write(folder, { 'src/cart.ts': 'export const cart = [1];\n', 'src/new.ts': 'staged\n' });
  await git(folder, 'add', 'src/cart.ts', 'src/new.ts');
  write(folder, { 'src/cart.ts': 'export const cart = [1, 2];\n', 'README.md': '# A shop\r\n' });
  rmSync(join(folder, 'src/old.ts'));
  await git(folder, 'rm', '--quiet', '--cached', 'src/kept.ts');
  chmodSync(join(folder, 'notes/plan.md'), 0o755);
  // Untracked, one with an odd name, one binary, one only announced to the index.
  write(folder, {
    'drafts/a note – "one".md': 'untracked\n',
    'drafts/pixel.bin': Uint8Array.from([0, 255, 13, 10, 0]),
    'announced.ts': 'announced\n',
  });
  await git(folder, 'add', '--intent-to-add', 'announced.ts');
  write(folder, {
    'node_modules/left/index.js': 'module.exports = 1;\n',
    '.env': 'SHOP_KEY=not-a-real-key\n',
    'debug.log': 'x'.repeat(5000),
  });
}

/** `git status` as a person's git says it, every untracked file by name. */
export const statusOf = (folder: string) =>
  git(folder, 'status', '--porcelain=v2', '--untracked-files=all');
