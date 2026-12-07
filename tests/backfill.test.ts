import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as browse from '../src/core/browse.ts';
import { type Db, MIGRATIONS, open } from '../src/core/db.ts';
import {
  parsePullRequestUrl,
  parseRemote,
  parseWorkItemUrl,
  ticketKey,
} from '../src/core/forge.ts';
import { HOST } from '../src/core/paths.ts';
import { locate, remoteFromConfig } from '../src/core/projects.ts';
import * as store from '../src/core/store.ts';
import { backfillWork } from '../src/core/work.ts';
import type { Tracker } from '../src/shared/types.ts';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-backfill-')));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

// ------------------------------------------------------------------ parsing

describe('git remotes', () => {
  test.each([
    [
      'git@github.com:acme/shop.git',
      'github',
      'github.com',
      'acme/shop',
      'git@github.com:acme/shop.git',
    ],
    [
      'https://github.com/acme/shop',
      'github',
      'github.com',
      'acme/shop',
      'https://github.com/acme/shop',
    ],
    [
      'https://x-access-token:ghp_secret@github.com/acme/shop.git',
      'github',
      'github.com',
      'acme/shop',
      'https://github.com/acme/shop.git',
    ],
    [
      'ssh://git@gitlab.com/acme/platform/infra.git',
      'gitlab',
      'gitlab.com',
      'acme/platform/infra',
      'ssh://git@gitlab.com/acme/platform/infra.git',
    ],
    [
      'https://oauth2:glpat-secret@gitlab.example.com:8443/a/b/c.git',
      'gitlab',
      'gitlab.example.com:8443',
      'a/b/c',
      'https://gitlab.example.com:8443/a/b/c.git',
    ],
    [
      'ssh://git@git.example.org:2222/fin/billing.git',
      'other',
      'git.example.org',
      'fin/billing',
      'ssh://git@git.example.org:2222/fin/billing.git',
    ],
    [
      'git@github.example.com:corp/app.git',
      'github',
      'github.example.com',
      'corp/app',
      'git@github.example.com:corp/app.git',
    ],
  ])('%s', (raw, forge, host, repoPath, url) => {
    expect(parseRemote(raw)).toEqual({ forge, host, repoPath, url } as ReturnType<
      typeof parseRemote
    >);
  });

  test.each(['/srv/git/repo.git', 'file:///srv/repo', '', 'git@host:single', '../sibling'])(
    '%p is no forge remote',
    (raw) => {
      expect(parseRemote(raw)).toBeNull();
    },
  );

  test('the origin remote wins, else the first', () => {
    const config = `[core]\n\tbare = false\n[remote "upstream"]\n\turl = git@github.com:up/x.git\n[remote "origin"]\n\turl = git@github.com:me/x.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n`;
    expect(remoteFromConfig(config)).toBe('git@github.com:me/x.git');
    expect(remoteFromConfig('[remote "fork"]\n  url = https://gitlab.com/a/b\n')).toBe(
      'https://gitlab.com/a/b',
    );
    expect(remoteFromConfig('[core]\n')).toBeNull();
  });
});

