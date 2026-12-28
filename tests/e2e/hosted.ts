// Hosted sessions through the API the app uses, for the specs that count what the Sessions list
// shows. The tests of a spec share one server (docs/testing.md, "The e2e server and seed"), so a
// session another of them or a routine left would change those counts.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  SessionResponse,
} from '../../src/shared/types.ts';

/** The header the hosted-session and routine routes ask for. */
export async function hostedHeaders(page: Page): Promise<Record<string, string>> {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  return { 'X-Vitrine-Token': token };
}

/** Opens the choices of the New session dialog's Where button: the folder, a worktree, a new one. */
export async function openWhere(dialog: Locator): Promise<void> {
  const button = dialog.locator('[data-where-fact]');
  await expect(button).toBeVisible();
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
}

/**
 * A process for a live file to name, as a Claude Code that runs elsewhere has one. Never this one:
 * the browser runs below it, so the server would take the page's clicks for that session's.
 */
export function otherProcess(): { pid: number; end: () => void } {
  const child = spawn('sleep', ['600'], { stdio: 'ignore' });
  if (child.pid === undefined) throw new Error('sleep did not start');
  return { pid: child.pid, end: () => void child.kill() };
}

/** Every hosted session the daemon holds, archived ones too. */
export async function hostedSessions(page: Page): Promise<HostedSession[]> {
  const res = await page.request.get('/api/hosted-sessions', {
    headers: await hostedHeaders(page),
  });
  return ((await res.json()) as HostedSessionsResponse).sessions;
}

const named = (s: HostedSession) =>
  `${s.title ?? '(no title)'} (${s.id}, in ${s.cwd}${s.routine ? `, started by the routine ${s.routine.name}` : ''})`;

/**
 * Each test of the spec starts with no hosted session and ends with none. Before it, any session
 * left by an earlier test or a routine is removed, as the row's Remove does, and named in the
 * test's annotations and the log: it is a leak to fix where it was made, and stays visible here.
 * After it, a session the test started that is still there fails the test, so a removal the app
 * failed to make is not cleaned up after.
 */
export function eachTestFromNoSessions(): void {
  test.beforeEach(async ({ page }, info) => {
    const left = await hostedSessions(page);
    if (left.length === 0) return;
    const headers = await hostedHeaders(page);
    for (const s of left) {
      info.annotations.push({
        type: 'removed a session left before this test',
        description: named(s),
      });
      console.warn(`removed a session left before this test: ${named(s)}`);
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
    await expect.poll(async () => (await hostedSessions(page)).map(named)).toEqual([]);
  });
  test.afterEach(async ({ page }) => {
    await expect
      .poll(async () => (await hostedSessions(page)).map(named), {
        message: 'every session the test started is removed',
      })
      .toEqual([]);
  });
}

/** A session of a thread: its record's id, and its Claude session's. */
export interface ThreadMember {
  hosted: string;
  claude: string;
}

/**
 * A session and its branches in the shop project, resumed from invented transcripts: a branch's
 * starts with the reply it copied, marked with the session that made it, as Claude Code's
 * --fork-session writes it. Back once a page listening had the server read whose branches they
 * are. `key` (8 characters of 0-9a-f) keeps a spec's ids apart from another's; the next group is
 * new on each call, so a second run on the same server starts without the first one's branches,
 * rewinds and questions, which the server keeps by the Claude session's id.
 */
export async function startThread(
  page: Page,
  key: string,
  title: string,
  branches: readonly string[],
): Promise<{ head: ThreadMember; branches: ThreadMember[]; cleanup: () => Promise<void> }> {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const folder = join(
    dirname(dirname(shop)),
    'claude',
    'projects',
    shop.replace(/[^A-Za-z0-9-]/g, '-'),
  );
  mkdirSync(folder, { recursive: true });
  const run = randomBytes(2).toString('hex');
  const idOf = (n: number) => `${key}-${run}-4000-8000-${String(n).padStart(12, '0')}`;
  const file = (id: string) => join(folder, `${id}.jsonl`);
  const hour = 3_600_000;
  const lines = (id: string, n: number) => {
    const at = (ago: number) => new Date(Date.now() - ago).toISOString();
    const common = { sessionId: id, cwd: shop, isSidechain: false };
    const said = (uuid: string, ago: number, text: string, more: object = {}) => ({
      ...common,
      type: 'assistant',
      uuid,
      timestamp: at(ago),
      message: { id: uuid, type: 'message', role: 'assistant', content: [{ type: 'text', text }] },
      ...more,
    });
    const typed = (uuid: string, ago: number, content: string) => ({
      ...common,
      type: 'user',
      uuid,
      timestamp: at(ago),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content },
    });
    const first = typed('u-1', 9 * hour, 'Lay out the cart');
    if (n === 0) return [first, said('a-1', 9 * hour, 'Laid out.')];
    return [
      first,
      said('a-1', 9 * hour, 'Laid out.', { requestSessionId: idOf(0) }),
      typed('u-2', (6 - n) * hour, 'Try another way'),
      said('a-2', (6 - n) * hour, 'Trying.'),
    ];
  };
  const made: ThreadMember[] = [];
  for (const [n, name] of [title, ...branches].entries()) {
    const claude = idOf(n);
    writeFileSync(
      file(claude),
      lines(claude, n)
        // Each line names the one before it, as Claude Code chains them.
        .map((l, i, all) => ({ parentUuid: all[i - 1]?.uuid ?? null, ...l }))
        .map((l) => `${JSON.stringify(l)}\n`)
        .join(''),
    );
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title: name, resume: claude, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    made.push({ hosted: ((await res.json()) as HostedSessionResponse).session.id, claude });
  }
  const [head, ...rest] = made;
  if (!head) throw new Error('no session made');
  await page.goto('/sessions');
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/api/sessions/${head.claude}`);
        if (!res.ok()) return [];
        return ((await res.json()) as SessionResponse).branches?.map((b) => b.id) ?? [];
      },
      { timeout: 30_000 },
    )
    .toEqual(rest.map((b) => b.claude));
  return {
    head,
    branches: rest,
    cleanup: async () => {
      // Those the test branched from them too, and the copy one of them was rewound to.
      const { sessions } = (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse;
      for (const s of sessions) {
        const claude = s.claudeSessionId;
        if (!claude || s.threadRoot !== head.claude) continue;
        if (!made.some((m) => m.claude === claude)) made.push({ hosted: s.id, claude });
      }
      for (const s of made) {
        await page.request.delete(`/api/hosted-sessions/${s.hosted}`, { headers });
        rmSync(file(s.claude), { force: true });
      }
    },
  };
}
