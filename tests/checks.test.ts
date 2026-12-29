// How a check says it was confirmed: its fields stored and versioned, older records read as
// before, the one-word label, a check not verified never read as passed, the hints by task
// type (a reason silences one, three at most, none for sessions older than the release), the
// block `vitrine verified` prints, and the board's state with the owner's word on it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessionWork } from '../src/core/browse.ts';
import { buildCard, cardGaps } from '../src/core/card.ts';
import {
  CHECKS_SINCE,
  checkBrief,
  checkBriefs,
  checkHints,
  checksSince,
  ownerVerdicts,
  reportAnswers,
  verifiedText,
} from '../src/core/checks.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  createRecord,
  getRecord,
  labelOf,
  listRecords,
  listVersions,
  RecordError,
  updateRecord,
} from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { taskTypeDef } from '../src/core/task-types.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  BoardResponse,
  VerificationMethod,
  VerificationRecord,
  WorkRecord,
} from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-checks-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

let db: Db;
let n = 0;
beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** A new session of a type, with records made in order, a millisecond apart. */
function session(type: string | null, inputs: Record<string, unknown>[] = []): string {
  const sid = `checks-${++n}`;
  store.ensureSession(db, sid);
  if (type) store.setTaskType(db, sid, type, 'agent');
  // In the past, so what a test adds later is newer.
  let at = Date.now() - 1000;
  for (const input of inputs) {
    at += 5;
    add(sid, input, at);
  }
  return sid;
}
function add(sid: string, input: Record<string, unknown>, now = Date.now()): WorkRecord {
  const record = createRecord(db, sid, input, 'agent', { now });
  if (!record) throw new Error('no session');
  return record;
}
const check = (text: string, fields: Record<string, unknown> = {}) => ({
  kind: 'verification',
  text,
  state: 'passed',
  method: 'test',
  ...fields,
});
const hints = (sid: string) => buildCard(db, sid).hints.map((h) => h.text);
/** Marks a file as edited by the session, as the transcript indexer would. */
const edited = (sid: string, path: string) =>
  db.insert(t.activityFiles).values({ sessionId: sid, path, edits: 1, lastAt: Date.now() }).run();
const asCheck = (r: WorkRecord | null) => r as VerificationRecord;

describe('a check says how it was confirmed', () => {
  test('the new fields are stored, read back and versioned', () => {
    const sid = session('feature');
    const c1 = add(sid, { kind: 'criterion', text: 'The total drops', doneWhen: 'cart test' });
    const v = asCheck(
      add(
        sid,
        check('Removed a coupon in Chrome', {
          method: 'browser',
          at: 'http://localhost:3000/cart/42',
          steps: ['Open the cart', 'Remove SAVE15'],
          expect: 'The total drops to 35.70',
          checkYourself: 'Open /cart/42 and remove SAVE15',
          meets: [c1.id],
        }),
      ),
    );
    expect(v).toMatchObject({
      label: 'seen',
      at: 'http://localhost:3000/cart/42',
      steps: ['Open the cart', 'Remove SAVE15'],
      expect: 'The total drops to 35.70',
      checkYourself: 'Open /cart/42 and remove SAVE15',
      notVerified: false,
      meets: [c1.id],
      command: null,
      na: null,
    });
    expect(getRecord(db, c1.id)).toMatchObject({ doneWhen: 'cart test', na: null });
    updateRecord(db, v.id, { command: 'bun test tests/cart.test.ts', steps: [] }, 'agent');
    const versions = listVersions(db, v.id) ?? [];
    expect(versions.map((x) => x.n)).toEqual([1, 2]);
    expect(versions[0]?.record).toMatchObject({ steps: ['Open the cart', 'Remove SAVE15'] });
    expect(versions[1]?.record).toMatchObject({
      steps: [],
      command: 'bun test tests/cart.test.ts',
    });
  });

  test('a record written before these fields reads as before', () => {
    const sid = session(null);
    const old = add(sid, check('Old check', { method: 'command', notes: 'fine' }));
    // As an older build stored it: only method and notes in data.
    db.sqlite
      .query('UPDATE work_records SET data = ? WHERE id = ?')
      .run(JSON.stringify({ method: 'command', notes: 'fine' }), old.id);
    expect(getRecord(db, old.id)).toMatchObject({
      method: 'command',
      notes: 'fine',
      state: 'passed',
      label: 'ran',
      command: null,
      at: null,
      steps: [],
      checkYourself: null,
      notVerified: false,
      meets: [],
    });
  });

  test('each way of checking has one label', () => {
    const labels = (['test', 'command', 'other', 'browser', 'screen', 'code'] as const).map(
      (method: VerificationMethod) => labelOf({ method }),
    );
    expect(labels).toEqual(['ran', 'ran', 'ran', 'seen', 'seen', 'read']);
    expect(labelOf({ method: 'browser', notVerified: true })).toBe('not-checked');
  });

  test('bad input says what to fix', () => {
    const sid = session(null);
    const criterion = add(sid, { kind: 'goal', text: 'A goal' });
    const bad = (input: Record<string, unknown>) => () => createRecord(db, sid, input, 'agent');
    expect(bad(check('x', { steps: Array.from({ length: 21 }, () => 'a step') }))).toThrow(
      'steps: expected a list of steps (at most 20)',
    );
    expect(bad(check('x', { steps: ['ok', ' '] }))).toThrow('steps[1]: expected some text');
    expect(bad(check('x', { meets: [criterion.id] }))).toThrow(
      `meets: no criterion ${criterion.id} in this session`,
    );
    expect(bad(check('x', { notVerified: 'yes' }))).toThrow(RecordError);
  });
});

