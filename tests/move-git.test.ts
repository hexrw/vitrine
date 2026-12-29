// A session's git work between two computers (src/core/move/git.ts, folder.ts), on temporary
// repositories: commits not pushed, staged, changed and untracked files arrive with the same
// `git status`, and the repository they left is not touched; what is refused and what is left out;
// the branch there; a move back into the old folder; the undo; a folder in no repository.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  canBeMade,
  folderFacts,
  isHomeFolder,
  packFolder,
  placeFolder,
  tidyFolder,
  undoFolder,
  unpackFolder,
} from '../src/core/move/folder.ts';
import {
  dropMoveRefs,
  type GitPack,
  gitFacts,
  packGit,
  placeGit,
  undoGit,
  unpackGit,
} from '../src/core/move/git.ts';
import { foldsNames, MoveError, partOf, twinNames } from '../src/core/move/parts.ts';
import {
  cleanUp,
  dirtyWork,
  git,
  moveFolder,
  statusOf,
  twoCheckouts,
  write,
} from './move-repositories.ts';

setDefaultTimeout(60_000);
const { testRoot, testHome } = moveFolder();
afterAll(cleanUp);

let serial = 0;
/** A new pack folder and the id of its move. */
function move() {
  const moveId = `move-${++serial}`;
  const dir = join(testRoot, moveId);
  mkdirSync(dir);
  return { moveId, dir };
}

async function codeOf(run: Promise<unknown>): Promise<unknown> {
  try {
    return await run;
  } catch (error) {
    if (error instanceof MoveError) return error.code;
    throw error;
  }
}

/** All a pack must leave as it was: the branch, every ref, the index's bytes, the stash, the files. */
async function footprint(folder: string) {
  const index = join(folder, (await git(folder, 'rev-parse', '--git-path', 'index')).trim());
  // First: a plain `git status` may write the times it found into the index.
  const status = await statusOf(folder);
  return {
    head: await git(folder, 'rev-parse', 'HEAD'),
    branch: await git(folder, 'branch', '--show-current'),
    refs: await git(folder, 'for-each-ref'),
    stash: await git(folder, 'stash', 'list'),
    index: createHash('sha256').update(readFileSync(index)).digest('hex'),
    status,
  };
}

/** Packed from one folder and put into another. */
async function carry(from: string, to: { repo: string | null; top: string }, pack?: GitPack) {
  const { moveId, dir } = move();
  const packed = pack ?? (await packGit({ folder: from, dir, moveId }));
  const arrival = await placeGit({ dir, pack: packed, ...to });
  const { differs } = await unpackGit(dir, packed, arrival);
  return { dir, moveId, packed, arrival, differs };
}

