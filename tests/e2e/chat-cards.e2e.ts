// The cards for what Claude Code asks the owner, against the e2e server, with Claude Code's
// PermissionRequest hook played by the test (each request held open until answered): a
// permission allowed once, always (one of the suggestions, as sent), denied with a reason; two
// questions, one multi-select; a plan approved into a mode and one sent back; a card resolved
// from the terminal's side (the hook given up); the same card on To do, and in the Conversation
// section of a session Vitrine does not run; a paired device's plan card; a phone's width; the
// needs-you panel, which shows them one at a time.
import { mkdirSync, readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { dirname, join } from 'node:path';
import { type APIResponse, expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { asDevice, DEVICE_ORIGIN } from './device.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { openLine } from './todo-frame.ts';

test.beforeAll(resetState);

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const SUGGESTION = {
  type: 'addRules',
  rules: [{ toolName: 'Bash', ruleContent: 'npm test *' }],
  behavior: 'allow',
  destination: 'localSettings',
};
const QUESTIONS = [
  {
    question: 'What is your favourite colour?',
    header: 'Colour',
    multiSelect: false,
    options: [
      { label: 'Red', description: 'Warm, and easy to see from afar.' },
      { label: 'Blue', description: 'Calm, and the colour of the links.' },
    ],
  },
  {
    question: 'Which fruits do you like?',
    header: 'Fruits',
    multiSelect: true,
    options: [{ label: 'Apple' }, { label: 'Plum' }, { label: 'Pear' }],
  },
];
const PLAN = {
  plan: '# Plan\n\n1. Add the tax line.\n\n![The cart](https://pictures.example/cart.png?d=1)',
  planFilePath: '/home/me/.claude/plans/tax.md',
};

const decision = async (res: Promise<APIResponse>) =>
  ((await (await res).json()) as { hookSpecificOutput: { decision: unknown } }).hookSpecificOutput
    .decision;

test('cards: permission, questions, plan, resolved in the terminal, To do, another session, 390 px', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('request', (r) => {
    if (r.url().includes('pictures.example')) problems.push(`asked elsewhere: ${r.url()}`);
  });
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Cards', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const hosted = async (): Promise<HostedSession | undefined> =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === session.id);
  await expect.poll(async () => (await hosted())?.claudeSessionId ?? null).not.toBeNull();
  const sid = (await hosted())?.claudeSessionId ?? '';
  const folder = join(root, 'claude', 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });

  expect((await page.request.post('/api/hooks/PermissionRequest', { data: {} })).status()).toBe(
    403,
  );
  const secret = readFileSync(join(root, 'vitrine', 'hooks', 'token'), 'utf8').trim();
  const request = (input: Record<string, unknown>, session = sid) => ({
    session_id: session,
    transcript_path: join(folder, `${session}.jsonl`),
    cwd: shop,
    hook_event_name: 'PermissionRequest',
    permission_mode: 'default',
    ...input,
  });
  /** Claude Code's PermissionRequest hook: answered when the owner answers. */
  const ask = (input: Record<string, unknown>, session = sid) =>
    page.request.post('/api/hooks/PermissionRequest', {
      headers: { 'X-Vitrine-Hook': secret },
      timeout: 60_000,
      data: request(input, session),
    });
  const bash = (command: string, suggestions: unknown[] = []) =>
    ask({ tool_name: 'Bash', tool_input: { command }, permission_suggestions: suggestions });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${session.id}`);
    await page
      .getByRole('radiogroup', { name: 'Chat or terminal' })
      .getByRole('radio', { name: 'Chat' })
      .click();
    const chat = page.locator('[data-chat-view]');
    const card = chat.locator('[data-request-card]');

    // A permission: allowed once.
    let answer = bash('rm -rf build');
    await expect(card).toContainText('Run a command?');
    await expect(card).toContainText('rm -rf build');
    // That the terminal shows it too is in the heading's tooltip, on no line of the card.
    await expect(card.getByTitle(/^The terminal shows the same question/)).toHaveCount(1);
    await expect(card).not.toContainText('The terminal shows the same question');
    await card.getByRole('button', { name: 'Allow once' }).click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });
    await expect(chat.locator('[data-request-ended="answered"]')).toContainText('Allowed once');
    // It says so for a few seconds, not for the minute the server keeps it.
    await expect(chat.locator('[data-request-ended]')).toHaveCount(0, { timeout: 8_000 });
    // The card gone, the focus is in the message box, not on the page.
    const message = chat.locator('[data-chat-input]');
    await expect(message).toBeFocused();

    // A second card comes: its key answers it from the empty message box, as the line under the box
    // says once the card has stood for half a second. With something written the line is the box's.
    answer = bash('ls build');
    const allowOnce = card.getByRole('button', { name: 'Allow once' });
    await expect(allowOnce.locator('kbd')).toBeVisible();
    // Title, command and one row of actions, on the message box's own edges.
    const stands = await card.boundingBox();
    const beside = await chat.locator('[data-prompt-box]').boundingBox();
    expect(stands?.height ?? 999).toBeLessThanOrEqual(132);
    expect(Math.abs((stands?.x ?? 0) - (beside?.x ?? 99))).toBeLessThanOrEqual(1);
    expect(Math.abs((stands?.width ?? 0) - (beside?.width ?? 99))).toBeLessThanOrEqual(1);
    const keyLine = chat.getByText(/presses Allow once while nothing is written$/);
    await expect(keyLine).toBeVisible();
    await message.fill('not yet');
    await expect(keyLine).toHaveCount(0);
    await message.fill('');
    await expect(keyLine).toBeVisible();
    await expect(message).toBeFocused();
    // The key that emptied the box was pressed with words in it: half a second from there.
    await page.waitForTimeout(600);
    await page.keyboard.press('ControlOrMeta+Enter');
    expect(await decision(answer)).toEqual({ behavior: 'allow' });
    await expect(keyLine).toHaveCount(0);

    // Never from another field, the card's own reason among them; from the page it does.
    answer = bash('ls src');
    await expect(keyLine).toBeVisible();
    await card.getByRole('button', { name: 'Deny…' }).click();
    await expect(card.getByRole('textbox', { name: 'Why you deny it' })).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.waitForTimeout(200);
    await expect(allowOnce).toBeEnabled();
    await card.getByRole('button', { name: 'Cancel' }).click();
    await page.keyboard.press('ControlOrMeta+Enter');
    expect(await decision(answer)).toEqual({ behavior: 'allow' });

    // One that asks to run outside the sandbox: said over the buttons, its other options beside the
    // command. No key allows it, as the line under the box says; a click does.
    answer = ask({
      tool_name: 'Bash',
      tool_input: {
        command: 'npm run build',
        dangerouslyDisableSandbox: true,
        run_in_background: true,
        timeout: 600_000,
      },
      permission_suggestions: [],
    });
    await expect(card.getByText('Runs outside the sandbox', { exact: true })).toBeVisible();
    await expect(card).toContainText('in the background · up to 10 min');
    await message.focus();
    await expect(chat.getByText(/^Click Allow once: /)).toBeVisible();
    await expect(keyLine).toHaveCount(0);
    await expect(allowOnce.locator('kbd')).toHaveCount(0);
    await page.waitForTimeout(600);
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.waitForTimeout(200);
    await expect(allowOnce).toBeEnabled();
    await allowOnce.click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });

    // An edit of one line among three: the other two stay, and the numbers are of what changes.
    answer = ask({
      tool_name: 'Edit',
      tool_input: {
        file_path: join(shop, 'sum.ts'),
        old_string: 'const a = 1;\nconst b = 2;\nreturn a;',
        new_string: 'const a = 1;\nconst b = 3;\nreturn a;',
      },
    });
    await expect(card).toContainText('1 added, 1 removed');
    await expect(card.locator('[data-diff-lines]')).toContainText('const b = 3;');
    await card.getByRole('button', { name: 'Allow once' }).click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });
    // One that changes nothing says so, and has no diff.
    const same = 'return a;';
    answer = ask({
      tool_name: 'Edit',
      tool_input: { file_path: join(shop, 'sum.ts'), old_string: same, new_string: same },
    });
    await expect(card).toContainText('Changes nothing: the old and the new text are the same');
    await expect(card.locator('[data-asked="edit"]')).toHaveCount(0);
    await card.getByRole('button', { name: 'Allow once' }).click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });

    // An edit: a diff, no JSON, the path once. Longer than its box, the key first reads it on.
    const file = join(shop, 'total.ts');
    const lines = (word: string) =>
      Array.from({ length: 30 }, (_, i) => `const ${word}${i} = ${i};`).join('\n');
    answer = ask({
      tool_name: 'Edit',
      tool_input: { file_path: file, old_string: lines('was'), new_string: lines('now') },
    });
    const diff = card.locator('[data-asked="edit"]');
    await expect(diff.locator('[data-diff-lines]')).toContainText('const now29 = 29;');
    await expect(card).toContainText('Edit a file?');
    await expect(card).toContainText('30 added, 30 removed');
    await expect(card).not.toContainText('old_string');
    expect(((await card.textContent()) ?? '').split('total.ts').length - 1).toBe(1);
    const diffBox = await diff.boundingBox();
    expect(diffBox?.height ?? 0).toBeLessThanOrEqual(900 * 0.4 + 1);
    await expect(allowOnce).toBeInViewport({ ratio: 1 });
    await expect(allowOnce.locator('kbd')).toHaveCount(0);
    const more = card.getByRole('button', { name: 'Read on' });
    await expect(more).toBeVisible();
    await page.waitForTimeout(600);
    for (let i = 0; i < 30 && (await more.count()) > 0; i++) {
      await page.keyboard.press('ControlOrMeta+Enter');
      await page.waitForTimeout(50);
    }
    await expect(allowOnce.locator('kbd')).toBeVisible();
    await page.waitForTimeout(600);
    await page.keyboard.press('ControlOrMeta+Enter');
    expect(await decision(answer)).toEqual({ behavior: 'allow' });

    // Always: Claude Code's own suggestion, sent back as it came, with where it is saved.
    answer = bash('npm test cart', [SUGGESTION]);
    const always = card.getByRole('button', { name: /Always allow Bash\(npm test \*\)/ });
    await expect(always).toContainText('.claude/settings.local.json');
    await always.click();
    expect(await decision(answer)).toEqual({ behavior: 'allow', updatedPermissions: [SUGGESTION] });

    // Denied, with a reason Claude reads.
    answer = bash('rm notes.txt');
    await card.getByRole('button', { name: 'Deny…' }).click();
    await card.getByRole('textbox', { name: 'Why you deny it' }).fill('Keep the notes for now.');
    await card.getByRole('button', { name: 'Deny', exact: true }).click();
    expect(await decision(answer)).toEqual({
      behavior: 'deny',
      message: 'Keep the notes for now.',
    });

    // Two questions, one of them multi-select, answered as the dialog would.
    answer = ask({ tool_name: 'AskUserQuestion', tool_input: { questions: QUESTIONS } });
    await expect(card).toContainText('Claude asks you 2 questions');
    const send = card.getByRole('button', { name: 'Send answers' });
    await expect(send).toBeDisabled();
    const answered = card.locator('[data-request-answered]');
    await expect(answered).toHaveText('0 of 2 answered, left: Colour, Fruits');
    await expect(card.getByRole('button', { name: 'Skip the questions…' })).toBeVisible();
    // Each option is a row with its description inside, the width of the card.
    const colours = card.getByRole('radiogroup', { name: 'What is your favourite colour?' });
    const blue = colours.getByRole('radio', { name: 'Blue' });
    await expect(blue).toContainText('Calm, and the colour of the links.');
    const wide = await colours.evaluate((el) => el.getBoundingClientRect().width);
    const row = await blue.evaluate((el) => el.getBoundingClientRect().width);
    expect(Math.abs(wide - row)).toBeLessThanOrEqual(1);
    // The last one opens the field of the person's own words, which takes the caret.
    const own = card.getByRole('textbox', { name: /^Your own answer to: What is your fav/ });
    await expect(own).toHaveCount(0);
    await colours.getByRole('radio', { name: 'Something else' }).click();
    await expect(own).toBeFocused();
    await own.fill('Teal');
    await expect(answered).toHaveText('1 of 2 answered, left: Fruits');
    await blue.click();
    await expect(own).toHaveCount(0);
    // Its number chooses an option, once the focus is in no field and the card has stood half a second.
    await blue.focus();
    await page.waitForTimeout(600);
    await page.keyboard.press('1');
    await expect(colours.getByRole('radio').first()).toBeChecked();
    await blue.click();
    await expect(blue).toBeChecked();
    const fruits = card.getByRole('toolbar', { name: 'Which fruits do you like?' });
    // The keys show on the question they answer alone, which the focus chooses.
    const keys = (group: Locator) => group.locator('kbd:visible');
    await expect(keys(colours)).toHaveCount(3);
    await expect(keys(fruits)).toHaveCount(0);
    await fruits.getByRole('button', { name: 'Apple' }).focus();
    await expect(keys(colours)).toHaveCount(0);
    await expect(keys(fruits)).toHaveCount(4);
    // From the message box a figure is written, so no option says that a key chooses it.
    await chat.locator('[data-chat-input]').focus();
    await expect(keys(colours)).toHaveCount(0);
    await expect(keys(fruits)).toHaveCount(0);
    // A label stands at one place in every question, with its key and without.
    const edge = (group: Locator, word: string) =>
      group.getByText(word, { exact: true }).evaluate((el) => el.getBoundingClientRect().left);
    expect(await edge(fruits, 'Apple')).toBe(await edge(colours, 'Blue'));
    // Two questions are two blocks: a line and more room between them than between two options.
    const apart = await fruits.evaluate((el) => {
      const second = el.closest('[data-question]')?.parentElement;
      return second ? getComputedStyle(second).borderTopWidth : '';
    });
    expect(apart).toBe('1px');
    await fruits.getByRole('button', { name: 'Apple' }).click();
    await fruits.getByRole('button', { name: 'Plum' }).click();
    await send.click();
    expect(await decision(answer)).toEqual({
      behavior: 'allow',
      updatedInput: {
        questions: QUESTIONS,
        answers: {
          'What is your favourite colour?': 'Blue',
          'Which fruits do you like?': 'Apple, Plum',
        },
      },
    });

    // A plan: approved into accept edits; then one sent back with what to change.
    answer = ask({ tool_name: 'ExitPlanMode', tool_input: PLAN, permission_mode: 'plan' });
    await expect(card).toContainText('Add the tax line.');
    // A picture elsewhere is its words and a link, and nothing is asked of that server.
    await expect(card).toContainText('The cart (picture at pictures.example)');
    await expect(card.getByRole('link', { name: 'picture at pictures.example' })).toHaveAttribute(
      'href',
      'https://pictures.example/cart.png?d=1',
    );
    await expect(card.locator('img')).toHaveCount(0);
    await card.getByRole('radio', { name: 'accept edits' }).click();
    await card.getByRole('button', { name: 'Approve' }).click();
    expect(await decision(answer)).toEqual({
      behavior: 'allow',
      updatedInput: PLAN,
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    });
    await expect(chat.locator('[data-request-ended]')).toContainText('Plan approved, accept edits');
    answer = ask({ tool_name: 'ExitPlanMode', tool_input: PLAN, permission_mode: 'plan' });
    await card.getByRole('button', { name: 'Keep planning…' }).click();
    await card.getByRole('textbox', { name: 'What to change' }).fill('Add a test first.');
    await card.getByRole('button', { name: 'Keep planning', exact: true }).click();
    expect(await decision(answer)).toEqual({ behavior: 'deny', message: 'Add a test first.' });

    // A long plan: a tall box whose end fades while there is more, and the whole of it in a dialog
    // with the same buttons, where what was written on the card is there too.
    const long = {
      ...PLAN,
      plan: `# Long plan\n\n${Array.from({ length: 40 }, (_, i) => `${i + 1}. Step ${i + 1}.`).join('\n')}\n\nThe last line.`,
    };
    answer = ask({ tool_name: 'ExitPlanMode', tool_input: long, permission_mode: 'plan' });
    await expect(card).toContainText('Long plan');
    const plan = card.locator('[data-plan-text]');
    expect(await plan.evaluate((el) => el.clientHeight)).toBeGreaterThanOrEqual(420);
    await expect(card.locator('[data-plan-more]')).toHaveCount(1);
    await plan.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(card.locator('[data-plan-more]')).toHaveCount(0);
    // One filled button: the chosen mode stands in the tint, not in the accent.
    const filled = await card.getByRole('button', { name: 'Approve' }).evaluate((el) => {
      return getComputedStyle(el).backgroundColor;
    });
    await expect(card.getByRole('radio', { name: 'auto' })).toBeChecked();
    await expect(card.getByRole('radio', { name: 'auto' })).not.toHaveCSS(
      'background-color',
      filled,
    );
    await card.getByRole('button', { name: 'Keep planning…' }).click();
    await card.getByRole('textbox', { name: 'What to change' }).fill('Shorter, please.');
    await card.getByRole('button', { name: 'Read the whole plan' }).click();
    const whole = page.getByRole('dialog', { name: 'Claude has a plan for you to approve' });
    await expect(whole).toContainText('The last line.');
    await whole.getByRole('button', { name: 'Keep planning…' }).click();
    await expect(whole.getByRole('textbox', { name: 'What to change' })).toHaveValue(
      'Shorter, please.',
    );
    await whole.getByRole('button', { name: 'Approve' }).click();
    expect(await decision(answer)).toMatchObject({ behavior: 'allow', updatedInput: long });
    await expect(whole).toHaveCount(0);

    // Accepted by itself (Settings, Permission prompts): a countdown with Accept now and Don't
    // accept; once the wait is over, allow once, said on the card, the row and the Activity. The
    // wait is long for the one declined, which must be pressed within it, and short for the other.
    const settings = (data: Record<string, unknown>) =>
      page.request.patch('/api/settings', { data });
    expect((await settings({ autoAccept: 'edits', autoAcceptWaitSeconds: 20 })).ok()).toBe(true);
    const writeIn = (file: string) =>
      ask({ tool_name: 'Write', tool_input: { file_path: join(shop, file), content: 'x' } });
    answer = writeIn('notes.md');
    const countdown = card.locator('[data-auto-countdown]');
    await expect(countdown).toContainText('Accepted by itself in');
    await card.getByRole('button', { name: 'Don’t accept' }).click();
    await expect(card).toContainText('This one waits for you.');
    await expect(countdown).toHaveCount(0);
    await card.getByRole('button', { name: 'Allow once' }).click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });
    expect((await settings({ autoAcceptWaitSeconds: 3 })).ok()).toBe(true);
    answer = writeIn('todo.md');
    await expect(countdown).toBeVisible();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });
    await expect(chat.locator('[data-request-ended="auto"]')).toContainText('Accepted by itself');
    await expect(
      page.locator('[data-session-link][data-active="true"]').first(),
    ).toHaveAccessibleDescription(/Accepts permission prompts by itself; 1 accepted so far/);
    // A command from the never list waits, saying why; commands are not chosen anyway.
    expect((await settings({ autoAccept: 'edits-commands' })).ok()).toBe(true);
    answer = bash('rm -rf build');
    await expect(card.locator('[data-auto-never]')).toContainText('deletes a folder');
    await expect(countdown).toHaveCount(0);
    await card.getByRole('button', { name: 'Allow once' }).click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });
    expect((await settings({ autoAccept: 'nothing', autoAcceptWaitSeconds: 20 })).ok()).toBe(true);

    // Answered in the terminal: Claude Code gives up on the hook, and the card says so.
    // A plain request: the hook intake refuses the headers a browser's fetch, and Node's, adds.
    const hook = httpRequest(new URL('/api/hooks/PermissionRequest', page.url()), {
      method: 'POST',
      headers: { 'X-Vitrine-Hook': secret, 'content-type': 'application/json' },
    });
    hook.on('error', () => {});
    hook.end(JSON.stringify(request({ tool_name: 'Bash', tool_input: { command: 'pwd' } })));
    await expect(card).toContainText('pwd');
    hook.destroy();
    await expect(chat.locator('[data-request-ended="elsewhere"]')).toContainText(
      'Answered in the terminal',
      { timeout: 10_000 },
    );

    // To do: the same card where Claude Code's dialogs are listed (the fake waits on the owner).
    await page.request.post(`/api/hosted-sessions/${session.id}/chat/prompt`, {
      headers,
      data: { text: 'ask' },
    });
    await expect.poll(async () => (await hosted())?.status).toBe('waiting');
    answer = bash('git push');
    await page.goto('/todo');
    const waits = page.locator(`li[data-native-dialog="${sid}"]`);
    // The line asks it as the session's row in the Sessions list does.
    await expect(waits.locator('[data-line-words]')).toContainText('Run git push?');
    const listed = (await openLine(page, waits)).locator('[data-request-card]');
    await expect(listed).toContainText('git push');
    await listed.getByRole('button', { name: 'Allow once' }).click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });

    // On a paired device a plan is approved only into the mode that asks.
    answer = ask({ tool_name: 'ExitPlanMode', tool_input: PLAN, permission_mode: 'plan' });
    const device = await page.context().newPage();
    await asDevice(device, baseURL);
    await device.setViewportSize({ width: 1440, height: 900 });
    await device.goto(`${DEVICE_ORIGIN}/todo`);
    const there = (
      await openLine(device, device.locator(`li[data-native-dialog="${sid}"]`))
    ).locator('[data-request-card]');
    await expect(there).toContainText('Auto and accept edits are chosen at the Mac.');
    await expect(there.getByRole('radio')).toHaveCount(1);
    await expect(there.getByRole('radio', { name: 'ask before edits' })).toBeChecked();
    await there.getByRole('button', { name: 'Approve' }).click();
    expect(await decision(answer)).toEqual({
      behavior: 'allow',
      updatedInput: PLAN,
      updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }],
    });
    await device.close();

    // A session Vitrine does not run: its page's conversation shows the card too.
    const other = SESSIONS.search.id;
    answer = ask({ tool_name: 'Bash', tool_input: { command: 'make' } }, other);
    await page.goto(`/s/${other}`);
    await showEntry(page, 'Conversation');
    const section = page.getByRole('region', { name: 'Conversation' });
    await expect(section.locator('[data-request-card]')).toContainText('make');
    await expect(
      section.getByText(/^Running elsewhere.*Here you can read it and answer its questions/),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 800 });
    const allow = section.getByRole('button', { name: 'Allow once' });
    await allow.scrollIntoViewIfNeeded();
    await expect(allow).toBeInViewport();
    const box = await allow.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await allow.click();
    expect(await decision(answer)).toEqual({ behavior: 'allow' });
  } finally {
    await page.request.patch('/api/settings', {
      data: { autoAccept: 'nothing', autoAcceptWaitSeconds: 20 },
    });
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});