describe('pull and merge request URLs', () => {
  test.each([
    [
      'https://github.com/acme/shop/pull/12',
      'github',
      'github.com',
      'acme/shop',
      12,
      'https://github.com/acme/shop/pull/12',
    ],
    [
      'https://github.com/acme/shop/pull/12/files?w=1#diff-1',
      'github',
      'github.com',
      'acme/shop',
      12,
      'https://github.com/acme/shop/pull/12',
    ],
    [
      'https://GitHub.example.com/corp/app/pull/3',
      'github',
      'github.example.com',
      'corp/app',
      3,
      'https://github.example.com/corp/app/pull/3',
    ],
    [
      'https://gitlab.com/acme/platform/infra/-/merge_requests/8/diffs',
      'gitlab',
      'gitlab.com',
      'acme/platform/infra',
      8,
      'https://gitlab.com/acme/platform/infra/-/merge_requests/8',
    ],
    [
      'https://git.example.org/fin/billing/-/merge_requests/5',
      'gitlab',
      'git.example.org',
      'fin/billing',
      5,
      'https://git.example.org/fin/billing/-/merge_requests/5',
    ],
    [
      'http://gitlab.internal/a/b/merge_requests/4',
      'gitlab',
      'gitlab.internal',
      'a/b',
      4,
      'http://gitlab.internal/a/b/-/merge_requests/4',
    ],
  ])('%s', (url, forge, host, repoPath, number, canonical) => {
    expect(parsePullRequestUrl(url)).toEqual({
      forge: forge as 'github' | 'gitlab',
      host,
      repoPath,
      number,
      url: canonical,
    });
  });

  test.each([
    'https://example.com/a/b/merge_requests/4',
    'https://github.com/acme/shop/pulls',
    'https://github.com/acme/shop/issues/3',
    'https://github.com/acme/pull/3',
    'not a url',
  ])('%s is none', (url) => {
    expect(parsePullRequestUrl(url)).toBeNull();
  });
});

describe('work item URLs and keys', () => {
  test.each([
    [
      'https://acme.atlassian.net/browse/SHOP-12',
      'jira',
      'acme.atlassian.net',
      null,
      'SHOP-12',
      null,
      'https://acme.atlassian.net/browse/SHOP-12',
      'SHOP-12',
    ],
    [
      'https://jira.example.com/jira/browse/ops-7?focusedId=1',
      'jira',
      'jira.example.com',
      null,
      'OPS-7',
      null,
      'https://jira.example.com/jira/browse/OPS-7',
      'OPS-7',
    ],
    [
      'https://acme.atlassian.net/jira/software/projects/SHOP/boards/1?selectedIssue=SHOP-9',
      'jira',
      'acme.atlassian.net',
      null,
      'SHOP-9',
      null,
      'https://acme.atlassian.net/browse/SHOP-9',
      'SHOP-9',
    ],
    [
      'https://linear.app/acme/issue/ENG-42/fix-login',
      'linear',
      'linear.app',
      'acme',
      'ENG-42',
      null,
      'https://linear.app/acme/issue/ENG-42',
      'ENG-42',
    ],
    [
      'https://github.com/acme/shop/issues/77#issuecomment-1',
      'github',
      'github.com',
      'acme/shop',
      '#77',
      77,
      'https://github.com/acme/shop/issues/77',
      'github.com/acme/shop#77',
    ],
    [
      'https://gitlab.com/acme/platform/infra/-/issues/4',
      'gitlab',
      'gitlab.com',
      'acme/platform/infra',
      '#4',
      4,
      'https://gitlab.com/acme/platform/infra/-/issues/4',
      'gitlab.com/acme/platform/infra#4',
    ],
    [
      'https://git.example.org/fin/billing/-/work_items/6',
      'gitlab',
      'git.example.org',
      'fin/billing',
      '#6',
      6,
      'https://git.example.org/fin/billing/-/issues/6',
      'git.example.org/fin/billing#6',
    ],
  ])('%s', (url, tracker, host, scope, key, number, canonical, ref) => {
    expect(parseWorkItemUrl(url)).toEqual({
      tracker: tracker as Tracker,
      host,
      scope,
      key,
      number,
      url: canonical,
      ref,
    });
  });

  test('pages that are no work item, and keys', () => {
    expect(parseWorkItemUrl('https://example.com/about')).toBeNull();
    expect(parseWorkItemUrl('https://github.com/acme/shop/pull/3')).toBeNull();
    expect(ticketKey(' prj-1176 ')).toBe('PRJ-1176');
    expect(ticketKey('fix the login')).toBeNull();
    expect(ticketKey('#12')).toBeNull();
  });
});

