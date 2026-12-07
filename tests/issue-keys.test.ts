// Ticket keys that name a project's own GitHub issues (SHP-12 for issue #12):
// inferred once from what the sessions show, overridable, and synced as issues.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, newId, open } from '../src/core/db.ts';
import {
  inferIssueKeys,
  issueKeyLines,
  MIN_MATCHES,
  setIssueKeyPrefix,
} from '../src/core/issue-keys.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { ProviderSync } from '../src/core/sync.ts';
import { linkSessionWorkItem, upsertWorkItem, workItemAddress } from '../src/core/work.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-issue-keys-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
process.env.VITRINE_TOKEN_HELPERS = 'off';

let db: Db;
let shop = '';
let desk = '';

function project(name: string, repoPath: string): string {
  const id = newId();
  const now = Date.now();
  db.insert(t.projects)
    .values({
      id,
      name,
      forge: 'github',
      forgeHost: 'github.com',
      repoPath,
      remoteUrl: `https://github.com/${repoPath}`,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return id;
}

/** A session of the project that names each of `refs`, as its transcript would. */
function session(id: string, projectId: string, ...refs: string[]): void {
  store.ensureSession(db, id);
  db.update(t.sessions).set({ projectId }).where(eq(t.sessions.id, id)).run();
  for (const ref of refs) {
    const address = workItemAddress(db, ref, null);
    if (address) linkSessionWorkItem(db, id, upsertWorkItem(db, address).id, 'transcript');
  }
}

const item = (ref: string) => db.select().from(t.workItems).where(eq(t.workItems.ref, ref)).get();
const projectRow = (id: string) => db.select().from(t.projects).where(eq(t.projects.id, id)).get();

beforeAll(() => {
  db = open();
  shop = project('shop', 'acme/shop');
  desk = project('desk', 'acme/desk');
  // Two sessions name both a key and the issue of the same number.
  session('s1', shop, 'SHP-12', 'https://github.com/acme/shop/issues/12');
  session('s2', shop, 'SHP-13', 'https://github.com/acme/shop/issues/13');
  session('s3', shop, 'SHP-14');
  // Once only: not enough to tell.
  session('s4', shop, 'ONE-3', 'https://github.com/acme/shop/issues/3');
  // Jira tickets whose numbers happen to match the repository's issues.
  session(
    's5',
    desk,
    'https://acme.atlassian.net/browse/DSK-7',
    'https://github.com/acme/desk/issues/7',
  );
  session(
    's6',
    desk,
    'https://acme.atlassian.net/browse/DSK-8',
    'https://github.com/acme/desk/issues/8',
  );
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe('issue keys', () => {
  test('a key on its own has an unknown tracker', () => {
    expect(item('SHP-14')).toMatchObject({ tracker: 'unknown', url: null, number: null });
    expect(MIN_MATCHES).toBe(2);
  });

  test('are inferred once from sessions naming both SHP-N and issue #N; a Jira prefix never', () => {
    const set = inferIssueKeys(db);
    expect(set.map((p) => [p.name, p.issueKeyPrefix, p.issueKeyBy])).toEqual([
      ['shop', 'SHP', 'inferred'],
    ]);
    expect(projectRow(desk)).toMatchObject({ issueKeyPrefix: null, issueKeyBy: null });
    expect(inferIssueKeys(db)).toEqual([]);
  });

  test("turn the prefix's items into the repository's issues, which the provider sync reads", async () => {
    for (const n of [12, 13, 14]) {
      expect(item(`SHP-${n}`)).toMatchObject({
        key: `SHP-${n}`,
        tracker: 'github',
        host: 'github.com',
        scope: 'acme/shop',
        number: n,
        url: `https://github.com/acme/shop/issues/${n}`,
        projectId: shop,
      });
    }
    expect(item('ONE-3')?.tracker).toBe('unknown');
    expect(item('DSK-7')?.tracker).toBe('jira');
    const github = (await new ProviderSync(db, { log: () => {} }).status()).hosts.find(
      (h) => h.provider === 'github' && h.host === 'github.com',
    );
    // The three keys and the issues #12, #13, #3, #7 and #8.
    expect(github?.workItems).toBe(8);
  });

  test('a key mentioned later is addressed as the issue at once', () => {
    expect(workItemAddress(db, 'SHP-99', null)).toEqual({
      tracker: 'github',
      host: 'github.com',
      scope: 'acme/shop',
      key: 'SHP-99',
      number: 99,
      url: 'https://github.com/acme/shop/issues/99',
      ref: 'SHP-99',
    });
    expect(workItemAddress(db, 'ONE-4', null)?.tracker).toBe('unknown');
  });

  test("the owner's choice wins: off, then on again, then back to inferring", () => {
    setIssueKeyPrefix(db, shop, null, 'owner');
    expect(item('SHP-12')).toMatchObject({ tracker: 'unknown', url: null, number: null });
    expect(inferIssueKeys(db)).toEqual([]);
    expect(issueKeyLines(db)).toEqual([
      "desk: no ticket keys known for github.com/acme/desk's issues",
      "shop: no ticket keys for github.com/acme/shop's issues (owner)",
    ]);
    setIssueKeyPrefix(db, shop, 'SHP', 'owner');
    expect(item('SHP-12')).toMatchObject({ tracker: 'github', number: 12 });
    expect(issueKeyLines(db)).toContain('shop: SHP-<n> is github.com/acme/shop issue #<n> (owner)');
    setIssueKeyPrefix(db, shop, null, null);
    expect(inferIssueKeys(db).map((p) => p.issueKeyBy)).toEqual(['inferred']);
    expect(item('SHP-13')).toMatchObject({ tracker: 'github', number: 13 });
  });
});
