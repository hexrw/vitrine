// A project with two worktrees on the disk and a git that is played, for the worktrees' tests that
// start no process: the main checkout `shop`, `cart` under .claude/worktrees and `pay` elsewhere.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import * as t from '../src/core/schema.ts';
import type { GitAnswer, GitReader } from '../src/core/worktree-git.ts';

export const NOW = 1_800_000_000_000;
/** When git last did something in the two worktrees: long ago, by the real clock too. */
export const TOUCHED = 1_700_000_000_000;
export const [A, B, C] = ['a', 'b', 'c'].map((x) => x.repeat(40)) as [string, string, string];

export const said = (out = '', code = 0): GitAnswer => ({
  code,
  out,
  err: code ? 'fatal: no' : '',
});

export function fakeShop() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-worktrees-')));
  const shop = join(root, 'shop');
  const cart = join(shop, '.claude/worktrees/cart');
  const pay = join(root, 'elsewhere/pay');
  const before = process.env.VITRINE_HOME;
  process.env.VITRINE_HOME = join(root, 'home');

  const linked = (tree: string, branch: string | null, touchedAt: number) => {
    const git = join(shop, '.git/worktrees', tree.split('/').at(-1) as string);
    mkdirSync(tree, { recursive: true });
    mkdirSync(git, { recursive: true });
    writeFileSync(join(tree, '.git'), `gitdir: ${git}\n`);
    writeFileSync(join(git, 'gitdir'), `${join(tree, '.git')}\n`);
    writeFileSync(join(git, 'HEAD'), branch ? `ref: refs/heads/${branch}\n` : `${C}\n`);
    utimesSync(join(git, 'HEAD'), touchedAt / 1000, touchedAt / 1000);
  };
  mkdirSync(join(shop, '.git/worktrees'), { recursive: true });
  writeFileSync(join(shop, '.git/HEAD'), 'ref: refs/heads/main\n');
  linked(cart, 'worktree-cart', TOUCHED);
  linked(pay, null, TOUCHED);

  const LIST = [
    `worktree ${shop}\nHEAD ${A}\nbranch refs/heads/main`,
    `worktree ${cart}\nHEAD ${B}\nbranch refs/heads/worktree-cart`,
    `worktree ${pay}\nHEAD ${C}\ndetached\nlocked on a USB drive`,
    `worktree ${root}/gone\nHEAD ${C}\ndetached\nprunable gitdir file points to non-existent location`,
  ].join('\n\n');
  const BASE: Record<string, GitAnswer> = {
    'shop: worktree list': said(LIST),
    'shop: for-each-ref': said(
      [
        'refs/heads/main ',
        'refs/remotes/origin/HEAD refs/remotes/origin/main',
        'refs/remotes/origin/main ',
      ].join('\n'),
    ),
    'shop/.claude/worktrees/cart: rev-list --count refs': said('4\n'),
    'shop/.claude/worktrees/cart: rev-list --count': said('0\n'),
    'elsewhere/pay: rev-list --count': said('0\n'),
    'shop: rev-list --count': said('0\n'),
  };

  /** A git that answers by folder and command, the most exact answer there is, and notes both. */
  const played = (answers: Record<string, GitAnswer>) => {
    const asked: string[] = [];
    const git: GitReader = async (cwd, args) => {
      const line = `${cwd.replace(`${root}/`, '')}: ${args.join(' ')}`;
      asked.push(line);
      const key = Object.keys(answers)
        .filter((k) => line.startsWith(k))
        .sort((a, b) => b.length - a.length)[0];
      return key ? (answers[key] as GitAnswer) : said();
    };
    return { git, asked };
  };

  /** A store with the project. */
  const store = (): Db => {
    const db = open(':memory:');
    db.insert(t.projects)
      .values({
        id: 'p1',
        name: 'shop',
        forge: 'github',
        forgeHost: 'github.com',
        repoPath: 'acme/shop',
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
    db.insert(t.projectRoots)
      .values({ host: HOST, path: shop, projectId: 'p1', worktree: false, createdAt: 1 })
      .run();
    return db;
  };

  const session = (db: Db, id: string, cwd: string, status: string) =>
    db
      .insert(t.sessions)
      .values({ id, cwd, status, name: `Session ${id}`, host: HOST, updatedAt: NOW - 5000 })
      .run();

  const clean = () => {
    if (before === undefined) delete process.env.VITRINE_HOME;
    else process.env.VITRINE_HOME = before;
    rmSync(root, { recursive: true, force: true });
  };
  return { root, shop, cart, pay, LIST, BASE, played, store, session, clean };
}
