// The worktrees with the real git, in a repository made for it (docs/worktrees.md): what it says is
// read as the logic's tests play it, a removal and its undo, and nothing of the repository's own is
// started by a read. It starts git; the logic is in tests/worktrees.test.ts and its neighbours.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import * as t from '../src/core/schema.ts';
import { readChanging } from '../src/core/worktree-overlaps.ts';
import {
  actWithGit,
  type RemoveDeps,
  removeWorktree,
  undoRemoval,
} from '../src/core/worktree-remove.ts';
import { WorktreeSizes } from '../src/core/worktree-size.ts';
import { listProjectWorktrees, readerDeps } from '../src/core/worktrees.ts';
import { child } from './run-cli.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-worktrees-git-')));
const before = process.env.VITRINE_HOME;
const LIMIT = 60_000;
let shop: string;
let db: Db;
let n = 0;

async function git(cwd: string, ...args: string[]): Promise<string> {
  const ran = await child(
    [
      'git',
      '-c',
      'user.email=a@example.com',
      '-c',
      'user.name=A',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd },
  );
  if (ran.code !== 0) throw new Error(`git ${args.join(' ')}: ${ran.err}`);
  return ran.out.trim();
}

const deps = (): RemoveDeps => ({ ...readerDeps(), act: actWithGit, sizes: new WorktreeSizes() });
const at = (name: string) => join(shop, '.claude/worktrees', name);

