// A complete, deterministic store for the end-to-end test and for demos.
//
//   bun tests/e2e/seed.ts <dir>
//
// writes <dir>/vitrine (the store, VITRINE_HOME), <dir>/claude (a stand-in for
// Claude Code's folder, CLAUDE_CONFIG_DIR: live session files and transcripts)
// and <dir>/work (the projects' folders, one of them a git repository). Every
// session state, every item kind, every record kind, the work model and the
// transcript-derived views get data; the names are in fixture.ts. Nothing is
// read from the network or from the real ~/.claude. Times are relative to
// `now`, so the day and usage views always have something to show.
//
// Live sessions name a process that must be running for the server to keep
// them live: the e2e server passes a process it holds for the run; the command line uses
// pid 1, which always runs.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../../src/core/db.ts';
import { parsePullRequestUrl, parseWorkItemUrl } from '../../src/core/forge.ts';
import { recordFlag } from '../../src/core/heavy.ts';
import { encodeCwd, indexSession } from '../../src/core/indexer.ts';
import { ffmpeg } from '../../src/core/media.ts';
import { HOST } from '../../src/core/paths.ts';
import { createRecord, updateRecord } from '../../src/core/records.ts';
import { addRoutineRun, createRoutine, pauseRoutine } from '../../src/core/routines.ts';
import * as t from '../../src/core/schema.ts';
import { setSettings } from '../../src/core/settings.ts';
import { Slot } from '../../src/core/slot.ts';
import { DEFAULT_LIMITS, defaultConfig, writeConfig } from '../../src/core/slot-config.ts';
import * as store from '../../src/core/store.ts';
import { closeRun, openReview, recordVerdict } from '../../src/core/suggestion-review.ts';
import { createSuggestion, withdrawSuggestion } from '../../src/core/suggestions.ts';
import { DAY_MS, sweepTodo } from '../../src/core/todo.ts';
import { syncSession, upsertPullRequest, upsertWorkItem } from '../../src/core/work.ts';
import type { RecordKind, SuggestionOrigin, SuggestionTarget } from '../../src/shared/types.ts';
import { child } from '../run-cli.ts';
import {
  ACTIONS,
  BATCH,
  BRANCH,
  CART_AGENT,
  CART_GOAL,
  CART_ITEMS,
  CART_REPORT_START,
  CART_SECTIONS,
  CHANGED_FILE,
  CHECKOUT_ITEM,
  CHECKS,
  HUMAN_ACTION,
  INVOICE_ITEM,
  NOTE_BODY,
  OPEN_QUESTION,
  PLUGINS_SEED,
  PULL_REQUESTS,
  ROUTINES_SEED,
  SEEDED_SETTINGS,
  SESSIONS,
  SKILLS_SEED,
  SUGGESTIONS,
  TICKET_BOARD_SEED,
  TRASHED_ITEM,
  WORK_ITEMS,
} from './fixture.ts';

const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;
const HOUR = 60 * MINUTE;
const REPO_URL = 'https://github.com/example/shop';
const FALLBACK_CLIP = join(import.meta.dir, 'clip.webm');

export interface SeedOptions {
  /** The time everything is placed around. */
  now?: number;
  /** The process live sessions name; it must be running for them to stay live. */
  pid?: number;
  /** Make the video with ffmpeg when it is there (the default); false uses the stored clip. */
  ffmpeg?: boolean;
  /** The Jira site the sessions' tickets are of: the fake one's where a server asks it (server.ts). */
  jira?: string;
}

export interface Seeded {
  /** VITRINE_HOME */
  home: string;
  /** CLAUDE_CONFIG_DIR */
  claude: string;
  /** The projects' folders. */
  work: string;
  /** The shop repository the cart session works in. */
  repo: string;
  /** Item ids by fixture name. */
  items: Record<string, number>;
  /** Whether the video came from ffmpeg (false: the stored clip). */
  videoMade: boolean;
}

// ---------------------------------------------------------------- pictures

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const byte of data) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

type Rgb = readonly [number, number, number];

/** An 8-bit RGB PNG, each pixel from `paint`. */
export function png(width: number, height: number, paint: (x: number, y: number) => Rgb): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0; // no filter
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      raw.set([r, g, b], row + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB, deflate, no filter, no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const inside = (x: number, y: number, [x0, y0, x1, y1]: readonly number[]) =>
  x >= (x0 ?? 0) && x < (x1 ?? 0) && y >= (y0 ?? 0) && y < (y1 ?? 0);

/** A shop page drawn in boxes: a header, three cart lines and a total in `accent`. */
function shopScreen(accent: Rgb, lines = 3): Buffer {
  const rows = Array.from({ length: lines }, (_, i) => [24, 64 + i * 56, 456, 108 + i * 56]);
  return png(480, 300, (x, y) => {
    if (y < 40) return [32, 36, 48];
    if (inside(x, y, [300, 250, 456, 284])) return accent;
    for (const row of rows) {
      if (inside(x, y, [row[0] ?? 0, row[1] ?? 0, (row[0] ?? 0) + 44, row[3] ?? 0])) {
        return [200, 204, 214];
      }
      if (inside(x, y, row)) return [255, 255, 255];
    }
    return [243, 244, 247];
  });
}

/** A one-page PDF that says `text`. */
function pdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** An empty but valid zip archive: a file Vitrine shows as a plain download. */
const EMPTY_ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]);

// --------------------------------------------------------------- git

