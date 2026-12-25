// A session's tool calls as they happen (src/core/calls.ts, src/server/call-routes.ts): read from
// a transcript that grows between reads, a call without a result running (stopped once the
// session ends), a failed call, a subagent's calls under the Agent call that started it, the
// cursor answering only what is new, a transcript read from its end; the rule for browser use
// (src/core/browser-use.ts) on each kind of browser call and on look-alikes; and the endpoints,
// whose image read refuses an unknown call, an image that is not there and a transcript that
// leads outside Claude Code's projects folder; and a walk over more live sessions than are kept
// reading each of them once.
import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  browserStep,
  isBrowserCommand,
  isBrowserTool,
  snapshotLabels,
} from '../src/core/browser-use.ts';
import { callsBuilt, forgetCalls, MAIN_TAIL, sessionCalls, sessionNow } from '../src/core/calls.ts';
import { open } from '../src/core/db.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { SessionCallsResponse, SessionsNowResponse } from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-calls-')));
const claude = join(root, 'claude');
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = claude;

afterAll(() => rmSync(root, { recursive: true, force: true }));

const CWD = '/srv/shop';
const SID = 'c0ffee00-0000-4000-8000-000000000001';
const projectDir = join(claude, 'projects', encodeCwd(CWD));
const MAIN = join(projectDir, `${SID}.jsonl`);
const AGENTS = join(projectDir, SID, 'subagents');
const T0 = Date.UTC(2026, 11, 1, 9, 0);
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

/** A 1×1 PNG. */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5e2d5b40000000049454e44ae426082',
  'hex',
).toString('base64');

const use = (
  s: number,
  id: string,
  name: string,
  input: Record<string, unknown>,
  agentId?: string,
) =>
  JSON.stringify({
    parentUuid: 'x',
    isSidechain: agentId !== undefined,
    ...(agentId ? { agentId } : {}),
    message: {
      id: `msg_${id}`,
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id, name, input }],
    },
    type: 'assistant',
    timestamp: at(s),
  });
const result = (
  s: number,
  id: string,
  content: unknown,
  extra: { isError?: boolean; toolUseResult?: unknown } = {},
) =>
  JSON.stringify({
    parentUuid: 'x',
    type: 'user',
    message: {
      role: 'user',
      content: [
        { tool_use_id: id, type: 'tool_result', content, is_error: extra.isError ?? false },
      ],
    },
    timestamp: at(s),
    ...(extra.toolUseResult !== undefined ? { toolUseResult: extra.toolUseResult } : {}),
  });
const image = (type = 'image/png', data = PNG) => ({
  type: 'image',
  source: { type: 'base64', media_type: type, data },
});
/** Internal lines repeat tool blocks: they must never count. */
const blob = JSON.stringify({
  type: 'api-request-blob',
  message: { role: 'user', content: [{ type: 'tool_use', id: 'ghost', name: 'Bash', input: {} }] },
});
const lines = (...l: string[]) => `${l.join('\n')}\n`;

function writeLive(alive: boolean): void {
  const dir = join(claude, 'sessions');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'live.json');
  if (!alive) {
    rmSync(file, { force: true });
    return;
  }
  writeFileSync(
    file,
    JSON.stringify({ pid: process.pid, sessionId: SID, cwd: CWD, status: 'busy', startedAt: T0 }),
  );
}

