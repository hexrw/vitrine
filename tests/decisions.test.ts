import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { getActivity } from '../src/core/activity.ts';
import { type Db, open } from '../src/core/db.ts';
import { needsYou, sessionDecisions } from '../src/core/decisions.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { DecisionsResponse, HumanDecision } from '../src/shared/types.ts';
import { jsonl, lines, refused, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-decisions-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const CWD = '/Users/me/Work/shop';
const DIR = join(CLAUDE, 'projects', encodeCwd(CWD));
const ASKS = 'aaaaaaaa-1111-4000-8000-000000000001';
const PERMISSION = 'bbbbbbbb-1111-4000-8000-000000000002';
const PLAN = 'cccccccc-1111-4000-8000-000000000003';
const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
const min = (m: number) => T0 + m * 60_000;

const L = lines({ sessionId: ASKS, cwd: CWD });
const A = lines({ sessionId: ASKS, cwd: CWD, sidechain: true });
const asked = { decision: 'accept', grantScope: 'once', source: 'user_temporary' };
const QUESTIONS = [
  {
    question: 'Which region?',
    header: 'Region',
    multiSelect: false,
    options: [
      { label: 'eu-west-1', description: 'Ireland', preview: 'a long preview' },
      { label: 'us-east-1', description: 'Virginia' },
    ],
  },
  {
    question: 'Open the PR now?',
    header: 'PR',
    multiSelect: false,
    options: [{ label: 'Yes' }, { label: 'Later' }],
  },
];

const MAIN = [
  L.typed(0, 'Set up the deploy'),
  L.tool(1, 'q1', 'AskUserQuestion', { questions: QUESTIONS }),
  L.answer(
    3,
    'q1',
    'Your questions have been answered: "Which region?"="eu-west-1", "Open the PR now?"="Later". You can now continue with these answers in mind.',
    {
      toolUseResult: {
        questions: QUESTIONS,
        answers: { 'Which region?': 'eu-west-1', 'Open the PR now?': 'Later' },
        annotations: { 'Open the PR now?': { notes: 'after the review' } },
      },
      permissionDecision: asked,
    },
  ),
  // Allowed by the person at a prompt.
  L.tool(4, 'b1', 'Bash', { command: 'git push origin feat/deploy', description: 'Push' }),
  L.answer(5, 'b1', 'pushed', { permissionDecision: asked }),
  // Allowed by settings: not a decision.
  L.tool(5, 'b2', 'Bash', { command: 'ls' }),
  L.answer(5, 'b2', 'a\nb', {
    permissionDecision: { decision: 'accept', reasonType: 'rule', source: 'config' },
  }),
  // Refused by the person, with a reason; the command holds a secret.
  L.tool(6, 'b3', 'Bash', {
    command: `curl -H "Authorization: Bearer ${SECRET}" https://deploy.example.org/run`,
  }),
  L.answer(7, 'b3', refused('use the staging endpoint'), {
    isError: true,
    toolDenialKind: 'user-rejected',
    permissionDecision: { decision: 'reject', source: 'user_reject' },
    toolUseResult: 'User rejected tool use',
  }),
  // Refused by auto mode: not the person's decision.
  L.tool(8, 'b4', 'Bash', { command: 'terraform apply' }),
  L.answer(
    8,
    'b4',
    'Permission for this action was denied by the Claude Code auto mode classifier.',
    {
      isError: true,
      toolDenialKind: 'automode-blocked',
      permissionDecision: { decision: 'reject', reasonType: 'classifier', source: 'config' },
    },
  ),
  L.tool(9, 'p1', 'ExitPlanMode', {
    plan: '# Move the deploy to staging\n\n1. Add the job\n2. Test it',
  }),
  L.answer(
    11,
    'p1',
    'User has approved your plan. You can now start coding. Start with updating your todo list if applicable\n\n## Approved Plan (edited by user):\n# Move the deploy to staging\n\n1. Add the job\n2. Test it twice',
    { toolUseResult: { plan: '# Move…', isAgent: false } },
  ),
  L.tool(12, 'p2', 'ExitPlanMode', { plan: '## Second plan\n\nDo everything at once.' }),
  L.answer(13, 'p2', refused('split it in two'), {
    isError: true,
    toolDenialKind: 'user-rejected',
  }),
  L.said(14, 'm1', 'Running the migration now.'),
  L.tool(14, 'b5', 'Bash', { command: 'bun run migrate' }),
  L.interrupt(15, true),
  L.typed(16, 'no, run it against the copy first'),
  L.interrupt(30),
  L.typed(60, 'a later prompt, not a correction'),
  L.tool(61, 'q2', 'AskUserQuestion', {
    questions: [
      { question: 'Ship?', header: 'Ship', options: [{ label: 'Yes' }, { label: 'No' }] },
    ],
  }),
  // "Clarify": the words after "the user said:" are Claude Code's own, so only the first sentence is kept.
  L.answer(
    62,
    'q2',
    refused(
      'The user wants to clarify these questions.\n    This means they may have additional information, context or questions for you.',
    ),
    { isError: true, toolDenialKind: 'user-rejected' },
  ),
  L.tool(63, 'q3', 'AskUserQuestion', {
    questions: [{ question: 'Deploy now?', options: [{ label: 'Yes' }, { label: 'No' }] }],
  }),
  L.answer(
    70,
    'q3',
    "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown.]",
    { isError: true },
  ),
  // Refused by Claude Code before any dialog showed: not a question put to anyone.
  L.tool(71, 'q5', 'AskUserQuestion', { questions: 'not a list' }),
  L.answer(
    71,
    'q5',
    '<tool_use_error>InputValidationError: questions: expected array</tool_use_error>',
    {
      isError: true,
    },
  ),
  L.tool(80, 'q4', 'AskUserQuestion', {
    questions: [
      {
        question: 'Which database should the copy use?',
        header: 'DB',
        multiSelect: true,
        options: [{ label: 'staging' }, { label: 'local' }],
      },
    ],
  }),
];
const AGENT = [
  A.tool(20, 's1', 'Bash', { command: 'rm -rf build' }),
  A.answer(21, 's1', refused('keep the build'), {
    isError: true,
    toolDenialKind: 'user-rejected',
    permissionDecision: { decision: 'reject', source: 'user_reject' },
  }),
];

const P = lines({ sessionId: PERMISSION, cwd: CWD });
const PERMISSION_LINES = [
  P.typed(0, 'Push it'),
  P.tool(1, 'x1', 'Bash', { command: 'git status' }),
  P.result(1, 'x1', 'clean'),
  P.tool(2, 'x2', 'Bash', { command: 'git push --force origin main' }),
];
const Q = lines({ sessionId: PLAN, cwd: CWD });
const PLAN_LINES = [
  Q.typed(0, 'Plan it'),
  Q.tool(1, 'y1', 'ExitPlanMode', { plan: '# Rework the cart\n\nSteps.' }),
];

let db: Db;
let app: ReturnType<typeof createApp>;

function setStatus(id: string, status: string, waitingFor: string | null, statusAt: number | null) {
  db.update(t.sessions).set({ status, waitingFor, statusAt }).where(eq(t.sessions.id, id)).run();
}

beforeAll(() => {
  db = open();
  mkdirSync(join(DIR, ASKS, 'subagents'), { recursive: true });
  writeFileSync(join(DIR, `${ASKS}.jsonl`), jsonl(MAIN));
  writeFileSync(join(DIR, ASKS, 'subagents', 'agent-a1.jsonl'), jsonl(AGENT));
  writeFileSync(join(DIR, `${PERMISSION}.jsonl`), jsonl(PERMISSION_LINES));
  writeFileSync(join(DIR, `${PLAN}.jsonl`), jsonl(PLAN_LINES));
  for (const id of [ASKS, PERMISSION, PLAN]) {
    store.ensureSession(db, id, { cwd: CWD });
    indexSession(db, id, CWD);
  }
  setStatus(ASKS, 'waiting', 'input needed', min(80) + 500);
  setStatus(PERMISSION, 'waiting', 'permission prompt', min(2) + 900);
  setStatus(PLAN, 'waiting', 'permission prompt', null);
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const decisions = (id = ASKS) => sessionDecisions(db, store.getSession(db, id)!);
const byText = (text: string) => decisions().find((d) => d.text?.startsWith(text));

describe('decisions read from the transcript', () => {
  test('an answered question keeps its questions, options, answers and notes', () => {
    const d = byText('Which region?')!;
    expect(d).toMatchObject({
      kind: 'question',
      outcome: 'answered',
      askedAt: min(1),
      at: min(3),
      text: 'Which region? (+1 more)',
      tool: 'AskUserQuestion',
      bySubagent: false,
    });
    expect(d.questions).toEqual([
      {
        question: 'Which region?',
        header: 'Region',
        multiSelect: false,
        options: [
          { label: 'eu-west-1', description: 'Ireland' },
          { label: 'us-east-1', description: 'Virginia' },
        ],
        answer: 'eu-west-1',
        notes: null,
      },
      {
        question: 'Open the PR now?',
        header: 'PR',
        multiSelect: false,
        options: [
          { label: 'Yes', description: null },
          { label: 'Later', description: null },
        ],
        answer: 'Later',
        notes: 'after the review',
      },
    ]);
  });

  test('permission prompts the person answered are decisions; settings and auto mode are not', () => {
    const permissions = decisions().filter((d) => d.kind === 'permission');
    expect(permissions.map((d) => [d.outcome, d.tool, d.bySubagent])).toEqual([
      ['rejected', 'Bash', true],
      ['rejected', 'Bash', false],
      ['approved', 'Bash', false],
    ]);
    const pushed = permissions[2]!;
    expect(pushed).toMatchObject({
      action: 'git push origin feat/deploy',
      askedAt: min(4),
      at: min(5),
      feedback: null,
    });
    const refusedCall = permissions[1]!;
    expect(refusedCall.feedback).toBe('use the staging endpoint');
    expect(refusedCall.action).toContain('https://deploy.example.org/run');
    expect(JSON.stringify(decisions())).not.toContain(SECRET);
    expect(permissions[0]?.feedback).toBe('keep the build');
  });

  test('plans: approved (with the edited plan) and rejected with the reason', () => {
    const approved = byText('Move the deploy to staging')!;
    expect(approved).toMatchObject({ kind: 'plan', outcome: 'approved', at: min(11) });
    expect(approved.plan).toContain('Test it twice');
    const rejected = byText('Second plan')!;
    expect(rejected).toMatchObject({
      kind: 'plan',
      outcome: 'rejected',
      feedback: 'split it in two',
    });
  });

  test('interrupts, with the prompt typed right after as the correction', () => {
    const interrupts = decisions().filter((d) => d.kind === 'interrupt');
    expect(interrupts.map((d) => [d.at, d.outcome, d.feedback])).toEqual([
      [min(30), 'interrupted', null],
      [min(15), 'interrupted', 'no, run it against the copy first'],
    ]);
  });

  test('a dismissed question, a question the session ended on, one still asked', () => {
    expect(byText('Ship?')).toMatchObject({
      outcome: 'rejected',
      feedback: 'The user wants to clarify these questions.',
    });
    expect(byText('Deploy now?')).toMatchObject({ outcome: 'unanswered', at: null });
    expect(byText('Which database')).toMatchObject({ outcome: 'pending', askedAt: min(80) });
    expect(decisions().filter((d) => d.kind === 'question')).toHaveLength(4);
  });

  test('newest first; a pending question of an ended session is unanswered', () => {
    const list = decisions();
    const at = (d: HumanDecision) => d.at ?? d.askedAt ?? 0;
    expect(list.map(at)).toEqual([...list.map(at)].sort((a, b) => b - a));
    setStatus(ASKS, 'ended', null, min(90));
    expect(byText('Which database')).toMatchObject({ outcome: 'unanswered' });
    setStatus(ASKS, 'waiting', 'input needed', min(80) + 500);
  });

  test('decisions are on the timeline', () => {
    const timeline = getActivity(db, ASKS, {
      state: 'ready',
      bytesRead: 0,
      bytesTotal: 0,
    }).timeline;
    const entries = timeline.filter((e) => e.kind === 'decision');
    expect(entries.length).toBe(decisions().length);
    expect(entries.find((e) => e.at === min(15))).toMatchObject({
      text: 'no, run it against the copy first',
      decision: { kind: 'interrupt', outcome: 'interrupted' },
    });
    expect(timeline.find((e) => e.kind === 'prompt')?.decision).toBeNull();
  });
});

describe('what a waiting session needs', () => {
  test('an open question: every question with its options, since Claude Code says', () => {
    const needs = needsYou(db, store.getSession(db, ASKS)!)!;
    expect(needs).toMatchObject({
      kind: 'question',
      text: 'Which database should the copy use?',
      since: min(80) + 500,
      waitingFor: 'input needed',
      tool: 'AskUserQuestion',
    });
    expect(needs.questions).toEqual([
      {
        question: 'Which database should the copy use?',
        header: 'DB',
        multiSelect: true,
        options: [
          { label: 'staging', description: null },
          { label: 'local', description: null },
        ],
        answer: null,
        notes: null,
      },
    ]);
  });

  test('a permission prompt: the tool and what it wants to do', () => {
    expect(needsYou(db, store.getSession(db, PERMISSION)!)).toMatchObject({
      kind: 'permission',
      text: 'Bash: git push --force origin main',
      tool: 'Bash',
      action: 'git push --force origin main',
      since: min(2) + 900,
    });
  });

  test('a model that refused is named as its card names it, whatever call stands open', () => {
    setStatus(PERMISSION, 'waiting', 'Opus 5.6 refused to answer', null);
    expect(needsYou(db, store.getSession(db, PERMISSION)!)).toMatchObject({
      kind: 'dialog',
      text: 'Opus 5.6 refused to answer',
      tool: null,
      action: null,
    });
    setStatus(PERMISSION, 'waiting', 'permission prompt', min(2) + 900);
  });

  test('a plan awaiting approval; nothing for a session that is not waiting', () => {
    expect(needsYou(db, store.getSession(db, PLAN)!)).toMatchObject({
      kind: 'plan',
      text: 'Plan: Rework the cart',
      plan: '# Rework the cart\n\nSteps.',
      since: min(1),
    });
    setStatus(PLAN, 'busy', null, null);
    expect(needsYou(db, store.getSession(db, PLAN)!)).toBeNull();
    setStatus(PLAN, 'waiting', 'dialog open', null);
    expect(needsYou(db, store.getSession(db, PLAN)!)).toMatchObject({ kind: 'dialog' });
    setStatus(PLAN, 'waiting', 'permission prompt', null);
  });

  test('board cards carry the one-line need', () => {
    const cards = store.listSessions(db);
    expect(cards.find((c) => c.id === PERMISSION)?.needs).toEqual({
      kind: 'permission',
      text: 'Bash: git push --force origin main',
      since: min(2) + 900,
    });
    setStatus(PERMISSION, 'busy', null, null);
    expect(store.listSessions(db).find((c) => c.id === PERMISSION)?.needs).toBeNull();
    setStatus(PERMISSION, 'waiting', 'permission prompt', min(2) + 900);
  });

  test('board cards count the decisions the person made, with the latest one', () => {
    const made = decisions().filter((d) =>
      ['answered', 'approved', 'rejected', 'interrupted'].includes(d.outcome),
    );
    // Two questions, three permission prompts, two plans and two interrupts;
    // the unanswered and the pending question do not count.
    expect(made).toHaveLength(9);
    const cards = store.listSessions(db);
    expect(cards.find((c) => c.id === ASKS)?.decisions).toEqual({
      count: 9,
      lastAt: Math.max(...made.map((d) => d.at ?? 0)),
    });
    expect(cards.find((c) => c.id === PLAN)?.decisions).toEqual({ count: 0, lastAt: null });
  });

  test('GET /api/sessions/:id/decisions answers the need and the decisions', async () => {
    const res = await app.request(`/api/sessions/${ASKS}/decisions`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as DecisionsResponse;
    expect(body.needs?.kind).toBe('question');
    expect(body.decisions.length).toBe(decisions().length);
    expect((await app.request('/api/sessions/nope/decisions')).status).toBe(404);
  });
});
