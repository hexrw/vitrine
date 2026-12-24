import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { listProjects } from '../src/core/browse.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { projectHolding } from '../src/core/hosted-rows.ts';
import { archive } from '../src/core/lifecycle.ts';
import { HOST } from '../src/core/paths.ts';
import { projectForFolder, throwawayFolder } from '../src/core/projects.ts';
import { removeSessions } from '../src/core/removal.ts';
import * as t from '../src/core/schema.ts';
import { syncSession } from '../src/core/work.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-projects-'));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

let db: Db;

beforeAll(() => {
  db = open();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe('throwaway folders', () => {
  const store = '/Users/me/vitrine/data';
  const MAC_TEMP = '/var/folders/x1/abc123/T';

  test('/tmp, its macOS spelling and the system temporary directory are throwaway', () => {
    const throwaway = (cwd: string, temp = MAC_TEMP) => throwawayFolder(cwd, store, temp);
    expect(throwaway('/tmp')).toBe(true);
    expect(throwaway('/tmp/vitrine-e2e-1/work/shop')).toBe(true);
    expect(throwaway('/private/tmp/claude-501/scratchpad/')).toBe(true);
    expect(throwaway(`${MAC_TEMP}/vitrine-demo-x/work`)).toBe(true);
    expect(throwaway(`/private${MAC_TEMP}/vitrine-demo-x/work`)).toBe(true);
    // Another user's macOS temporary directory, whatever this process was given.
    expect(throwaway('/private/var/folders/zz/other/T/x', '/tmp')).toBe(true);
    // Linux: the system's is /tmp itself, or whatever TMPDIR says.
    expect(throwaway('/scratch/tmp/x', '/scratch/tmp')).toBe(true);
  });

  test('a folder that only looks like one is not', () => {
    const throwaway = (cwd: string) => throwawayFolder(cwd, store, MAC_TEMP);
    expect(throwaway('/Users/me/Work/shop')).toBe(false);
    expect(throwaway('/Users/me/tmp/shop')).toBe(false);
    expect(throwaway('/tmpfiles/shop')).toBe(false);
    expect(throwaway('/var/folders/x1/abc123/C/x')).toBe(false);
    expect(throwaway('/var/log')).toBe(false);
    expect(throwaway('relative/tmp')).toBe(false);
  });

  test("a store in a temporary directory (a test's) keeps the folder it was made in", () => {
    const testStore = '/tmp/vitrine-e2e-1/vitrine';
    expect(throwawayFolder('/tmp/vitrine-e2e-1/work/shop', testStore, '/tmp')).toBe(false);
    expect(throwawayFolder('/private/tmp/vitrine-e2e-1/work', testStore, '/tmp')).toBe(false);
    expect(throwawayFolder('/tmp/vitrine-e2e-2/work/shop', testStore, '/tmp')).toBe(true);
    expect(throwawayFolder('/tmp', testStore, '/tmp')).toBe(true);
  });
});

describe('projects for sessions', () => {
  const session = (id: string, cwd: string) => {
    db.insert(t.sessions)
      .values({ id, cwd, status: 'ended', host: HOST, project: cwd.split('/').pop() ?? null })
      .run();
    syncSession(db, id);
    return db.select().from(t.sessions).where(eq(t.sessions.id, id)).get();
  };
  const projects = () => db.select().from(t.projects).all();

  test('a session in a throwaway folder gets no project, and none is made', () => {
    const before = projects().length;
    const tmp = session('in-tmp', '/tmp/vitrine-projects-throwaway/try');
    const priv = session('in-private-tmp', '/private/tmp/vitrine-projects-throwaway/again');
    expect([tmp?.projectId, priv?.projectId]).toEqual([null, null]);
    // Its project text stays its folder's name.
    expect(tmp?.project).toBe('try');
    expect(projects()).toHaveLength(before);
    expect(projectHolding(db, '/tmp/vitrine-projects-throwaway/try')).toBeNull();
  });

  test('a session in a real folder still gets one', () => {
    const shop = join(HOME, 'work', 'shop');
    mkdirSync(shop, { recursive: true });
    const row = session('in-shop', shop);
    expect(row?.projectId).toBeTruthy();
    expect(projects().map((p) => p.name)).toContain('shop');
    expect(projectHolding(db, shop)?.name).toBe('shop');
  });
});

describe('a project whose sessions were all removed for good', () => {
  const listed = (id: string) => listProjects(db).some((p) => p.id === id);

  /** A project with one session, which is then archived and removed for good. */
  function emptied(name: string): { id: string; cwd: string } {
    const cwd = join(HOME, 'work', name);
    mkdirSync(cwd, { recursive: true });
    const run = (sid: string) => {
      db.insert(t.sessions)
        .values({ id: sid, cwd, status: 'ended', host: HOST, project: name })
        .run();
      syncSession(db, sid);
    };
    run(`in-${name}`);
    const id = projectHolding(db, cwd)?.id ?? '';
    expect(listed(id)).toBe(true);
    archive(db, [`in-${name}`], 'owner');
    expect(listed(id)).toBe(true);
    expect(removeSessions(db, [`in-${name}`]).sessions).toEqual([`in-${name}`]);
    return { id, cwd };
  }

  test('is left out of the lists, not deleted, and comes back with a session in its folder', () => {
    const { id, cwd } = emptied('try-out');
    expect(listed(id)).toBe(false);
    expect(db.select().from(t.projects).where(eq(t.projects.id, id)).get()?.name).toBe('try-out');

    db.insert(t.sessions).values({ id: 'again', cwd, status: 'ended', host: HOST }).run();
    syncSession(db, 'again');
    expect(projectHolding(db, cwd)?.id).toBe(id);
    expect(listed(id)).toBe(true);
  });

  test('a session Vitrine runs in a folder of it lists it before the board has seen it', () => {
    const { id, cwd } = emptied('starting');
    expect(listed(id)).toBe(false);
    createHosted(db, { cwd: join(cwd, 'web'), state: 'running', origin: 'new' });
    expect(listed(id)).toBe(true);
  });

  test('stays listed with something set on it or kept for it', () => {
    const icon = emptied('with-icon').id;
    const choice = JSON.stringify({ owner: { name: 'lucide:bug', color: 'blue' } });
    db.update(t.projects).set({ icon: choice }).where(eq(t.projects.id, icon)).run();
    expect(listed(icon)).toBe(true);

    const key = emptied('with-key').id;
    const setKey = (by: string) =>
      db
        .update(t.projects)
        .set({ issueKeyPrefix: 'WEB', issueKeyBy: by })
        .where(eq(t.projects.id, key))
        .run();
    setKey('inferred');
    expect(listed(key)).toBe(false);
    setKey('owner');
    expect(listed(key)).toBe(true);

    const kept = emptied('with-folder').id;
    db.insert(t.projectFolders)
      .values({ projectId: kept, folder: 'with-folder', createdAt: 1 })
      .run();
    expect(listed(kept)).toBe(true);

    const group = emptied('with-group').id;
    db.insert(t.sessionGroups)
      .values({ id: 'g-1', projectKey: `p:${group}`, name: 'Release', createdAt: 1, updatedAt: 1 })
      .run();
    expect(listed(group)).toBe(true);
  });

  test('one no session was ever removed from is listed, empty or not', () => {
    const cwd = join(HOME, 'work', 'fresh-clone');
    mkdirSync(cwd, { recursive: true });
    expect(listed(projectForFolder(db, cwd).id)).toBe(true);
  });
});