function seedTranscripts(): void {
  rmSync(projectDir, { recursive: true, force: true });
  mkdirSync(AGENTS, { recursive: true });
  writeFileSync(
    MAIN,
    lines(
      use(0, 'b1', 'Bash', { command: 'git status --short', description: 'Show changes' }),
      blob,
      result(2, 'b1', ' M src/cart.ts'),
      use(3, 'e1', 'Edit', {
        file_path: '/srv/shop/src/cart.ts',
        old_string: 'a',
        new_string: 'b',
      }),
      result(4, 'e1', 'String to replace not found in file.', { isError: true }),
      use(5, 'ag1', 'Agent', {
        description: 'Check checkout in a browser',
        subagent_type: 'qa',
        prompt: 'x',
      }),
      use(6, 'r1', 'Read', { file_path: '/srv/shop/README.md' }),
    ),
  );
  writeFileSync(
    join(AGENTS, 'agent-q1.meta.json'),
    JSON.stringify({
      agentType: 'qa',
      description: 'Check checkout in a browser',
      toolUseId: 'ag1',
    }),
  );
  writeFileSync(
    join(AGENTS, 'agent-q1.jsonl'),
    lines(
      use(7, 's1', 'mcp__plugin_chrome-devtools-mcp_chrome-devtools__take_snapshot', {}, 'q1'),
      result(8, 's1', 'uid=1_0 RootWebArea "Shop"\n  uid=1_4 button "Pay now"'),
      use(
        9,
        'n1',
        'mcp__plugin_chrome-devtools-mcp_chrome-devtools__navigate_page',
        { type: 'url', url: 'http://127.0.0.1:4000/checkout' },
        'q1',
      ),
      result(10, 'n1', 'Successfully navigated'),
      use(11, 'c1', 'mcp__plugin_chrome-devtools-mcp_chrome-devtools__click', { uid: '1_4' }, 'q1'),
      result(12, 'c1', 'Successfully clicked'),
      use(13, 'p1', 'mcp__plugin_chrome-devtools-mcp_chrome-devtools__take_screenshot', {}, 'q1'),
      result(14, 'p1', [
        { type: 'text', text: 'Took a screenshot' },
        image(),
        image('image/svg+xml', 'PHN2Zz4='),
      ]),
    ),
  );
}

const read = (after = 0, live = true) =>
  sessionCalls(SID, after, { locate: () => MAIN, live, now: T0 + 60_000 });

beforeEach(() => {
  forgetCalls();
  seedTranscripts();
  writeLive(true);
});