describe('a check that was not verified', () => {
  test('is stored blocked, with why, and never becomes passed', () => {
    const sid = session('bugfix');
    const v = add(sid, {
      kind: 'verification',
      text: 'Receipt email',
      notVerified: true,
      why: 'no mail provider here',
    });
    expect(v).toMatchObject({
      state: 'blocked',
      method: 'other',
      label: 'not-checked',
      why: 'no mail provider here',
    });
    // What an older build reads: the state column alone, never passed.
    const row = db.sqlite.query('SELECT state FROM work_records WHERE id = ?').get(v.id);
    expect(row).toEqual({ state: 'blocked' });
    expect(() => updateRecord(db, v.id, { state: 'passed' }, 'agent')).toThrow(
      'a check that was not verified has no result',
    );
    expect(() =>
      createRecord(
        db,
        sid,
        { kind: 'verification', text: 'x', notVerified: true, why: 'no', state: 'passed' },
        'agent',
      ),
    ).toThrow('a check that was not verified has no result');
    expect(() =>
      createRecord(db, sid, { kind: 'verification', text: 'x', notVerified: true }, 'agent'),
    ).toThrow('why: say why it was not verified');
  });

  test('does not count as reproducing a bug', () => {
    const sid = session('bugfix', [
      { kind: 'goal', text: 'Fix it' },
      { kind: 'verification', text: 'Prod only', notVerified: true, why: 'no access' },
      check('Cart test'),
    ]);
    const card = buildCard(db, sid);
    expect(card.gaps.map((g) => g.text)).toContain('reproduction (a failing check before the fix)');
    expect(
      cardGaps({ type: taskTypeDef('bugfix'), records: card.records, noticed: [], lastEditAt: 0 })
        .length,
    ).toBeGreaterThan(0);
  });
});