describe('work that is not pushed', () => {
  let two: Awaited<ReturnType<typeof twoCheckouts>>;
  let top: string;
  let moved: Awaited<ReturnType<typeof carry>>;

  beforeAll(async () => {
    two = await twoCheckouts();
    write(two.here, { 'src/stashed.ts': 'in the stash\n' });
    await git(two.here, 'add', '-A');
    await git(two.here, 'stash', 'push', '--quiet');
    await dirtyWork(two.here);
    top = join(two.there, '.claude', 'worktrees', 'footer');
  });

  test('is told apart: what goes, what is left out with its size, .env apart', async () => {
    const facts = await gitFacts(join(two.here, 'src'));
    expect(facts).toMatchObject({
      kind: 'git',
      top: two.here,
      sub: 'src',
      worktree: false,
      branch: 'feature/footer',
      origin: two.origin,
      unpushed: 1,
      stashes: 1,
      nested: [],
      blocked: [],
    });
    expect(facts?.untracked).toBe(3);
    expect(facts?.ignored.map((f) => [f.path, f.bytes])).toEqual([
      ['debug.log', 5000],
      ['node_modules/', 20],
    ]);
    expect(facts?.env.map((f) => f.path)).toEqual(['.env']);
  });

  test('is packed without touching the branch, the index, the stash or the files', async () => {
    const before = await footprint(two.here);
    const { moveId, dir } = move();
    const packed = await packGit({ folder: two.here, dir, moveId });
    expect(await footprint(two.here)).toEqual(before);
    expect(packed.bundle.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(packed.taken).toBeNull();
    // Nothing was sent to the remote.
    expect(await git(two.origin, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main\n');
  });

  test('arrives with the same git status, every byte and mode the same', async () => {
    moved = await carry(two.here, { repo: two.there, top });
    expect(moved.differs).toEqual([]);
    expect(await statusOf(top)).toBe(await statusOf(two.here));
    expect(await git(top, 'log', '--format=%H %s', '-3')).toBe(
      await git(two.here, 'log', '--format=%H %s', '-3'),
    );
    expect(await git(top, 'branch', '--show-current')).toBe('feature/footer\n');
    expect(await git(top, 'diff')).toBe(await git(two.here, 'diff'));
    expect(await git(top, 'diff', '--cached')).toBe(await git(two.here, 'diff', '--cached'));
    for (const path of ['README.md', 'drafts/pixel.bin', 'drafts/a note – "one".md']) {
      expect(readFileSync(join(top, path))).toEqual(readFileSync(join(two.here, path)));
    }
    expect(existsSync(join(top, 'src/old.ts'))).toBe(false);
    expect(existsSync(join(top, '.env'))).toBe(false);
    expect(existsSync(join(top, 'node_modules'))).toBe(false);
    // The checkout there is as it was, and no ref of the move is left.
    expect(await statusOf(two.there)).toBe('? .claude/worktrees/footer/\n');
    expect(await git(two.there, 'branch', '--show-current')).toBe('main\n');
    expect(await git(two.there, 'for-each-ref', 'refs/vitrine')).toBe('');
  });

  test('is undone: the worktree and its branch go, twice is once; work done since stays', async () => {
    const { packed, arrival } = moved;
    write(top, { 'src/later.ts': 'written there\n' });
    expect(await undoGit(packed, arrival)).toEqual({ kept: top });
    unlinkSync(join(top, 'src/later.ts'));
    expect(await undoGit(packed, arrival)).toEqual({ kept: null });
    expect(await undoGit(packed, arrival)).toEqual({ kept: null });
    expect(existsSync(top)).toBe(false);
    expect(await git(two.there, 'worktree', 'list')).not.toContain('footer');
    expect(await git(two.there, 'branch', '--format=%(refname:short)')).toBe('main\n');
  });

  test('takes a named .env along, and nothing that was not on the list', async () => {
    const { moveId, dir } = move();
    const pack = (take: string[]) => packGit({ folder: two.here, dir, moveId, take });
    expect(await codeOf(pack(['node_modules/left/index.js']))).toBe('damaged');
    const packed = await pack(['.env']);
    const to = join(two.base, 'with-env');
    const arrival = await placeGit({ dir, pack: packed, repo: two.there, top: to });
    await unpackGit(dir, packed, arrival);
    expect(readFileSync(join(to, '.env'), 'utf8')).toBe('SHOP_KEY=not-a-real-key\n');
    await undoGit(packed, arrival);
  });
});

describe('the branch there', () => {
  test('free: its name; checked out or gone its own way: the name with -moved; behind: moved on', async () => {
    const two = await twoCheckouts();
    write(two.here, { 'src/cart.ts': 'on main\n' });
    await git(two.here, 'commit', '--quiet', '-am', 'On main, not pushed');
    // main is checked out there.
    const one = await carry(two.here, { repo: two.there, top: join(two.base, 'one') });
    expect(one.arrival.branch).toEqual({ name: 'main-moved', instead: 'main', was: null });
    expect(one.differs).toEqual([]);
    const again = await carry(two.here, { repo: two.there, top: join(two.base, 'two') });
    expect(again.arrival.branch.name).toBe('main-moved-2');
    // Behind and checked out nowhere: moved on, and back by the undo.
    await git(two.there, 'checkout', '--quiet', '-b', 'other');
    const tip = (await git(two.there, 'rev-parse', 'main')).trim();
    const three = await carry(two.here, { repo: two.there, top: join(two.base, 'three') });
    expect(three.arrival.branch).toEqual({ name: 'main', instead: null, was: tip });
    expect(await git(three.arrival.top, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe(
      'origin/main\n',
    );
    await undoGit(three.packed, three.arrival);
    expect((await git(two.there, 'rev-parse', 'main')).trim()).toBe(tip);
    // With a commit of its own it is never turned back.
    await git(two.there, 'checkout', '--quiet', 'main');
    await git(two.there, 'commit', '--quiet', '--allow-empty', '-m', 'Work there');
    await git(two.there, 'checkout', '--quiet', 'other');
    const four = await carry(two.here, { repo: two.there, top: join(two.base, 'four') });
    expect(four.arrival.branch).toMatchObject({ name: 'main-moved-3', instead: 'main' });
  });

  test('held by a worktree whose folder was removed by hand: free again', async () => {
    const two = await twoCheckouts();
    await dirtyWork(two.here);
    const top = join(two.base, 'removed');
    await carry(two.here, { repo: two.there, top });
    rmSync(top, { recursive: true });
    const again = await carry(two.here, { repo: two.there, top });
    expect(again.arrival.branch).toMatchObject({ name: 'feature/footer', instead: null });
    expect(await statusOf(top)).toBe(await statusOf(two.here));
  });

  test('none here (a detached HEAD): none there', async () => {
    const two = await twoCheckouts();
    await git(two.here, 'checkout', '--quiet', '--detach');
    const moved = await carry(two.here, { repo: two.there, top: join(two.base, 'detached') });
    expect(moved.arrival.branch.name).toBeNull();
    expect(await git(moved.arrival.top, 'branch', '--show-current')).toBe('');
  });
});

describe('files of every shape', () => {
  test('a link for a file, a folder for a file, a file for a folder, one larger than a read', async () => {
    const two = await twoCheckouts();
    rmSync(join(two.here, 'README.md'));
    symlinkSync('src/cart.ts', join(two.here, 'README.md'));
    rmSync(join(two.here, 'notes'), { recursive: true });
    write(two.here, { notes: 'a file now\n' });
    rmSync(join(two.here, 'src/old.ts'));
    write(two.here, { 'src/old.ts/inside.ts': 'a folder now\n' });
    const large = new Uint8Array(9 << 20).fill(7);
    write(two.here, { 'large.bin': large });
    const moved = await carry(two.here, { repo: two.there, top: join(two.base, 'shapes') });
    const { top } = moved.arrival;
    expect(moved.differs).toEqual([]);
    expect(await statusOf(top)).toBe(await statusOf(two.here));
    expect(readlinkSync(join(top, 'README.md'))).toBe('src/cart.ts');
    expect(readFileSync(join(top, 'notes'), 'utf8')).toBe('a file now\n');
    expect(readFileSync(join(top, 'src/old.ts/inside.ts'), 'utf8')).toBe('a folder now\n');
    expect(readFileSync(join(top, 'large.bin')).equals(large)).toBe(true);
  });

  test('names two disks do not take alike: told from a list, and never one written over the other', async () => {
    // Linux holds all of these at once; the two last are one letter, and a letter with its mark.
    const linux = ['b/Notes.txt', 'b/notes.txt', 'a.md', 'b.md', 'caf\u00e9.md', 'cafe\u0301.md'];
    expect(twinNames(linux)).toEqual([
      ['b/Notes.txt', 'b/notes.txt'],
      ['cafe\u0301.md', 'caf\u00e9.md'],
    ]);
    const mac = (path: string) => (path.toLowerCase().startsWith('/users/me') ? 'one' : null);
    const ext4 = (path: string) => (path === '/home/me' ? 'one' : null);
    expect(foldsNames('/Users/me/code/shop', mac)).toBe(true);
    expect(foldsNames('/home/me/code/shop', ext4)).toBe(false);

    // Two such files in what arrives, as Linux packs them.
    const two = await twoCheckouts();
    const { dir, moveId } = move();
    const pack = await packGit({ folder: two.here, dir, moveId });
    const plumb = async (...args: string[]) => (await git(two.here, ...args)).trim();
    for (const name of ['Notes.txt', 'notes.txt']) {
      write(two.here, { 'one.tmp': `${name}\n` });
      const blob = await plumb('hash-object', '-w', 'one.tmp');
      await plumb('update-index', '--add', '--cacheinfo', `100644,${blob},${name}`);
    }
    const filesTree = await plumb('write-tree');
    const by = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
    const files = await plumb(...by, 'commit-tree', filesTree, '-p', pack.work.index, '-m', 'x');
    await plumb('update-ref', 'refs/x', files);
    rmSync(join(dir, pack.bundle.name));
    await plumb('bundle', 'create', '-q', join(dir, pack.bundle.name), 'refs/x');
    const bundle = await partOf(dir, pack.bundle.name);
    const made = { ...pack, bundle, work: { ...pack.work, files, filesTree } };
    const top = join(two.base, 'Twins');
    const arrival = await placeGit({ dir, pack: made, repo: two.there, top });
    const ran = await codeOf(unpackGit(dir, made, arrival));
    if (foldsNames(two.base)) expect(ran).toBe('exists');
    else expect(readFileSync(join(top, 'Notes.txt'), 'utf8')).toBe('Notes.txt\n');
  });

  test('a file renamed in its case alone goes under its new name, and only under that', async () => {
    const two = await twoCheckouts();
    await git(two.here, 'mv', 'README.md', 'Readme.md');
    expect((await gitFacts(two.here))?.twins).toEqual([]);
    const moved = await carry(two.here, { repo: two.there, top: join(two.base, 'renamed') });
    const names = await git(two.here, 'ls-tree', '--name-only', moved.packed.work.filesTree);
    expect(names.split('\n').filter((name) => /readme/i.test(name))).toEqual(['Readme.md']);
    expect(moved.differs).toEqual([]);
    expect(await statusOf(moved.arrival.top)).toBe(await statusOf(two.here));
  });

  test('a filter of the repository runs neither while it is packed nor on what arrives', async () => {
    const two = await twoCheckouts();
    write(two.here, { '.gitattributes': '*.secret filter=sly\n' });
    await git(two.here, 'commit', '--quiet', '-am', 'x', '--allow-empty');
    const ran = join(two.base, 'ran');
    await git(two.here, 'config', 'filter.sly.clean', `touch ${ran}; cat`);
    await git(two.there, 'config', 'filter.sly.smudge', `touch ${ran}; cat`);
    write(two.here, { 'a.secret': 'as it is\n' });
    const moved = await carry(two.here, { repo: two.there, top: join(two.base, 'filter') });
    expect(readFileSync(join(moved.arrival.top, 'a.secret'), 'utf8')).toBe('as it is\n');
    expect(existsSync(ran)).toBe(false);
  });
});

describe('what stands in the way', () => {
  test('a merge under way, a submodule with work of its own, no commit yet', async () => {
    const two = await twoCheckouts();
    await git(two.here, 'checkout', '--quiet', '-b', 'a');
    write(two.here, { 'src/cart.ts': 'a\n' });
    await git(two.here, 'commit', '--quiet', '-am', 'a');
    await git(two.here, 'checkout', '--quiet', 'main');
    write(two.here, { 'src/cart.ts': 'b\n' });
    await git(two.here, 'commit', '--quiet', '-am', 'b');
    await git(two.here, 'merge', '--quiet', 'a').catch(() => {});
    expect((await gitFacts(two.here))?.blocked.map((b) => b.code)).toEqual(['under-way']);
    expect(await codeOf(packGit({ folder: two.here, ...move() }))).toBe('under-way');
    await git(two.here, 'merge', '--abort');

    const allow = ['-c', 'protocol.file.allow=always'];
    await git(two.here, ...allow, 'submodule', '--quiet', 'add', two.origin, 'lib');
    await git(two.here, 'commit', '--quiet', '-m', 'A submodule');
    const clean = await gitFacts(two.here);
    expect([clean?.blocked, clean?.submodules]).toEqual([[], ['lib']]);
    write(join(two.here, 'lib'), { 'README.md': 'changed in it\n' });
    expect(await codeOf(packGit({ folder: two.here, ...move() }))).toBe('submodule');

    const empty = join(two.base, 'empty');
    await git(two.base, 'init', '--quiet', empty);
    expect((await gitFacts(empty))?.blocked.map((b) => b.code)).toEqual(['no-commit']);
  });

  test('a folder that is there; a commit the repository there lacks, until it can be fetched', async () => {
    const two = await twoCheckouts();
    write(two.here, { 'src/cart.ts': 'pushed later\n' });
    await git(two.here, 'commit', '--quiet', '-am', 'Pushed after the other was cloned');
    await git(two.here, 'push', '--quiet', 'origin', 'main');
    const { moveId, dir } = move();
    const pack = await packGit({ folder: two.here, dir, moveId });
    const place = { dir, pack, repo: two.there };
    expect(await codeOf(placeGit({ ...place, top: join(two.there, 'src') }))).toBe('exists');
    const top = join(two.base, 'fetched');
    expect(await codeOf(placeGit({ ...place, top, fetch: false }))).toBe('base-missing');
    expect((await placeGit({ ...place, top })).how).toBe('new');
    write(dir, { 'work.bundle': 'not a bundle' });
    expect(await codeOf(placeGit({ ...place, top }))).toBe('damaged');
  });

  test('a file Git LFS keeps, in a commit not pushed; a change git was told not to see is named', async () => {
    const two = await twoCheckouts();
    write(two.here, { '.gitattributes': '*.psd filter=lfs\n', 'art/logo.psd': 'a pointer\n' });
    await git(two.here, 'add', '-A');
    await git(two.here, 'commit', '--quiet', '-m', 'A logo');
    expect(await codeOf(packGit({ folder: two.here, ...move() }))).toBe('lfs');
    await git(two.here, 'push', '--quiet', 'origin', 'main');
    await git(two.here, 'update-index', '--assume-unchanged', 'src/cart.ts');
    write(two.here, { 'src/cart.ts': 'mine alone\n' });
    const facts = await gitFacts(two.here);
    expect([facts?.blocked, facts?.hidden, facts?.changed]).toEqual([[], ['src/cart.ts'], 0]);
  });

  test('a repository inside it stays, and is named', async () => {
    const two = await twoCheckouts();
    await git(two.here, 'worktree', 'add', '--quiet', '-b', 'w', '.claude/worktrees/w');
    expect((await gitFacts(two.here))?.nested).toEqual(['.claude/worktrees/w/']);
    const inside = await gitFacts(join(two.here, '.claude/worktrees/w'));
    expect([inside?.worktree, inside?.branch]).toEqual([true, 'w']);
    const moved = await carry(two.here, { repo: two.there, top: join(two.base, 'without') });
    expect(moved.differs).toEqual([]);
    expect(existsSync(join(moved.arrival.top, '.claude'))).toBe(false);
  });
});

describe('a repository with no remote', () => {
  test('goes whole and is one of its own there', async () => {
    const two = await twoCheckouts();
    await git(two.here, 'remote', 'remove', 'origin');
    await dirtyWork(two.here);
    const top = join(two.base, 'alone');
    const moved = await carry(two.here, { repo: null, top });
    expect([moved.packed.origin, moved.arrival.how, moved.differs]).toEqual([null, 'alone', []]);
    expect(await statusOf(top)).toBe(await statusOf(two.here));
    expect(await git(top, 'log', '--format=%s')).toBe('A footer nobody has pushed\nStart\n');
    await undoGit(moved.packed, moved.arrival);
    expect(existsSync(top)).toBe(false);
  });
});

describe('moving back', () => {
  /** Moved there, worked on there, packed to come back. */
  async function away() {
    const two = await twoCheckouts();
    await dirtyWork(two.here);
    const there = await carry(two.here, { repo: two.there, top: join(two.base, 'away') });
    const { top } = there.arrival;
    await git(top, 'commit', '--quiet', '-m', 'The staged part');
    write(top, { 'src/footer.ts': 'footer, there\n', 'src/more.ts': 'new there\n' });
    rmSync(join(top, 'drafts'), { recursive: true });
    const { moveId, dir } = move();
    const pack = await packGit({ folder: top, dir, moveId });
    const { branch, head, indexTree, filesTree } = there.packed.work;
    const left = { branch, head, indexTree, filesTree };
    const place = () => placeGit({ dir, pack, repo: two.here, top: two.here, left });
    return { two, top, pack, dir, moveId, place };
  }

  test('the old folder is taken again: the new work, its ignored files where they were', async () => {
    const { two, top, pack, dir, moveId, place } = await away();
    const before = await footprint(two.here);
    const arrival = await place();
    expect(arrival.how).toBe('back');
    expect((await unpackGit(dir, pack, arrival)).differs).toEqual([]);
    expect(await statusOf(two.here)).toBe(await statusOf(top));
    expect(await git(two.here, 'log', '-1', '--format=%s')).toBe('The staged part\n');
    expect(await git(two.here, 'branch', '--show-current')).toBe('feature/footer\n');
    expect(existsSync(join(two.here, 'drafts'))).toBe(false);
    expect(existsSync(join(two.here, '.env'))).toBe(true);
    expect(existsSync(join(two.here, 'node_modules/left/index.js'))).toBe(true);
    // Undone, the folder is what it was, the branch too.
    expect(await undoGit(pack, arrival)).toEqual({ kept: null });
    const { index: _, ...undone } = await footprint(two.here);
    const { index: __, ...was } = before;
    expect(undone).toEqual(was);
    expect(await undoGit(pack, arrival)).toEqual({ kept: null });
    await dropMoveRefs(two.here, moveId);
  });

  test('stops when the folder has changed since, and changes nothing', async () => {
    const { two, place } = await away();
    write(two.here, { 'src/cart.ts': 'worked on here meanwhile\n' });
    const before = await footprint(two.here);
    expect(await codeOf(place())).toBe('diverged');
    expect(await footprint(two.here)).toEqual(before);
  });
});

describe('a folder in no repository', () => {
  const folder = () => {
    const base = join(testRoot, `f${++serial}`);
    const here = join(base, 'here', 'notes');
    write(here, { 'a.md': 'one\n', 'deep/b.md': 'two\n', '.env': 'KEY=not-a-real-key\n' });
    return { here, there: join(base, 'there', 'notes') };
  };

  test('goes as an archive, .env not; back into the old one when that is as it was', async () => {
    const { here, there } = folder();
    expect(await gitFacts(here)).toBeNull();
    const facts = await folderFacts(here);
    expect([facts.files, facts.bytes, facts.env.map((f) => f.path)]).toEqual([2, 8, ['.env']]);
    const { moveId, dir } = move();
    const pack = await packFolder({ folder: here, dir });
    const arrival = await placeFolder({ folder: there, moveId });
    await unpackFolder(dir, pack, arrival);
    expect(readFileSync(join(there, 'deep/b.md'), 'utf8')).toBe('two\n');
    expect(existsSync(join(there, '.env'))).toBe(false);
    expect(await codeOf(placeFolder({ folder: there, moveId }))).toBe('exists');

    write(there, { 'c.md': 'there\n' });
    const back = move();
    const packed = await packFolder({ folder: there, dir: back.dir });
    const home = await placeFolder({ folder: here, moveId: back.moveId, left: pack });
    await unpackFolder(back.dir, packed, home);
    expect(readFileSync(join(here, 'c.md'), 'utf8')).toBe('there\n');
    expect(readFileSync(join(here, '.env'), 'utf8')).toBe('KEY=not-a-real-key\n');
    expect(await undoFolder(packed, home)).toEqual({ kept: null });
    expect(await undoFolder(packed, home)).toEqual({ kept: null });
    expect(existsSync(join(here, 'c.md'))).toBe(false);
    await tidyFolder(home);
    write(here, { 'a.md': 'changed\n' });
    const again = placeFolder({ folder: here, moveId: back.moveId, left: pack });
    expect(await codeOf(again)).toBe('diverged');
    // Changed since it arrived: kept beside its place.
    write(there, { 'a.md': 'worked on\n' });
    const { kept } = await undoFolder(pack, arrival);
    expect(readFileSync(join(kept ?? '', 'a.md'), 'utf8')).toBe('worked on\n');
    expect(() => lstatSync(there)).toThrow();
  });

  test('where a folder can be made: under one that takes it, never at the top of the disk', () => {
    // Linux, run by root and by a user: what is there, and whether it may be written to.
    const on = (disk: Record<string, 'open' | 'shut'>) => (path: string) =>
      canBeMade(path, (at) => disk[at] ?? 'none');
    const root = on({ '/': 'open', '/home': 'open', '/home/me': 'open' });
    expect(root('/Users/me/code/shop')).toBe(false);
    expect(root('/home/me/code/shop')).toBe(true);
    const user = on({ '/': 'shut', '/home': 'shut', '/home/me': 'open', '/home/me/a.txt': 'shut' });
    expect(user('/Users/me/code/shop')).toBe(false);
    expect(user('/home/you/shop')).toBe(false);
    expect(user('/home/me/a.txt/shop')).toBe(false);
    expect(user('/home/me')).toBe(true);
    // This disk itself.
    write(testRoot, { 'there/a.txt': 'a file\n' });
    expect(canBeMade(join(testRoot, 'there', 'new', 'one'))).toBe(true);
    expect(canBeMade(join(testRoot, 'there', 'a.txt', 'one'))).toBe(false);
    expect(canBeMade('/no-such-folder-at-the-top/shop')).toBe(false);
  });

  test('never a home folder or one above it, never more than the limit', async () => {
    expect(isHomeFolder(testHome, testHome)).toBe(true);
    expect(isHomeFolder(testRoot, testHome)).toBe(true);
    expect(isHomeFolder('/', testHome)).toBe(true);
    expect(isHomeFolder(join(testHome, 'notes'), testHome)).toBe(false);
    const all = { folder: testHome, dir: move().dir, home: testHome };
    expect(await codeOf(packFolder(all))).toBe('home-folder');
    const { here } = folder();
    expect(await codeOf(packFolder({ folder: here, dir: move().dir, max: 5 }))).toBe('too-big');
  });
});