async function git(cwd: string, ...args: string[]): Promise<string> {
  const when = '2026-11-30T10:00:00Z';
  const r = await child(['git', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Shop Dev',
      GIT_AUTHOR_EMAIL: 'dev@example.org',
      GIT_COMMITTER_NAME: 'Shop Dev',
      GIT_COMMITTER_EMAIL: 'dev@example.org',
      GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_DATE: when,
    },
  });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.err}`);
  return r.out.trim();
}

function put(dir: string, path: string, content: string): void {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), content);
}

/** The shop repository: main, the cart branch one commit ahead, and an edit not committed. */
async function shopRepository(repo: string): Promise<string> {
  mkdirSync(repo, { recursive: true });
  await git(repo, 'init', '-q', '-b', 'main');
  await git(repo, 'remote', 'add', 'origin', `${REPO_URL}.git`);
  put(repo, 'README.md', '# Shop\n\nA demo shop.\n');
  // The shop's own skill, committed with it.
  const review = SKILLS_SEED.review;
  put(
    repo,
    `.claude/skills/${review.name}/SKILL.md`,
    `---\nname: ${review.name}\ndescription: ${review.description}\n---\n# Review\n\nGo through [the checklist](${review.file}) for every change.\n`,
  );
  put(repo, `.claude/skills/${review.name}/${review.file}`, `- ${review.fileText}\n`);
  put(
    repo,
    CHANGED_FILE,
    [
      'export interface Line { price: number; quantity: number }',
      '',
      'export function total(lines: Line[], coupon = 0): number {',
      '  const sum = lines.reduce((s, l) => s + l.price * l.quantity, 0);',
      '  return Math.round(sum * 100) / 100;',
      '}',
      '',
    ].join('\n'),
  );
  await git(repo, 'add', '-A');
  await git(repo, 'commit', '-q', '-m', 'Start the shop');
  await git(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
  await git(repo, 'checkout', '-q', '-b', BRANCH);
  put(
    repo,
    CHANGED_FILE,
    [
      'export interface Line { price: number; quantity: number }',
      '',
      '/** The cart total after the coupon, rounded once. */',
      'export function total(lines: Line[], coupon = 0): number {',
      '  const sum = lines.reduce((s, l) => s + l.price * l.quantity, 0);',
      '  return Math.round(Math.max(0, sum - coupon) * 100) / 100;',
      '}',
      '',
    ].join('\n'),
  );
  put(
    repo,
    'tests/cart.test.ts',
    "import { expect, test } from 'bun:test';\nimport { total } from '../src/cart.ts';\n\ntest('a removed coupon drops out of the total', () => {\n  expect(total([{ price: 10, quantity: 2 }], 5)).toBe(15);\n});\n",
  );
  await git(repo, 'add', '-A');
  await git(repo, 'commit', '-q', '-m', PULL_REQUESTS.cart.title);
  const sha = await git(repo, 'rev-parse', '--short', 'HEAD');
  put(repo, 'README.md', '# Shop\n\nA demo shop. The cart total follows coupons.\n');
  return sha;
}

// ---------------------------------------------------------------- transcripts

type Line = Record<string, unknown>;
interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

const usage = (input: number, output: number, cached = 0): Usage => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cached,
  cache_creation_input_tokens: Math.round(cached / 10),
});

/** Lines of one Claude Code transcript, modelled on Claude Code 2.1.33x. */
function conversation(sessionId: string, cwd: string, branch: string, start: number) {
  const lines: Line[] = [];
  const at = (minute: number) => new Date(start + minute * MINUTE).toISOString();
  let n = 0;
  const common = (minute: number) => ({
    parentUuid: null,
    isSidechain: false,
    userType: 'external',
    entrypoint: 'cli',
    cwd,
    sessionId,
    version: '2.1.330',
    gitBranch: branch,
    uuid: `${sessionId.slice(-4)}-${++n}`,
    timestamp: at(minute),
  });
  const assistant = (
    minute: number,
    block: Record<string, unknown>,
    tokens: Usage,
    model: string,
  ) => {
    lines.push({
      parentUuid: 'x',
      isSidechain: false,
      message: {
        model,
        id: `msg_${sessionId.slice(-4)}_${++n}`,
        type: 'message',
        role: 'assistant',
        content: [block],
        stop_reason: null,
        usage: tokens,
      },
      requestId: `req_${n}`,
      type: 'assistant',
      uuid: `${sessionId.slice(-4)}-${n}`,
      timestamp: at(minute),
      cwd,
      sessionId,
      gitBranch: branch,
    });
  };
  return {
    typed(minute: number, text: string) {
      lines.push({
        ...common(minute),
        type: 'user',
        promptId: `p${n}`,
        message: { role: 'user', content: text },
        origin: { kind: 'human' },
        promptSource: 'typed',
      });
    },
    said(
      minute: number,
      text: string,
      tokens = usage(1200, 240, 18_000),
      model = 'claude-opus-4-5',
    ) {
      assistant(minute, { type: 'text', text }, tokens, model);
    },
    tool(
      minute: number,
      id: string,
      name: string,
      input: Record<string, unknown>,
      tokens = usage(900, 120, 20_000),
    ) {
      assistant(
        minute,
        { type: 'tool_use', id, name, input, caller: { type: 'direct' } },
        tokens,
        'claude-opus-4-5',
      );
    },
    answer(minute: number, id: string, output: string, extra: Record<string, unknown> = {}) {
      const isError = extra.isError === true;
      const { isError: _, ...fields } = extra;
      lines.push({
        ...common(minute),
        type: 'user',
        message: {
          role: 'user',
          content: [{ tool_use_id: id, type: 'tool_result', content: output, is_error: isError }],
        },
        toolUseResult: isError ? `Error: ${output}` : output,
        sourceToolAssistantUUID: 'a',
        ...fields,
      });
    },
    turn(minute: number, ms: number) {
      lines.push({ ...common(minute), type: 'system', subtype: 'turn_duration', durationMs: ms });
    },
    text: () => lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
  };
}

type Conversation = ReturnType<typeof conversation>;

const ASKED = { decision: 'accept', grantScope: 'once', source: 'user_temporary' };
const taskCreated = (id: string, subject: string) => ({ toolUseResult: { task: { id, subject } } });
const taskMoved = (id: string, from: string, to: string) => ({
  toolUseResult: {
    success: true,
    taskId: id,
    updatedFields: ['status'],
    statusChange: { from, to },
  },
});

