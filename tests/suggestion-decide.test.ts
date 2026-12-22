// The owner's decisions on the reviewer's proposed changes (docs/improvements.md, "Deciding"):
// each decision and its state move, an edit stored word for word, approve the rest, the moves a
// change's state does not allow, the owner's rejections in the next run's pack, To do's entry and
// the routes, refused when the request is not a browser page's.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import {
  approveRest,
  decideChange,
  listBatches,
  ownerRejections,
  readDecision,
  todoImprovements,
  weakens,
} from '../src/core/suggestion-decide.ts';
import {
  closeRun,
  EvidenceMemo,
  openReview,
  recordVerdict,
  type TranscriptReader,
} from '../src/core/suggestion-review.ts';
import { createSuggestion, getSuggestion, type NewSuggestion } from '../src/core/suggestions.ts';
import { listTodo } from '../src/core/todo.ts';
import { DECIDE_OWNER_ONLY, IMPROVE_PREFIX, improveRoutes } from '../src/server/improve/routes.ts';
import { Reviewer } from '../src/server/improve/service.ts';
import { type ReviewContext, reviewTools } from '../src/server/improve/tools.ts';
import type {
  ImproveApprovedRest,
  ImproveBatchesResponse,
  ImproveDecided,
  SuggestionDraft,
} from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-decide-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.HOME = join(root, 'home');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const CLAUDE = join(root, 'claude');
mkdirSync(process.env.HOME, { recursive: true });
mkdirSync(CLAUDE, { recursive: true });
writeFileSync(
  join(CLAUDE, 'CLAUDE.md'),
  '# Global rules\n\n## Tests\n\n- Never run the whole suite.\n',
);

const db = open();
const NOW = Date.now();
const noTranscript = () => null;

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  db.delete(t.suggestions).run();
  db.delete(t.improveRuns).run();
  db.delete(t.improveNotes).run();
  resetSettings(db, null);
});

let n = 0;
const file = (extra: Partial<NewSuggestion> = {}) =>
  createSuggestion(
    db,
    {
      source: 'session',
      sessionId: `s-${++n}`,
      target: 'global',
      text: `Give the exact URL of each test plan step (${n})`,
      what: 'The owner asked twice where a step is done',
      from: ['owner'],
      ...extra,
    },
    NOW + n,
  );

const DRAFT: SuggestionDraft = {
  target: 'global',
  heading: 'Tests',
  text: '- Give the exact URL where each test plan step is done.',
  tokens: 15,
};

interface Planned {
  extra?: Partial<NewSuggestion>;
  draft?: Partial<SuggestionDraft>;
  verdict?: 'accept' | 'reject' | 'park';
}

/** A reviewer run whose batch holds the planned suggestions, each judged; ended unless `going`. */
function batch(planned: Planned[], going = false): { run: string; ids: string[] } {
  const rows = planned.map((p) => file(p.extra));
  const opened = openReview(db, { trigger: 'owner' }, NOW + 100);
  if ('error' in opened) throw new Error(opened.error);
  planned.forEach((p, i) => {
    const verdict = p.verdict ?? 'accept';
    const row = rows[i];
    if (!row) throw new Error('no row');
    const v = recordVerdict(
      db,
      opened.run.id,
      {
        ids: [row.id],
        verdict,
        topic: `topic-${i}`,
        reason: 'Covers a gap no rule covers.',
        ...(verdict === 'reject' ? { rule: 'R1' } : {}),
        ...(verdict === 'accept' ? { draft: { ...DRAFT, ...p.draft } } : {}),
      },
      NOW + 110,
    );
    if ('error' in v) throw new Error(v.error);
  });
  if (!going) closeRun(db, opened.run.id, { outcome: 'done' }, NOW + 120);
  return { run: opened.run.id, ids: rows.map((r) => r.id) };
}

const stateOf = (id: string) => getSuggestion(db, id)?.state;

