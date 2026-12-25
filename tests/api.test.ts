import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { briefCard } from '../src/core/board-brief.ts';
import { type Db, open } from '../src/core/db.ts';
import { parsePullRequestUrl } from '../src/core/forge.ts';
import * as store from '../src/core/store.ts';
import {
  linkSessionPullRequest,
  linkSessionWorkItem,
  upsertPullRequest,
} from '../src/core/work.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  BoardResponse,
  ProjectResponse,
  ProjectsResponse,
  PullRequestResponse,
  PullRequestsResponse,
  RecordResponse,
  SessionResponse,
  SessionWorkResponse,
  SettingsResponse,
  TrashResponse,
  ViewedResponse,
  WorkItemResponse,
  WorkItemsResponse,
} from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-api-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const SID = 'aaaaaaaa-1111-2222-3333-444444444444';
let db: Db;
let hub: ChangeHub;
let app: ReturnType<typeof createApp>;
const changes: number[] = [];
let ids: number[] = [];

function fixture(name: string, content: string): string {
  const path = join(HOME, 'in', name);
  mkdirSync(join(HOME, 'in'), { recursive: true });
  writeFileSync(path, content);
  return path;
}

beforeAll(async () => {
  const repo = join(HOME, 'repos', 'shop');
  mkdirSync(join(repo, '.git'), { recursive: true });
  writeFileSync(
    join(repo, '.git', 'config'),
    '[remote "origin"]\n\turl = git@github.com:acme/shop.git\n',
  );
  db = open();
  hub = new ChangeHub(1);
  hub.subscribe((at) => changes.push(at));
  app = createApp({ db, hub, webRoot: join(HOME, 'web'), findSession: async () => null });
  store.ensureSession(db, SID, { cwd: repo, name: 'SHOP-5 coupons' });
  store.setSession(db, SID, { prUrl: 'https://github.com/acme/shop/pull/7' });
  ids = [
    await store.addItem(db, SID, { kind: 'note', title: 'one', body: '1' }),
    await store.addItem(db, SID, {
      kind: 'image',
      title: 'two',
      src: fixture('two.svg', '<svg/>'),
    }),
    await store.addItem(db, SID, {
      kind: 'text',
      title: 'three',
      src: fixture('three.log', 'log'),
    }),
  ];
});