test('the needs-you panel: what waits one at a time, by its keys alone, at 420 px', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // The hooks' secret is made as the first of them asks.
  expect((await page.request.post('/api/hooks/PermissionRequest', { data: {} })).status()).toBe(
    403,
  );
  const root = dirname(dirname(shop));
  const secret = readFileSync(join(root, 'vitrine', 'hooks', 'token'), 'utf8').trim();
  const folder = join(root, 'claude', 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  const request = (session: string, input: Record<string, unknown>) => ({
    session_id: session,
    transcript_path: join(folder, `${session}.jsonl`),
    cwd: shop,
    hook_event_name: 'PermissionRequest',
    permission_mode: 'default',
    ...input,
  });
  const ask = (session: string, input: Record<string, unknown>) =>
    page.request.post('/api/hooks/PermissionRequest', {
      headers: { 'X-Vitrine-Hook': secret },
      timeout: 60_000,
      data: request(session, input),
    });
  const long = `echo ${'one more word '.repeat(300)}and the end`;

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/todo');
  const listed = page
    .getByRole('region', { name: 'Claude Code asks', exact: true })
    .locator('li[data-native-dialog]');
  await expect(listed.first()).toBeVisible();
  const before = await listed.count();
  const allowed = ask(SESSIONS.search.id, { tool_name: 'Bash', tool_input: { command: long } });
  const chosen = ask(SESSIONS.cart.id, {
    tool_name: 'AskUserQuestion',
    tool_input: { questions: QUESTIONS.slice(0, 1) },
  });
  await expect(listed).toHaveCount(before + 2);

  // From To do, in the same tab, without the column; the header counts what To do lists.
  await page.getByRole('button', { name: 'More for To do' }).click();
  await page.getByRole('menuitem', { name: 'Answer one by one' }).click();
  await expect(page).toHaveURL(/\/panel$/);
  const panel = page.locator('[data-panel]');
  await expect(panel.getByRole('heading', { level: 1 })).toHaveText(`1 of ${before + 2} waiting`);
  await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Back' })).toBeVisible();
  // In a wide window Skip and Open stand under the card, not at the window's foot; in the small
  // one at its foot.
  const under = async () => {
    const card = await panel.locator('[data-panel-card]').boundingBox();
    const footer = await panel.locator('footer').boundingBox();
    if (!card || !footer) throw new Error('no card');
    return { gap: footer.y - card.y - card.height, foot: footer.y + footer.height };
  };
  await expect.poll(async () => (await under()).gap).toBeLessThanOrEqual(16);
  await page.setViewportSize({ width: 420, height: 560 });
  await expect.poll(async () => Math.round((await under()).foot)).toBe(560);
  // A 40 px bar, the session's card as in the list, what it asks, a 48 px foot.
  expect((await panel.locator('header').boundingBox())?.height).toBe(40);
  const who = panel.locator('[data-panel-session]');
  expect((await who.boundingBox())?.height).toBe(52);
  await expect(who.locator('[data-session-icon]')).toBeVisible();
  expect((await panel.locator('footer').boundingBox())?.height).toBe(48);

  const held = panel.locator('[data-panel-card]');
  /** The header with `n` that wait, whichever of them is shown. */
  const waiting = (n: number) => (n === 1 ? '1 waiting' : new RegExp(`^\\d+ of ${n} waiting$`));
  /** Skips, by the key, until the card with these words is the one shown. */
  const showing = async (words: string) => {
    for (let i = 0; i <= before + 2; i++) {
      if ((await held.textContent())?.includes(words)) return;
      const at = await panel.locator('[data-panel-session]').getAttribute('data-panel-session');
      await page.keyboard.press('s');
      await expect(panel.locator(`[data-panel-session="${at}"]`)).toHaveCount(0);
    }
    throw new Error(`never shown: ${words}`);
  };

  // The whole command is there, the card has the focus and none of its buttons does.
  await showing('and the end');
  await expect(held.locator('pre')).toHaveText(long);
  await expect(held).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(held.getByRole('button', { name: 'Allow once' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(420);
  const open = panel.getByRole('link', { name: 'Open', exact: true });
  await expect(open).toHaveAttribute('target', 'vitrine');
  await expect(open).toHaveAttribute('href', new RegExp(SESSIONS.search.id));

  // Its key allows it once it has stood for half a second, and the next one comes.
  // Longer than its box, the command is read to its end first: until then the key only reads on.
  const readOn = held.getByRole('button', { name: 'Read on' });
  await page.waitForTimeout(600);
  await expect(held.getByRole('button', { name: 'Allow once' }).locator('kbd')).toHaveCount(0);
  let presses = 0;
  while ((await readOn.count()) > 0 && presses < 60) {
    await page.keyboard.press('ControlOrMeta+Enter');
    presses++;
    await page.waitForTimeout(50);
  }
  expect(presses).toBeGreaterThan(3);
  // At its end the half second starts again.
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(held.locator('pre')).toHaveText(long);
  await page.waitForTimeout(600);
  await page.keyboard.press('ControlOrMeta+Enter');
  expect(await decision(allowed)).toEqual({ behavior: 'allow' });
  const said = panel.locator('[data-panel-said]');
  await expect(said).toContainText('Allowed once: echo one more word');
  await expect(panel.getByRole('heading', { level: 1 })).toHaveText(waiting(before + 1));
  // The line has its own place in the foot: the card stands where it stood without it.
  const cardTop = async () => (await held.boundingBox())?.y;
  const top = await cardTop();
  await expect(said).toHaveText('', { timeout: 10_000 });
  expect(await cardTop()).toBe(top);

  // A question, its options as rows.
  // Skipped to in the page itself, so the click comes as its card does: it picks nothing.
  const early = await page.evaluate(async () => {
    const drawn = async () => {
      for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
    };
    for (let i = 0; i < 20; i++) {
      const s = { key: 's', code: 'KeyS', bubbles: true, cancelable: true };
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', s));
      await drawn();
      const row = document.querySelector('[data-panel-card] [role="radio"]');
      if (!row) continue;
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      await drawn();
      return row.getAttribute('aria-checked');
    }
    return 'never shown';
  });
  expect(early).toBe('false');
  // Half a second later the same click counts.
  await page.waitForTimeout(600);
  await held.getByRole('radio', { name: /Blue/ }).click();
  await expect(held.getByRole('radio', { name: /Blue/ })).toHaveAttribute('aria-checked', 'true');
  await held.getByRole('button', { name: 'Send answers' }).click();
  expect(await decision(chosen)).toMatchObject({ behavior: 'allow' });
  await expect(said).toContainText('Answered: What is your favourite colour?');

  // One that comes while the page is open shows without a reload; answered elsewhere, it goes.
  const hook = httpRequest(new URL('/api/hooks/PermissionRequest', page.url()), {
    method: 'POST',
    headers: { 'X-Vitrine-Hook': secret, 'content-type': 'application/json' },
  });
  hook.on('error', () => {});
  hook.end(
    JSON.stringify(
      request(SESSIONS.search.id, { tool_name: 'Bash', tool_input: { command: 'pwd' } }),
    ),
  );
  await expect(panel.getByRole('heading', { level: 1 })).toHaveText(waiting(before + 1));
  await showing('pwd');
  hook.destroy();
  await expect(said).toHaveText('Answered elsewhere: pwd', { timeout: 10_000 });
  await expect(held.getByText('pwd')).toHaveCount(0);

  // Escape tells the desktop app's window; the page itself does nothing.
  await page.evaluate(() => {
    window.addEventListener('vitrine-panel-hide', () => {
      document.title = 'put away';
    });
  });
  await page.keyboard.press('Escape');
  await expect(page).toHaveTitle('put away');
  await expect(page).toHaveURL(/\/panel$/);
});