describe('deciding one change', () => {
  test('approve as drafted: approved, the draft’s text kept, who and when', () => {
    const { ids } = batch([{}]);
    const id = ids[0] ?? '';
    const r = decideChange(db, id, { decision: 'approve' }, NOW + 200);
    expect('row' in r).toBe(true);
    const row = getSuggestion(db, id);
    expect(row).toMatchObject({
      state: 'approved',
      stateBy: 'owner',
      decidedAt: NOW + 200,
      decidedBy: 'owner',
      approvedText: DRAFT.text,
      rejectedReason: null,
    });
  });

  test('approve with an edit: the text is stored word for word, spaces and lines kept', () => {
    const { ids } = batch([{}]);
    const id = ids[0] ?? '';
    const text = '  - Give the exact URL of each step.\n\n  (Not the page’s name.)  ';
    decideChange(db, id, { decision: 'approve', text }, NOW + 200);
    expect(getSuggestion(db, id)?.approvedText).toBe(text);
    const view = listBatches(db, noTranscript)[0]?.changes[0]?.suggestion;
    expect(view).toMatchObject({ state: 'approved', approvedText: text, edited: true });
  });

  test('reject with a reason and a quick choice; later undoes it while nothing is applied', () => {
    const { ids } = batch([{}]);
    const id = ids[0] ?? '';
    decideChange(
      db,
      id,
      { decision: 'reject', reason: 'Each plan says it.', quick: 'duplicate' },
      NOW + 200,
    );
    expect(getSuggestion(db, id)).toMatchObject({
      state: 'rejected',
      rejectedReason: 'Each plan says it.',
      rejectedQuick: 'duplicate',
      approvedText: null,
    });
    const undone = decideChange(db, id, { decision: 'later' }, NOW + 300);
    expect('row' in undone && undone.row.state).toBe('proposed');
    expect(getSuggestion(db, id)).toMatchObject({
      decidedAt: null,
      decidedBy: null,
      rejectedReason: null,
      rejectedQuick: null,
    });
  });

  test('later on a waiting change moves nothing', () => {
    const { ids } = batch([{}]);
    const id = ids[0] ?? '';
    const before = getSuggestion(db, id);
    decideChange(db, id, { decision: 'later' }, NOW + 200);
    expect(getSuggestion(db, id)).toEqual(before);
  });

  test('a decision on a change of another state is refused, and nothing moves', () => {
    const { ids } = batch([{}, { verdict: 'reject' }, { verdict: 'park' }]);
    const [change, rejected, parked] = ids as [string, string, string];
    decideChange(db, change, { decision: 'approve' }, NOW + 200);
    const twice = decideChange(db, change, { decision: 'reject', quick: 'not-now' }, NOW + 210);
    expect('status' in twice && twice.status).toBe(409);
    expect(stateOf(change)).toBe('approved');
    for (const id of [rejected, parked]) {
      const r = decideChange(db, id, { decision: 'approve' }, NOW + 220);
      expect('status' in r && r.status).toBe(409);
    }
    expect(stateOf(rejected)).toBe('rejected');
    expect(stateOf(parked)).toBe('parked');
    // A suggestion the reviewer rejected is not the owner's to undo.
    const undo = decideChange(db, rejected, { decision: 'later' }, NOW + 230);
    expect('status' in undo && undo.status).toBe(409);
    const waiting = file();
    const none = decideChange(db, waiting.id, { decision: 'approve' }, NOW + 240);
    expect('status' in none && none.status).toBe(409);
    expect(stateOf(waiting.id)).toBe('new');
    const missing = decideChange(db, 'sg-00000000', { decision: 'approve' }, NOW + 250);
    expect('status' in missing && missing.status).toBe(404);
  });

  test('an applied change cannot be undone', () => {
    const { ids } = batch([{}]);
    const id = ids[0] ?? '';
    decideChange(db, id, { decision: 'approve' }, NOW + 200);
    db.update(t.suggestions).set({ state: 'applied' }).run();
    const r = decideChange(db, id, { decision: 'later' }, NOW + 300);
    expect('status' in r && r.status).toBe(409);
    expect(stateOf(id)).toBe('applied');
  });

  test('a body is read strictly: one decision, its own fields, a reason on one line', () => {
    expect(readDecision({ decision: 'approve' })).toEqual({ decision: 'approve' });
    expect(
      readDecision({ decision: 'reject', reason: ' too\n  narrow ', quick: 'too-specific' }),
    ).toEqual({ decision: 'reject', reason: 'too narrow', quick: 'too-specific' });
    for (const bad of [
      null,
      [],
      { decision: 'apply' },
      { decision: 'reject' },
      { decision: 'reject', quick: 'never' },
      { decision: 'approve', text: '   ' },
      { decision: 'approve', reason: 'why' },
      { decision: 'later', text: 'x' },
      { decision: 'reject', reason: 'x'.repeat(201) },
    ]) {
      expect('error' in readDecision(bad)).toBe(true);
    }
  });
});