// ------------------------------------------------------------ the folders

describe('locate', () => {
  test('never takes a repository in the home folder for the folders under it', () => {
    const home = join(HOME, 'home');
    mkdirSync(join(home, '.git'), { recursive: true });
    mkdirSync(join(home, 'Work', 'scratch'), { recursive: true });
    expect(locate(join(home, 'Work', 'scratch'), home)).toMatchObject({
      mainRoot: null,
      folder: join(home, 'Work', 'scratch'),
    });
    expect(locate(home, home).mainRoot).toBe(home);
  });
});

// -------------------------------------------------------------- the backfill

const REPOS = join(HOME, 'repos');

function gitRepo(name: string, remote: string | null): string {
  const root = join(REPOS, name);
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(
    join(root, '.git', 'config'),
    `[core]\n\tbare = false\n${remote ? `[remote "origin"]\n\turl = ${remote}\n` : ''}`,
  );
  return root;
}

/** A linked worktree, as `git worktree add` leaves it. */
function worktree(main: string, path: string, name: string): void {
  const admin = join(main, '.git', 'worktrees', name);
  mkdirSync(admin, { recursive: true });
  writeFileSync(join(admin, 'commondir'), '../..\n');
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, '.git'), `gitdir: ${admin}\n`);
}

let db: Db;
const shop = () => join(REPOS, 'shop');