describe('hints', () => {
  test('a visible change in a feature: a capture, steps and a check-it-yourself line', () => {
    const sid = session('feature', [check('Cart test', { command: 'bun test' })]);
    expect(hints(sid)).toEqual([]);
    edited(sid, '/repo/web/src/cart.tsx');
    edited(sid, '/repo/web/src/cart.test.tsx');
    expect(hints(sid)).toEqual([
      'a visible change, with no capture, steps to reproduce or check-it-yourself line yet',
    ]);
    const fix = buildCard(db, sid).hints[0]?.fix;
    expect(fix).toContain('vitrine mark v1 --step');
    add(sid, check('Cart in Chrome', { method: 'browser', checkYourself: 'Open /cart/42' }));
    // A line for the owner, but still nothing to see or repeat.
    expect(hints(sid)).toEqual(['a visible change, with no capture or steps to reproduce yet']);
    add(sid, check('Again', { method: 'browser', steps: ['Open /cart/42'] }));
    expect(hints(sid)).toEqual([]);
  });

  test('a test file alone, or an investigation, is no visible change', () => {
    const tests = session('feature', [check('x')]);
    edited(tests, '/repo/tests/e2e/cart.spec.ts');
    edited(tests, '/repo/web/src/__tests__/cart.tsx');
    expect(hints(tests)).toEqual([]);
    const look = session('investigation', [check('Looked', { method: 'browser' })]);
    edited(look, '/repo/web/src/cart.tsx');
    expect(hints(look)).toEqual([]);
  });

  test('a reason given with --na silences the session hints, and is kept', () => {
    const sid = session('feature', [check('Cart test')]);
    edited(sid, '/repo/web/src/cart.css');
    expect(hints(sid)).toHaveLength(1);
    const v1 = listRecords(db, sid).find((r) => r.kind === 'verification');
    updateRecord(db, v1?.id ?? '', { na: 'only a comment changed in the stylesheet' }, 'agent');
    expect(hints(sid)).toEqual([]);
    expect(getRecord(db, v1?.id ?? '')).toMatchObject({
      na: 'only a comment changed in the stylesheet',
    });
  });

  test('a bugfix whose passing check does not repeat the failing one', () => {
    const sid = session('bugfix', [
      check('Cart test', { state: 'failed', command: 'bun test tests/cart.test.ts' }),
      check('Whole suite', { command: 'bun test' }),
    ]);
    expect(hints(sid)).toEqual(['no passing check repeats the failing one (v1)']);
    // A passing check that says how it was seen failing answers it too.
    const v2 = listRecords(db, sid).find((r) => r.text === 'Whole suite')?.id ?? '';
    updateRecord(db, v2, { red: 'expected 35.70, got 42.00' }, 'agent');
    expect(hints(sid)).toEqual([]);
    updateRecord(db, v2, { red: null }, 'agent');
    add(sid, check('Cart test again', { command: '  bun test   tests/cart.test.ts' }));
    expect(hints(sid)).toEqual([]);
    // Steps at the same place count as the same check.
    const ui = session('bugfix', [
      check('Total stays', { state: 'failed', method: 'browser', at: '/cart/42' }),
      check('Total drops', {
        method: 'browser',
        at: '/cart/42',
        steps: ['Remove SAVE15'],
        checkYourself: 'Watch #3',
      }),
    ]);
    expect(hints(ui).filter((h) => h.startsWith('no passing'))).toEqual([]);
  });

  test('a criterion met with no check behind it, unless a check, the owner or a reason backs it', () => {
    const sid = session('feature');
    const c1 = add(sid, { kind: 'criterion', text: 'One', state: 'met' });
    const c2 = add(sid, { kind: 'criterion', text: 'Two', state: 'met' });
    const c3 = add(sid, { kind: 'criterion', text: 'Three', state: 'met' });
    expect(hints(sid)).toEqual(['c1 c2 c3 met with no check behind it']);
    // The page may say so: this session's checks could name their criteria.
    expect(sessionWork(db, sid).checksLinked).toBe(true);
    add(sid, check('Covers one', { meets: [c1.id] }));
    const two = createRecord(
      db,
      sid,
      { kind: 'human', text: 'Checked two', category: 'checked', asked: true, relatesTo: c2.id },
      'agent',
    )!;
    expect(hints(sid)).toEqual([
      'c3 met with no check behind it',
      "c2 met only on your report of the owner's check",
    ]);
    updateRecord(db, two.id, { ownerWord: 'confirmed' }, 'owner');
    expect(hints(sid)).toEqual(['c3 met with no check behind it']);
    updateRecord(db, c3.id, { na: 'the type checker covers it' }, 'agent');
    expect(hints(sid)).toEqual([]);
  });

  test('work reported done on read-only checks, where something could run', () => {
    const sid = session('refactor', [check('Read the new module', { method: 'code' })]);
    expect(hints(sid)).toEqual([]);
    store.setSession(db, sid, { summary: 'Split the module.' });
    expect(hints(sid)).toEqual(['only read the code so far']);
    add(sid, { kind: 'human', text: 'They ran it', category: 'checked', asked: true });
    expect(hints(sid)).toEqual(['only read the code so far']);
    createRecord(
      db,
      sid,
      { kind: 'human', text: 'Looks right', category: 'checked', asked: true },
      'owner',
    );
    expect(hints(sid)).toEqual([]);
    const look = session('investigation', [check('Read it', { method: 'code' })]);
    store.setSession(db, look, { summary: 'Found it.' });
    expect(hints(look)).toEqual([]);
  });

  test('three at most', () => {
    const sid = session('bugfix', [
      check('Cart test', { state: 'failed', command: 'bun test a' }),
      check('Other', { method: 'code' }),
      { kind: 'criterion', text: 'Bare', state: 'met' },
    ]);
    const all = checkHints({
      type: taskTypeDef('bugfix'),
      records: listRecords(db, sid),
      uiChanged: true,
      captures: false,
      reportedDone: true,
    });
    expect(all.map((h) => h.text)).toEqual([
      'a visible change, with no capture, steps to reproduce or check-it-yourself line yet',
      'no passing check repeats the failing one (v1)',
      'c1 met with no check behind it',
    ]);
  });

  test('none for a session that started before checks said how', () => {
    const sid = session('feature', [check('Cart test')]);
    edited(sid, '/repo/web/src/cart.tsx');
    expect(hints(sid)).toHaveLength(1);
    const since = checksSince(db) ?? 0;
    db.sqlite.query('UPDATE sessions SET started_at = ? WHERE id = ?').run(since - 60_000, sid);
    const card = buildCard(db, sid);
    expect(card).toMatchObject({ hints: [], gated: false });
    expect(sessionWork(db, sid).checksLinked).toBe(false);
    expect(checkBriefs(db, [sid]).size).toBe(0);
  });

  test('the store remembers when checks began to say how, once', () => {
    const row = db.sqlite.query('SELECT value FROM settings WHERE key = ?').get(CHECKS_SINCE) as {
      value: string;
    };
    expect(Number(row.value)).toBeGreaterThan(Date.now() - 600_000);
    expect(checksSince(db)).toBe(Number(row.value));
  });
});