describe('the calls of a transcript', () => {
  test('in order, with their state, what they act on and their result', () => {
    const answer = read();
    expect(answer.reset).toBe(true);
    expect(answer.cut).toBe(false);
    const byId = new Map(answer.calls.map((c) => [c.id, c]));
    expect([...byId.keys()]).toEqual(['b1', 'e1', 'ag1', 'r1', 's1', 'n1', 'c1', 'p1']);
    expect(byId.has('ghost')).toBe(false);
    const bash = byId.get('b1');
    expect(bash).toMatchObject({
      name: 'Bash',
      state: 'done',
      target: 'git status --short',
      note: 'Show changes',
      output: 'M src/cart.ts',
      at: T0,
      endAt: T0 + 2000,
      agent: null,
      browser: null,
    });
    expect(bash?.input).toContain('"command": "git status --short"');
    expect(byId.get('e1')).toMatchObject({ state: 'failed', target: '/srv/shop/src/cart.ts' });
    // No result yet: running while the session runs.
    expect(byId.get('r1')).toMatchObject({ state: 'running', endAt: null, output: null });
  });

  test("a subagent's calls name it, and it names the Agent call that started it", () => {
    const answer = read();
    expect(answer.agents).toEqual([
      { id: 'q1', parent: 'ag1', description: 'Check checkout in a browser', type: 'qa' },
    ]);
    const sub = answer.calls.filter((c) => c.agent === 'q1').map((c) => c.id);
    expect(sub).toEqual(['s1', 'n1', 'c1', 'p1']);
    expect(answer.calls.find((c) => c.id === 'ag1')).toMatchObject({
      note: 'qa',
      state: 'running',
    });
  });

  test('browser calls say what they did; a click names the element from the snapshot', () => {
    const calls = new Map(read().calls.map((c) => [c.id, c]));
    expect(calls.get('n1')?.browser).toEqual({
      action: 'open',
      url: 'http://127.0.0.1:4000/checkout',
      label: null,
    });
    expect(calls.get('c1')?.browser).toEqual({ action: 'click', url: null, label: 'Pay now' });
    expect(calls.get('p1')).toMatchObject({ images: 2, browser: { action: 'screenshot' } });
    expect(calls.get('b1')?.browser).toBe(null);
  });

  test('the cursor: only what is new or changed since, as the transcript grows', () => {
    const first = read();
    expect(read(first.seq).calls).toEqual([]);
    appendFileSync(MAIN, lines(use(20, 'w1', 'WebSearch', { query: 'coupon rounding' })));
    const second = read(first.seq);
    expect(second.reset).toBe(false);
    expect(second.calls.map((c) => [c.id, c.state])).toEqual([['w1', 'running']]);
    // A line still being written is read once it ends.
    const line = result(21, 'w1', 'Rounding is done once.');
    appendFileSync(MAIN, line.slice(0, 40));
    expect(read(second.seq).calls).toEqual([]);
    appendFileSync(MAIN, `${line.slice(40)}\n`);
    const third = read(second.seq);
    expect(third.calls.map((c) => [c.id, c.state, c.output])).toEqual([
      ['w1', 'done', 'Rounding is done once.'],
    ]);
    // A cursor from before a restart, or another session's, gets everything again.
    expect(read(1).reset).toBe(true);
    expect(read(third.seq + 10).reset).toBe(true);
  });

  test('when the session ends, calls with no result stopped', () => {
    const live = read();
    const ended = read(live.seq, false);
    expect(ended.calls.map((c) => [c.id, c.state])).toEqual([
      ['ag1', 'stopped'],
      ['r1', 'stopped'],
    ]);
  });

  test('a background subagent keeps its Agent call running until it finishes', () => {
    appendFileSync(
      MAIN,
      lines(
        result(15, 'ag1', [{ type: 'text', text: 'Async agent launched' }], {
          toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'q1' },
        }),
      ),
    );
    const running = read();
    expect(running.calls.find((c) => c.id === 'ag1')).toMatchObject({
      state: 'running',
      child: 'q1',
    });
    writeFileSync(
      join(AGENTS, 'agent-q1.meta.json'),
      JSON.stringify({ agentType: 'qa', toolUseId: 'ag1', finished: true }),
    );
    forgetCalls();
    const done = read();
    expect(done.calls.find((c) => c.id === 'ag1')).toMatchObject({
      state: 'done',
      endAt: T0 + 14_000,
    });
  });

  test('a large transcript is read from its end, and says earlier calls are left out', () => {
    const filler = JSON.stringify({ type: 'api-request', body: 'x'.repeat(64 * 1024) });
    const old = use(0, 'old', 'Bash', { command: 'echo old' });
    writeFileSync(
      MAIN,
      lines(old, ...Array.from({ length: Math.ceil(MAIN_TAIL / filler.length) + 2 }, () => filler)),
    );
    appendFileSync(MAIN, lines(use(30, 'new', 'Bash', { command: 'echo new' })));
    const answer = read();
    expect(answer.cut).toBe(true);
    expect(answer.calls.map((c) => c.id)).toContain('new');
    expect(answer.calls.map((c) => c.id)).not.toContain('old');
  });

  test('secrets in inputs and results are redacted', () => {
    appendFileSync(
      MAIN,
      lines(
        use(40, 'k1', 'Bash', {
          command: 'curl -H "Authorization: Bearer abcdefghijklmnop1234" https://api.example.com',
        }),
        result(41, 'k1', 'token=ghp_abcdefghijklmnopqrstuvwxyz0123456789'),
      ),
    );
    const call = read().calls.find((c) => c.id === 'k1');
    expect(call?.target).not.toContain('abcdefghijklmnop1234');
    expect(call?.input).not.toContain('abcdefghijklmnop1234');
    expect(call?.output).not.toContain('ghp_abcdefghij');
  });

  test('a session with no transcript here says so', () => {
    const answer = sessionCalls('nope', 0, { locate: () => null, live: false });
    expect(answer).toMatchObject({ missing: true, calls: [] });
  });
});