/** A worktree that nobody touched lately. */
async function add(name: string): Promise<string> {
  await git(shop, 'worktree', 'add', '-q', '-b', name, at(name), 'main');
  quiet(name);
  return at(name);
}
function quiet(name: string): void {
  for (const file of ['HEAD', 'index', 'logs/HEAD']) {
    const path = join(shop, '.git/worktrees', name, file);
    if (existsSync(path)) utimesSync(path, 1, 1);
  }
}
async function commit(cwd: string, file: string, subject: string): Promise<void> {
  writeFileSync(join(cwd, file), `${subject}\n`);
  await git(cwd, 'add', '-A');
  await git(cwd, 'commit', '-q', '-m', subject);
}
async function tree(name: string) {
  const [checkout] = await listProjectWorktrees(db, deps());
  const found = checkout?.trees.find((x) => x.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
}

beforeAll(() => {
  process.env.VITRINE_HOME = join(root, 'home');
});
beforeEach(async () => {
  shop = join(root, `shop-${++n}`);
  mkdirSync(shop);
  await git(shop, 'init', '-q', '-b', 'main');
  writeFileSync(join(shop, '.gitignore'), '.claude/\n.env*\nnode_modules/\n');
  await commit(shop, 'a.txt', 'First');
  db = open(':memory:');
  db.insert(t.projects).values({ id: 'p1', name: 'shop', createdAt: 1, updatedAt: 1 }).run();
  db.insert(t.projectRoots)
    .values({ host: HOST, path: shop, projectId: 'p1', worktree: false, createdAt: 1 })
    .run();
}, LIMIT);
afterAll(() => {
  if (before === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = before;
  rmSync(root, { recursive: true, force: true });
});

test(
  'a merged one is safe, goes without force and comes back on its branch',
  async () => {
    const path = await add('cart');
    await commit(path, 'b.txt', 'Second');
    await git(shop, 'merge', '-q', '--no-ff', '-m', 'Merge', 'cart');
    mkdirSync(join(path, 'node_modules'));
    writeFileSync(join(path, 'node_modules/x.js'), 'x'.repeat(50_000));
    quiet('cart');
    const shown = await tree('cart');
    expect(shown).toMatchObject({ verdict: 'safe', ahead: 0, behind: 1, changed: 0 });
    const gone = await removeWorktree(db, { project: 'p1', path, mark: shown.mark }, deps());
    expect(gone.freed).toBeGreaterThan(40_000);
    expect(existsSync(path)).toBe(false);
    expect(await git(shop, 'branch', '--list', 'cart')).toContain('cart');
    await undoRemoval(db, gone.undo?.id ?? '', deps());
    expect(readFileSync(join(path, 'b.txt'), 'utf8')).toBe('Second\n');
    expect(await git(path, 'branch', '--show-current')).toBe('cart');
  },
  LIMIT,
);

test(
  'one with work: named exactly, and gone only by the ticks',
  async () => {
    const path = await add('pay');
    await commit(path, 'b.txt', 'Pay by card');
    writeFileSync(join(path, 'né w.txt'), '1');
    writeFileSync(join(path, 'a.txt'), 'changed');
    writeFileSync(join(path, '.env.local'), 'A=1');
    quiet('pay');
    const shown = await tree('pay');
    expect(shown.losses).toEqual(['commits', 'files', 'ignored']);
    expect(shown.commits.map((c) => c.subject)).toEqual(['Pay by card']);
    expect(shown.files).toEqual([
      { status: ' M', path: 'a.txt' },
      { status: '??', path: 'né w.txt' },
    ]);
    expect(shown.ignored).toEqual(['.env.local']);
    const request = { project: 'p1', path, mark: shown.mark };
    await expect(removeWorktree(db, request, deps())).rejects.toThrow('tick that first');
    expect(existsSync(path)).toBe(true);
    const giveUp = shown.losses;
    const gone = await removeWorktree(db, { ...request, giveUp }, deps());
    expect(gone).toMatchObject({ branchDeleted: false, undo: { branch: 'pay' } });
    expect(existsSync(path)).toBe(false);
  },
  LIMIT,
);

test(
  'its merged branch goes too when that is ticked',
  async () => {
    const path = await add('done');
    const { mark } = await tree('done');
    const gone = await removeWorktree(
      db,
      { project: 'p1', path, mark, deleteBranch: true },
      deps(),
    );
    expect(gone).toMatchObject({ branchDeleted: true, undo: null });
    expect(await git(shop, 'branch', '--list', 'done')).toBe('');
  },
  LIMIT,
);

test(
  'a lock and a rebase under way hold it',
  async () => {
    const locked = await add('locked');
    await git(shop, 'worktree', 'lock', '--reason', 'on a USB drive', locked);
    expect((await tree('locked')).why).toBe('git keeps it locked: on a USB drive');
    const path = await add('rebased');
    await commit(shop, 'a.txt', 'Theirs');
    await commit(path, 'a.txt', 'Ours');
    await git(path, 'rebase', 'main').catch(() => {});
    quiet('rebased');
    expect((await tree('rebased')).held).toContain('A rebase is under way');
  },
  LIMIT,
);

test(
  'a read starts no filter or file watcher of the repository, and leaves its index alone',
  async () => {
    const path = await add('sly');
    const said = join(root, `said-${n}`);
    const program = join(root, `program-${n}`);
    writeFileSync(program, `#!/bin/sh\necho ran >> '${said}'\ncat\n`);
    chmodSync(program, 0o755);
    await git(shop, 'config', 'filter.sly.clean', program);
    await git(shop, 'config', 'core.fsmonitor', program);
    writeFileSync(join(path, '.gitattributes'), '*.txt filter=sly\n');
    writeFileSync(join(path, 'a.txt'), 'Other\n');
    const index = readFileSync(join(shop, '.git/worktrees/sly/index'));
    expect((await tree('sly')).changed).toBe(2);
    expect(existsSync(said)).toBe(false);
    expect(readFileSync(join(shop, '.git/worktrees/sly/index')).equals(index)).toBe(true);
  },
  LIMIT,
);

test(
  'a removal starts no filter or hook of the repository; making it again does, as a new one',
  async () => {
    const path = await add('sly');
    const said = join(root, `said-${n}`);
    const program = join(root, `program-${n}`);
    writeFileSync(program, `#!/bin/sh\necho ran >> '${said}'\ncat\n`);
    chmodSync(program, 0o755);
    const hook = join(shop, '.git/hooks/reference-transaction');
    mkdirSync(join(shop, '.git/hooks'), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\necho hook >> '${said}'\n`);
    chmodSync(hook, 0o755);
    // Set for this worktree alone: git reads its own settings as it looks at its files.
    await git(shop, 'config', 'extensions.worktreeConfig', 'true');
    await git(path, 'config', '--worktree', 'filter.sly.clean', program);
    mkdirSync(join(shop, '.git/info'), { recursive: true });
    writeFileSync(join(shop, '.git/info/attributes'), '*.txt filter=sly\n');
    utimesSync(join(path, 'a.txt'), 5, 5);
    quiet('sly');
    rmSync(said, { force: true });
    const { mark } = await tree('sly');
    const gone = await removeWorktree(db, { project: 'p1', path, mark }, deps());
    expect([existsSync(path), existsSync(said)]).toEqual([false, false]);
    const other = await add('other');
    const merged = await tree('other');
    rmSync(said, { force: true });
    const request = { project: 'p1', path: other, mark: merged.mark, deleteBranch: true };
    expect((await removeWorktree(db, request, deps())).branchDeleted).toBe(true);
    expect(existsSync(said)).toBe(false);
    await undoRemoval(db, gone.undo?.id ?? '', deps());
    expect([existsSync(path), existsSync(said)]).toEqual([true, true]);
  },
  LIMIT,
);

test(
  'files two worktrees change: those of their commits and those not committed',
  async () => {
    const [one, two] = [await add('one'), await add('two')];
    await commit(one, 'src.txt', 'One');
    writeFileSync(join(two, 'src.txt'), 'two');
    writeFileSync(join(two, 'only.txt'), 'two');
    const session = (id: string, cwd: string) =>
      db.insert(t.sessions).values({ id, cwd, status: 'busy', name: id, host: HOST }).run();
    session('s1', one);
    session('s2', two);
    const { checkouts } = await readChanging(db, readerDeps().git);
    expect(checkouts[0]?.trees.map((x) => [x.name, x.files])).toEqual([
      ['one', ['src.txt']],
      ['two', ['only.txt', 'src.txt']],
    ]);
  },
  LIMIT,
);
