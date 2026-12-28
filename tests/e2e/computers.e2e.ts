// Two linked computers (docs/computers.md) in two browsers: the e2e server, and a second Vitrine on
// this machine (second-server.ts). A code made on the second one's own page and typed on the first
// one's links them; a change there reaches an open page here by `only: ['computers']`; a row's
// address opens the session on its own computer; stopped, its rows stay; the link is ended.
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, type Page, test } from '@playwright/test';
import type {
  ComputerCodeResponse,
  ComputerLinkResponse,
  ComputerRevokeResponse,
  ComputersResponse,
} from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-e2e-second-'));
let child: ChildProcess | null = null;
let second = { url: '', session: '' };

async function startSecond(port = 0): Promise<void> {
  const started = spawn(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [join(process.cwd(), 'tests', 'e2e', 'second-server.ts'), HOME, `${port}`],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  child = started;
  for await (const line of createInterface({ input: started.stdout })) {
    // The server says its own line first.
    if (!line.startsWith('{')) continue;
    second = JSON.parse(line) as typeof second;
    return;
  }
  throw new Error('the second server did not start');
}

async function stopSecond(): Promise<void> {
  const running = child;
  child = null;
  if (!running || running.exitCode !== null) return;
  const over = once(running, 'exit');
  running.kill('SIGTERM');
  await over;
}

test.beforeAll(async () => {
  await resetState();
  await startSecond();
});

test.afterAll(async () => {
  await stopSecond();
  rmSync(HOME, { recursive: true, force: true });
});

/** What a computer's own page asks, from the page: with every header its browser writes. */
const ask = <T>(page: Page, method: string, path: string, body?: unknown): Promise<T> =>
  page.evaluate(
    async ([how, to, given]) => {
      const { token } = (await (await fetch('/api/hosted-sessions/token')).json()) as {
        token: string;
      };
      const res = await fetch(to, {
        method: how,
        headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': token },
        body: given,
      });
      if (!res.ok) throw new Error(`${how} ${to}: ${res.status} ${await res.text()}`);
      return (await res.json()) as never;
    },
    [method, path, body === undefined ? undefined : JSON.stringify(body)] as [
      string,
      string,
      string | undefined,
    ],
  );
const other = async (page: Page) =>
  (await ask<ComputersResponse>(page, 'GET', '/api/computers')).computers[0];

test('two computers are linked by a code; a change there is here; a row opens there', async ({
  page,
  browser,
}) => {
  const context = await browser.newContext({ baseURL: second.url });
  const there = await context.newPage();
  try {
    await page.goto('/sessions');
    await there.goto('/sessions');
    expect(await other(page)).toBeUndefined();

    const made = await ask<ComputerCodeResponse>(there, 'POST', '/api/computers/code');
    const linked = await ask<ComputerLinkResponse>(page, 'POST', '/api/computers', {
      url: made.url,
      code: made.code,
    });
    expect(linked.twoWay).toBe(true);
    await expect.poll(async () => (await other(page))?.state).toBe('live');
    expect((await other(there))?.name).toBe('First');
    const row = (await other(page))?.sessions.find((s) => s.sessionId === second.session);
    expect(row?.title).toBe('Tidy the second computer');

    // The open page hears of a change there by a kind of its own.
    await page.evaluate(() => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      new EventSource('/api/events').addEventListener('change', (event) => {
        heard.push(String((event as MessageEvent).data));
      });
    });
    child?.stdin?.write(`${JSON.stringify({ title: 'Changed on the second' })}\n`);
    await expect
      .poll(async () => (await other(page))?.sessions.map((s) => s.title), { timeout: 5000 })
      .toContain('Changed on the second');
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { heard: string[] }).heard.join()))
      .toContain('"only":["computers"]');

    // Its page is on its own computer.
    const computer = await other(page);
    await there.goto(`${computer?.url}${row?.path}`);
    await expect(there.getByText('Changed on the second').first()).toBeVisible();

    // Away: the last rows stay, with when they were right; back, it is live.
    const port = Number(new URL(second.url).port);
    await stopSecond();
    await expect.poll(async () => (await other(page))?.state, { timeout: 15_000 }).toBe('away');
    expect((await other(page))?.sessions.map((s) => s.title)).toContain('Changed on the second');
    expect((await other(page))?.seenAt).not.toBeNull();
    await startSecond(port);
    await expect.poll(async () => (await other(page))?.state, { timeout: 40_000 }).toBe('live');

    const ended = await ask<ComputerRevokeResponse>(
      page,
      'POST',
      `/api/computers/${computer?.id}/revoke`,
    );
    expect(ended).toMatchObject({ told: true, computers: [] });
    await there.goto('/sessions');
    expect(await other(there)).toBeUndefined();
  } finally {
    await context.close();
  }
});
