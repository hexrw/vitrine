// Closing the improvement loop (docs/improvements.md, "Closing the loop"): recurrence counted only
// after a rule's apply and only on its topic key or signature, "covered, not followed" per rule,
// the cost arithmetic from a seeded usage_daily (a project's file counts that project only), the
// budgets from the one constants file and the 90% warning, the prune batch's input (loop-added and
// past review only; a hand-written rule never), its schedule and caps, off = nothing starts and
// Prune now refuses, the keep verdict, removal and a prune run's end. A temporary store and
// folders; the Agent SDK faked; no model.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AgentSdk } from '../src/core/agent/driver.ts';
import { type Db, open } from '../src/core/db.ts';
import { BUDGETS, overBudget, placeText } from '../src/core/improve-apply.ts';
import {
  closingEvidence,
  commandHead,
  costFrom,
  fileBudgets,
  loadRate,
  NOTHING_TO_PRUNE,
  notFollowedRules,
  openPrune,
  PRUNE_OFF,
  PRUNE_TEXT,
  PRUNE_WHAT,
  type PruneFacts,
  pruneInput,
  ruleEntries,
  shouldPrune,
} from '../src/core/improve-close.ts';
import { listInbox } from '../src/core/inbox.ts';
import type { ReviewFacts } from '../src/core/review-schedule.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { closeRun, getRun, recordVerdict, runningRun } from '../src/core/suggestion-review.ts';
import { createSuggestion, getSuggestion, type NewSuggestion } from '../src/core/suggestions.ts';
import { IMPROVE_PREFIX, improveRoutes } from '../src/server/improve/routes.ts';
import { Reviewer, type ReviewerOptions } from '../src/server/improve/service.ts';
import {
  budgetUse,
  CHARS_PER_TOKEN,
  FILE_BUDGETS,
  tokensOf,
  WARN_SHARE,
} from '../src/shared/improve-budgets.ts';
import type { ImproveRulesResponse } from '../src/shared/types.ts';
import { makeCli } from './run-cli.ts';

const cli = makeCli('vitrine-improve-close-', 'improve-close-session-0001');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const FOLDER = join(cli.home, 'vitrine-improve');
mkdirSync(FOLDER, { recursive: true });
const PROJECT_DIR = join(cli.home, 'shop');
mkdirSync(PROJECT_DIR, { recursive: true });
const GLOBAL = join(cli.claude, 'CLAUDE.md');
const LOCAL = join(PROJECT_DIR, 'CLAUDE.local.md');
const db = open();

afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** Wednesday 16 December 2026, 06:30 local time. */
const NOW = new Date(2026, 11, 16, 6, 30).getTime();
let clock = NOW;

const RULE = '- **Link test output.** Put the failing test’s output in the pull request.';
const LOCAL_RULE = '- Run the shop’s seed before its e2e specs.';
const HAND = '- **Keep it short.** A rule the owner wrote by hand.';

beforeEach(() => {
  for (const table of [t.suggestions, t.improveRuns, t.improveApplies, t.usageDaily]) {
    db.delete(table).run();
  }
  db.delete(t.notifications).run();
  resetSettings(db, null);
  clock = NOW;
  writeFileSync(GLOBAL, `# Rules\n\n${HAND}\n${RULE}\n`);
  writeFileSync(LOCAL, `# Shop\n\n${LOCAL_RULE}\n`);
});

let seq = 0;
/** A suggestion filed at `at`, with extra columns set as given. */
function filed(
  at: number,
  s: Partial<NewSuggestion> = {},
  set: Partial<typeof t.suggestions.$inferInsert> = {},
) {
  seq += 1;
  const row = createSuggestion(
    db,
    {
      source: 'owner',
      target: 'global',
      text: `A change number ${seq} about something`,
      what: `What happened ${seq}`,
      ...s,
    },
    at,
  );
  if (Object.keys(set).length > 0) {
    db.update(t.suggestions).set(set).where(eq(t.suggestions.id, row.id)).run();
  }
  return getSuggestion(db, row.id) ?? row;
}

