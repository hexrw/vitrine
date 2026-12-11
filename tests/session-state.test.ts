// What Claude Code keeps for a session (src/core/session-state.ts, read through the calls reader in
// src/core/calls.ts): a goal set, judged, met and cleared; plan mode entered, its plan proposed
// and approved, then left; the permission mode, model, effort and output style; the context's
// fill and a compaction; a background command started and finished, and one stopped; a scheduled
// prompt and a wakeup, scheduled and fired; a prompt queued and sent; the environment; the
// cursor picking up a change without reading the transcript again; an unknown line kind; the
// plan file read only from Claude Code's plans folder; the marks a row shows; the endpoints.
// Every line here is invented, in the shapes Claude Code 2.1.341 writes.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { forgetCalls, sessionCalls, sessionNow } from '../src/core/calls.ts';
import { forgetPoints } from '../src/core/compact.ts';
import { addReminder, createRequest, updateRequest } from '../src/core/compact-store.ts';
import { open } from '../src/core/db.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { forgetWindows } from '../src/core/session-state.ts';
import { writeState } from '../src/hooks/state.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  SessionCallsResponse,
  SessionState,
  SessionsNowResponse,
} from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-state-')));
const claude = join(root, 'claude');
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = claude;

afterAll(() => rmSync(root, { recursive: true, force: true }));

const CWD = '/srv/bakery';
const SID = 'feed0000-0000-4000-8000-00000000000a';
const projectDir = join(claude, 'projects', encodeCwd(CWD));
const MAIN = join(projectDir, `${SID}.jsonl`);
const PLANS = join(claude, 'plans');
// Times near now: what has ended is kept for a while, schedules go stale once long past.
const T0 = Date.now() - 120_000;
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

const head = (type: string, fields: Record<string, unknown>) =>
  JSON.stringify({ type, ...fields, sessionId: SID });
const attachment = (s: number, a: Record<string, unknown>, sidechain = false) =>
  JSON.stringify({
    parentUuid: 'p',
    isSidechain: sidechain,
    attachment: a,
    type: 'attachment',
    uuid: `u${s}`,
    timestamp: at(s),
  });
const system = (s: number, subtype: string, fields: Record<string, unknown>) =>
  JSON.stringify({
    parentUuid: 'p',
    isSidechain: false,
    type: 'system',
    subtype,
    ...fields,
    timestamp: at(s),
  });
const prompt = (s: number, content: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    parentUuid: 'p',
    isSidechain: false,
    promptId: 'q',
    type: 'user',
    message: { role: 'user', content },
    uuid: `u${s}`,
    timestamp: at(s),
    ...extra,
  });
const usage = (tokens: number, speed = 'standard') => ({
  input_tokens: 2,
  cache_creation_input_tokens: 1000,
  cache_read_input_tokens: tokens - 1002,
  output_tokens: 40,
  service_tier: 'standard',
  speed,
});
const reply = (
  s: number,
  content: unknown[],
  { model = 'claude-opus-5-5', tokens = 50_000, effort = 'high', speed = 'standard' } = {},
) =>
  JSON.stringify({
    parentUuid: 'p',
    isSidechain: false,
    message: {
      model,
      id: `msg_${s}`,
      type: 'message',
      role: 'assistant',
      content,
      stop_reason: 'tool_use',
      usage: usage(tokens, speed),
    },
    requestId: 'r',
    type: 'assistant',
    uuid: `a${s}`,
    timestamp: at(s),
    effort,
    cwd: CWD,
    sessionId: SID,
    version: '2.1.341',
  });
const use = (s: number, id: string, name: string, input: Record<string, unknown>, opts = {}) =>
  reply(s, [{ type: 'tool_use', id, name, input }], opts);
const result = (s: number, id: string, content: string, toolUseResult?: unknown, isError = false) =>
  JSON.stringify({
    parentUuid: 'p',
    isSidechain: false,
    type: 'user',
    message: {
      role: 'user',
      content: [{ tool_use_id: id, type: 'tool_result', content, is_error: isError }],
    },
    timestamp: at(s),
    ...(toolUseResult !== undefined ? { toolUseResult } : {}),
  });