describe('vitrine verified', () => {
  test('a bugfix: what ran, what failed first, what was not checked, how to check', () => {
    const sid = session('bugfix', [
      check('Cart test', {
        state: 'failed',
        command: 'bun test tests/cart.test.ts',
        notes: 'expected 35.70, got 42.00',
      }),
      check('Cart test', { command: 'bun test tests/cart.test.ts' }),
      check('Cart test', { command: 'bun test tests/cart.test.ts' }),
      {
        kind: 'verification',
        text: 'Receipt email shows the new total',
        notVerified: true,
        why: 'no mail provider here',
        checkYourself: 'After the deploy, buy with a test card: the receipt says 35.70',
      },
    ]);
    expect(verifiedText(listRecords(db, sid), 'http://x/s/1')).toBe(
      [
        'Verified:',
        '- Ran `bun test tests/cart.test.ts`: Cart test (watched failing first)',
        'Not checked:',
        '- Receipt email shows the new total: no mail provider here',
        'Check it yourself:',
        '- After the deploy, buy with a test card: the receipt says 35.70',
        'view: http://x/s/1',
      ].join('\n'),
    );
  });

  test('a check that says how it was seen failing', () => {
    const sid = session('bugfix', [
      check('Coupon test', { command: 'bun test tests/coupon.test.ts', red: 'got 42.00' }),
      check('Coupon test', { command: 'bun test tests/coupon.test.ts' }),
      check('Lint', { method: 'command' }),
    ]);
    expect(verifiedText(listRecords(db, sid), 'http://x/s/3')).toBe(
      [
        'Verified:',
        '- Ran: Lint',
        '- Ran `bun test tests/coupon.test.ts`: Coupon test (watched failing first: got 42.00)',
        'view: http://x/s/3',
      ].join('\n'),
    );
  });

  test('what was seen and left out comes last, with why; one done after all is not there', () => {
    const left = { kind: 'decision', outOfScope: true };
    const sid = session('feature', [
      { kind: 'decision', text: 'Recompute on the server' },
      { ...left, text: 'The receipt rounds too', why: 'a different template' },
      { ...left, text: 'The badge wraps', state: 'reversed' },
      { ...left, text: 'The old endpoint has no test' },
    ]);
    const leftOut = [
      'Left out:',
      '- The receipt rounds too: a different template',
      '- The old endpoint has no test',
      'view: http://x/s/4',
    ];
    expect(verifiedText(listRecords(db, sid), 'http://x/s/4').split('\n')).toEqual([
      'Verified: nothing recorded yet. Record each check with vitrine verify.',
      ...leftOut,
    ]);
    add(sid, check('Cart test'));
    expect(verifiedText(listRecords(db, sid), 'http://x/s/4').split('\n')).toEqual([
      'Verified:',
      '- Ran: Cart test',
      ...leftOut,
    ]);
    const bad = () => createRecord(db, sid, { ...left, text: 'x', outOfScope: 'yes' }, 'agent');
    expect(bad).toThrow('outOfScope: true or false');
  });

  test('a UI change: seen with a capture, the shortest way to check first', () => {
    const sid = session('feature', [
      check('Removed a coupon in Chrome', {
        method: 'browser',
        at: 'http://localhost:3000/cart/42',
        steps: ['Open the cart', 'Remove SAVE15'],
        expect: 'the total drops to 35.70',
        checkYourself:
          'On staging after the deploy: open /cart/42, remove SAVE15, the total reads 35.70',
      }),
      check('Cart unit test', {
        command: 'bun test tests/cart.test.ts',
        checkYourself: 'Watch #12',
      }),
      check('Mobile layout', { state: 'partial', method: 'screen', notes: 'the badge wraps' }),
    ]);
    expect(verifiedText(listRecords(db, sid), 'http://x/s/2')).toBe(
      [
        'Verified:',
        '- Ran `bun test tests/cart.test.ts`: Cart unit test',
        '- Seen at http://localhost:3000/cart/42: Removed a coupon in Chrome. Expected: the total drops to 35.70',
        'Did not pass:',
        '- Seen: Mobile layout (partial): the badge wraps',
        'Check it yourself:',
        '- Watch #12',
        '- On staging after the deploy: open /cart/42, remove SAVE15, the total reads 35.70',
        'view: http://x/s/2',
      ].join('\n'),
    );
  });

  test('an investigation: read only, with a reason a field does not apply', () => {
    const sid = session('investigation', [
      check('The retry loop gives up after three tries', {
        method: 'code',
        na: 'nothing to run: the bug needs the production queue',
      }),
    ]);
    expect(verifiedText(listRecords(db, sid), 'http://x/s/3')).toBe(
      [
        'Verified:',
        '- Read only: The retry loop gives up after three tries',
        'Not checked:',
        '- nothing to run: the bug needs the production queue',
        'view: http://x/s/3',
      ].join('\n'),
    );
  });

  test('nothing recorded yet', () => {
    expect(verifiedText([], 'http://x/s/4')).toBe(
      'Verified: nothing recorded yet. Record each check with vitrine verify.\nview: http://x/s/4',
    );
  });
});