describe('a batch', () => {
  test('approve the rest approves every waiting change as drafted, not the decided ones', () => {
    const { run, ids } = batch([{}, {}, {}]);
    const [a, b, c] = ids as [string, string, string];
    decideChange(db, a, { decision: 'reject', quick: 'disagree' }, NOW + 200);
    decideChange(db, b, { decision: 'approve', text: 'My words.' }, NOW + 210);
    const r = approveRest(db, run, NOW + 300);
    expect(r).toEqual({ approved: 1 });
    expect(stateOf(a)).toBe('rejected');
    expect(getSuggestion(db, b)?.approvedText).toBe('My words.');
    expect(getSuggestion(db, c)).toMatchObject({ state: 'approved', approvedText: DRAFT.text });
  });

  test('approve the rest is refused while the run goes, and for an unknown run', () => {
    const { run, ids } = batch([{}], true);
    expect(approveRest(db, run, NOW + 300)).toMatchObject({ status: 409 });
    expect(stateOf(ids[0] ?? '')).toBe('proposed');
    expect(approveRest(db, 'ir-00000000', NOW + 300)).toMatchObject({ status: 404 });
  });

  test('the page’s batch: waiting first, by target, verdicts, flags and the reviewer’s others', () => {
    const { run, ids } = batch([
      { draft: { replaces: '- Never run the whole suite.', text: '- Run the suite when asked.' } },
      { extra: { source: 'vitrine', sessionId: null } },
      { verdict: 'reject' },
      { verdict: 'park' },
    ]);
    const [weak, vitrine] = ids as [string, string];
    decideChange(db, weak, { decision: 'approve' }, NOW + 200);
    const [b] = listBatches(db, noTranscript);
    expect(b?.run.id).toBe(run);
    expect(b?.waiting).toBe(1);
    expect(b?.byTarget).toEqual([{ target: 'global', count: 1 }]);
    expect(b?.verdicts).toEqual({ accept: 2, reject: 1, park: 1 });
    expect(b?.changes.map((c) => c.suggestion.id)).toEqual([vitrine, weak]);
    expect(b?.changes[0]?.flags).toEqual(['vitrine']);
    expect(b?.changes[0]?.sessions).toEqual([]);
    expect(b?.changes[1]?.flags).toEqual(['replaces', 'weakens']);
    expect(b?.others.map((o) => o.verdict)).toEqual(['reject', 'park']);
  });

  test('a waiting change’s excerpt is read once while its transcript keeps its size and time', () => {
    const line = (uuid: string, words: string) =>
      JSON.stringify({ type: 'user', uuid, message: { content: words } });
    let transcript = { size: 100, mtimeMs: 1, text: line('u-1', 'Where is the step done?') };
    const reads: string[] = [];
    const stats: string[] = [];
    const reader: TranscriptReader = {
      stat: (path) => {
        stats.push(path);
        return path === '/t/gone.jsonl'
          ? null
          : { size: transcript.size, mtimeMs: transcript.mtimeMs };
      },
      tail: (path) => {
        reads.push(path);
        return transcript.text;
      },
    };
    const memo = new EvidenceMemo(reader);
    const locate = (sessionId: string) => `/t/${sessionId}.jsonl`;
    batch([{ extra: { promptUuid: 'u-1' } }]);
    const excerpt = () => listBatches(db, locate, memo)[0]?.changes[0]?.excerpt;
    expect(excerpt()).toBe('Where is the step done?');
    expect(excerpt()).toBe('Where is the step done?');
    expect(excerpt()).toBe('Where is the step done?');
    // Three lists, one read: the size and time are looked at each time, the transcript once.
    expect(reads).toHaveLength(1);
    expect(stats).toHaveLength(3);
    // The transcript grows: read again, once.
    transcript = {
      size: 180,
      mtimeMs: 2,
      text: `${line('u-0', 'Before')}\n${line('u-1', 'Where now?')}`,
    };
    expect(excerpt()).toBe('Where now?');
    expect(excerpt()).toBe('Where now?');
    expect(reads).toHaveLength(2);
    // Touched with the same size: read again too.
    transcript = { ...transcript, mtimeMs: 3 };
    excerpt();
    expect(reads).toHaveLength(3);
    // Gone: no excerpt, nothing read.
    expect(listBatches(db, () => '/t/gone.jsonl', memo)[0]?.changes[0]?.excerpt).toBeNull();
    expect(reads).toHaveLength(3);
  });

  test('a change weakens a rule when it drops a guard word the lines it replaces hold', () => {
    expect(weakens('- Never push to main.', '- Push to main when asked.')).toBe(true);
    expect(weakens('- Never push to main.', '- Never push to main or release.')).toBe(false);
    expect(weakens('- Ask first before deleting.', '- Delete freely.')).toBe(true);
    expect(weakens(null, '- Anything.')).toBe(false);
  });
});