const notification = (id: string, status: string) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>t</tool-use-id>\n<status>${status}</status>\n<summary>Background command finished</summary>\n</task-notification>`;
const lines = (...l: string[]) => `${l.join('\n')}\n`;

function catalog(): void {
  const dir = join(claude, 'cache', 'model-catalog');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'org-cc.json'),
    JSON.stringify({
      version: 2,
      catalog: {
        config: {
          models: [
            { id: 'claude-opus-5-5', runtime: { max_input_tokens: 1_000_000 } },
            { id: 'claude-haiku-4-5', runtime: { max_input_tokens: 200_000 } },
          ],
        },
      },
    }),
  );
}

let seq = 0;
/** The state after what was appended since the last read; null when it did not change. */
function read(live = true, waitingFor: string | null = null): SessionState | null {
  const answer = sessionCalls(SID, seq, { locate: () => MAIN, live, waitingFor, cwd: null });
  seq = answer.seq;
  return answer.state ?? null;
}
function state(live = true, waitingFor: string | null = null): SessionState {
  const s = read(live, waitingFor);
  if (!s) throw new Error('the state did not change');
  return s;
}
const write = (...l: string[]) => appendFileSync(MAIN, lines(...l));

beforeEach(() => {
  forgetCalls();
  forgetWindows();
  seq = 0;
  rmSync(claude, { recursive: true, force: true });
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(MAIN, '');
  catalog();
});

describe('the goal', () => {
  test('set, judged not yet met, met; then a new one cleared', () => {
    write(
      head('permission-mode', { permissionMode: 'auto' }),
      attachment(1, {
        type: 'goal_status',
        met: false,
        sentinel: true,
        condition: 'all tests pass',
      }),
    );
    let s = state();
    expect(s.goal).toMatchObject({ condition: 'all tests pass', state: 'active', endedAt: null });
    expect(s.goal?.setAt).toBe(T0 + 1000);

    write(
      attachment(9, {
        type: 'goal_status',
        met: false,
        condition: 'all tests pass',
        reason: 'Two tests still fail.',
      }),
    );
    s = state();
    expect(s.goal).toMatchObject({ state: 'active', reason: 'Two tests still fail.' });

    write(
      attachment(20, {
        type: 'goal_status',
        met: true,
        condition: 'all tests pass',
        reason: 'The run shows 40 passed.',
        iterations: 3,
        durationMs: 19_000,
        tokens: 8800,
      }),
    );
    s = state();
    expect(s.goal).toMatchObject({
      state: 'met',
      reason: 'The run shows 40 passed.',
      turns: 3,
      tokens: 8800,
      durationMs: 19_000,
      endedAt: T0 + 20_000,
    });

    write(
      attachment(30, {
        type: 'goal_status',
        met: false,
        sentinel: true,
        condition: 'lint is clean',
      }),
      attachment(31, {
        type: 'goal_status',
        met: true,
        sentinel: true,
        condition: 'lint is clean',
      }),
    );
    s = state();
    expect(s.goal).toMatchObject({ condition: 'lint is clean', state: 'cleared', reason: null });
    expect(s.goal?.setAt).toBe(T0 + 30_000);
  });

  test('cleared by an error Claude Code cannot get past', () => {
    write(
      attachment(1, { type: 'goal_status', met: false, sentinel: true, condition: 'ship it' }),
      system(5, 'informational', {
        content:
          'Goal cleared after an unrecoverable error (credit balance). Run /goal again to continue',
        level: 'warning',
      }),
    );
    expect(state().goal).toMatchObject({ state: 'failed', endedAt: T0 + 5000 });
  });
});

describe('plan mode and the plan', () => {
  test('entered, the plan read from its file while drafted, proposed, approved, left', () => {
    mkdirSync(PLANS, { recursive: true });
    writeFileSync(join(PLANS, 'quiet-river.md'), '# Plan\n\n1. Bake bread.\n');
    write(
      prompt(1, 'plan the bread', { permissionMode: 'plan' }),
      attachment(1, {
        type: 'plan_mode',
        reminderType: 'full',
        isSubAgent: false,
        planFilePath: join(PLANS, 'quiet-river.md'),
        planExists: false,
      }),
    );
    let s = state();
    expect(s.modes.permission).toBe('plan');
    expect(s.plan).toMatchObject({ state: 'drafting', file: 'quiet-river.md' });
    expect(s.plan?.text).toContain('Bake bread');

    write(
      use(5, 'toolu_exit', 'ExitPlanMode', {
        plan: '# Plan\n\n1. Bake bread.\n2. Slice it.\n',
        planFilePath: join(PLANS, 'quiet-river.md'),
      }),
    );
    s = state(true, 'permission prompt');
    expect(s.plan).toMatchObject({ state: 'proposed', file: 'quiet-river.md' });
    expect(s.plan?.text).toContain('Slice it.');
    expect(s.waitingFor).toBe('permission prompt');

    write(
      result(9, 'toolu_exit', 'User has approved your plan. You can now start coding.'),
      attachment(9, { type: 'plan_mode_exit', planFilePath: join(PLANS, 'quiet-river.md') }),
    );
    s = state();
    expect(s.plan?.state).toBe('approved');
    expect(s.modes.permission).toBeNull();

    write(head('permission-mode', { permissionMode: 'acceptEdits' }));
    expect(state().modes.permission).toBe('acceptEdits');
  });

  test('a proposal refused', () => {
    write(
      prompt(1, 'plan it', { permissionMode: 'plan' }),
      use(2, 'toolu_exit', 'ExitPlanMode', { plan: 'Do the thing.' }),
      result(
        4,
        'toolu_exit',
        "The user doesn't want to proceed with this tool use.",
        undefined,
        true,
      ),
    );
    expect(state().plan?.state).toBe('rejected');
  });

  test('a plan file outside the plans folder is never read', () => {
    mkdirSync(PLANS, { recursive: true });
    const outside = join(root, 'secret.md');
    writeFileSync(outside, 'not for the page');
    symlinkSync(outside, join(PLANS, 'linked.md'));
    write(
      attachment(1, {
        type: 'plan_mode',
        planFilePath: join(PLANS, 'linked.md'),
        planExists: true,
      }),
    );
    let s = state();
    expect(s.plan).toMatchObject({ state: 'drafting', text: null });

    forgetCalls();
    seq = 0;
    writeFileSync(
      MAIN,
      lines(attachment(1, { type: 'plan_mode', planFilePath: '/etc/../../secret.md' })),
    );
    s = state();
    expect(s.plan?.text).toBeNull();
    expect(JSON.stringify(s)).not.toContain('not for the page');
  });
});

describe('a question dialog', () => {
  const ask = {
    questions: [
      {
        question: 'Which colour for the shop sign?',
        header: 'Colour',
        multiSelect: false,
        options: [
          { label: 'Teal', description: 'Matches the logo' },
          { label: 'Amber', description: 'Warmer' },
        ],
      },
    ],
  };

  test('asked: its call and questions until its answer comes', () => {
    write(prompt(1, 'ask me'), use(2, 'toolu_ask', 'AskUserQuestion', ask));
    expect(state(true, 'input needed').asking).toEqual({
      callId: 'toolu_ask',
      at: T0 + 2000,
      questions: [
        {
          question: 'Which colour for the shop sign?',
          header: 'Colour',
          multiSelect: false,
          options: [
            { label: 'Teal', description: 'Matches the logo' },
            { label: 'Amber', description: 'Warmer' },
          ],
          answer: null,
          notes: null,
        },
      ],
    });
    write(
      result(
        5,
        'toolu_ask',
        'User has answered your questions: "Which colour for the shop sign?"="Teal".',
        { questions: ask.questions, answers: { 'Which colour for the shop sign?': 'Teal' } },
      ),
    );
    expect(state().asking).toBeNull();
  });

  test('a newer dialog replaces an older one left without an answer', () => {
    write(
      use(1, 'toolu_old', 'AskUserQuestion', ask),
      use(3, 'toolu_new', 'AskUserQuestion', {
        questions: [{ question: 'Ship it today?', options: [{ label: 'Yes' }, { label: 'No' }] }],
      }),
    );
    const asking = state().asking;
    expect(asking?.callId).toBe('toolu_new');
    expect(asking?.questions.map((q) => [q.question, q.multiSelect, q.options.length])).toEqual([
      ['Ship it today?', false, 2],
    ]);
  });
});

describe('modes and context', () => {
  test('model, effort, fast mode and output style from the newest reply and reminders', () => {
    write(
      attachment(1, {
        type: 'model',
        identity: { modelId: 'claude-opus-5-5', marketingName: 'Opus 5.5' },
      }),
      attachment(1, { type: 'output_style', style: 'Concise' }),
      reply(2, [{ type: 'text', text: 'Hello' }], { tokens: 250_000, effort: 'xhigh' }),
    );
    let s = state();
    expect(s.modes).toEqual({
      permission: null,
      model: 'claude-opus-5-5',
      modelName: 'Opus 5.5',
      effort: 'xhigh',
      fast: false,
      outputStyle: 'Concise',
    });
    expect(s.context.tokens).toBe(250_000);
    expect(s.context.window).toBe(1_000_000);

    write(
      reply(3, [{ type: 'text', text: 'Quick' }], { tokens: 260_000, speed: 'fast' }),
      attachment(4, { type: 'output_style', style: 'default' }),
    );
    s = state();
    expect(s.modes.fast).toBe(true);
    expect(s.modes.outputStyle).toBeNull();

    write(reply(5, [{ type: 'text', text: 'Small' }], { model: 'claude-mystery-9' }));
    s = state();
    expect(s.modes.modelName).toBeNull();
    expect(s.context.window).toBeNull();
  });

  test('a compaction, rewind points and the cost Claude Code saved', () => {
    write(
      reply(1, [{ type: 'text', text: 'Long work' }], { tokens: 700_000 }),
      head('file-history-snapshot', { messageId: 'm1', snapshot: {}, isSnapshotUpdate: false }),
      head('file-history-snapshot', { messageId: 'm1', snapshot: {}, isSnapshotUpdate: true }),
      head('file-history-snapshot', { messageId: 'm2', snapshot: {}, isSnapshotUpdate: false }),
      system(10, 'compact_boundary', {
        content: 'Conversation compacted',
        compactMetadata: { trigger: 'manual', preTokens: 700_000, postTokens: 30_000 },
      }),
      head('cost-state', { totalCostUSD: 4.25, totalLinesAdded: 120, totalLinesRemoved: 7 }),
    );
    const s = state();
    expect(s.context).toMatchObject({
      tokens: 30_000,
      compactions: 1,
      checkpoints: 2,
      lastCompaction: { at: T0 + 10_000, trigger: 'manual', before: 700_000, after: 30_000 },
      cost: { usd: 4.25, linesAdded: 120, linesRemoved: 7 },
    });
  });
});

describe('compactions', () => {
  const boundary = (s: number, trigger: string, pre: number, post: number) =>
    system(s, 'compact_boundary', {
      content: 'Conversation compacted',
      compactMetadata: { trigger, preTokens: pre, postTokens: post },
    });
  const summary = (s: number) =>
    prompt(s, 'This session is being continued from a previous conversation.', {
      isCompactSummary: true,
    });
  const command = (s: number, args: string) =>
    prompt(
      s,
      `<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args>${args}</command-args>`,
    );

  test('each kept with its trigger, sizes and the focus its /compact asked for', () => {
    write(
      reply(1, [{ type: 'text', text: 'Long work' }], { tokens: 380_000 }),
      boundary(10, 'auto', 367_000, 31_000),
      summary(10),
      reply(20, [{ type: 'text', text: 'More' }], { tokens: 250_000 }),
      boundary(30, 'manual', 250_000, 22_000),
      summary(30),
      prompt(30, '<local-command-caveat>Caveat: run locally.</local-command-caveat>', {
        isMeta: true,
      }),
      command(30, 'coupon form:   PR open, review next'),
      boundary(40, 'manual', 60_000, 18_000),
      summary(40),
      command(40, ''),
    );
    expect(state().context.history).toEqual([
      { at: T0 + 10_000, trigger: 'auto', before: 367_000, after: 31_000, focus: null },
      {
        at: T0 + 30_000,
        trigger: 'manual',
        before: 250_000,
        after: 22_000,
        focus: 'coupon form: PR open, review next',
      },
      { at: T0 + 40_000, trigger: 'manual', before: 60_000, after: 18_000, focus: null },
    ]);
  });

  test('a /compact line long after the compaction, or with no compaction, names none', () => {
    write(boundary(10, 'manual', 250_000, 22_000), command(10 + 11 * 60, 'too late'));
    write(command(10 + 12 * 60, 'no compaction'));
    expect(state().context.history?.map((h) => h.focus)).toEqual([null]);
  });
});

describe('background work, schedules and the queue', () => {
  test('a background command started, then finished; another stopped; a monitor', () => {
    write(
      use(1, 'toolu_bg', 'Bash', {
        command: 'bun run dev',
        description: 'Start the dev server',
        run_in_background: true,
      }),
      result(2, 'toolu_bg', 'Command running in background with ID: b1.', {
        stdout: '',
        backgroundTaskId: 'b1',
      }),
      use(3, 'toolu_mon', 'Monitor', { command: 'tail -f log', description: 'Watch the log' }),
      result(4, 'toolu_mon', 'Monitoring.', {
        taskId: 'm1',
        timeoutMs: 3_600_000,
        persistent: false,
      }),
      // A monitor whose timeout passed stopped, though nothing said so.
      use(5, 'toolu_old', 'Monitor', {
        command: 'tail -f old.log',
        description: 'Watch the old log',
      }),
      result(5, 'toolu_old', 'Monitoring.', { taskId: 'm0', timeoutMs: 30_000, persistent: false }),
      use(5, 'toolu_fg', 'Bash', { command: 'ls', description: 'List' }),
      result(6, 'toolu_fg', 'a b', { stdout: 'a b' }),
    );
    let s = state();
    expect(s.background.map((b) => [b.kind, b.label, b.state])).toEqual([
      ['monitor', 'Watch the old log', 'done'],
      ['monitor', 'Watch the log', 'running'],
      ['command', 'Start the dev server', 'running'],
    ]);
    expect(s.background[0]?.endedAt).toBe(T0 + 35_000);
    expect(sessionNow(SID, () => MAIN)?.marks?.background).toBe(2);

    write(
      head('queue-operation', {
        operation: 'enqueue',
        timestamp: at(30),
        content: notification('b1', 'completed'),
      }),
      head('queue-operation', { operation: 'dequeue', timestamp: at(30) }),
      prompt(30, notification('b1', 'completed'), { origin: { kind: 'task-notification' } }),
      use(31, 'toolu_stop', 'TaskStop', { task_id: 'm1' }),
      result(32, 'toolu_stop', 'Stopped.', { task_id: 'm1', task_type: 'local_bash' }),
    );
    s = state();
    expect(s.background.map((b) => [b.id, b.state, b.endedAt])).toEqual([
      ['m0', 'done', T0 + 35_000],
      ['m1', 'stopped', T0 + 32_000],
      ['b1', 'done', T0 + 30_000],
    ]);
    expect(s.queued).toEqual([]);
  });

  test('a command still running when the session ends is not shown as running', () => {
    write(
      use(1, 'toolu_bg', 'Bash', { command: 'sleep 99', run_in_background: true }),
      result(2, 'toolu_bg', 'Command running in background with ID: b9.', {
        backgroundTaskId: 'b9',
      }),
    );
    expect(state().background).toHaveLength(1);
    expect(state(false).background).toEqual([]);
  });

  test('a scheduled prompt and a wakeup, scheduled then fired; a deleted one', () => {
    const fire = T0 + 600_000;
    write(
      use(1, 'toolu_cron', 'CronCreate', {
        cron: '7 10 * * *',
        prompt: 'check the deploy',
        recurring: false,
      }),
      result(2, 'toolu_cron', 'Scheduled one-shot task c1.', {
        id: 'c1',
        humanSchedule: '7 10 * * *',
        recurring: false,
        durable: false,
        nextFireAt: fire,
      }),
      use(3, 'toolu_cron2', 'CronCreate', { cron: '*/5 * * * *', prompt: 'poll', recurring: true }),
      result(4, 'toolu_cron2', 'Scheduled c2.', {
        id: 'c2',
        humanSchedule: 'Every 5 minutes',
        recurring: true,
      }),
      use(5, 'toolu_wake', 'ScheduleWakeup', {
        delaySeconds: 300,
        reason: 'CI is still running',
        prompt: '/loop go on',
      }),
      result(6, 'toolu_wake', 'Scheduled.', {
        scheduledFor: T0 + 306_000,
        clampedDelaySeconds: 300,
        wasClamped: false,
      }),
    );
    let s = state();
    expect(s.scheduled.map((x) => [x.kind, x.id, x.prompt, x.nextAt, x.recurring])).toEqual([
      ['wakeup', 'toolu_wake', 'CI is still running', T0 + 306_000, false],
      ['cron', 'c1', 'check the deploy', fire, false],
      ['cron', 'c2', 'poll', null, true],
    ]);
    expect(sessionNow(SID, () => MAIN)?.marks).toMatchObject({
      scheduled: 3,
      nextAt: T0 + 306_000,
    });

    write(
      system(306, 'scheduled_task_fire', {
        content: 'Running scheduled task',
        taskId: 'x',
        cron: '',
      }),
      prompt(306, 'go on', { isMeta: true, wakeupSource: 'loop_wakeup' }),
      system(400, 'scheduled_task_fire', { taskId: 'c2', cron: '*/5 * * * *', prompt: 'poll' }),
      use(401, 'toolu_del', 'CronDelete', { id: 'c1' }),
      result(402, 'toolu_del', 'Deleted.', { id: 'c1' }),
    );
    s = state();
    expect(s.scheduled.map((x) => [x.id, x.firedAt])).toEqual([['c2', T0 + 400_000]]);
    // Session-only schedules die with the process.
    expect(state(false).scheduled).toEqual([]);
  });

  test('a prompt queued behind the turn, then taken in; notifications are not prompts', () => {
    write(
      head('queue-operation', {
        operation: 'enqueue',
        timestamp: at(1),
        content: 'also fix the footer',
      }),
      head('queue-operation', {
        operation: 'enqueue',
        timestamp: at(2),
        content: notification('b2', 'completed'),
      }),
    );
    expect(state().queued).toEqual(['also fix the footer']);
    write(
      head('queue-operation', {
        operation: 'remove',
        timestamp: at(3),
        content: 'also fix the footer',
        reason: 'absorbed_mid_turn',
      }),
    );
    expect(state().queued).toEqual([]);
  });
});

describe('the environment', () => {
  test('folder, worktree, added folders, name, MCP servers, skills, memory, team', () => {
    write(
      attachment(1, {
        type: 'environment',
        snapshot: {
          workingDirectory: CWD,
          isWorktree: false,
          additionalWorkingDirectories: ['/srv/flour'],
        },
      }),
      attachment(1, {
        type: 'instructions',
        files: [
          { path: '/home/baker/.claude/CLAUDE.md', type: 'User', content: 'x' },
          { path: `${CWD}/CLAUDE.md`, type: 'Project', content: 'y' },
        ],
      }),
      attachment(1, {
        type: 'deferred_tools_delta',
        addedNames: [],
        failedMcpServers: [{ name: 'oven-control', error: 'timed out' }],
        needsAuthMcpServers: null,
      }),
      head('worktree-state', {
        worktreeSession: {
          worktreeName: 'rye',
          worktreePath: `${CWD}/.claude/worktrees/rye`,
          worktreeBranch: 'worktree-rye',
        },
      }),
      head('ai-title', { aiTitle: 'Bake the rye' }),
      head('custom-title', { customTitle: 'Rye loaf' }),
      use(2, 'toolu_skill', 'Skill', { skill: 'proofing' }),
      use(3, 'toolu_mcp', 'mcp__plugin_oven_thermo__read_temp', {}),
      attachment(4, { type: 'team_context', teamName: 'session-feed0000', agentName: 'baker' }),
    );
    const env = state().environment;
    expect(env).toMatchObject({
      cwd: CWD,
      addedDirs: ['/srv/flour'],
      worktree: { name: 'rye', branch: 'worktree-rye' },
      name: 'Rye loaf',
      mcpUsed: ['plugin_oven_thermo'],
      mcpFailed: ['oven-control'],
      skills: ['proofing'],
      team: 'session-feed0000',
      version: '2.1.341',
    });
    expect(env.memory.map((m) => m.kind)).toEqual(['User', 'Project']);
  });
});

describe('reading', () => {
  test('the cursor picks up a change without reading the transcript again', () => {
    write(
      attachment(1, {
        type: 'goal_status',
        met: false,
        sentinel: true,
        condition: 'bread is baked',
      }),
    );
    expect(state().goal?.condition).toBe('bread is baked');
    // Nothing new: no state in the answer.
    expect(read()).toBeNull();
    // Rewrite what was read already (same size, same first bytes): a full re-read would see it.
    const text = readFileSync(MAIN, 'utf8');
    writeFileSync(MAIN, text.replace('bread is baked', 'cake is frozen'));
    write(head('permission-mode', { permissionMode: 'acceptEdits' }));
    const s = state();
    expect(s.modes.permission).toBe('acceptEdits');
    expect(s.goal?.condition).toBe('bread is baked');
  });

  test('unknown line kinds, unknown attachments and broken lines are passed over', () => {
    write(
      head('a-kind-from-the-future', { whatever: true }),
      attachment(1, { type: 'something_new', x: 1 }),
      system(2, 'novel_subtype', { content: 'hi' }),
      '{"type":"permission-mode","permissionMode":',
      attachment(3, { type: 'goal_status', met: false, sentinel: true, condition: 'still read' }),
      attachment(4, { type: 'goal_status', met: true, condition: 'a subagent', reason: 'x' }, true),
      // Its type as the first key, as some versions write it.
      JSON.stringify({
        type: 'attachment',
        attachment: { type: 'output_style', style: 'Explanatory' },
        timestamp: at(5),
      }),
    );
    const s = state();
    expect(s.goal).toMatchObject({ condition: 'still read', state: 'active' });
    expect(s.modes.permission).toBeNull();
    expect(s.modes.outputStyle).toBe('Explanatory');
  });
});

describe('the endpoints', () => {
  const app = createApp({ db: open(), hub: new ChangeHub(1), webRoot: join(root, 'web') });
  const get = (path: string) => app.request(path);
  const live = () => {
    const dir = join(claude, 'sessions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'live.json'),
      JSON.stringify({
        pid: process.pid,
        sessionId: SID,
        cwd: CWD,
        status: 'waiting',
        waitingFor: 'permission prompt',
        startedAt: T0,
      }),
    );
  };

  test('the calls carry the state when it changed; now carries the marks', async () => {
    live();
    write(
      prompt(1, 'plan', { permissionMode: 'plan' }),
      attachment(2, {
        type: 'goal_status',
        met: false,
        sentinel: true,
        condition: 'the loaf rises',
      }),
    );
    const body = (await (await get(`/api/sessions/${SID}/calls`)).json()) as SessionCallsResponse;
    expect(body.state?.goal?.condition).toBe('the loaf rises');
    expect(body.state?.waitingFor).toBe('permission prompt');
    const again = (await (
      await get(`/api/sessions/${SID}/calls?after=${body.seq}`)
    ).json()) as SessionCallsResponse;
    expect(again.state).toBeUndefined();
    const now = (await (await get('/api/calls/now')).json()) as SessionsNowResponse;
    expect(now.sessions[SID]?.marks).toEqual({
      goal: 'the loaf rises',
      plan: true,
      mode: null,
      scheduled: 0,
      nextAt: null,
      background: 0,
    });
  });

  test('the calls carry self-compaction: who compacted, the reminders, where Claude Code compacts', async () => {
    live();
    const db = open();
    const sent = T0 + 29_000;
    const asked = createRequest(
      db,
      SID,
      {
        focus: 'coupon form',
        continueAfter: true,
        handoff: '/srv/bakery/.claude/handoffs/2026-12-11-1000-feed0000.md',
        itemId: 7,
        host: 'vitrine',
        target: 'h1',
        tokens: 250_000,
      },
      T0 + 20_000,
    );
    expect(asked).not.toBeNull();
    updateRequest(db, asked?.id ?? '', {
      state: 'continued',
      sentAt: sent,
      compactedAt: T0 + 30_000,
    });
    addReminder(db, SID, { tokens: 250_000, autoWindow: 400_000, late: false, at: T0 + 5_000 });
    write(
      reply(1, [{ type: 'text', text: 'Long work' }], { tokens: 250_000 }),
      system(30, 'compact_boundary', {
        content: 'Conversation compacted',
        compactMetadata: { trigger: 'manual', preTokens: 250_000, postTokens: 22_000 },
      }),
      prompt(
        30,
        '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>coupon form</command-args>',
      ),
    );
    const body = (await (await get(`/api/sessions/${SID}/calls`)).json()) as SessionCallsResponse;
    expect(body.state?.context).toMatchObject({ autoWindow: 400_000, autoAt: 367_000 });
    expect(body.selfCompact).toMatchObject({
      on: true,
      remindAt: 60,
      reminders: [{ at: T0 + 5_000, tokens: 250_000, window: 400_000, late: false }],
      requests: [{ id: asked?.id, state: 'continued', focus: 'coupon form' }],
      compactions: [
        {
          at: T0 + 30_000,
          by: 'claude',
          focus: 'coupon form',
          request: asked?.id,
          handoff: '/srv/bakery/.claude/handoffs/2026-12-11-1000-feed0000.md',
          itemId: 7,
        },
      ],
    });
    // Sent with every answer, the state only when it changed.
    const again = (await (
      await get(`/api/sessions/${SID}/calls?after=${body.seq}`)
    ).json()) as SessionCallsResponse;
    expect(again.state).toBeUndefined();
    expect(again.selfCompact?.compactions).toHaveLength(1);
  });

  test('the context is counted in the session’s own window, as its reminders count: 200k and 1M', async () => {
    live();
    forgetPoints();
    const window = async () => {
      forgetCalls();
      const body = (await (await get(`/api/sessions/${SID}/calls`)).json()) as SessionCallsResponse;
      return body.state?.context;
    };
    write(reply(1, [{ type: 'text', text: 'Long work' }], { tokens: 132_000 }));
    // A 200k session: run with CLAUDE_CODE_DISABLE_1M_CONTEXT, which the server's environment
    // lacks; its hook found the window in the session's own and kept it with the model.
    writeState(
      SID,
      'compact.json',
      JSON.stringify({ level: 2, window: 200_000, autoAt: 167_000, model: 'claude-opus-5-5' }),
    );
    expect(await window()).toMatchObject({ tokens: 132_000, autoWindow: 200_000, autoAt: 167_000 });
    // Kept for another model (the session changed models since): the server works it out.
    writeState(
      SID,
      'compact.json',
      JSON.stringify({ window: 200_000, autoAt: 167_000, model: 'claude-haiku-4-5' }),
    );
    expect(await window()).toMatchObject({ autoWindow: 400_000, autoAt: 367_000 });
    // A 1M session: the window set for the model in the settings, which the server reads too.
    rmSync(join(process.env.VITRINE_HOME ?? '', 'hooks', SID), { recursive: true, force: true });
    writeFileSync(
      join(claude, 'settings.json'),
      JSON.stringify({ modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 1_000_000 } } }),
    );
    forgetPoints();
    expect(await window()).toMatchObject({ autoWindow: 1_000_000, autoAt: 967_000 });
  });
});