describe("the board's state and the owner's word", () => {
  const brief = (records: WorkRecord[], summary: string | null = 'Done.') =>
    checkBrief(records, summary, 'idle');

  test('verified, read only, and waiting for the owner once reported done', () => {
    const sid = session('feature', [
      check('Cart test', { state: 'failed' }),
      check('Cart test'),
      check('Cart test'),
      check('Read', { method: 'code' }),
      { kind: 'verification', text: 'Email', notVerified: true, why: 'no mail here' },
    ]);
    // Each check once, as the page counts them.
    expect(brief(listRecords(db, sid), null)).toMatchObject({
      state: 'verified',
      waiting: false,
      ran: 1,
      seen: 0,
      read: 1,
      notChecked: 1,
    });
    expect(brief(listRecords(db, sid))).toMatchObject({ state: 'verified', waiting: true });
    expect(checkBrief(listRecords(db, sid), 'Done.', 'busy')).toMatchObject({ waiting: false });
    const read = session('feature', [check('Read', { method: 'code' })]);
    expect(brief(listRecords(db, read))).toMatchObject({ state: 'read', waiting: true });
    expect(brief(listRecords(db, session('feature')))).toBeNull();
  });

  test('a check of the owner’s the session reports: said as reported, still waiting for them', () => {
    const sid = session('feature', [
      check('Cart test', { command: 'bun test tests/cart.test.ts' }),
      { kind: 'human', text: 'They removed SAVE15 on staging', category: 'checked', asked: true },
    ]);
    const lines = () => verifiedText(listRecords(db, sid), 'http://x/s/9').split('\n');
    const reported = { state: 'checked', recorded: true, waiting: true };
    expect(brief(listRecords(db, sid))).toMatchObject(reported);
    expect(lines().slice(-3)).toEqual([
      'Reported as checked by you, until you confirm it on the page:',
      '- They removed SAVE15 on staging',
      'view: http://x/s/9',
    ]);
    createRecord(
      db,
      sid,
      { kind: 'human', text: 'Looks right', category: 'checked', asked: false },
      'owner',
    );
    const own = brief(listRecords(db, sid));
    expect(own).toMatchObject({ state: 'checked', waiting: false });
    expect(own?.recorded).toBeUndefined();
    expect(lines()).toContain('- Confirmed: Looks right');
    // A later report takes nothing from their own word while no newer check passed.
    add(sid, { kind: 'human', text: 'They saw it again', category: 'checked', asked: true });
    expect(brief(listRecords(db, sid))?.recorded).toBeUndefined();
    add(sid, check('Cart test on a phone'), Date.now() + 10);
    add(
      sid,
      { kind: 'human', text: 'They saw it on a phone', category: 'checked', asked: true },
      Date.now() + 20,
    );
    expect(brief(listRecords(db, sid))).toMatchObject(reported);
  });

  test('the owner confirms the report, or says it is not what they said', async () => {
    const app = createApp({ db, hub: new ChangeHub(1), webRoot: join(HOME, 'web') });
    const answer = async (id: string, ownerWord: string) =>
      (
        await app.request(`/api/records/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ownerWord }),
        })
      ).status;
    const reported = () => {
      const sid = session('feature', [
        check('Cart test'),
        { kind: 'human', text: 'They removed SAVE15', category: 'checked', asked: true },
      ]);
      return { sid, id: listRecords(db, sid).find((r) => r.kind === 'human')?.id ?? '' };
    };
    const yes = reported();
    expect(await answer(yes.id, 'confirmed')).toBe(200);
    const confirmed = brief(listRecords(db, yes.sid));
    expect(confirmed).toMatchObject({ state: 'checked', waiting: false });
    expect(confirmed?.recorded).toBeUndefined();
    expect(verifiedText(listRecords(db, yes.sid), 'x')).toContain(
      '- Confirmed: They removed SAVE15',
    );
    expect(reportAnswers(listRecords(db, yes.sid)).map((r) => r.id)).toEqual([yes.id]);

    const no = reported();
    expect(await answer(no.id, 'disputed')).toBe(200);
    expect(brief(listRecords(db, no.sid))).toMatchObject({ state: 'verified', waiting: true });
    expect(verifiedText(listRecords(db, no.sid), 'x')).not.toContain('SAVE15');
    expect(reportAnswers(listRecords(db, no.sid)).map((r) => r.id)).toEqual([no.id]);
  });

  test('their word alone is no check: the text still asks for one', () => {
    const sid = session('feature', [
      { kind: 'human', text: 'They saw it on staging', category: 'checked', asked: true },
    ]);
    expect(verifiedText(listRecords(db, sid), 'http://x/s/9').split('\n')).toEqual([
      'Verified: nothing recorded yet. Record each check with vitrine verify.',
      'Reported as checked by you, until you confirm it on the page:',
      '- They saw it on staging',
      'view: http://x/s/9',
    ]);
  });

  test('"Looks right" and "Not right" through the API, until a newer passing check', async () => {
    const sid = session('feature', [check('Cart test', { checkYourself: 'Open /cart/42' })]);
    const app = createApp({ db, hub: new ChangeHub(1), webRoot: join(HOME, 'web') });
    const post = (body: Record<string, unknown>) =>
      app.request(`/api/sessions/${sid}/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const board = async () =>
      ((await (await app.request('/api/sessions')).json()) as BoardResponse).sessions.find(
        (s) => s.id === sid,
      )?.checks;
    expect(await board()).toMatchObject({ state: 'verified', waiting: true });
    const v1 = listRecords(db, sid).find((r) => r.kind === 'verification');
    const wrong = await post({
      kind: 'human',
      text: 'Not right: the total still reads 42.00 on a phone',
      category: 'rejected',
      asked: true,
      relatesTo: v1?.id,
    });
    expect(wrong.status).toBe(201);
    expect(await board()).toMatchObject({ state: 'wrong', waiting: false });
    expect(ownerVerdicts(listRecords(db, sid)).map((h) => h.text)).toEqual([
      'Not right: the total still reads 42.00 on a phone',
    ]);
    add(sid, check('Cart test on a narrow screen'), Date.now() + 10);
    expect(await board()).toMatchObject({ state: 'verified', waiting: true });
    await new Promise((r) => setTimeout(r, 15));
    await post({ kind: 'human', text: 'Looks right', category: 'checked', asked: true });
    expect(await board()).toMatchObject({ state: 'checked', waiting: false });
  });
});