function cartConversation(c: Conversation, repo: string, sha: string): void {
  const pr = `${REPO_URL}/pull/${PULL_REQUESTS.cart.number}`;
  c.typed(
    0,
    `The cart total stays the same after removing a coupon (${WORK_ITEMS.cart.key}). Find out why and fix it.`,
  );
  c.said(1, 'Looking at how the cart computes its total first.');
  const tasks = [
    ['1', 'Reproduce the bug in a test', 'Reproducing the bug'],
    ['2', 'Recompute the total on the server', 'Recomputing the total'],
    ['3', 'Check checkout in the browser', 'Checking checkout'],
  ] as const;
  for (const [id, subject, activeForm] of tasks) {
    c.tool(2, `tc${id}`, 'TaskCreate', { subject, activeForm });
    c.answer(
      2,
      `tc${id}`,
      `Task #${id} created successfully: ${subject}`,
      taskCreated(id, subject),
    );
  }
  c.tool(3, 'tu1', 'TaskUpdate', { taskId: '1', status: 'in_progress' });
  c.answer(3, 'tu1', 'Updated task #1 status', taskMoved('1', 'pending', 'in_progress'));
  c.tool(4, 'b1', 'Bash', {
    command: 'bun test tests/cart.test.ts',
    description: 'Run the cart test',
  });
  c.answer(
    5,
    'b1',
    'tests/cart.test.ts:\n(fail) a removed coupon drops out of the total\n 0 pass\n 1 fail',
    {
      isError: true,
    },
  );
  c.tool(6, 'tu2', 'TaskUpdate', { taskId: '1', status: 'completed' });
  c.answer(6, 'tu2', 'Updated task #1 status', taskMoved('1', 'in_progress', 'completed'));
  c.tool(6, 'tu3', 'TaskUpdate', { taskId: '2', status: 'in_progress' });
  c.answer(6, 'tu3', 'Updated task #2 status', taskMoved('2', 'pending', 'in_progress'));
  c.tool(8, 'e1', 'Edit', {
    file_path: join(repo, CHANGED_FILE),
    old_string: 'return Math.round(sum * 100) / 100;',
    new_string: 'return Math.round(Math.max(0, sum - coupon) * 100) / 100;',
  });
  c.answer(8, 'e1', `The file ${join(repo, CHANGED_FILE)} has been updated.`);
  c.tool(10, 'b2', 'Bash', {
    command: 'bun test tests/cart.test.ts',
    description: 'Run the cart test',
  });
  c.answer(
    11,
    'b2',
    'tests/cart.test.ts:\n(pass) a removed coupon drops out of the total\n 1 pass\n 0 fail',
  );
  const question = {
    question: 'Keep the old cart endpoint for one release?',
    header: 'Endpoint',
    multiSelect: false,
    options: [
      { label: 'Keep it', description: 'Remove it in the next release' },
      { label: 'Drop it now' },
    ],
  };
  c.tool(12, 'q1', 'AskUserQuestion', { questions: [question] });
  c.answer(
    15,
    'q1',
    `Your questions have been answered: "${question.question}"="Keep it". You can now continue with these answers in mind.`,
    {
      toolUseResult: { questions: [question], answers: { [question.question]: 'Keep it' } },
      permissionDecision: ASKED,
    },
  );
  c.tool(16, 'b3', 'Bash', {
    command: `git commit -am "${PULL_REQUESTS.cart.title}"`,
    description: 'Commit the fix',
  });
  c.answer(
    17,
    'b3',
    `[${BRANCH} ${sha}] ${PULL_REQUESTS.cart.title}\n 2 files changed, 8 insertions(+), 1 deletion(-)`,
  );
  c.tool(18, 'b4', 'Bash', {
    command: `git push -u origin ${BRANCH}`,
    description: 'Push the branch',
  });
  c.answer(19, 'b4', `branch '${BRANCH}' set up to track 'origin/${BRANCH}'.`, {
    permissionDecision: ASKED,
  });
  c.tool(20, 'b5', 'Bash', {
    command: `gh pr create --title "${PULL_REQUESTS.cart.title}" --body "Fixes ${WORK_ITEMS.cart.key}"`,
    description: 'Open the pull request',
  });
  c.answer(21, 'b5', pr);
  c.tool(22, 'tu4', 'TaskUpdate', { taskId: '2', status: 'completed' });
  c.answer(22, 'tu4', 'Updated task #2 status', taskMoved('2', 'in_progress', 'completed'));
  c.tool(22, 'tu5', 'TaskUpdate', { taskId: '3', status: 'in_progress' });
  c.answer(22, 'tu5', 'Updated task #3 status', taskMoved('3', 'pending', 'in_progress'));
  c.said(
    24,
    [
      `${CART_REPORT_START}, after the coupon is removed, and rounded once.`,
      '',
      `- The bug: the total was computed in the browser before the coupon left the cart, so it kept the old discount.`,
      `- The fix: \`total()\` in \`${CHANGED_FILE}\` takes the coupon and never goes below zero; the cart API calls it on every change.`,
      `- Checked: \`tests/cart.test.ts\` failed before the fix and passes now. Pull request: ${pr}`,
    ].join('\n'),
    usage(4200, 900, 64_000),
  );
  c.turn(24, 24 * MINUTE);
  c.typed(40, 'Now check checkout in the browser, please.');
  c.said(
    41,
    'Opening checkout with the coupon applied.',
    usage(800, 60, 70_000),
    'claude-sonnet-4-5',
  );
  // A subagent drives the browser (cartBrowserAgent writes its transcript).
  c.tool(41, 'ag1', 'Agent', {
    description: CART_AGENT.description,
    subagent_type: 'general-purpose',
    prompt: 'Open checkout with a coupon applied, apply it and take a screenshot.',
  });
  c.answer(41, 'ag1', 'Checkout shows the coupon and the new total.', {
    toolUseResult: { status: 'completed', agentId: CART_AGENT.id, totalToolUseCount: 4 },
  });
}

/**
 * The cart session's subagent: a browser check through chrome-devtools (open, snapshot, click,
 * screenshot), its transcript and meta beside the session's, as Claude Code 2.1.33x writes them.
 */
function cartBrowserAgent(claude: string, s: SessionSeed): void {
  const dir = join(claude, 'projects', encodeCwd(s.cwd), s.id, 'subagents');
  mkdirSync(dir, { recursive: true });
  const at = (second: number) => new Date(s.start + 41 * MINUTE + second * 1000).toISOString();
  const devtools = (tool: string) => `mcp__plugin_chrome-devtools-mcp_chrome-devtools__${tool}`;
  const common = (second: number) => ({
    parentUuid: 'x',
    isSidechain: true,
    agentId: CART_AGENT.id,
    cwd: s.cwd,
    sessionId: s.id,
    timestamp: at(second),
  });
  const use = (second: number, id: string, name: string, input: Record<string, unknown>) => ({
    ...common(second),
    type: 'assistant',
    message: {
      id: `msg_${id}`,
      role: 'assistant',
      model: 'claude-opus-4-5',
      content: [{ type: 'tool_use', id, name, input }],
      usage: { input_tokens: 10, output_tokens: 10 },
    },
  });
  const result = (second: number, id: string, content: unknown) => ({
    ...common(second),
    type: 'user',
    message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content }] },
  });
  const lines = [
    use(2, 'cb1', devtools('navigate_page'), { type: 'url', url: CART_AGENT.page }),
    result(4, 'cb1', `Successfully navigated to ${CART_AGENT.page}.`),
    use(5, 'cb2', devtools('take_snapshot'), {}),
    result(6, 'cb2', 'uid=1_0 RootWebArea "Checkout"\n  uid=1_7 button "Apply coupon"'),
    use(8, 'cb3', devtools('click'), { uid: '1_7' }),
    result(9, 'cb3', 'Successfully clicked on the element.'),
    use(11, 'cb4', devtools('take_screenshot'), {}),
    result(13, 'cb4', [
      { type: 'text', text: 'Took a screenshot of the current page.' },
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/png',
          data: shopScreen([46, 160, 67]).toString('base64'),
        },
      },
    ]),
  ];
  writeFileSync(
    join(dir, `agent-${CART_AGENT.id}.jsonl`),
    lines.map((l) => `${JSON.stringify(l)}\n`).join(''),
  );
  writeFileSync(
    join(dir, `agent-${CART_AGENT.id}.meta.json`),
    JSON.stringify({
      agentType: 'general-purpose',
      description: CART_AGENT.description,
      toolUseId: 'ag1',
      finished: true,
    }),
  );
}