describe('what others read', () => {
  test('the owner’s last rejections, with their topic keys, reach the next run’s pack', async () => {
    const { ids } = batch([{}, {}]);
    const [a, b] = ids as [string, string];
    decideChange(
      db,
      a,
      { decision: 'reject', reason: 'Plans say it.', quick: 'duplicate' },
      NOW + 200,
    );
    decideChange(db, b, { decision: 'approve' }, NOW + 210);
    expect(ownerRejections(db).map((r) => [r.id, r.topic, r.quick])).toEqual([
      [a, 'topic-0', 'duplicate'],
    ]);
    file({ text: 'Say which browser each check used' });
    const next = openReview(db, { trigger: 'owner' }, NOW + 400);
    if ('error' in next) throw new Error(next.error);
    const ctx: ReviewContext = {
      db,
      runId: next.run.id,
      now: () => NOW + 400,
      claudeDir: CLAUDE,
      calls: 0,
      maxCalls: 20,
      capped: null,
    };
    const tool = reviewTools(ctx).find((x) => x.name === 'get_batch');
    const pack = (await tool?.run({})) as {
      ownerRejections: { topic: string; quick: string; reason: string }[];
    };
    expect(pack.ownerRejections).toHaveLength(1);
    expect(pack.ownerRejections[0]).toMatchObject({ topic: 'topic-0', quick: 'duplicate' });
    expect(pack.ownerRejections[0]?.reason).toContain('<data from=');
    expect(pack.ownerRejections[0]?.reason).toContain('Plans say it.');
  });

  test('at most 20 rejections are given, newest first', () => {
    // A run takes at most 20: two batches.
    const ids = [...batch(Array.from({ length: 20 }, () => ({}))).ids, ...batch([{}, {}]).ids];
    ids.forEach((id, i) => {
      decideChange(db, id, { decision: 'reject', quick: 'not-now' }, NOW + 200 + i);
    });
    const given = ownerRejections(db);
    expect(given).toHaveLength(20);
    expect(given[0]?.id).toBe(ids[21]);
  });

  test('To do: one entry per batch waiting, gone once every change is decided', () => {
    setSettings(db, { improvements: true });
    const { run, ids } = batch([
      {},
      { extra: { target: 'project', projectId: 'p1' } },
      { verdict: 'reject' },
    ]);
    expect(todoImprovements(db)).toEqual([{ runId: run, waiting: 2, global: 1, at: NOW + 100 }]);
    expect(listTodo(db, 'open', NOW + 200).improvements).toHaveLength(1);
    decideChange(db, ids[0] ?? '', { decision: 'approve' }, NOW + 200);
    expect(todoImprovements(db)[0]).toMatchObject({ waiting: 1, global: 0 });
    decideChange(db, ids[1] ?? '', { decision: 'reject', quick: 'wrong-place' }, NOW + 210);
    expect(todoImprovements(db)).toEqual([]);
    expect(listTodo(db, 'closed', NOW + 300).improvements).toBeUndefined();
  });

  test('To do says nothing while improvements are off', () => {
    batch([{}]);
    setSettings(db, { improvements: false });
    expect(todoImprovements(db)).toEqual([]);
  });
});