/** A change the loop applied at `at`: its suggestion (applied) and the apply's record. */
function applied(
  at: number,
  o: {
    kind?: string;
    path?: string;
    text?: string;
    topic?: string;
    projectId?: string;
    cmd?: string;
  },
) {
  const lead = filed(
    at - DAY,
    { cmd: o.cmd ?? null, projectId: o.projectId ?? null },
    {
      state: 'applied',
      topic: o.topic ?? 'test-output-links',
      verdict: 'accept',
      draft: JSON.stringify({
        target: 'global',
        heading: 'Rules',
        text: o.text ?? RULE,
        tokens: 20,
      }),
    },
  );
  const id = `ia-${String(seq).padStart(8, '0')}`;
  db.insert(t.improveApplies)
    .values({
      id,
      batch: 'ab-00000001',
      suggestionId: lead.id,
      kind: o.kind ?? 'global',
      target: o.kind === 'local' ? 'CLAUDE.local.md in shop' : 'The global instructions',
      path: o.path ?? GLOBAL,
      projectId: o.projectId ?? null,
      beforeHash: 'b',
      afterHash: 'a',
      added: `\n${o.text ?? RULE}`,
      appliedAt: at,
    })
    .run();
  return { lead, id };
}

const ctx = () => ({ db, claudeDir: cli.claude, now: clock });

// ------------------------------------------------------------------ did it help