describe('what a live session does now', () => {
  test("its own newest running call, and a subagent's browser use", () => {
    const now = sessionNow(SID, () => MAIN);
    expect(now?.call).toMatchObject({ name: 'Read', state: 'running', browser: false });
    expect(now?.browserAt).toBe(T0 + 14_000);
    expect(now?.browserRunning).toBe(false);
    appendFileSync(
      join(AGENTS, 'agent-q1.jsonl'),
      lines(
        use(50, 'n2', 'mcp__playwright__browser_navigate', { url: 'https://example.com/' }, 'q1'),
      ),
    );
    forgetCalls();
    const browsing = sessionNow(SID, () => MAIN);
    expect(browsing?.browserRunning).toBe(true);
    expect(browsing?.browserAt).toBe(T0 + 50_000);
  });

  test('asked again it says the same as a first read, and a line written since shows', () => {
    forgetCalls();
    const first = sessionNow(SID, () => MAIN);
    // Past the time within which nothing is looked at again: the files are, and stand as they were.
    setSystemTime(new Date(Date.now() + 5000));
    try {
      const again = sessionNow(SID, () => MAIN);
      expect(JSON.stringify(again)).toBe(JSON.stringify(first));
      forgetCalls();
      expect(JSON.stringify(sessionNow(SID, () => MAIN))).toBe(JSON.stringify(first));
      appendFileSync(MAIN, lines(use(60, 'z1', 'Glob', { pattern: '*.ts' })));
      setSystemTime(new Date(Date.now() + 5000));
      expect(sessionNow(SID, () => MAIN)?.call).toMatchObject({ name: 'Glob', state: 'running' });
      // A subagent's file, read to its end before, grew.
      appendFileSync(
        join(AGENTS, 'agent-q1.jsonl'),
        lines(
          use(70, 'n3', 'mcp__playwright__browser_navigate', { url: 'https://example.com/' }, 'q1'),
        ),
      );
      setSystemTime(new Date(Date.now() + 5000));
      expect(sessionNow(SID, () => MAIN)?.browserAt).toBe(T0 + 70_000);
    } finally {
      setSystemTime();
    }
  });

  test('a walk over more live sessions than are kept reads each once', () => {
    const ids = Array.from(
      { length: 20 },
      (_, i) => `c0ffee00-0000-4000-8000-1000000000${String(i).padStart(2, '0')}`,
    );
    const file = (id: string) => join(projectDir, `${id}.jsonl`);
    for (const id of ids) copyFileSync(MAIN, file(id));
    const walk = () => {
      for (const id of ids) expect(sessionNow(id, () => file(id))).not.toBeNull();
    };
    walk();
    walk();
    walk();
    expect(callsBuilt()).toBe(ids.length);
    // Nobody asked for a minute: the cap lets the least recently asked go, and it is read again.
    setSystemTime(new Date(Date.now() + 61_000));
    try {
      sessionNow(ids[0]!, () => file(ids[0]!));
      expect(callsBuilt()).toBe(ids.length + 1);
    } finally {
      setSystemTime();
    }
  });
});