afterAll(() => {
  hub.close();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const get = async <T>(path: string): Promise<{ status: number; body: T }> => {
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as T };
};

async function send<T = Record<string, unknown>>(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: T }> {
  // From this machine, as the settings' writes require (a loopback peer).
  const res = await app.request(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { requestIP: () => ({ address: '127.0.0.1' }) },
  );
  return { status: res.status, body: (await res.json()) as T };
}

/** Runs a write and checks it sent a `change` event. */
async function changing<T>(write: () => Promise<T>): Promise<T> {
  const before = changes.length;
  const result = await write();
  await Bun.sleep(15);
  expect(changes.length).toBeGreaterThan(before);
  return result;
}

const card = async () =>
  (await get<BoardResponse>('/api/sessions')).body.sessions.find((s) => s.id === SID)!;

describe('the board and the session page', () => {
  test('?brief=1: every card with its name, state and what the bar counts, the rest left out', async () => {
    const full = (await get<BoardResponse>('/api/sessions')).body;
    const brief = (await get<BoardResponse>('/api/sessions?brief=1')).body;
    expect(brief.sessions.map((s) => s.id)).toEqual(full.sessions.map((s) => s.id));
    expect(brief.projects).toEqual(full.projects);
    expect(brief.inbox).toEqual(full.inbox);
    const whole = full.sessions.find((s) => s.id === SID)!;
    const c = brief.sessions.find((s) => s.id === SID)!;
    for (const key of ['name', 'status', 'archived', 'unread', 'openQuestions'] as const) {
      expect(c[key]).toEqual(whole[key]);
    }
    expect(c).toMatchObject({ counts: {}, covers: [] });
    for (const key of ['activity', 'workItems', 'pullRequests', 'coverKey', 'cache']) {
      expect(whole).toHaveProperty(key);
      expect(c).not.toHaveProperty(key);
    }
    // To do's count is the same on both: checks stay on a card that waits for one, and only there.
    const checks = whole.checks ?? {
      state: 'read' as const,
      waiting: false,
      ran: 0,
      seen: 0,
      read: 1,
      notChecked: 0,
      at: 1,
    };
    const waits = { ...checks, waiting: true };
    expect(briefCard({ ...whole, checks: waits }).checks).toEqual(waits);
    expect(briefCard({ ...whole, checks: { ...checks, waiting: false } }).checks).toBeUndefined();
    expect(JSON.stringify(brief.sessions).length).toBeLessThan(
      JSON.stringify(full.sessions).length,
    );
    // Any other value is the whole board.
    const other = (await get<BoardResponse>('/api/sessions?brief=0')).body;
    expect(other.sessions.find((s) => s.id === SID)).toHaveProperty('workItems');
  });

  test('cards carry the project, links and owner state; the board names the projects', async () => {
    const { body } = await get<BoardResponse>('/api/sessions');
    expect(body.projects).toEqual([
      expect.objectContaining({ name: 'shop', forge: 'github', repoPath: 'acme/shop' }),
    ]);
    const c = body.sessions.find((s) => s.id === SID)!;
    expect(c).toMatchObject({
      project: 'shop',
      projectId: body.projects?.[0]?.id,
      pinned: false,
      coverItemId: null,
      coverKey: null,
      newItems: 3,
      unread: true,
      openQuestions: 0,
      taskType: null,
    });
    expect(c.workItems?.map((w) => [w.key, w.link.main])).toEqual([['SHOP-5', true]]);
    expect(c.pullRequests?.map((p) => [p.number, p.link.main])).toEqual([[7, true]]);
  });

  test('the session page and /work carry the work', async () => {
    const page = (await get<SessionResponse>(`/api/sessions/${SID}`)).body;
    expect(page.work?.project?.name).toBe('shop');
    expect(page.work?.records).toEqual([]);
    const work = await get<SessionWorkResponse>(`/api/sessions/${SID}/work`);
    expect(work.status).toBe(200);
    expect(work.body).toMatchObject({ sessionId: SID, project: { name: 'shop' } });
    expect((await get(`/api/sessions/nobody/work`)).status).toBe(404);
  });

  test('asked again with the version it has, an unchanged answer is "nothing new": 304, no body', async () => {
    const ask = (path: string, etag?: string) =>
      app.request(path, etag ? { headers: { 'If-None-Match': etag } } : {});
    for (const path of [`/api/sessions/${SID}`, '/api/sessions', `/api/sessions/${SID}/activity`]) {
      const first = await ask(path);
      expect(first.status).toBe(200);
      const etag = first.headers.get('ETag') ?? '';
      expect(etag).toMatch(/^"[\w-]+"$/);
      // Later (its `now` differs), nothing else changed.
      await Bun.sleep(2);
      const again = await ask(path, etag);
      expect(again.status).toBe(304);
      expect(await again.text()).toBe('');
      expect(again.headers.get('ETag')).toBe(etag);
      // The mark a compressed answer's version carries (src/server/compress.ts) changes nothing.
      expect((await ask(path, `W/${etag}`)).status).toBe(304);
    }
    // A change: the whole answer again, with a new version.
    const before = (await ask(`/api/sessions/${SID}`)).headers.get('ETag') ?? '';
    const added = await store.addItem(db, SID, { kind: 'note', title: 'four', body: '4' });
    const after = await ask(`/api/sessions/${SID}`, before);
    store.deleteItem(db, added);
    expect(after.status).toBe(200);
    expect(after.headers.get('ETag')).not.toBe(before);
    expect(((await after.json()) as SessionResponse).items.some((i) => i.id === added)).toBe(true);
    // Answers whose clock a page reads carry no version.
    expect((await ask('/api/calls/now')).headers.get('ETag')).toBeNull();
  });
});

describe('owner writes', () => {
  test('viewed clears what is new', async () => {
    const { body } = await changing(() =>
      send<ViewedResponse>('POST', `/api/sessions/${SID}/viewed`),
    );
    expect(body).toEqual({ ok: true, viewedAt: expect.any(Number) });
    expect(await card()).toMatchObject({ viewedAt: body.viewedAt, newItems: 0, unread: false });
    expect((await send('POST', '/api/sessions/nobody/viewed')).status).toBe(404);
  });

  test('pin, cover and task type through PATCH', async () => {
    const [note, image] = ids as [number, number];
    await changing(() =>
      send('PATCH', `/api/sessions/${SID}`, {
        pinned: true,
        coverItemId: image,
        taskType: 'bugfix',
      }),
    );
    expect(await card()).toMatchObject({
      pinned: true,
      coverItemId: image,
      taskType: 'bugfix',
      taskTypeBy: 'owner',
    });
    expect((await card()).coverKey).toBeTruthy();
    const bad = await send('PATCH', `/api/sessions/${SID}`, { coverItemId: note, pinned: false });
    expect(bad.status).toBe(400);
    expect((await card()).pinned).toBe(true); // nothing of a refused patch applies
    for (const body of [{ pinned: 'yes' }, { taskType: 'Big Feature' }, { coverItemId: '2' }]) {
      expect((await send('PATCH', `/api/sessions/${SID}`, body)).status).toBe(400);
    }
    await send('PATCH', `/api/sessions/${SID}`, { coverItemId: null, taskType: null });
    expect(await card()).toMatchObject({ coverItemId: null, taskType: null, taskTypeBy: 'owner' });
  });

  test('a new ticket through PATCH becomes the main work item, and the PR follows', async () => {
    await send('PATCH', `/api/sessions/${SID}`, { ticket: 'SHOP-6' });
    expect((await card()).workItems?.map((w) => w.key)).toEqual(['SHOP-6']);
    const carried = () => store.listSessions(db)[0]!.pullRequests![0]!.id;
    const pullItems = async () =>
      (await get<PullRequestResponse>(`/api/pull-requests/${carried()}`)).body.workItems.map(
        (w) => w.key,
      );
    expect(await pullItems()).toEqual(['SHOP-6']);
    await send('PATCH', `/api/sessions/${SID}`, { ticket: 'SHOP-5' });
    expect(await pullItems()).toEqual(['SHOP-5']);
  });

  test('order and move', async () => {
    const [a, b, c] = ids as [number, number, number];
    const order = async () =>
      (await get<SessionResponse>(`/api/sessions/${SID}`)).body.items.map((i) => i.id);
    await changing(() => send('PUT', `/api/sessions/${SID}/order`, { itemIds: [c, a, b] }));
    expect(await order()).toEqual([c, a, b]);
    expect((await send('PUT', `/api/sessions/${SID}/order`, { itemIds: [c, a] })).status).toBe(409);
    expect((await send('PUT', `/api/sessions/${SID}/order`, { itemIds: 'c,a,b' })).status).toBe(
      400,
    );
    expect((await send('PUT', '/api/sessions/nobody/order', { itemIds: [] })).status).toBe(404);
    await changing(() => send('POST', `/api/items/${a}/move`, { beforeId: c, section: 'Before' }));
    expect(await order()).toEqual([a, c, b]);
    const items = (await get<SessionResponse>(`/api/sessions/${SID}`)).body.items;
    expect(items[0]?.section).toBe('Before');
    expect((await send('POST', `/api/items/${a}/move`, {})).status).toBe(400);
    expect((await send('POST', `/api/items/${a}/move`, { after: c })).status).toBe(400);
    expect((await send('POST', `/api/items/${a}/move`, { beforeId: 999_999 })).status).toBe(400);
    expect((await send('POST', '/api/items/999999/move', { section: null })).status).toBe(404);
  });

  test('DELETE moves to the trash; restore and purge', async () => {
    const log = ids[2]!;
    const key = store.sessionItems(db, SID).find((i) => i.id === log)!.objectKey!;
    const file = store.objectPath(key)!;
    expect((await changing(() => send('DELETE', `/api/items/${log}`))).body).toEqual({ ok: true });
    expect(existsSync(file)).toBe(true);
    expect((await send('DELETE', `/api/items/${log}`)).body).toEqual({ ok: false });
    const trash = (await get<TrashResponse>('/api/trash')).body;
    expect(trash.retentionDays).toBe(30);
    expect(trash.items.map((i) => [i.id, i.sessionName])).toEqual([[log, 'SHOP-5 coupons']]);
    expect(trash.items[0]?.purgeAt).toBe(trash.items[0]!.trashedAt + 30 * 86_400_000);
    await changing(() => send('POST', `/api/items/${log}/restore`));
    expect(
      (await get<SessionResponse>(`/api/sessions/${SID}`)).body.items.map((i) => i.id),
    ).toContain(log);
    expect((await send('POST', `/api/items/${log}/restore`)).status).toBe(404);
    expect((await send('DELETE', `/api/trash/${log}`)).status).toBe(404); // not in the trash
    await send('DELETE', `/api/items/${log}`);
    await changing(() => send('DELETE', `/api/trash/${log}`));
    expect(existsSync(file)).toBe(false);
    const extra = await store.addItem(db, SID, { kind: 'note', body: 'x' });
    await send('DELETE', `/api/items/${extra}`);
    const emptied = await changing(() =>
      send<{ ok: boolean; purged: number }>('DELETE', '/api/trash'),
    );
    expect(emptied.body).toEqual({ ok: true, purged: 1 });
    expect((await get<TrashResponse>('/api/trash')).body.items).toEqual([]);
  });

  test('settings', async () => {
    const { body } = await get<SettingsResponse>('/api/settings');
    expect(body.settings.theme).toBe('system');
    const set = await changing(() =>
      send<SettingsResponse>('PATCH', '/api/settings', { theme: 'dark', trashRetentionDays: 7 }),
    );
    expect(set.body.settings).toMatchObject({ theme: 'dark', trashRetentionDays: 7 });
    const bad = await send<{ error: string }>('PATCH', '/api/settings', { theme: 'neon' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('theme');
    expect((await get<TrashResponse>('/api/trash')).body.retentionDays).toBe(7);
  });

  test('work records: create, update, close', async () => {
    const made = await changing(() =>
      send<RecordResponse>('POST', `/api/sessions/${SID}/records`, {
        kind: 'question',
        text: 'Keep the old endpoint?',
        defaultAction: 'keep it',
      }),
    );
    expect(made.status).toBe(201);
    expect(made.body.record).toMatchObject({ kind: 'question', state: 'open', createdBy: 'owner' });
    expect((await card()).openQuestions).toBe(1);
    const id = made.body.record.id;
    const patched = await changing(() =>
      send<RecordResponse>('PATCH', `/api/records/${id}`, { text: 'Keep it?' }),
    );
    expect(patched.body.record.text).toBe('Keep it?');
    const closed = await changing(() =>
      send<RecordResponse>('POST', `/api/records/${id}/close`, { state: 'answered', answer: 'no' }),
    );
    expect(closed.body.record).toMatchObject({ state: 'answered', answer: 'no' });
    expect((await get<SessionResponse>(`/api/sessions/${SID}`)).body.work?.records).toHaveLength(1);
    expect((await send('POST', `/api/sessions/${SID}/records`, { kind: 'goal' })).status).toBe(400);
    expect(
      (await send('POST', '/api/sessions/nobody/records', { kind: 'goal', text: 'x' })).status,
    ).toBe(404);
    expect((await send('PATCH', `/api/records/${id}`, { method: 'test' })).status).toBe(400);
    expect((await send('PATCH', '/api/records/nope', { text: 'x' })).status).toBe(404);
    expect((await send('POST', `/api/records/${id}/close`, { state: 'open' })).status).toBe(400);
  });

  test('every new write is refused from another site', async () => {
    const evil = { Origin: 'http://evil.example', Host: 'localhost:4747' };
    const writes: [string, string, unknown][] = [
      ['POST', `/api/sessions/${SID}/viewed`, undefined],
      ['PUT', `/api/sessions/${SID}/order`, { itemIds: [] }],
      ['POST', `/api/items/${ids[0]}/move`, { section: 'x' }],
      ['POST', `/api/items/${ids[0]}/restore`, undefined],
      ['DELETE', '/api/trash', undefined],
      ['DELETE', `/api/trash/${ids[0]}`, undefined],
      ['PATCH', '/api/settings', { theme: 'light' }],
      ['POST', `/api/sessions/${SID}/records`, { kind: 'goal', text: 'x' }],
      ['PATCH', `/api/sessions/${SID}`, { pinned: false }],
    ];
    for (const [method, path, body] of writes) {
      expect((await send(method, path, body, evil)).status).toBe(403);
    }
    expect((await card()).pinned).toBe(true);
  });
});

describe('projects, work items and pull requests', () => {
  test('lists and details, with 404s for unknown ids', async () => {
    const projects = (await get<ProjectsResponse>('/api/projects')).body.projects;
    expect(projects.map((p) => [p.name, p.sessions, p.workItems, p.pullRequests])).toEqual([
      ['shop', 1, 1, 1],
    ]);
    const projectId = projects[0]!.id;
    const project = (await get<ProjectResponse>(`/api/projects/${projectId}`)).body;
    expect(project.sessions.map((s) => s.id)).toEqual([SID]);
    expect(project.workItems.map((w) => w.key)).toEqual(['SHOP-5']);
    expect(project.pullRequests.map((p) => p.number)).toEqual([7]);

    const items = (await get<WorkItemsResponse>(`/api/work-items?project=${projectId}`)).body;
    const shop5 = items.workItems.find((w) => w.key === 'SHOP-5')!;
    expect(shop5).toMatchObject({ sessions: 1, pullRequests: 1, tracker: 'unknown' });
    const item = (await get<WorkItemResponse>(`/api/work-items/${shop5.id}`)).body;
    expect(item.sessions.map((s) => [s.id, s.link.main])).toEqual([[SID, true]]);
    expect(item.pullRequests.map((p) => p.number)).toEqual([7]);

    const pulls = (await get<PullRequestsResponse>('/api/pull-requests')).body.pullRequests;
    expect(pulls.map((p) => [p.number, p.workItems.map((w) => w.key)])).toEqual([[7, ['SHOP-5']]]);
    const pull = (await get<PullRequestResponse>(`/api/pull-requests/${pulls[0]!.id}`)).body;
    expect(pull.sessions.map((s) => s.link)).toEqual([
      { main: true, created: false, source: 'session' },
    ]);
    expect(pull.workItems.map((w) => w.key)).toEqual(['SHOP-5']);

    for (const path of ['/api/projects/nope', '/api/work-items/nope', '/api/pull-requests/nope']) {
      expect((await get(path)).status).toBe(404);
    }
    expect((await get<WorkItemsResponse>('/api/work-items?project=nope')).body.workItems).toEqual(
      [],
    );
  });

  test('a work item page tells sessions that work on it from those that only mention it; evidence comes from the first', async () => {
    const MENTION = 'bbbbbbbb-1111-2222-3333-444444444444';
    const OPENER = 'cccccccc-1111-2222-3333-444444444444';
    const shop5 = (await get<WorkItemsResponse>('/api/work-items')).body.workItems.find(
      (w) => w.key === 'SHOP-5',
    )!;
    store.ensureSession(db, MENTION, { cwd: join(HOME, 'elsewhere'), name: 'Other work' });
    await store.addItem(db, MENTION, { kind: 'note', title: 'not evidence', body: 'x' });
    linkSessionWorkItem(db, MENTION, shop5.id, 'transcript');
    store.ensureSession(db, OPENER, { cwd: join(HOME, 'elsewhere'), name: 'Follow-up' });
    await store.addItem(db, OPENER, { kind: 'note', title: 'opener evidence', body: 'y' });
    const address = parsePullRequestUrl('https://github.com/acme/shop/pull/8');
    if (!address) throw new Error('no address');
    // Its title names the ticket, so the pull request carries it; the session opened it.
    const pr = upsertPullRequest(db, address, 'SHOP-5: tidy the coupons');
    linkSessionPullRequest(db, OPENER, pr.id, 'transcript', { created: true });

    const page = (await get<WorkItemResponse>(`/api/work-items/${shop5.id}`)).body;
    expect(page.sessions.map((s) => s.id).sort()).toEqual([MENTION, SID].sort());
    expect(page.workedBy?.map((s) => [s.id, s.role]).sort()).toEqual(
      [
        [SID, 'main'],
        [OPENER, 'pullRequest'],
      ].sort(),
    );
    expect(page.workedBy?.find((s) => s.id === OPENER)?.link).toEqual({
      main: false,
      created: false,
      source: 'transcript',
    });
    expect(page.mentionedBy?.map((s) => [s.id, s.role, s.link.main])).toEqual([
      [MENTION, 'mention', false],
    ]);
    const evidence = page.evidence ?? [];
    expect(evidence.map((e) => e.sessionId).sort()).toEqual([OPENER, SID].sort());
    const titles = evidence.flatMap((e) => e.items.map((i) => i.title));
    expect(titles).toContain('opener evidence');
    expect(titles).not.toContain('not evidence');
  });
});