function checkoutConversation(c: Conversation): void {
  c.typed(0, `Add a gift message field to checkout (${WORK_ITEMS.checkout.key}).`);
  c.said(2, 'I will add the field to the checkout form and to the order API.');
  c.tool(4, 'e1', 'Edit', {
    file_path: '/srv/shop/src/checkout.ts',
    old_string: 'note: string',
    new_string: 'note: string; giftMessage?: string',
  });
  c.answer(4, 'e1', 'The file /srv/shop/src/checkout.ts has been updated.');
  c.tool(6, 'q1', 'AskUserQuestion', {
    questions: [
      {
        question: OPEN_QUESTION,
        header: 'Endpoint',
        multiSelect: false,
        options: [{ label: 'Keep it' }, { label: 'Remove it' }],
      },
    ],
  });
}

function shortConversation(c: Conversation, prompt: string, reply: string): void {
  c.typed(0, prompt);
  c.said(3, reply, usage(600, 80, 9000), 'claude-sonnet-4-5');
  c.turn(3, 3 * MINUTE);
}

// ---------------------------------------------------------------- the store

interface SessionSeed {
  id: string;
  name: string;
  cwd: string;
  status: 'busy' | 'waiting' | 'idle' | 'ended';
  start: number;
  /** Minutes the transcript spans. */
  minutes: number;
  waitingFor?: string;
}

function insertSession(db: Db, s: SessionSeed, branch: string | null): void {
  const end = s.start + s.minutes * MINUTE;
  db.insert(t.sessions)
    .values({
      id: s.id,
      name: s.name,
      cwd: s.cwd,
      project: store.deriveProject(s.cwd),
      status: s.status,
      waitingFor: s.waitingFor ?? null,
      host: HOST,
      branch,
      startedAt: s.start,
      updatedAt: end,
      endedAt: s.status === 'ended' ? end : null,
      statusAt: end,
    })
    .run();
  syncSession(db, s.id);
}

/** Skill files as Claude Code finds them: personal ones (one a link, one without a description) and a plugin's. */
function writeSkills(root: string, claude: string): void {
  const skills = join(claude, 'skills');
  const { notes, csv, linked, scratch, plugin } = SKILLS_SEED;
  put(
    skills,
    `${notes.name}/SKILL.md`,
    [
      '---',
      `name: ${notes.name}`,
      `description: ${notes.description}`,
      'when_to_use: When a version is tagged.',
      'argument-hint: "[version]"',
      'allowed-tools: Read Grep',
      '---',
      '# Release notes',
      '',
      `Start from [the template](${notes.file}), then add one line per pull request.`,
      `Keep the ${notes.bodyWord} section for what users must do.`,
      '',
    ].join('\n'),
  );
  put(skills, `${notes.name}/${notes.file}`, `${notes.fileText}\n\n- \n`);
  put(skills, `${notes.name}/examples/2-0.md`, '## What changed\n\n- Coupons\n');
  put(
    skills,
    `${csv.name}/SKILL.md`,
    `---\nname: ${csv.name}\ndescription: ${csv.description}\n---\nOne row per record.\n`,
  );
  put(skills, `${scratch.name}/SKILL.md`, 'Notes to self while working.\n');
  // Kept elsewhere and reached through a link.
  const kept = join(root, 'kept-skills', linked.name);
  put(kept, 'SKILL.md', `---\ndescription: ${linked.description}\n---\nSort them.\n`);
  symlinkSync(kept, join(skills, linked.name));
  // An installed plugin.
  const install = join(claude, 'plugins', 'cache', 'demo-market', plugin.name, '1.2.0');
  put(install, '.claude-plugin/plugin.json', JSON.stringify({ name: plugin.name }));
  put(
    install,
    `skills/${plugin.skill}/SKILL.md`,
    `---\ndescription: ${plugin.description}\n---\nRun the linter, then fix.\n`,
  );
  put(
    join(claude, 'plugins'),
    'installed_plugins.json',
    JSON.stringify({
      version: 2,
      plugins: {
        [`${plugin.name}@demo-market`]: [
          {
            scope: 'user',
            installPath: install,
            version: '1.2.0',
            lastUpdated: '2026-11-20T10:00:00Z',
          },
        ],
      },
    }),
  );
  // Turned on, as Claude Code's install writes it: a plugin no settings file names is off.
  put(
    claude,
    'settings.json',
    JSON.stringify({ enabledPlugins: { [`${plugin.name}@demo-market`]: true } }, null, 2),
  );
  writeMarketplace(root, claude);
}

/** The marketplace Claude Code knows: a local folder with its catalogue and two plugins. */
function writeMarketplace(root: string, claude: string): void {
  const { market, marketDescription, installed, offer } = PLUGINS_SEED;
  const { plugin } = SKILLS_SEED;
  const folder = join(root, 'marketplaces', market);
  put(
    folder,
    '.claude-plugin/marketplace.json',
    JSON.stringify(
      {
        name: market,
        description: marketDescription,
        owner: { name: 'Vitrine tests' },
        plugins: [
          {
            name: installed.name,
            source: `./plugins/${installed.name}`,
            description: plugin.description,
          },
          {
            name: offer.name,
            source: `./plugins/${offer.name}`,
            description: offer.description,
            author: { name: offer.author },
            category: 'monitoring',
          },
        ],
      },
      null,
      2,
    ),
  );
  const lint = join(folder, 'plugins', installed.name);
  put(
    lint,
    '.claude-plugin/plugin.json',
    JSON.stringify({ name: installed.name, version: installed.offered }),
  );
  put(
    lint,
    `skills/${plugin.skill}/SKILL.md`,
    `---\ndescription: ${plugin.description}\n---\nRun the linter, then fix.\n`,
  );
  const tide = join(folder, 'plugins', offer.name);
  put(tide, '.claude-plugin/plugin.json', JSON.stringify({ name: offer.name, version: '0.4.0' }));
  put(
    tide,
    `skills/${offer.skill}/SKILL.md`,
    `---\nname: ${offer.skill}\ndescription: ${offer.skillDescription}\n---\nRead the table.\n`,
  );
  put(
    tide,
    'hooks/hooks.json',
    JSON.stringify({
      hooks: { [offer.hookEvent]: [{ hooks: [{ type: 'command', command: offer.hookCommand }] }] },
    }),
  );
  const [command = '', ...args] = offer.serverCommand.split(' ');
  put(tide, '.mcp.json', JSON.stringify({ mcpServers: { [offer.server]: { command, args } } }));
  put(tide, 'README.md', `# ${offer.name}\n\nKeeps an eye on the tide.\n`);
  put(
    join(claude, 'plugins'),
    'known_marketplaces.json',
    JSON.stringify({
      [market]: {
        source: { source: 'directory', path: folder },
        installLocation: folder,
        lastUpdated: '2026-12-01T09:00:00.000Z',
      },
    }),
  );
}