describe('the rule for browser use', () => {
  test('MCP tools of browser servers count; other servers do not, whatever their tool says', () => {
    for (const name of [
      'mcp__plugin_chrome-devtools-mcp_chrome-devtools__navigate_page',
      'mcp__chrome-devtools__take_screenshot',
      'mcp__playwright__browser_click',
      'mcp__puppeteer__puppeteer_navigate',
      'mcp__claude-in-chrome__computer',
      'mcp__Claude_Browser__navigate',
      'mcp__remote-devices__Claude_Browser__read_page',
      'mcp__browserbase__stagehand_act',
      'mcp__selenium__find_element',
    ]) {
      expect([name, isBrowserTool(name)]).toEqual([name, true]);
    }
    for (const name of [
      'Bash',
      'WebFetch',
      'mcp__github__get_file_contents',
      'mcp__datadog__get_rum_browser_sessions',
      'mcp__chromadb__query',
      'mcp__claude_ai_Google_Drive__search_files',
      'mcp__browsers', // no tool part
      'mcp__notes__open_browser_tab',
    ]) {
      expect([name, isBrowserTool(name)]).toEqual([name, false]);
    }
  });

  test('commands that run a browser count', () => {
    for (const command of [
      'vitrine shot http://localhost:4747 --title "Board"',
      '~/.local/bin/vitrine record --script qa.mjs',
      'cd /srv/shop && bunx playwright test tests/e2e/cart.e2e.ts --project=chromium',
      'npx -y @playwright/test test',
      'CI=1 timeout 120 npx playwright@1.48 test',
      '/tmp/scratch/run-locked bunx playwright test x.e2e.ts --workers=1',
      'scripts/with-lock npx playwright test',
      'node capture/run.mjs shot.json',
      'node scripts/qa-playwright.mjs',
      'python3 take_screenshot.py',
      `node -e "const { chromium } = require('playwright'); chromium.launch()"`,
      "node --input-type=module <<'EOF'\nimport { chromium } from 'playwright';\nconst b = await chromium.launch();\nEOF",
      "python3 - <<'EOF'\nfrom playwright.sync_api import sync_playwright\nEOF",
      '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --screenshot http://x',
      'chromium --headless --dump-dom https://example.com',
      'npx lighthouse https://example.com --output json',
      'shot-scraper https://example.com -o out.png',
      'agent-browser open https://example.com',
    ]) {
      expect([command, isBrowserCommand(command)]).toEqual([command, true]);
    }
  });

  test('commands that only mention one do not', () => {
    for (const command of [
      'grep -rn playwright src/',
      'cat playwright.config.ts',
      'rg "chromium.launch" capture/',
      'git commit -m "Run playwright in CI"',
      'echo vitrine shot',
      'vitrine ls',
      'vitrine shots',
      'bun add -d playwright',
      'npx playwright install chromium',
      'ls ~/Library/Caches/ms-playwright',
      "cat > shot.mjs <<'EOF'\nimport { chromium } from 'playwright';\nawait chromium.launch();\nEOF",
      'node scripts/render-icons.mjs',
      'which chromium',
      'bun run build:web',
      '/usr/bin/grep playwright notes.md',
      './scripts/check.sh --fast',
    ]) {
      expect([command, isBrowserCommand(command)]).toEqual([command, false]);
    }
  });

  test('steps: opened, clicked, typed into, a key, a screenshot; never the text typed', () => {
    const labels = new Map<string, string>();
    snapshotLabels('uid=2_1 textbox "Email"\n- button "Send" [ref=e7]', labels);
    const step = (name: string, input: Record<string, unknown>) =>
      browserStep(name, input, (id) => labels.get(id) ?? null);
    expect(step('mcp__playwright__browser_navigate', { url: 'https://example.com/a' })).toEqual({
      action: 'open',
      url: 'https://example.com/a',
      label: null,
    });
    expect(
      step('mcp__playwright__browser_click', { element: 'Send button', ref: 'e7' }),
    ).toMatchObject({
      action: 'click',
      label: 'Send button',
    });
    expect(step('mcp__playwright__browser_click', { ref: 'e7' })?.label).toBe('Send');
    const typed = step('mcp__chrome-devtools__fill', { uid: '2_1', value: 'me@example.com' });
    expect(typed).toEqual({ action: 'type', url: null, label: 'Email' });
    expect(JSON.stringify(typed)).not.toContain('me@example.com');
    expect(step('mcp__chrome-devtools__press_key', { key: 'Enter' })).toMatchObject({
      action: 'key',
      label: 'Enter',
    });
    expect(
      step('mcp__claude-in-chrome__computer', { action: 'left_click', coordinate: [1, 2] })?.action,
    ).toBe('click');
    expect(step('mcp__claude-in-chrome__computer', { action: 'screenshot' })?.action).toBe(
      'screenshot',
    );
    expect(step('mcp__chrome-devtools__navigate_page', { type: 'back' })).toMatchObject({
      action: 'open',
      label: 'back',
    });
    expect(step('Bash', { command: 'vitrine shot https://example.com/b --title B' })).toMatchObject(
      {
        action: 'command',
        url: 'https://example.com/b',
      },
    );
    expect(step('Bash', { command: 'ls' })).toBe(null);
    expect(step('mcp__github__create_issue', { title: 'x' })).toBe(null);
  });
});