describe('recurrence', () => {
  test('a command head', () => {
    expect(commandHead('git push origin main')).toBe('git push');
    expect(commandHead('FOO=1 sudo /usr/bin/npm run db:migrate')).toBe('npm run');
    expect(commandHead('ls -la')).toBe('ls');
    expect(commandHead('   ')).toBeNull();
  });

  test('counted only after the apply, and only on its topic key or signature', () => {
    const at = NOW - 20 * DAY;
    filed(at - HOUR, {}, { topic: 'test-output-links' }); // before: never
    applied(at, { cmd: 'git push origin main' });
    filed(at + 2 * DAY, {}, { topic: 'test-output-links' }); // same key
    filed(at + 3 * DAY, { cmd: 'git push --force' }); // same command head
    filed(at + 4 * DAY, {}, { topic: 'something-else' }); // neither
    filed(at + 5 * DAY, {}, { topic: 'test-output-links', state: 'withdrawn' }); // withdrawn
    filed(at + 6 * DAY, { replaces: RULE }); // quotes the rule
    // A prune batch's own suggestion about it never counts.
    filed(
      at + 7 * DAY,
      { source: 'vitrine', what: `${PRUNE_WHAT}: x`, replaces: RULE },
      { topic: 'test-output-links' },
    );
    const [rule] = ruleEntries(ctx());
    expect(rule?.entry.recurrence).toEqual({
      count: 3,
      first: at + 2 * DAY,
      last: at + 6 * DAY,
    });
  });

  test('a project file counts its own project only', () => {
    const at = NOW - 5 * DAY;
    applied(at, {
      kind: 'local',
      path: LOCAL,
      text: LOCAL_RULE,
      topic: 'seed-first',
      projectId: 'p-a',
    });
    filed(at + DAY, { projectId: 'p-b' }, { topic: 'seed-first' });
    filed(at + 2 * DAY, { projectId: 'p-a' }, { topic: 'seed-first' });
    const local = ruleEntries(ctx()).find((r) => r.entry.kind === 'local');
    expect(local?.entry.recurrence.count).toBe(1);
  });

  test('"covered, not followed" counts per rule, and goes to a review run counted', () => {
    const at = NOW - 20 * DAY;
    applied(at, {});
    for (const d of [1, 2]) {
      filed(
        at + d * DAY,
        {},
        {
          topic: 'test-output-links',
          verdict: 'reject',
          verdictRule: 'R4',
          verdictReason: 'covered: ~/.claude/CLAUDE.md:12, not followed',
        },
      );
    }
    filed(
      at + 3 * DAY,
      {},
      { verdict: 'reject', verdictRule: 'R4', verdictReason: 'covered: x.md:3' },
    );
    expect(notFollowedRules(db)).toEqual([
      { rule: '~/.claude/CLAUDE.md:12', count: 2, first: at + DAY, last: at + 2 * DAY },
    ]);
    expect(ruleEntries(ctx())[0]?.entry.notFollowed).toBe(2);
    const wrap = (from: string, text: string) => `<data from="${from}">${text}</data>`;
    const e = closingEvidence(db, wrap);
    expect(e.applied).toHaveLength(1);
    expect(e.applied[0]).toMatchObject({ topic: 'test-output-links', cameBack: 2, notFollowed: 2 });
    // Clipped and between data markers, never the full text.
    expect(e.applied[0]?.rule.startsWith('<data from=')).toBe(true);
    expect(e.applied[0]?.rule.length).toBeLessThan(200);
    expect(e.notFollowed[0]).toMatchObject({ count: 2 });
  });

  test('a rule taken out of its file, or replaced by a newer apply, is no longer listed', () => {
    applied(NOW - 20 * DAY, {});
    expect(ruleEntries(ctx())).toHaveLength(1);
    writeFileSync(GLOBAL, `# Rules\n\n${HAND}\n`);
    expect(ruleEntries(ctx())).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ cost and budgets

describe('cost', () => {
  const day = (d: string, projectId: string, replies: number, model = 'claude-opus-5-5') =>
    db.insert(t.usageDaily).values({ day: d, projectId, model, replies }).run();

  test('requests a day from the last 14 whole days; a project counts its own only', () => {
    day('2026-12-10', 'p-a', 100);
    day('2026-12-11', 'p-a', 300);
    day('2026-12-12', 'p-b', 1000);
    day('2026-12-16', 'p-a', 5000); // today: not a whole day
    day('2026-11-01', 'p-a', 9000); // older than 14 days
    const a = loadRate(db, 'p-a', NOW);
    expect(a?.requestsPerDay).toBe(200);
    // Opus 5.5's cache read: $4 × 0.05 per million tokens.
    expect(a?.usdPerToken).toBeCloseTo(0.2 / 1_000_000, 12);
    expect(loadRate(db, null, NOW)?.requestsPerDay).toBeCloseTo(1400 / 3, 6);
    expect(loadRate(db, 'p-c', NOW)).toBeNull();
    // 310 characters: about 100 tokens × 200 requests × 7 days × $0.0000002.
    const tokens = tokensOf(310);
    expect(tokens).toBe(Math.ceil(310 / CHARS_PER_TOKEN));
    const cost = costFrom(310, a);
    expect(cost).toMatchObject({ chars: 310, tokens, requestsPerDay: 200 });
    expect(cost.usdPerWeek).toBeCloseTo(tokens * 200 * 7 * 0.0000002, 12);
    // A skill's body loads only when used.
    expect(costFrom(310, a, false)).toEqual({
      chars: 310,
      tokens,
      requestsPerDay: null,
      usdPerWeek: null,
    });
  });

  test('a rule in a project file is priced at that project’s requests', () => {
    day('2026-12-10', 'p-a', 10);
    day('2026-12-10', 'p-b', 990);
    applied(NOW - 5 * DAY, { kind: 'local', path: LOCAL, text: LOCAL_RULE, projectId: 'p-a' });
    const local = ruleEntries(ctx())[0];
    expect(local?.entry.cost.requestsPerDay).toBe(10);
    expect(local?.entry.cost.tokens).toBe(tokensOf(LOCAL_RULE.length));
  });
});

describe('budgets', () => {
  test('one constants file: applying’s check reads the same budgets', () => {
    expect(BUDGETS.global).toBe(FILE_BUDGETS.global);
    expect(BUDGETS.local).toBe(FILE_BUDGETS.local);
    expect(BUDGETS.skill?.chars).toBe(Math.round(5_000 * CHARS_PER_TOKEN));
    expect(FILE_BUDGETS.rules.lines).toBe(100);
    expect(FILE_BUDGETS.skillDescription.chars).toBe(300);
    const over = 'x'.repeat((FILE_BUDGETS.global.chars ?? 0) + 1);
    expect(overBudget('global', '', over)).toContain('over their budget of 20,000');
  });

  test('the 90% warning', () => {
    const chars = FILE_BUDGETS.global.chars ?? 0;
    expect(budgetUse('global', 'x'.repeat(chars * WARN_SHARE - 1)).warn).toBe(false);
    expect(budgetUse('global', 'x'.repeat(chars * WARN_SHARE)).warn).toBe(true);
    const lines = `${'a\n'.repeat(140)}`;
    expect(budgetUse('global', lines).share).toBeCloseTo(140 / 150, 6);
    expect(budgetUse('global', lines).warn).toBe(true);
  });

  test('each file a loop rule stands in, and the global file, against its budget', () => {
    writeFileSync(GLOBAL, `${'y'.repeat(18_500)}\n${RULE}\n`);
    applied(NOW - 5 * DAY, { kind: 'local', path: LOCAL, text: LOCAL_RULE, projectId: 'p-a' });
    const files = fileBudgets(
      ctx(),
      ruleEntries(ctx()).map((x) => x.rule),
    );
    expect(files.map((f) => f.kind)).toEqual(['global', 'local']);
    expect(files[0]?.warn).toBe(true);
    expect(files[1]).toMatchObject({ lines: 3, budgetLines: 200, warn: false });
  });
});

// ------------------------------------------------------------------ the prune batch

const CAPS = {
  batchMin: 12,
  maxWaitDays: 4,
  minHours: 12,
  runsPerWeek: 4,
  runUsd: 1.5,
  budgetWeekUsd: 5,
  runAt: null,
};
const facts = (extra: Partial<ReviewFacts> = {}): ReviewFacts => ({
  on: true,
  waiting: 0,
  oldestWaitingAt: null,
  running: false,
  lastRunAt: null,
  weekRuns: 0,
  weekUsd: 0,
  limitSeenAt: null,
  spendToday: 0,
  spendUsualDay: null,
  caps: CAPS,
  ...extra,
});
const prune = (extra: Partial<PruneFacts> = {}): PruneFacts => ({
  on: true,
  lastAt: null,
  due: 2,
  near: 0,
  ...extra,
});
const said = (f: ReviewFacts, p: PruneFacts, owner = false) => {
  const d = shouldPrune(NOW, f, p, owner);
  return d.run ? 'run' : d.hold;
};

describe('the prune schedule', () => {
  test('off, the reviewer off, a run going, nothing due', () => {
    expect(said(facts(), prune({ on: false }))).toBe('off');
    expect(shouldPrune(NOW, facts(), prune({ on: false }))).toMatchObject({ why: PRUNE_OFF });
    expect(said(facts({ on: false }), prune())).toBe('off');
    expect(said(facts({ running: true }), prune())).toBe('running');
    expect(shouldPrune(NOW, facts(), prune({ due: 0 }))).toMatchObject({ why: NOTHING_TO_PRUNE });
  });

  test('monthly, or sooner when a file is at 90% of its budget', () => {
    expect(said(facts(), prune())).toBe('run');
    expect(said(facts(), prune({ lastAt: NOW - 29 * DAY }))).toBe('recent');
    expect(said(facts(), prune({ lastAt: NOW - 30 * DAY }))).toBe('run');
    expect(said(facts(), prune({ lastAt: NOW - 3 * DAY, near: 1 }))).toBe('run');
    // The owner's Prune now does not wait for the month.
    expect(said(facts(), prune({ lastAt: NOW - 3 * DAY }), true)).toBe('run');
  });

  test('the caps hold, for the owner’s Prune now too', () => {
    expect(said(facts({ weekRuns: 4 }), prune(), true)).toBe('runs');
    expect(said(facts({ weekUsd: 5 }), prune(), true)).toBe('budget');
    expect(said(facts({ limitSeenAt: NOW - HOUR }), prune(), true)).toBe('limit');
    // The schedule's pacing holds the sweep only.
    expect(said(facts({ lastRunAt: NOW - HOUR }), prune())).toBe('recent');
    expect(said(facts({ lastRunAt: NOW - HOUR }), prune(), true)).toBe('run');
    const d = shouldPrune(NOW, facts({ weekUsd: 4.5 }), prune());
    expect(d.run && d.usd).toBeCloseTo(0.5, 6);
  });
});

describe('the prune batch', () => {
  test('its input: loop-added rules past review only; a hand-written rule never', () => {
    applied(NOW - 70 * DAY, {});
    applied(NOW - 5 * DAY, { kind: 'local', path: LOCAL, text: LOCAL_RULE, projectId: 'p-a' });
    const input = pruneInput(ctx());
    expect(input.map((x) => x.rule.text)).toEqual([RULE]);
    expect(input.some((x) => x.rule.text === HAND)).toBe(false);
  });

  test('a prune that kept a rule moves its review date on', () => {
    applied(NOW - 70 * DAY, {});
    filed(
      NOW - 6 * DAY,
      { source: 'vitrine', what: `${PRUNE_WHAT}: kept`, replaces: RULE },
      { state: 'rejected', verdict: 'keep', stateAt: NOW - 5 * DAY },
    );
    expect(pruneInput(ctx())).toHaveLength(0);
    expect(ruleEntries(ctx())[0]?.entry.reviewAt).toBe(NOW - 5 * DAY + 60 * DAY);
  });

  test('opened as an ordinary batch; keep, removal, no park; the rest withdrawn at its end', () => {
    applied(NOW - 70 * DAY, {});
    const opened = openPrune(db, pruneInput(ctx()), { trigger: 'owner' }, NOW);
    if ('error' in opened) throw new Error(opened.error);
    expect(opened.run.mode).toBe('prune');
    const [row] = opened.batch;
    expect(row).toMatchObject({
      source: 'vitrine',
      state: 'in review',
      text: PRUNE_TEXT,
      replaces: RULE,
      topic: 'test-output-links',
      batchId: opened.run.id,
    });
    expect(row?.what.startsWith(PRUNE_WHAT)).toBe(true);
    expect(openPrune(db, pruneInput(ctx()), { trigger: 'owner' }, NOW)).toMatchObject({
      status: 409,
    });
    const id = row?.id ?? '';
    const base = { ids: [id], topic: 'test-output-links', reason: 'It still earns its place.' };
    expect(recordVerdict(db, opened.run.id, { ...base, verdict: 'park' }, NOW)).toMatchObject({
      error: expect.stringContaining('parks none'),
    });
    // A removal: no new text, the rule as the lines it replaces.
    const removal = recordVerdict(
      db,
      opened.run.id,
      {
        ...base,
        verdict: 'rewrite',
        draft: { target: 'global', heading: 'Rules', replaces: RULE, text: '', tokens: 0 },
      },
      NOW,
    );
    expect(removal).toEqual({ moved: [{ id, state: 'proposed' }] });
    closeRun(db, opened.run.id, { outcome: 'done' }, NOW + 1);
    expect(getSuggestion(db, id)?.state).toBe('proposed');
  });

  test('keep is for a prune batch only; a prune batch’s unreached rules are withdrawn', () => {
    applied(NOW - 70 * DAY, {});
    const opened = openPrune(db, pruneInput(ctx()), { trigger: 'schedule' }, NOW);
    if ('error' in opened) throw new Error(opened.error);
    const id = opened.batch[0]?.id ?? '';
    closeRun(db, opened.run.id, { outcome: 'capped' }, NOW + 1);
    expect(getSuggestion(db, id)).toMatchObject({ state: 'withdrawn', stateBy: 'vitrine' });
    // In an ordinary review run, keep is refused.
    const s = filed(NOW);
    db.insert(t.improveRuns)
      .values({ id: 'ir-0000000a', trigger: 'owner', startedAt: NOW, outcome: 'running' })
      .run();
    db.update(t.suggestions)
      .set({ state: 'in review', batchId: 'ir-0000000a' })
      .where(eq(t.suggestions.id, s.id))
      .run();
    const keep = { ids: [s.id], verdict: 'keep' as const, topic: 'x-y', reason: 'Fine.' };
    expect(recordVerdict(db, 'ir-0000000a', keep, NOW)).toMatchObject({
      error: expect.stringContaining('prune batch'),
    });
  });

  test('removal places nothing and takes the whole lines out', () => {
    const placed = placeText(`# Rules\n\n${HAND}\n${RULE}\n`, {
      heading: 'Rules',
      replaces: RULE,
      text: '',
    });
    expect(placed?.text).toBe(`# Rules\n\n${HAND}\n`);
    expect(placed?.added).toBe('');
  });
});

// ------------------------------------------------------------------ the sweep and Prune now, SDK faked

let script: (store: Db) => void = () => {};
const fakeSdk = {
  tool: (name: string, description: string, inputSchema: unknown, handler: unknown) => ({
    name,
    description,
    inputSchema,
    handler,
  }),
  createSdkMcpServer: (o: { name: string; tools: unknown[] }) => ({
    type: 'sdk',
    name: o.name,
    instance: { tools: o.tools },
  }),
  query({ prompt }: { prompt: AsyncIterable<unknown> }) {
    async function* go() {
      await prompt[Symbol.asyncIterator]().next();
      yield { type: 'system', subtype: 'init', session_id: 'claude-session-1' };
      script(db);
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: '',
        total_cost_usd: 0.2,
        num_turns: 3,
        usage: { input_tokens: 20_000, output_tokens: 500 },
        errors: [],
      };
    }
    return Object.assign(go(), { interrupt: async () => {}, close: () => {} });
  },
} as unknown as AgentSdk;

const options = (): ReviewerOptions => ({
  db,
  sdk: async () => fakeSdk,
  claude: async () => ({ ok: true, path: '/usr/bin/false', version: '2.1.400' }),
  folder: FOLDER,
  claudeDir: cli.claude,
  now: () => clock,
});

async function settled(id: string) {
  const end = Date.now() + 3000;
  while (getRun(db, id)?.outcome === 'running' && Date.now() < end) await Bun.sleep(5);
  return getRun(db, id);
}

const pruneRuns = () =>
  db.select().from(t.improveRuns).where(eq(t.improveRuns.mode, 'prune')).all();

describe('the sweep and Prune now', () => {
  test('off: the sweep starts no prune and Prune now refuses with a sentence', async () => {
    setSettings(db, { improvements: true, improveReviewer: true });
    applied(NOW - 70 * DAY, {});
    const reviewer = new Reviewer(options());
    reviewer.sweep();
    expect(pruneRuns()).toHaveLength(0);
    expect(reviewer.prune()).toEqual({ error: PRUNE_OFF, status: 403 });
    const app = new Hono();
    improveRoutes(app, reviewer);
    const res = await app.request(`${IMPROVE_PREFIX}/prune`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(res.status).toBe(403);
    const rules = (await (
      await app.request(`${IMPROVE_PREFIX}/rules`)
    ).json()) as ImproveRulesResponse;
    expect(rules.prune).toMatchObject({ on: false, due: 1, blocked: PRUNE_OFF });
    expect(rules.rules[0]).toMatchObject({ kind: 'global', recurrence: { count: 0 } });
  });

  test('on: the sweep starts one prune batch; its waiting change raises one Inbox line', async () => {
    setSettings(db, { improvements: true, improveReviewer: true, improvePrune: true });
    applied(NOW - 70 * DAY, {});
    script = (store) => {
      const run = runningRun(store);
      const row = store
        .select()
        .from(t.suggestions)
        .where(eq(t.suggestions.batchId, run?.id ?? ''))
        .get();
      recordVerdict(
        store,
        run?.id ?? '',
        {
          ids: [row?.id ?? ''],
          verdict: 'rewrite',
          topic: 'test-output-links',
          reason: 'Shorter.',
          draft: {
            target: 'global',
            heading: 'Rules',
            replaces: RULE,
            text: '- Link test output.',
            tokens: 6,
          },
        },
        clock,
      );
    };
    const reviewer = new Reviewer(options());
    reviewer.sweep();
    const [run] = pruneRuns();
    expect(run?.trigger).toBe('schedule');
    const done = await settled(run?.id ?? '');
    expect(done?.outcome).toBe('done');
    const lines = listInbox(db, null, clock).notifications.filter(
      (n) => n.kind === 'improve-prune',
    );
    expect(lines).toHaveLength(1);
    // Nothing more is due while its change waits; a second sweep starts nothing.
    clock = NOW + 13 * HOUR;
    reviewer.sweep();
    expect(pruneRuns()).toHaveLength(1);
    script = () => {};
  });

  test('Prune now while a cap holds is refused with the hold’s sentence', () => {
    setSettings(db, {
      improvements: true,
      improveReviewer: true,
      improvePrune: true,
      improveRunsPerWeek: 1,
    });
    applied(NOW - 70 * DAY, {});
    db.insert(t.improveRuns)
      .values({ id: 'ir-0000000b', trigger: 'owner', startedAt: NOW - HOUR, outcome: 'done' })
      .run();
    const reviewer = new Reviewer(options());
    const refused = reviewer.prune();
    expect(refused).toMatchObject({ status: 409, error: expect.stringContaining('this week') });
    expect(pruneRuns()).toHaveLength(0);
  });
});
