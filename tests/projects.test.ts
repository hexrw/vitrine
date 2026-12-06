import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../src/core/db.ts';
import { projectHolding } from '../src/core/hosted-rows.ts';
import { HOST } from '../src/core/paths.ts';
import { throwawayFolder } from '../src/core/projects.ts';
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