beforeAll(() => {
  gitRepo('shop', 'git@github.com:acme/shop.git');
  gitRepo('infra', 'https://oauth2:glpat-secret@gitlab.com/acme/platform/infra.git');
  gitRepo('billing', 'ssh://git@git.example.org:2222/fin/billing.git');
  worktree(shop(), join(HOME, 'wt', 'shop-12'), 'shop-12');
  mkdirSync(join(HOME, 'plain', 'notes'), { recursive: true });

  // A store as the last shipped version left it.
  const path = join(HOME, 'vitrine.db');
  const old = new Database(path, { create: true });
  for (const step of MIGRATIONS.slice(0, 3)) if (typeof step === 'string') old.exec(step);
  old.exec('PRAGMA user_version = 3');
  const session = old.query(
    'INSERT INTO sessions (id, cwd, project, ticket, pr_url, status, host) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  session.run(
    'gh',
    shop(),
    'shop',
    'SHOP-12',
    'https://github.com/acme/shop/pull/12',
    'ended',
    HOST,
  );
  session.run('wt', join(HOME, 'wt', 'shop-12'), 'shop-12', null, null, 'ended', HOST);
  session.run(
    'gone',
    join(shop(), '.claude', 'worktrees', 'shop-13'),
    'shop',
    'SHOP-13',
    null,
    'ended',
    HOST,
  );
  session.run(
    'gl',
    join(REPOS, 'infra'),
    'infra',
    '#4',
    'https://gitlab.com/acme/platform/infra/-/merge_requests/8/diffs',
    'ended',
    HOST,
  );
  session.run(
    'sh',
    join(REPOS, 'billing'),
    'billing',
    'FIN-3',
    'https://git.example.org/fin/billing/-/merge_requests/5',
    'ended',
    HOST,
  );
  session.run(
    'plain',
    join(HOME, 'plain', 'notes'),
    'notes',
    'tidy up',
    'not a url',
    'ended',
    HOST,
  );
  session.run('remote', '/elsewhere/shop', 'shop', null, null, 'ended', 'otherbox');
  session.run('lin', null, null, 'ENG-43', null, 'ended', HOST);
  const item = old.query(
    'INSERT INTO items (session_id, kind, url, created_at) VALUES (?, ?, ?, ?)',
  );
  item.run('gh', 'link', 'https://acme.atlassian.net/browse/SHOP-12', 1);
  item.run('gh', 'link', 'https://example.com/staging', 2);
  item.run('lin', 'link', 'https://linear.app/acme/issue/ENG-42/fix-login', 3);
  const ref = old.query(
    'INSERT INTO activity_refs (session_id, kind, value, label, created) VALUES (?, ?, ?, ?, ?)',
  );
  ref.run('gh', 'pr', 'https://github.com/acme/shop/pull/13', 'SHOP-14: fix the cart', 1);
  ref.run('gh', 'ticket', 'SHOP-14', null, 0);
  ref.run('gh', 'ticket', 'ABC-123', null, 0);
  ref.run('gh', 'link', 'https://github.com/acme/shop/issues/77', null, 0);
  ref.run('sh', 'pr', 'https://github.com/other/lib/pull/2', null, 0);
  old.close();
  db = open(path);
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const projectNamed = (name: string) => browse.listProjects(db).filter((p) => p.name === name);
const work = (sid: string) => browse.sessionWork(db, sid);

describe('backfill from a store of the last shipped version', () => {
  test('one project per repository, with forge, host, path and every folder', () => {
    const names = browse
      .listProjects(db)
      .map((p) => [p.name, p.forge, p.forgeHost, p.repoPath])
      .sort();
    expect(names).toEqual([
      ['billing', 'gitlab', 'git.example.org', 'fin/billing'],
      ['infra', 'gitlab', 'gitlab.com', 'acme/platform/infra'],
      ['notes', null, null, null],
      ['shop', 'github', 'github.com', 'acme/shop'],
    ]);
    const [project] = projectNamed('shop');
    expect(project?.remoteUrl).toBe('git@github.com:acme/shop.git');
    const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path);
    expect(project?.roots.slice().sort(byPath)).toEqual(
      [
        { host: HOST, path: shop(), worktree: false },
        { host: 'otherbox', path: '/elsewhere/shop', worktree: false },
        { host: HOST, path: join(shop(), '.claude', 'worktrees', 'shop-13'), worktree: true },
        { host: HOST, path: join(HOME, 'wt', 'shop-12'), worktree: true },
      ].sort(byPath),
    );
    expect(project?.sessions).toBe(4);
    expect(projectNamed('infra')[0]?.remoteUrl).toBe('https://gitlab.com/acme/platform/infra.git');
  });

  test('sessions carry their project id and its name', () => {
    const id = projectNamed('shop')[0]?.id;
    for (const sid of ['gh', 'wt', 'gone', 'remote']) {
      expect(store.getSession(db, sid)).toMatchObject({ projectId: id, project: 'shop' });
    }
    expect(store.getSession(db, 'lin')).toMatchObject({ projectId: null, project: null });
  });

  test('work items by tracker, with what URLs taught about bare keys', () => {
    const items = browse
      .listWorkItems(db)
      .map((w) => [w.tracker, w.key, w.scope, w.url])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    expect(items).toEqual([
      ['gitlab', '#4', 'acme/platform/infra', 'https://gitlab.com/acme/platform/infra/-/issues/4'],
      ['github', '#77', 'acme/shop', 'https://github.com/acme/shop/issues/77'],
      ['linear', 'ENG-42', 'acme', 'https://linear.app/acme/issue/ENG-42'],
      ['linear', 'ENG-43', 'acme', 'https://linear.app/acme/issue/ENG-43'],
      ['unknown', 'FIN-3', null, null],
      ['jira', 'SHOP-12', null, 'https://acme.atlassian.net/browse/SHOP-12'],
      ['jira', 'SHOP-13', null, 'https://acme.atlassian.net/browse/SHOP-13'],
      ['jira', 'SHOP-14', null, 'https://acme.atlassian.net/browse/SHOP-14'],
    ]);
    const issue = browse.listWorkItems(db).find((w) => w.key === '#77');
    expect(issue?.projectId).toBe(projectNamed('shop')[0]?.id);
  });

  test('pull requests by forge, with titles and projects', () => {
    const pulls = browse
      .listPullRequests(db)
      .map((p) => [p.forge, p.host, p.repoPath, p.number, p.title, p.projectId !== null])
      .sort((a, b) => String(a[2]).localeCompare(String(b[2])) || Number(a[3]) - Number(b[3]));
    expect(pulls).toEqual([
      ['gitlab', 'gitlab.com', 'acme/platform/infra', 8, null, true],
      ['github', 'github.com', 'acme/shop', 12, null, true],
      ['github', 'github.com', 'acme/shop', 13, 'SHOP-14: fix the cart', true],
      ['gitlab', 'git.example.org', 'fin/billing', 5, null, true],
      ['github', 'github.com', 'other/lib', 2, null, false],
    ]);
  });

  test("each session's links: its own, what it opened, what it mentioned", () => {
    const gh = work('gh');
    expect(gh.workItems.map((w) => [w.key, w.link.main, w.link.source])).toEqual([
      ['SHOP-12', true, 'session'],
      ['#77', false, 'transcript'],
      ['SHOP-14', false, 'transcript'],
    ]);
    expect(gh.pullRequests.map((p) => [p.number, p.link.main, p.link.created])).toEqual([
      [12, true, false],
      [13, false, true],
    ]);
    expect(work('gl').workItems.map((w) => [w.key, w.tracker, w.link.main])).toEqual([
      ['#4', 'gitlab', true],
    ]);
    expect(work('plain')).toMatchObject({ workItems: [], pullRequests: [] });
    expect(work('sh').pullRequests.map((p) => [p.number, p.link.main])).toEqual([
      [5, true],
      [2, false],
    ]);
    // The old text fields are untouched.
    expect(store.getSession(db, 'plain')).toMatchObject({ ticket: 'tidy up', prUrl: 'not a url' });
  });

  test('pull requests carry the session ticket, and the keys in their titles', () => {
    const shop12 = browse.listWorkItems(db).find((w) => w.key === 'SHOP-12')!;
    expect(
      browse
        .getWorkItem(db, shop12.id)
        ?.pullRequests.map((p) => p.number)
        .sort(),
    ).toEqual([12, 13]);
    const pr13 = browse.listPullRequests(db).find((p) => p.number === 13)!;
    expect(pr13.workItems.map((w) => w.key).sort()).toEqual(['SHOP-12', 'SHOP-14']);
  });

  test('a key nobody vouched for is left out', () => {
    expect(browse.listWorkItems(db).some((w) => w.key === 'ABC-123')).toBe(false);
  });

  test('running it again adds nothing', () => {
    const count = (table: string) =>
      (db.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    const tables = [
      'projects',
      'project_roots',
      'work_items',
      'pull_requests',
      'session_work_items',
      'session_pull_requests',
      'work_item_pull_requests',
    ];
    const before = tables.map(count);
    const report = backfillWork(db);
    expect(report.skippedMentions).toEqual(['ABC-123']);
    expect(tables.map(count)).toEqual(before);
  });

  test('later writes keep the links in step with the text fields', async () => {
    store.setSession(db, 'gl', { ticket: 'https://gitlab.com/acme/platform/infra/-/issues/9' });
    expect(work('gl').workItems.map((w) => [w.key, w.link.main])).toEqual([
      ['#9', true],
      ['#4', false],
    ]);
    store.setSession(db, 'gl', { ticket: '' });
    expect(work('gl').workItems.every((w) => !w.link.main)).toBe(true);
    store.setSession(db, 'gl', { project: 'renamed' });
    expect(store.getSession(db, 'gl')).toMatchObject({ project: 'renamed' });
    expect(work('gl').project?.name).toBe('renamed');
    await store.addItem(db, 'plain', {
      kind: 'link',
      url: 'https://acme.atlassian.net/browse/SHOP-99',
    });
    expect(work('plain').workItems.map((w) => [w.key, w.tracker])).toEqual([['SHOP-99', 'jira']]);
  });
});