function writeTranscript(claude: string, s: SessionSeed, c: Conversation): void {
  const dir = join(claude, 'projects', encodeCwd(s.cwd));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${s.id}.jsonl`), c.text());
}

/** Claude Code's live session file, which the server reads for working, waiting and idle. */
function writeLive(claude: string, s: SessionSeed, pid: number): void {
  const dir = join(claude, 'sessions');
  mkdirSync(dir, { recursive: true });
  const end = s.start + s.minutes * MINUTE;
  writeFileSync(
    join(dir, `${s.id}.json`),
    JSON.stringify({
      pid,
      sessionId: s.id,
      cwd: s.cwd,
      startedAt: s.start,
      updatedAt: end,
      statusUpdatedAt: end,
      status: s.status,
      ...(s.waitingFor ? { waitingFor: s.waitingFor } : {}),
    }),
  );
}

function record(db: Db, sessionId: string, kind: RecordKind, fields: Record<string, unknown>) {
  const made = createRecord(db, sessionId, { kind, ...fields }, 'agent');
  if (!made) throw new Error(`no session ${sessionId} for a ${kind} record`);
  return made;
}

/** Title, state and the rest a provider would have filled in, written directly. */
function workItem(db: Db, url: string, fields: Partial<typeof t.workItems.$inferInsert>): string {
  const address = parseWorkItemUrl(url);
  if (!address) throw new Error(`not a work item URL: ${url}`);
  const row = upsertWorkItem(db, address);
  const now = Date.now();
  db.update(t.workItems)
    .set({ ...fields, fetchedAt: now, syncAttemptAt: now })
    .where(eq(t.workItems.id, row.id))
    .run();
  return row.id;
}

function pullRequest(
  db: Db,
  url: string,
  fields: Partial<typeof t.pullRequests.$inferInsert>,
): void {
  const address = parsePullRequestUrl(url);
  if (!address) throw new Error(`not a pull request URL: ${url}`);
  const row = upsertPullRequest(db, address);
  const now = Date.now();
  db.update(t.pullRequests)
    .set({ ...fields, fetchedAt: now, syncAttemptAt: now })
    .where(eq(t.pullRequests.id, row.id))
    .run();
}

/**
 * Seeds a store under `root`. Points VITRINE_HOME and CLAUDE_CONFIG_DIR at
 * it (the store's functions read them), so call it in a process of its own.
 */
export async function seed(
  root: string,
  {
    now = Date.now(),
    pid = 1,
    ffmpeg: useFfmpeg = true,
    jira = 'https://example.atlassian.net',
  }: SeedOptions = {},
): Promise<Seeded> {
  const home = join(root, 'vitrine');
  const claude = join(root, 'claude');
  const work = join(root, 'work');
  if (existsSync(join(home, 'vitrine.db'))) throw new Error(`${home} already holds a store`);
  process.env.VITRINE_HOME = home;
  process.env.CLAUDE_CONFIG_DIR = claude;
  for (const dir of [home, claude, work]) mkdirSync(dir, { recursive: true });
  writeSkills(root, claude);

  const repo = join(work, 'shop');
  const sha = await shopRepository(repo);
  const catalog = join(work, 'catalog');
  mkdirSync(catalog, { recursive: true });
  const media = mkdtempSync(join(tmpdir(), 'vitrine-seed-'));

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const sessions: Record<keyof typeof SESSIONS, SessionSeed> = {
    cart: { ...SESSIONS.cart, cwd: repo, status: 'busy', start: now - 3 * HOUR, minutes: 41 },
    checkout: {
      ...SESSIONS.checkout,
      cwd: repo,
      status: 'waiting',
      start: now - 90 * MINUTE,
      minutes: 6,
      waitingFor: OPEN_QUESTION,
    },
    search: { ...SESSIONS.search, cwd: catalog, status: 'idle', start: now - 5 * HOUR, minutes: 3 },
    invoices: {
      ...SESSIONS.invoices,
      cwd: repo,
      status: 'ended',
      start: today.getTime() - 10 * HOUR,
      minutes: 3,
    },
    shipping: {
      ...SESSIONS.shipping,
      cwd: repo,
      status: 'ended',
      start: now - 6 * HOUR,
      minutes: 3,
    },
  };

  const db = open();
  const items: Record<string, number> = {};
  let videoMade = false;
  try {
    // Sessions, their transcripts and the live files of those still running.
    insertSession(db, sessions.cart, BRANCH);
    for (const key of ['checkout', 'search', 'invoices', 'shipping'] as const) {
      insertSession(db, sessions[key], key === 'search' ? null : 'main');
    }
    const talk = (s: SessionSeed, branch: string) => conversation(s.id, s.cwd, branch, s.start);
    const cart = talk(sessions.cart, BRANCH);
    cartConversation(cart, repo, sha);
    const checkout = talk(sessions.checkout, 'main');
    checkoutConversation(checkout);
    const search = talk(sessions.search, 'main');
    shortConversation(
      search,
      'Product search takes two seconds. Make it faster.',
      'Looking at the query plan of the product search.',
    );
    const invoices = talk(sessions.invoices, 'main');
    invoices.typed(0, 'Export the invoices of a month as CSV.');
    // The owner ran a skill by name.
    const csv = SKILLS_SEED.csv.name;
    invoices.typed(
      1,
      `<command-message>${csv}</command-message>\n<command-name>/${csv}</command-name>`,
    );
    invoices.said(
      3,
      'Added an export button that writes one CSV row per invoice.',
      usage(600, 80, 9000),
      'claude-sonnet-4-5',
    );
    invoices.turn(3, 3 * MINUTE);
    const shipping = talk(sessions.shipping, 'main');
    shipping.typed(0, `Review pull request #${PULL_REQUESTS.shipping.number}.`);
    // Claude picked the shop's review skill.
    const review = SKILLS_SEED.review.name;
    shipping.tool(1, 'sk1', 'Skill', { skill: review });
    shipping.answer(1, 'sk1', `Launching skill: ${review}`, {
      toolUseResult: { success: true, commandName: review },
    });
    shipping.said(
      3,
      'The weight brackets overlap at 5 kg; asked for a fix.',
      usage(600, 80, 9000),
      'claude-sonnet-4-5',
    );
    shipping.turn(3, 3 * MINUTE);
    const conversations = { cart, checkout, search, invoices, shipping };
    for (const key of Object.keys(sessions) as (keyof typeof sessions)[]) {
      writeTranscript(claude, sessions[key], conversations[key]);
      if (key === 'cart') cartBrowserAgent(claude, sessions[key]);
      if (sessions[key].status !== 'ended') writeLive(claude, sessions[key], pid);
    }

    // The work model: tickets, pull requests and their states.
    workItem(db, `${jira}/browse/${WORK_ITEMS.cart.key}`, {
      title: WORK_ITEMS.cart.title,
      state: 'In Progress',
      stateCategory: 'in_progress',
      type: 'Bug',
    });
    workItem(db, `${jira}/browse/${WORK_ITEMS.checkout.key}`, {
      title: WORK_ITEMS.checkout.title,
      state: 'To Do',
      stateCategory: 'todo',
      type: 'Story',
    });
    workItem(db, `${REPO_URL}/issues/12`, {
      title: WORK_ITEMS.invoices.title,
      state: 'closed',
      stateCategory: 'done',
      type: 'Issue',
    });
    const prs = {
      cart: {
        state: 'open',
        ciState: 'passed',
        reviewState: 'review_required',
        sourceBranch: BRANCH,
      },
      invoices: {
        state: 'merged',
        ciState: 'passed',
        reviewState: 'approved',
        sourceBranch: 'feat/invoice-csv',
      },
      shipping: {
        state: 'open',
        ciState: 'failed',
        reviewState: 'changes_requested',
        sourceBranch: 'feat/shipping-weight',
      },
    } as const;
    for (const key of ['cart', 'invoices', 'shipping'] as const) {
      const { number, title } = PULL_REQUESTS[key];
      pullRequest(db, `${REPO_URL}/pull/${number}`, { title, targetBranch: 'main', ...prs[key] });
    }
    store.setSession(db, SESSIONS.cart.id, {
      ticket: WORK_ITEMS.cart.key,
      prUrl: `${REPO_URL}/pull/${PULL_REQUESTS.cart.number}`,
    });
    store.setSession(db, SESSIONS.checkout.id, { ticket: WORK_ITEMS.checkout.key });
    store.setSession(db, SESSIONS.invoices.id, {
      ticket: WORK_ITEMS.invoices.key,
      prUrl: `${REPO_URL}/pull/${PULL_REQUESTS.invoices.number}`,
      summary: 'Invoices export as CSV from the billing page; merged.',
    });
    store.setSession(db, SESSIONS.shipping.id, {
      prUrl: `${REPO_URL}/pull/${PULL_REQUESTS.shipping.number}`,
    });
    store.setTaskType(db, SESSIONS.cart.id, 'bugfix', 'agent');
    store.setTaskType(db, SESSIONS.checkout.id, 'feature', 'classifier');
    store.setTaskType(db, SESSIONS.invoices.id, 'feature', 'owner');

    // Items of every kind.
    const file = (name: string, content: Buffer | string) => {
      const path = join(media, name);
      writeFileSync(path, content);
      return path;
    };
    const add = async (sessionId: string, input: store.NewItem) => {
      const id = await store.addItem(db, sessionId, input);
      if (input.title) items[input.title] = id;
      return id;
    };
    const itemId = (title: string) => {
      const id = items[title];
      if (id === undefined) throw new Error(`no item ${title}`);
      return id;
    };
    const cartId = SESSIONS.cart.id;
    await add(cartId, {
      kind: 'image',
      title: CART_ITEMS.before,
      caption: 'The total keeps the coupon after it is removed.',
      section: CART_SECTIONS.before,
      src: file('cart-before.png', shopScreen([214, 69, 65])),
    });
    await add(cartId, {
      kind: 'image',
      title: CART_ITEMS.after,
      caption: 'The total drops back once the coupon is gone.',
      section: CART_SECTIONS.after,
      src: file('cart-after.png', shopScreen([46, 160, 67])),
    });
    const video = join(media, 'removing-a-coupon.webm');
    videoMade =
      useFfmpeg &&
      (await ffmpeg([
        '-f',
        'lavfi',
        '-i',
        // a recording's look: the page, and the subtitle band above it
        'testsrc2=size=320x180:rate=15:duration=3,pad=320:204:0:24:color=0x1c1c1e',
        '-c:v',
        'libvpx',
        '-b:v',
        '200k',
        '-pix_fmt',
        'yuv420p',
        '-an',
        video,
      ])) &&
      existsSync(video);
    if (!videoMade) copyFileSync(FALLBACK_CLIP, video);
    await add(cartId, {
      kind: 'video',
      title: CART_ITEMS.video,
      caption: 'Apply the coupon, remove it, watch the total.',
      section: CART_SECTIONS.flow,
      src: video,
      meta: {
        chapters: [
          { t: 0, label: 'Coupon applied' },
          { t: 1, label: 'Coupon removed' },
        ],
        viewport: { width: 320, height: 180 },
        // the fallback clip has no band
        band: videoMade ? 24 : null,
        browser: 'chromium',
      },
    });
    await add(cartId, {
      kind: 'diagram',
      title: CART_ITEMS.diagram,
      section: CART_SECTIONS.flow,
      body: [
        'flowchart LR',
        '  Browser -->|remove coupon| API[Cart API]',
        '  API --> Totals[Recompute the total]',
        '  Totals --> Orders[(Orders)]',
      ].join('\n'),
    });
    await add(cartId, {
      kind: 'text',
      title: CART_ITEMS.log,
      src: file(
        'cart-api.log',
        [
          '10:02:11 PATCH /api/cart/42 {"coupon":null} 200 12ms',
          '10:02:11 cart 42 total 20.00 -> 20.00 (stale)',
          '10:14:37 PATCH /api/cart/42 {"coupon":null} 200 9ms',
          '10:14:37 cart 42 total 15.00 -> 20.00',
          '',
        ].join('\n'),
      ),
    });
    await add(cartId, {
      kind: 'link',
      title: CART_ITEMS.link,
      url: `${REPO_URL}/pull/${PULL_REQUESTS.cart.number}`,
    });
    await add(cartId, { kind: 'note', title: CART_ITEMS.note, body: NOTE_BODY });

    await add(SESSIONS.checkout.id, {
      kind: 'image',
      title: CHECKOUT_ITEM,
      caption: 'The new field under the address.',
      src: file('gift-message.png', shopScreen([66, 99, 235], 2)),
    });

    const invoicesId = SESSIONS.invoices.id;
    await add(invoicesId, {
      kind: 'text',
      title: INVOICE_ITEM,
      src: file(
        'invoices.csv',
        'number,date,total\nINV-1001,2026-11-02,120.00\nINV-1002,2026-11-03,45.50\n',
      ),
    });
    await add(invoicesId, {
      kind: 'pdf',
      title: 'Invoice as PDF',
      src: file('invoice.pdf', pdf('Invoice INV-1001')),
    });
    await add(invoicesId, {
      kind: 'html',
      title: 'Export page',
      src: file(
        'export.html',
        '<!doctype html><title>Export</title><h1>Export invoices</h1><button>CSV</button>\n',
      ),
    });
    await add(invoicesId, {
      kind: 'file',
      title: 'Export settings',
      src: file('export-settings.zip', EMPTY_ZIP),
    });
    const trashed = await add(invoicesId, {
      kind: 'image',
      title: TRASHED_ITEM,
      src: file('old-export.png', shopScreen([120, 120, 120], 1)),
    });
    store.trashItem(db, trashed);

    // Records of every kind.
    record(db, cartId, 'goal', { text: CART_GOAL });
    const met = record(db, cartId, 'criterion', {
      text: 'The total drops by the coupon amount',
      state: 'met',
      evidence: [itemId(CART_ITEMS.after)],
    });
    record(db, cartId, 'criterion', { text: 'Checkout shows the new total' });
    record(db, cartId, 'decision', {
      text: 'Recompute the total on the server',
      why: 'One source of truth for prices',
      rejected: [{ option: 'Patch the total in the browser', why: 'It drifts from the server' }],
    });
    // Checks: the test failed first, then passed; a browser check with steps and a line for
    // the owner; something not checked. The invoices' export ran and waits for the owner.
    record(db, cartId, 'verification', {
      text: CHECKS.test,
      method: 'test',
      state: 'failed',
      command: CHECKS.command,
      notes: 'Before the fix: the total stays 42.00',
    });
    record(db, cartId, 'verification', {
      text: CHECKS.browser,
      method: 'browser',
      state: 'passed',
      evidence: [itemId(CART_ITEMS.video)],
      at: CHECKS.at,
      steps: [...CHECKS.steps],
      expect: CHECKS.expect,
      checkYourself: CHECKS.yourself,
      meets: [met.id],
    });
    record(db, cartId, 'verification', {
      text: CHECKS.test,
      method: 'test',
      state: 'passed',
      command: CHECKS.command,
    });
    record(db, cartId, 'verification', {
      text: CHECKS.notChecked,
      notVerified: true,
      why: CHECKS.why,
    });
    record(db, invoicesId, 'verification', {
      text: CHECKS.invoices,
      method: 'command',
      state: 'passed',
      command: 'bun run export -- --month 2026-03',
      checkYourself: CHECKS.invoicesYourself,
    });
    setSettings(db, SEEDED_SETTINGS);
    // Every seeded session started once checks said how, so their cards show it.
    db.update(t.settings)
      .set({ value: String(now - 30 * DAY_MS) })
      .where(eq(t.settings.key, 'checksSince'))
      .run();
    record(db, cartId, 'untracked', {
      text: 'Cleared the cart cache on staging',
      target: 'service',
      where: 'staging: cache keys cart:*',
      undo: 'Nothing to undo; the cache fills again',
    });
    const asked = record(db, cartId, 'question', {
      text: 'Keep the old cart endpoint for one release?',
      defaultAction: 'Keep it for one release',
      state: 'answered',
      answer: 'Keep it',
    });
    record(db, cartId, 'human', {
      text: HUMAN_ACTION,
      category: 'approved',
      asked: true,
      relatesTo: asked.id,
    });
    record(db, SESSIONS.checkout.id, 'goal', { text: 'Shoppers can add a gift message' });
    record(db, SESSIONS.checkout.id, 'question', {
      text: OPEN_QUESTION,
      defaultAction: 'Keep it for one release',
    });
    // Action items: the cart's changed once (two versions), the checkout's waits on a message,
    // and the invoices' was left alone past the expiry and has expired.
    const reply = record(db, cartId, 'action', {
      text: ACTIONS.cart.title,
      actionKind: 'comment',
      where: 'https://github.com/example/shop/pull/7',
      key: ACTIONS.cart.key,
      draft: ACTIONS.cart.first,
    });
    updateRecord(db, reply.id, { draft: ACTIONS.cart.draft }, 'agent');
    record(db, SESSIONS.checkout.id, 'action', {
      text: ACTIONS.checkout.title,
      actionKind: 'message',
      to: ACTIONS.checkout.to,
      draft: ACTIONS.checkout.draft,
    });
    createRecord(db, invoicesId, { kind: 'action', text: ACTIONS.expired.title }, 'agent', {
      now: now - 40 * DAY_MS,
    });
    sweepTodo(db, now);

    // The heavy slot, on, two at once: the cart's session holds slot 1 for a build, the search's
    // slot 2 for a dev server, and the checkout's waits. All have the server's pid, so they stay;
    // a day without heavy work before the reaper ends a hold.
    writeConfig({
      ...defaultConfig(),
      enabled: true,
      count: 2,
      limits: { ...DEFAULT_LIMITS, idleEmptyMinutes: 24 * 60 },
    });
    const slot = new Slot();
    slot.request(
      { session: SESSIONS.cart.id, label: 'shop', cwd: repo, pid },
      { kind: 'build', phrase: 'a build' },
      'npm run build',
    );
    slot.request(
      { session: SESSIONS.search.id, label: 'shop', cwd: repo, pid },
      { kind: 'server', phrase: 'a dev server' },
      'npm run dev',
    );
    slot.enqueue({ session: SESSIONS.checkout.id, label: 'shop', cwd: repo, pid }, pid);
    slot.close();

    // What the transcripts say: activity, plan, decisions, report, usage.
    for (const s of Object.values(sessions)) indexSession(db, s.id, s.cwd);

    // A session that used far more than usual: its heavy-use flag and Inbox notification as the
    // rule records them (src/core/heavy.ts). The seed holds too few sessions for the rule itself
    // to compare, so its figures are given.
    recordFlag(
      db,
      {
        sessionId: SESSIONS.shipping.id,
        agentId: '',
        kind: null,
        label: null,
        cost: 4.2,
        workMs: 3 * MINUTE,
        usual: { quartile: 1, cost: 1, perHour: null, sessions: 12, of: 'project' },
        step: 1,
        factor: 4.2,
      },
      null,
      now,
    );

    // Routines (the Routines page): a session routine whose next run is a day away, with two
    // past runs; a script that paused itself after three failed runs; a session's proposal, on
    // demand. None comes due while the specs run, so the scheduler starts nothing.
    const dailyReview = createRoutine(
      db,
      {
        name: ROUTINES_SEED.review.name,
        action: 'start',
        prompt: ROUTINES_SEED.review.prompt,
        cwd: repo,
        when: {
          kind: 'repeat',
          first: Math.ceil((now + 20 * HOUR) / MINUTE) * MINUTE,
          repeat: { unit: 'day', n: 1 },
        },
        createdBy: 'owner',
        createdVia: 'page',
      },
      now - 3 * 24 * HOUR,
    );
    for (const r of ROUTINES_SEED.review.runs) {
      const startedAt = now - r.hoursAgo * HOUR;
      addRoutineRun(db, {
        routineId: dailyReview.id,
        trigger: 'schedule',
        dueAt: startedAt,
        startedAt,
        endedAt: startedAt + r.workMinutes * MINUTE,
        outcome: r.outcome,
        why: r.why,
        workMs: r.workMinutes * MINUTE,
        spendBase: 0,
        spendEnd: r.spendUsd,
      });
    }
    const backup = createRoutine(
      db,
      {
        name: ROUTINES_SEED.backup.name,
        action: 'run',
        command: ROUTINES_SEED.backup.command,
        cwd: repo,
        when: { kind: 'demand' },
        createdBy: 'owner',
        createdVia: 'command',
      },
      now - 5 * 24 * HOUR,
    );
    for (const days of [3, 2, 1]) {
      const startedAt = now - days * 24 * HOUR;
      addRoutineRun(db, {
        routineId: backup.id,
        trigger: 'now',
        dueAt: startedAt,
        startedAt,
        endedAt: startedAt + MINUTE,
        outcome: 'failed',
        why: ROUTINES_SEED.backup.why,
        exitCode: 1,
        output: ROUTINES_SEED.backup.output,
      });
    }
    pauseRoutine(db, backup.id, 'failures', now - 24 * HOUR);
    db.update(t.routines).set({ failures: 3 }).where(eq(t.routines.id, backup.id)).run();
    createRoutine(
      db,
      {
        name: ROUTINES_SEED.proposal.name,
        action: 'start',
        prompt: ROUTINES_SEED.proposal.prompt,
        cwd: repo,
        when: { kind: 'demand' },
        createdBy: 'session',
        createdByRef: SESSIONS.cart.id,
        createdVia: 'command',
        state: 'proposed',
      },
      now - HOUR,
    );

    // Times as the transcripts have them (adding items moved them to now), and
    // the sessions the owner has already seen: all but the cart and checkout.
    // Improvements: the cart session's two, the checkout session's duplicate of the first, the
    // invoices session's withdrawn one and Vitrine's own.
    const projectOf = (id: string) =>
      db.select({ p: t.sessions.projectId }).from(t.sessions).where(eq(t.sessions.id, id)).get()
        ?.p ?? null;
    const suggest = (
      sessionId: string | null,
      s: {
        text: string;
        what: string;
        why: string;
        target: SuggestionTarget;
        scope?: string;
        from: readonly SuggestionOrigin[];
      },
      minutesAgo: number,
    ) =>
      createSuggestion(
        db,
        {
          source: sessionId ? 'session' : 'vitrine',
          sessionId,
          projectId: projectOf(sessionId ?? SESSIONS.cart.id),
          target: s.target,
          scope: s.scope ?? null,
          text: s.text,
          what: s.what,
          why: s.why,
          from: [...s.from],
        },
        now - minutesAgo * MINUTE,
      );
    // The shop's tickets board as it was last read, three hours ago: an issue GitHub does not have
    // any more (the next reading finds it gone).
    const shopProject = projectOf(SESSIONS.cart.id);
    if (!shopProject) throw new Error('the shop is no project');
    const { number: goneIssue, title: goneTitle } = TICKET_BOARD_SEED.gone;
    db.insert(t.boardReads)
      .values({
        projectId: shopProject,
        source: 'github',
        scope: 'github.com/example/shop',
        readAt: now - 3 * HOUR,
        triedAt: now - 3 * HOUR,
        total: 1,
      })
      .run();
    db.insert(t.boardTickets)
      .values({
        projectId: shopProject,
        source: 'github',
        ref: `github.com/example/shop#${goneIssue}`,
        key: `#${goneIssue}`,
        title: goneTitle,
        url: `${REPO_URL}/issues/${goneIssue}`,
        kind: 'Issue',
        state: 'open',
        stateCategory: 'todo',
        updatedAt: now - 50 * HOUR,
        readAt: now - 3 * HOUR,
      })
      .run();
    // A reviewer's batch of three proposed changes, filed and judged two days ago, before the
    // others exist, so that it takes only these (docs/improvements.md, "Deciding").
    const judged = [
      { row: suggest(SESSIONS.checkout.id, BATCH.plain, 3 * DAY_MINUTES), b: BATCH.plain },
      { row: suggest(SESSIONS.invoices.id, BATCH.weakens, 3 * DAY_MINUTES - 10), b: BATCH.weakens },
      { row: suggest(null, BATCH.vitrine, 3 * DAY_MINUTES - 20), b: BATCH.vitrine },
    ];
    const reviewed = openReview(db, { trigger: 'owner' }, now - 2 * DAY_MINUTES * MINUTE);
    if ('error' in reviewed) throw new Error(reviewed.error);
    judged.forEach(({ row, b }, i) => {
      const v = recordVerdict(
        db,
        reviewed.run.id,
        {
          ids: [row.id],
          verdict: 'accept',
          topic: ['browser-per-check', 'suite-on-request', 'subagent-model'][i] ?? 'topic',
          reason: 'A gap another session would hit on other work.',
          draft: {
            target: b.target,
            heading: b.heading,
            replaces: 'replaces' in b ? b.replaces : null,
            text: b.draft,
            tokens: 14,
          },
        },
        now - 2 * DAY_MINUTES * MINUTE + MINUTE,
      );
      if ('error' in v) throw new Error(v.error);
    });
    closeRun(
      db,
      reviewed.run.id,
      { outcome: 'done', turns: 5, toolCalls: 9, costUsd: 0.42 },
      now - 2 * DAY_MINUTES * MINUTE + 4 * MINUTE,
    );

    suggest(SESSIONS.cart.id, SUGGESTIONS.tests, 50);
    suggest(SESSIONS.cart.id, SUGGESTIONS.skill, 40);
    suggest(SESSIONS.checkout.id, SUGGESTIONS.tests, 30);
    const withdrawn = suggest(SESSIONS.invoices.id, SUGGESTIONS.withdrawn, 20);
    withdrawSuggestion(db, withdrawn.id, 'session', now - 10 * MINUTE);
    suggest(null, SUGGESTIONS.vitrine, 5);

    for (const s of Object.values(sessions)) {
      const end = s.start + s.minutes * MINUTE;
      const unread = s.id === SESSIONS.cart.id || s.id === SESSIONS.checkout.id;
      db.update(t.sessions)
        .set({ updatedAt: end, viewedAt: unread ? null : now })
        .where(eq(t.sessions.id, s.id))
        .run();
      db.update(t.items).set({ createdAt: end }).where(eq(t.items.sessionId, s.id)).run();
    }
  } finally {
    db.sqlite.close();
    rmSync(media, { recursive: true, force: true });
  }
  return { home, claude, work, repo, items, videoMade };
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: bun tests/e2e/seed.ts <dir>');
    process.exit(2);
  }
  const root = resolve(dir);
  const seeded = await seed(root);
  console.log(`seeded ${root}${seeded.videoMade ? '' : ' (video: the stored clip; no ffmpeg)'}`);
  console.log('serve it with:');
  console.log(
    `  VITRINE_HOME=${seeded.home} VITRINE_SWITCHER_HOME=${seeded.home} CLAUDE_CONFIG_DIR=${seeded.claude} VITRINE_PORT=4760 bun src/cli/main.ts serve`,
  );
}