describe('the routes', () => {
  const app = () => {
    const a = new Hono();
    improveRoutes(a, new Reviewer({ db, claudeDir: CLAUDE, locate: noTranscript }));
    return a;
  };
  const PAGE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  const decide = (a: Hono, id: string, body: unknown, headers: Record<string, string> = PAGE) =>
    a.request(`${IMPROVE_PREFIX}/changes/${id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

  test('the owner’s page decides; a command (another site, or none) is refused', async () => {
    const a = app();
    const { run, ids } = batch([{}, {}]);
    const [first, second] = ids as [string, string];
    const callers: Record<string, string>[] = [
      { 'content-type': 'application/json' },
      { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      { 'sec-fetch-site': 'same-site', 'content-type': 'application/json' },
    ];
    for (const headers of callers) {
      const refused = await decide(a, first, { decision: 'approve' }, headers);
      expect(refused.status).toBe(403);
      expect(((await refused.json()) as { error: string }).error).toBe(DECIDE_OWNER_ONLY);
      const rest = await a.request(`${IMPROVE_PREFIX}/batches/${run}/approve-rest`, {
        method: 'POST',
        headers,
      });
      expect(rest.status).toBe(403);
    }
    expect(stateOf(first)).toBe('proposed');

    const ok = await decide(a, first, { decision: 'approve', text: 'Edited.' });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as ImproveDecided).suggestion).toMatchObject({
      state: 'approved',
      approvedText: 'Edited.',
      edited: true,
    });
    expect((await decide(a, first, { decision: 'reject', quick: 'not-now' })).status).toBe(409);
    expect((await decide(a, second, { decision: 'nope' })).status).toBe(400);
    expect((await decide(a, 'sg-00000000', { decision: 'approve' })).status).toBe(404);

    const rest = await a.request(`${IMPROVE_PREFIX}/batches/${run}/approve-rest`, {
      method: 'POST',
      headers: PAGE,
    });
    expect(rest.status).toBe(200);
    expect((await rest.json()) as ImproveApprovedRest).toEqual({ approved: 1 });

    const listed = await a.request(`${IMPROVE_PREFIX}/batches`);
    const body = (await listed.json()) as ImproveBatchesResponse;
    expect(body.batches[0]?.waiting).toBe(0);
    expect(body.batches[0]?.changes.map((c) => c.suggestion.state)).toEqual([
      'approved',
      'approved',
    ]);
  });

  test('deciding works with the reviewer off: a drafted batch stays decidable', async () => {
    const a = app();
    const { ids } = batch([{}]);
    setSettings(db, { improveReviewer: false });
    expect((await decide(a, ids[0] ?? '', { decision: 'approve' })).status).toBe(200);
  });
});
