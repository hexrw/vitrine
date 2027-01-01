// A session's tool calls as they happen (the Activity panel): on the Sessions page beside a
// hosted session's terminal, calls appended to its transcript show without a reload, running
// then done; a browser call puts the browser mark on its bar and row, and its capture opens
// large; what Claude Code keeps for the session (a goal, plan mode and its plan, a background
// command) shows in the panel's State section and as marks on its bar and row, and follows the
// transcript without a reload; at 390 px the panel is a sheet and nothing is wider than the
// screen. On a session's page, the Activity row opens with the State section and lists the calls
// with a subagent's browser steps under its Agent call. Self-compaction: the Settings page's
// Compaction group; a hosted session whose Claude runs `vitrine compact` compacts once its turn
// has ended and continues, and its compaction shows among the calls, by Claude, with a link to
// the handoff on the session's page, in the Context group, and at 390 px; the page's Context block
// and a new session started fresh from that handoff.
//
// Runs after todo.e2e.ts and before terminal.e2e.ts, whose group (launchOptions) runs last
// (docs/testing.md): the hosted session it starts leaves an ended session on the board.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  SessionCallsResponse,
} from '../../src/shared/types.ts';
import { CART_AGENT, SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { changeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

/** The bar's "more" menu's Activity: where the panel is on a phone, its button folded away. */
async function openActivityFromMenu(page: Page) {
  await page
    .locator('[data-terminal-bar]')
    .getByRole('button', { name: /: more$/ })
    .click();
  await page.getByRole('menuitemcheckbox', { name: /^Activity/ }).click();
}

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

/** An 8×6 PNG, as a browser tool's screenshot comes back in a tool result. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGPQqDiBFTEMpAQAqjNDgTaJcJIAAAAASUVORK5CYII=';
const devtools = (tool: string) => `mcp__plugin_chrome-devtools-mcp_chrome-devtools__${tool}`;
const LONG = `bun test tests/cart.test.ts --timeout 20000 ${'--reporter=dots '.repeat(12)}`.trim();

/**
 * Transcript lines as Claude Code 2.1.33x writes them, stamped now. A reply has its usage: from it
 * the list learns that an idle session's transcript was written, and asks at once what it does
 * (lib/now.ts, nowStamp).
 */
const use = (id: string, name: string, input: Record<string, unknown>) => ({
  parentUuid: 'x',
  isSidechain: false,
  type: 'assistant',
  timestamp: new Date().toISOString(),
  message: {
    id: `msg_${id}`,
    role: 'assistant',
    model: 'claude-opus-4-5',
    content: [{ type: 'tool_use', id, name, input }],
    usage: { input_tokens: 4, output_tokens: 30, cache_read_input_tokens: 41_000 },
  },
});
const result = (id: string, content: unknown, toolUseResult?: unknown) => ({
  parentUuid: 'x',
  type: 'user',
  timestamp: new Date().toISOString(),
  message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content }] },
  ...(toolUseResult ? { toolUseResult } : {}),
});
const attachment = (a: Record<string, unknown>) => ({
  parentUuid: 'x',
  isSidechain: false,
  attachment: a,
  type: 'attachment',
  timestamp: new Date().toISOString(),
});
const prompt = (content: string, permissionMode: string) => ({
  parentUuid: 'x',
  isSidechain: false,
  type: 'user',
  message: { role: 'user', content },
  timestamp: new Date().toISOString(),
  permissionMode,
});
const GOAL = 'the cart total is right with a coupon';

/**
 * Nothing makes the page or the panel scroll sideways, and every call's line ends inside the
 * screen (a long command is cut with an ellipsis inside its line).
 */
const noOverflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.scrollingElement;
    const dock = document.querySelector<HTMLElement>('[data-activity-dock]');
    const lines = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-call] > button, [data-state-group] > button',
      ),
    ];
    return {
      page: root ? root.scrollWidth <= root.clientWidth : true,
      panel: dock ? dock.scrollWidth <= dock.clientWidth : false,
      lines:
        lines.length > 0 &&
        lines.every((el) => el.getBoundingClientRect().right <= window.innerWidth),
    };
  });

