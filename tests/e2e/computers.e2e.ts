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
  HostedSessionResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { openListFilters } from './column.ts';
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

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();
test.beforeAll(() => startSecond());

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
  // A server stopped, missed and started again, each with its own wait: more than a minute on a slow
  // machine.
  test.setTimeout(120_000);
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
    // The one that was reached opens its own line back, with its page open since the code was made.
    await expect.poll(async () => (await other(there))?.state, { timeout: 10_000 }).toBe('live');
    expect((await other(there))?.name).toBe('First');
    const row = (await other(page))?.sessions.find((s) => s.sessionId === second.session);
    expect(row?.title).toBe('Tidy the second computer');
    // The Sessions list has it too, under its computer's name: a link to its page there.
    const listed = page.getByRole('region', { name: 'On Second', exact: true });
    const line = listed.locator('[data-computer-link]').filter({ hasText: row?.title });
    await expect(line).toHaveAttribute('href', `${second.url}${row?.path}`);
    await expect(line).toHaveAttribute('target', '_blank');

    // Filters has the computers while one is linked: the other's sessions alone, then this one's
    // alone, then, the chip taken off, both.
    const { projects } = await ask<ProjectsResponse>(page, 'GET', '/api/projects');
    const cwd = projects.flatMap((p) => p.roots).find((r) => r.path)?.path;
    const { session: here } = await ask<HostedSessionResponse>(
      page,
      'POST',
      '/api/hosted-sessions',
      { cwd, title: 'Stays on the first', cols: 100, rows: 30 },
    );
    const endHere = afterTest(async () => {
      const { token } = await ask<{ token: string }>(page, 'GET', '/api/hosted-sessions/token');
      await page.request.delete(`/api/hosted-sessions/${here.id}`, {
        headers: { 'X-Vitrine-Token': token },
      });
    });
    const own = page.locator('[data-session-link]').filter({ hasText: 'Stays on the first' });
    await expect(own).toBeVisible();
    const only = async (name: string) => {
      await openListFilters(page);
      await page
        .getByRole('group', { name: 'Computer', exact: true })
        .getByRole('menuitemradio', { name })
        .click();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    };
    await only('Second');
    await expect(own).toHaveCount(0);
    await expect(line).toBeVisible();
    await only('First');
    await expect(listed).toHaveCount(0);
    await expect(own).toBeVisible();
    await page
      .locator('[data-list-chips]')
      .getByRole('button', { name: 'Remove the filter First' })
      .click();
    await expect(own).toBeVisible();
    await expect(line).toBeVisible();
    await endHere();

    // The open page hears of a change there by a kind of its own. Its stream is open first: a change
    // told before that reaches nobody.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const heard: string[] = [];
          Object.assign(window, { heard });
          const events = new EventSource('/api/events');
          events.addEventListener('change', (event) => {
            heard.push(String((event as MessageEvent).data));
          });
          events.addEventListener('open', () => resolve(), { once: true });
        }),
    );
    // Told in one burst with something else here (the session deleted above, the machine's load), it
    // is said as anything, and that one is not told again. So each round makes another change there.
    let round = 0;
    let changed = '';
    await expect(async () => {
      changed = `Changed on the second, round ${++round}`;
      child?.stdin?.write(`${JSON.stringify({ title: changed })}\n`);
      await expect
        .poll(async () => (await other(page))?.sessions.map((s) => s.title), { timeout: 10_000 })
        .toContain(changed);
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { heard: string[] }).heard.join()), {
          timeout: 1000,
        })
        .toContain('"only":["computers"]');
    }).toPass({ timeout: 30_000 });

    // Its page is on its own computer.
    const computer = await other(page);
    await there.goto(`${computer?.url}${row?.path}`);
    await expect(there.getByText(changed).first()).toBeVisible();

    // Away: the last rows stay, with when they were right; back, it is live.
    const port = Number(new URL(second.url).port);
    await stopSecond();
    await expect.poll(async () => (await other(page))?.state, { timeout: 15_000 }).toBe('away');
    expect((await other(page))?.sessions.map((s) => s.title)).toContain(changed);
    expect((await other(page))?.seenAt).not.toBeNull();
    await expect(listed.getByRole('heading', { level: 2 })).toContainText('last seen');
    await expect(listed.locator('[data-computer-link]')).toContainText(changed);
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
    await expect(listed).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('Settings, Computers: a refusal in words, linked by its form, its sessions there, ended', async ({
  page,
  browser,
}) => {
  const context = await browser.newContext({ baseURL: second.url });
  const there = await context.newPage();
  const groupOn = (on: Page) => on.getByRole('region', { name: 'Computers', exact: true });
  try {
    await there.goto('/settings?group=computers');
    await groupOn(there).getByRole('button', { name: 'Make a code' }).click();
    const shown = there.locator('[data-computer-code]');
    await expect(shown).toContainText('It may: Look at the sessions here.');
    const code = (await shown.locator('code').first().textContent()) ?? '';
    expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // Found by the words a person types.
    await page.goto('/settings?q=pair+server');
    const group = groupOn(page);
    await expect(group).toBeVisible();
    await page.goto('/settings?group=computers');
    await expect(group.getByText('No computer is linked.')).toBeVisible();

    // A wrong code: the server's sentence, beside the form, until something is typed.
    const typed = group.getByRole('textbox', { name: 'Code' });
    await group.getByRole('textbox', { name: 'Address' }).fill(second.url);
    await typed.fill('aaaa aaaa');
    await group.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(group.getByRole('alert')).toContainText('That code does not work');
    await typed.fill(code);
    await expect(group.getByRole('alert')).toHaveCount(0);
    await typed.press('Enter');
    await expect(
      page.locator('[data-sonner-toast]').filter({ hasText: 'Linked with Second' }),
    ).toContainText('You see its sessions here, and it sees yours.');

    const item = group.locator('[data-computer]');
    await expect(item).toHaveAttribute('data-computer-state', 'live');
    const row = item.locator(`a[href="${second.url}/s/${second.session}"]`);
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('target', '_blank');
    await expect(row).toHaveAttribute('rel', /noopener/);
    // The other page says who used the code, and lists it.
    await expect(groupOn(there)).toContainText('The code was used: First is linked.');
    const back = groupOn(there).locator('[data-computer]');
    await expect(back).toHaveCount(1);
    await expect(back).toHaveAttribute('data-computer-state', 'live', { timeout: 10_000 });

    await item.getByRole('button', { name: 'End the link' }).click();
    const asked = page.getByRole('alertdialog', { name: 'End the link with Second?' });
    await expect(asked).toContainText('No session stops, on either computer.');
    await asked.getByRole('button', { name: 'End the link' }).click();
    await expect(group.getByText('No computer is linked.')).toBeVisible();
    await expect(groupOn(there).getByText('No computer is linked.')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('Settings, Computers: what the other one may do here, raised after a question and lowered', async ({
  page,
  browser,
}) => {
  const context = await browser.newContext({ baseURL: second.url });
  const there = await context.newPage();
  afterTest(async () => {
    const linked = await other(page).catch(() => undefined);
    if (linked) await ask(page, 'POST', `/api/computers/${linked.id}/revoke`);
    await context.close();
  });
  await there.goto('/sessions');
  await page.goto('/sessions');
  const made = await ask<ComputerCodeResponse>(there, 'POST', '/api/computers/code');
  await ask<ComputerLinkResponse>(page, 'POST', '/api/computers', {
    url: made.url,
    code: made.code,
  });

  // Found by the words a person types.
  await page.goto('/settings?q=what+it+may+do+here');
  const row = page.locator('[data-computer] [data-computer-level]');
  const may = row.getByRole('radiogroup', { name: 'What it may do here: Second' });
  await expect(may.getByRole('radio', { name: 'Look' })).toBeChecked();
  await expect(row).toContainText('See which sessions are here and what waits.');

  // More is asked about first; Cancel leaves it, and the focus is back on the choice.
  const work = may.getByRole('radio', { name: 'Work' });
  const question = page.getByRole('alertdialog', { name: 'Let Second do more here: Work?' });
  await work.click();
  await expect(question).toContainText('this is close to a shell on this computer');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  await expect(work).toBeFocused();
  await expect(row).toHaveAttribute('data-computer-level', 'look');
  await work.click();
  await question.getByRole('button', { name: 'Allow Work' }).click();
  await expect(work).toBeChecked();
  await expect(row).toContainText('Read and answer the sessions here');
  expect((await other(page))?.level).toBe('work');

  // Less is set at once.
  await may.getByRole('radio', { name: 'Look' }).click();
  await expect(row).toHaveAttribute('data-computer-level', 'look');
  await expect(question).toHaveCount(0);
  await expect(row).toContainText('See which sessions are here and what waits.');
  expect((await other(page))?.level).toBe('look');
});