describe('the endpoints', () => {
  const app = createApp({ db: open(), hub: new ChangeHub(1), webRoot: join(root, 'web') });
  const get = (path: string, headers: Record<string, string> = {}) =>
    app.request(path, { headers });

  test('the calls, and the cursor', async () => {
    const res = await get(`/api/sessions/${SID}/calls`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as SessionCallsResponse;
    expect(body.live).toBe(true);
    expect(body.calls.length).toBe(8);
    const again = (await (
      await get(`/api/sessions/${SID}/calls?after=${body.seq}`)
    ).json()) as SessionCallsResponse;
    expect(again.calls).toEqual([]);
  });

  test('what every live session does now', async () => {
    const body = (await (await get('/api/calls/now')).json()) as SessionsNowResponse;
    expect(Object.keys(body.sessions)).toEqual([SID]);
    expect(body.sessions[SID]?.call?.name).toBe('Read');
  });

  test("an image of a call's result, by call id and number", async () => {
    await get(`/api/sessions/${SID}/calls`);
    const res = await get(`/api/sessions/${SID}/calls/p1/images/0`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(Buffer.from(await res.arrayBuffer()).toString('base64')).toBe(PNG);
  });

  test('an unknown call, an image that is not there, one of another type, and odd ids are refused', async () => {
    for (const path of [
      `/api/sessions/${SID}/calls/nope/images/0`,
      `/api/sessions/${SID}/calls/b1/images/0`,
      `/api/sessions/${SID}/calls/p1/images/2`,
      `/api/sessions/${SID}/calls/p1/images/1`, // image/svg+xml
      `/api/sessions/${SID}/calls/p1/images/-1`,
      `/api/sessions/${SID}/calls/..%2F..%2Fsecret/images/0`,
      `/api/sessions/..%2F..%2Fetc/calls/p1/images/0`,
    ]) {
      expect([path, (await get(path)).status]).toEqual([path, 404]);
    }
  });

  test('a transcript that leads outside the projects folder is never read for an image', async () => {
    const outside = join(root, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(
      join(outside, 'agent-x1.jsonl'),
      lines(
        use(60, 'x1', 'mcp__playwright__browser_take_screenshot', {}, 'x1'),
        result(61, 'x1', [image()]),
      ),
    );
    rmSync(AGENTS, { recursive: true, force: true });
    symlinkSync(outside, AGENTS);
    forgetCalls();
    const calls = (await (await get(`/api/sessions/${SID}/calls`)).json()) as SessionCallsResponse;
    expect(calls.calls.find((c) => c.id === 'x1')?.images).toBe(1);
    expect((await get(`/api/sessions/${SID}/calls/x1/images/0`)).status).toBe(404);
  });

  // A name that is not this server's in Host: the gate refuses it first (tests/gate.test.ts).
  test("another site's page is refused", async () => {
    const path = `/api/sessions/${SID}/calls`;
    expect((await get(path, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await get(path, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await get('/api/calls/now', { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await get(`${path}/p1/images/0`, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await get(path, { Origin: 'http://localhost' })).status).toBe(200);
  });
});