const loaded = (img: Locator) =>
  img.evaluate(
    (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
  );

test('the Activity panel follows a session as it works: calls, a browser, a capture, a phone', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Coupon check with a browser', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;

  try {
    // The fake claude tells its Claude session id; its transcript sits in the seeded Claude folder.
    let claudeId: string | null = null;
    await expect
      .poll(async () => {
        const { sessions } = (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse;
        claudeId = sessions.find((s) => s.id === session.id)?.claudeSessionId ?? null;
        return claudeId;
      })
      .not.toBe(null);
    const claude = join(dirname(dirname(shop)), 'claude');
    expect(existsSync(join(claude, 'sessions'))).toBe(true);
    const file = join(claude, 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'), `${claudeId}.jsonl`);
    mkdirSync(dirname(file), { recursive: true });
    const append = (...lines: unknown[]) =>
      appendFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${session.id}`);
    await expect(page.locator('[data-terminal-bar]')).toBeVisible();
    await page.locator('[data-activity-toggle]').click();
    const panel = page.getByRole('complementary', { name: 'Activity' });
    await expect(panel.getByText('No tool calls yet.')).toBeVisible();

    // A call appended to the transcript shows without a reload: running, then done.
    append(use('t1', 'Bash', { command: LONG, description: 'Run the cart test' }));
    const call = panel.locator('[data-call="t1"]');
    await expect(call).toContainText('Ran bun test tests/cart.test.ts');
    await expect(call.locator('[data-call-state]')).toHaveAttribute('data-call-state', 'running');
    append(result('t1', '(pass) a removed coupon drops out of the total\n 1 pass'));
    await expect(call.locator('[data-call-state]')).toHaveAttribute('data-call-state', 'done');
    // Its input and the start of its result open under it, as text.
    await call.getByRole('button').first().click();
    await expect(call.getByText('1 pass', { exact: false })).toBeVisible();
    await expect(call.getByText('Run the cart test', { exact: true })).toBeVisible();

    // The session drives a browser: the mark on its bar and its row, the steps, the capture.
    append(
      use('t2', devtools('navigate_page'), { type: 'url', url: 'http://localhost:4000/cart' }),
      result('t2', 'Successfully navigated to http://localhost:4000/cart.'),
      use('t3', devtools('take_screenshot'), {}),
      result('t3', [
        { type: 'text', text: 'Took a screenshot of the current page.' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
      ]),
    );
    await expect(panel.locator('[data-call="t2"]')).toContainText('Opened localhost:4000/cart');
    await expect(page.locator('[data-terminal-bar] [data-browser-badge]')).toBeVisible();
    const list = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    // The row says it in its description: its line has room for one warning only.
    const row = list.locator('[data-session-link][data-active="true"]');
    await expect(row).toHaveAccessibleDescription(/Using a browser/);
    await panel.getByRole('tab', { name: /^Browser/ }).click();
    await expect(panel.getByRole('link', { name: 'localhost:4000/cart' })).toBeVisible();
    await expect(panel.getByText('Took a screenshot').first()).toBeVisible();
    await panel.locator('[data-capture]').first().click();
    const large = page.getByRole('dialog').getByRole('img');
    await expect(large).toBeVisible();
    await expect.poll(() => loaded(large)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // What Claude Code keeps: a goal, plan mode with a plan waiting, a background command. The
    // State section and the marks follow the transcript without a reload.
    append(
      attachment({ type: 'goal_status', met: false, sentinel: true, condition: GOAL }),
      prompt('plan the coupon fix', 'plan'),
      use('t4', 'ExitPlanMode', { plan: '# Coupon fix\n\n1. Round **after** the discount.' }),
      use('t5', 'Bash', {
        command: 'bun run dev',
        description: 'Start the shop',
        run_in_background: true,
      }),
      result('t5', 'Command running in background with ID: bg1.', { backgroundTaskId: 'bg1' }),
    );
    const state = panel.getByRole('region', { name: 'What Claude Code keeps for this session' });
    const goal = state.locator('[data-state-group="goal"]');
    await expect(goal).toContainText(GOAL);
    await expect(goal).toContainText('Active');
    await expect(state.locator('[data-state-group="plan"]')).toContainText(
      'Waiting for approval · Plan mode on',
    );
    await expect(state.locator('[data-state-group="background"]')).toContainText(
      '1 command running',
    );
    const bar = page.locator('[data-terminal-bar]');
    await expect(bar.locator('[data-state-mark="goal"]')).toHaveAttribute('title', `Goal: ${GOAL}`);
    await expect(bar.locator('[data-state-mark="plan"]')).toBeVisible();
    await expect(bar.locator('[data-state-mark="background"]')).toBeVisible();
    await expect(row).toHaveAccessibleDescription(new RegExp(`Goal: ${GOAL}`));
    // The plan opens as Markdown, by keyboard.
    const planRow = state.locator('[data-state-group="plan"] > button');
    await planRow.focus();
    await page.keyboard.press('Enter');
    await expect(planRow).toHaveAttribute('aria-expanded', 'true');
    await expect(state.locator('[data-state-group="plan"] strong')).toHaveText('after');
    // The goal is met: the section says so, and the row's mark goes.
    append(
      attachment({
        type: 'goal_status',
        met: true,
        condition: GOAL,
        reason: 'The cart test passes.',
        iterations: 2,
        durationMs: 60_000,
        tokens: 4000,
      }),
    );
    await expect(goal).toContainText('Achieved · 2 turns');
    await expect(bar.locator('[data-state-mark="goal"]')).toHaveCount(0);

    // Open stays open across a reload (this browser remembers it).
    await page.reload();
    await expect(page.getByRole('complementary', { name: 'Activity' })).toBeVisible();
    await expect(
      page.getByRole('complementary', { name: 'Activity' }).locator('[data-call="t3"]'),
    ).toBeVisible();

    // A phone: the panel is a sheet from the bottom; long commands never widen anything.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('complementary', { name: 'Activity' })).toHaveCount(0);
    // On a phone the bar's Activity button folds into its menu (docs/web.md, "The header").
    await openActivityFromMenu(page);
    const sheet = page.getByRole('dialog', { name: 'Activity' });
    await expect(sheet.locator('[data-call="t1"]')).toBeVisible();
    await expect(sheet.locator('[data-state-group="goal"]')).toBeVisible();
    await expect.poll(() => noOverflow(page)).toEqual({ page: true, panel: true, lines: true });
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
});

test("a session page's Activity: the calls, a subagent's browser steps under its Agent call", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await showEntry(page, 'Activity');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const region = page.getByRole('main').getByRole('region', { name: 'Activity', exact: true });
  const toggle = region.getByRole('button', { name: /^Activity/ }).first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  // What Claude Code keeps for it, read from the same transcript: the model it ran.
  const state = region.getByRole('region', { name: 'What Claude Code keeps for this session' });
  await expect(state.locator('[data-state-group="modes"]')).toContainText('claude-opus');
  const calls = region.getByRole('list', { name: 'Tool calls' }).first();
  await expect(calls.getByText('Ran')).not.toHaveCount(0);
  const agent = calls.locator('[data-call="ag1"]');
  await expect(agent).toContainText(`Started a subagent: ${CART_AGENT.description}`);
  // Its subagent finished: its calls are folded under it until asked for.
  await agent.getByRole('button', { name: /4 calls/ }).click();
  await expect(agent.getByText('Clicked “Apply coupon”')).toBeVisible();
  await expect(agent.getByText('Opened localhost:4000/checkout')).toBeVisible();
  // The browser's part: the page it opened and its capture.
  const browser = region.getByRole('region', { name: 'Browser' });
  await expect(browser.getByRole('link', { name: 'localhost:4000/checkout' })).toBeVisible();
  await browser.locator('[data-capture]').first().click();
  const large = page.getByRole('dialog').getByRole('img');
  await expect.poll(() => loaded(large)).toBe(true);
});

test('what another session sent by command is a line of the Activity, keys by their names, with the way to it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Sent for real in chat.e2e.ts; here the answer's own sends, among the seeded session's calls.
  const from = {
    by: 'session' as const,
    sessionId: SESSIONS.checkout.id,
    title: 'Fix the checkout',
  };
  const at = Date.now();
  const sends = [
    { id: 'sent-2', at, via: 'keys', from, keys: ['', 'Enter', 'Escape'] },
    { id: 'sent-1', at: at - 1000, via: 'prompt', from, keys: null },
  ] satisfies SessionCallsResponse['sends'];
  await page.route(`**/api/sessions/${SESSIONS.cart.id}/calls?*`, (route) =>
    changeAnswer<SessionCallsResponse>(
      route,
      (answer) => ({ ...answer, sends }) satisfies SessionCallsResponse,
    ),
  );
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await showEntry(page, 'Activity');
  const region = page.getByRole('main').getByRole('region', { name: 'Activity', exact: true });
  const toggle = region.getByRole('button', { name: /^Activity/ }).first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const lines = region.locator('[data-compact-entry="sent"]');
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toContainText(
    '“Fix the checkout” pressed a character key, Enter, Escape',
  );
  await expect(lines.last()).toContainText('“Fix the checkout” sent a prompt');
  await lines.last().getByRole('link', { name: 'Sender' }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.checkout.id}`));
});

test('self-compaction: its settings; Claude compacts its session, the panel and the page show it', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=compaction');
  const settings = page.getByRole('main').getByRole('region', { name: 'Compaction' });
  for (const label of ['Self-compaction', 'Remind from', 'Continue after compacting']) {
    await expect(settings.getByText(label, { exact: true })).toBeVisible();
  }

  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Coupon work that grew long', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  let freshId = '';
  try {
    let claudeId = '';
    await expect
      .poll(async () => {
        const { sessions } = (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse;
        claudeId = sessions.find((s) => s.id === session.id)?.claudeSessionId ?? '';
        return claudeId;
      })
      .not.toBe('');
    // `vitrine` as the session's Bash tool runs it: in its folder, with its environment.
    const root = dirname(dirname(shop));
    const vitrine = (args: string[]) =>
      promisify(execFile)(
        join(process.cwd(), 'scripts', 'pinned-bun'),
        [join(process.cwd(), 'src', 'cli', 'main.ts'), ...args],
        {
          cwd: shop,
          env: {
            PATH: process.env.PATH ?? '',
            // The daemon's socket may sit in the temporary folder, as the server's does.
            ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
            HOME: root,
            VITRINE_HOME: join(root, 'vitrine'),
            CLAUDE_CONFIG_DIR: join(root, 'claude'),
            VITRINE_PROVIDER_SYNC: 'off',
            VITRINE_TERMINAL: session.id,
            CLAUDE_CODE_SESSION_ID: claudeId,
            VITRINE_COMPACT_SETTLE_MS: '300',
          },
        },
      );
    // The handoff from a file in the working folder; Vitrine saves it in the handoffs folder.
    writeFileSync(
      join(shop, 'handoff-draft.md'),
      '# Handoff: coupon work\n\n## Next\n1. Review the pull request\n',
    );
    const FOCUS = 'coupon form: pull request open, review next';
    const asked = await vitrine([
      'compact',
      FOCUS,
      '--continue',
      '--handoff-file',
      'handoff-draft.md',
    ]);
    expect(asked.stdout).toContain('Handoff saved:');
    expect(asked.stdout).toContain('Compaction scheduled');

    // Beside its terminal: the compaction among the calls, by Claude, and in the Context group.
    await page.goto(`/sessions/${session.id}`);
    await page.locator('[data-activity-toggle]').click();
    const panel = page.getByRole('complementary', { name: 'Activity' });
    const entry = panel.locator('[data-compact-entry="compaction"]');
    await expect(entry).toContainText('Compacted by Claude', { timeout: 30_000 });
    await expect(entry).toContainText(FOCUS);
    await expect(entry).toContainText('continued from the handoff', { timeout: 30_000 });
    const context = panel.locator('[data-state-group="context"]');
    await expect(context).toContainText('1 compaction');
    await context.getByRole('button').first().click();
    await expect(context).toContainText('by Claude, through vitrine compact');

    // A phone: the panel is a sheet, the entry fits the screen, and its link opens the handoff
    // on the session's page.
    await page.setViewportSize({ width: 390, height: 844 });
    await openActivityFromMenu(page);
    const sheet = page.getByRole('dialog', { name: 'Activity' });
    const small = sheet.locator('[data-compact-entry="compaction"]');
    await small.scrollIntoViewIfNeeded();
    await expect(small).toBeVisible();
    await expect
      .poll(() =>
        small.evaluate((el) => {
          const root = document.scrollingElement;
          return (
            (root ? root.scrollWidth <= root.clientWidth : true) &&
            el.getBoundingClientRect().right <= window.innerWidth
          );
        }),
      )
      .toBe(true);
    await small.getByRole('link', { name: 'Handoff' }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${claudeId}#handoffs$`));
    const handoffs = page.getByRole('main').getByRole('region', { name: 'Handoffs' });
    await expect(handoffs).toBeVisible();
    const open = handoffs.getByRole('button', { name: /^Handoffs/ });
    if ((await open.getAttribute('aria-expanded')) === 'false') await open.click();
    await expect(handoffs.getByText('Handoff before compaction').first()).toBeVisible();

    // The page's Context block, still at a phone's width: how often it was compacted, and for a
    // session in a terminal why nobody can say what fills it.
    const block = page.getByRole('main').getByRole('region', { name: 'Context', exact: true });
    await expect(block).toContainText('Compacted once');
    await expect(block).toContainText('type /context in its terminal');
    // Start fresh from its handoff: what the new one will know and not know, then its own view.
    await block.getByRole('button', { name: 'Start fresh from the handoff…' }).click();
    const dialog = page.getByRole('dialog', { name: /^Start fresh from the handoff of/ });
    await expect(dialog).toContainText('The conversation itself');
    await dialog.getByRole('button', { name: 'Start fresh' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/sessions\/[\w-]+/);
    const { sessions } = (await (
      await page.request.get('/api/hosted-sessions', { headers })
    ).json()) as HostedSessionsResponse;
    const made = sessions.find((s) => s.title === 'Coupon work that grew long (fresh)');
    freshId = made?.id ?? '';
    expect(freshId).not.toBe('');
    expect(page.url()).toContain(freshId);
    // The one before stays, and names the one it was continued in.
    await page.goto(`/s/${claudeId}`);
    await expect(page.locator('[data-continued-in]')).toContainText('(fresh)');
    expect(problems).toEqual([]);
  } finally {
    if (freshId) await page.request.delete(`/api/hosted-sessions/${freshId}`, { headers });
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
});
