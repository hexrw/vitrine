import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  closeRecord,
  createRecord,
  getRecord,
  listRecords,
  RecordError,
  updateRecord,
} from '../src/core/records.ts';
import {
  DEFAULT_SETTINGS,
  getSettings,
  parseSettingsPatch,
  SettingsError,
  setSettings,
} from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';
import type { WorkRecord } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-records-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

const SID = 'recorder';
let db: Db;
let shot = 0;
let other = 0;

beforeAll(async () => {
  db = open();
  store.ensureSession(db, SID);
  store.ensureSession(db, 'someone-else');
  shot = await store.addItem(db, SID, { kind: 'note', title: 'proof', body: 'it works' });
  other = await store.addItem(db, 'someone-else', { kind: 'note', body: 'not yours' });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const make = (input: Record<string, unknown>, by: 'owner' | 'agent' = 'agent') =>
  createRecord(db, SID, input, by) as WorkRecord;

describe('creating records', () => {
  test('each kind with its defaults and its own fields', () => {
    const goal = make({ kind: 'goal', text: 'Coupons can be removed from the cart' });
    expect(goal).toMatchObject({
      kind: 'goal',
      state: 'open',
      closedAt: null,
      position: 1,
      createdBy: 'agent',
      evidence: [],
    });
    expect(goal.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    const criterion = make({ kind: 'criterion', text: 'Total updates', evidence: [shot] });
    expect(criterion).toMatchObject({ state: 'open', evidence: [shot] });
    expect(make({ kind: 'criterion', text: 'Second one' }).position).toBe(2);
    const decision = make({
      kind: 'decision',
      text: 'Recompute the total on the server',
      why: 'one source of truth',
      rejected: [{ option: 'recompute in the browser', why: 'drifts' }, { option: 'cache it' }],
    });
    expect(decision).toMatchObject({
      state: 'made',
      why: 'one source of truth',
      rejected: [
        { option: 'recompute in the browser', why: 'drifts' },
        { option: 'cache it', why: null },
      ],
    });
    const check = make({
      kind: 'verification',
      text: 'Removed a coupon in Chrome',
      state: 'passed',
      method: 'browser',
      evidence: [shot],
    });
    expect(check).toMatchObject({ state: 'passed', method: 'browser', notes: null });
    expect(check.closedAt).toBe(check.createdAt);
    const change = make({
      kind: 'untracked',
      text: 'Raised the PHP memory limit',
      target: 'server',
      where: 'web-1:/etc/php/8.3/fpm/php.ini',
      undo: 'set memory_limit back to 256M',
    });
    expect(change).toMatchObject({
      state: 'open',
      target: 'server',
      undo: 'set memory_limit back to 256M',
    });
    const question = make({
      kind: 'question',
      text: 'Keep the old coupon endpoint?',
      defaultAction: 'keep it for one release',
    });
    expect(question).toMatchObject({
      state: 'open',
      defaultAction: 'keep it for one release',
      answer: null,
    });
  });

  test('a session lists its records kind by kind, each in order', () => {
    expect(listRecords(db, SID).map((r) => [r.kind, r.position])).toEqual([
      ['goal', 1],
      ['criterion', 1],
      ['criterion', 2],
      ['decision', 1],
      ['verification', 1],
      ['untracked', 1],
      ['question', 1],
    ]);
    expect(store.listSessions(db).find((s) => s.id === SID)?.openQuestions).toBe(1);
  });

  test.each([
    [{ kind: 'wish', text: 'x' }, /kind/],
    [{ kind: 'goal' }, /text/],
    [{ kind: 'goal', text: '   ' }, /text/],
    [{ kind: 'goal', text: 'x'.repeat(2001) }, /at most/],
    [{ kind: 'goal', text: 'x', why: 'no' }, /not a field of a goal record: why/],
    [{ kind: 'goal', text: 'x', state: 'answered' }, /state/],
    [{ kind: 'verification', text: 'x', method: 'browser' }, /result/],
    [{ kind: 'verification', text: 'x', state: 'passed' }, /method/],
    [{ kind: 'verification', text: 'x', state: 'passed', method: 'vibes' }, /method/],
    [{ kind: 'untracked', text: 'x', target: 'server' }, /target and where/],
    [{ kind: 'decision', text: 'x', rejected: [{ why: 'no option' }] }, /rejected.option/],
    [{ kind: 'decision', text: 'x', rejected: 'nope' }, /rejected/],
    [{ kind: 'criterion', text: 'x', evidence: [0] }, /evidence/],
    [{ kind: 'criterion', text: 'x', evidence: ['1'] }, /evidence/],
  ])('refuses %j', (input, message) => {
    expect(() => createRecord(db, SID, input, 'agent')).toThrow(message);
  });

  test('refuses evidence from another session, and makes nothing', () => {
    const before = listRecords(db, SID).length;
    expect(() =>
      createRecord(db, SID, { kind: 'criterion', text: 'x', evidence: [other] }, 'agent'),
    ).toThrow(RecordError);
    expect(listRecords(db, SID)).toHaveLength(before);
  });

  test('answers null for a session that does not exist', () => {
    expect(createRecord(db, 'nobody', { kind: 'goal', text: 'x' }, 'agent')).toBeNull();
  });
});

describe('changing records', () => {
  test('a closing state sets closedAt once; reopening clears it', () => {
    const goal = listRecords(db, SID).find((r) => r.kind === 'goal')!;
    const met = updateRecord(db, goal.id, { state: 'met' }, 'owner')!;
    expect(met).toMatchObject({ state: 'met', updatedBy: 'owner', createdBy: 'agent' });
    expect(met.closedAt).toBeGreaterThan(0);
    const dropped = updateRecord(db, goal.id, { state: 'dropped' }, 'owner')!;
    expect(dropped.closedAt).toBe(met.closedAt);
    expect(updateRecord(db, goal.id, { state: 'open' }, 'agent')?.closedAt).toBeNull();
  });

  test('fields merge; evidence is replaced; a field of another kind is refused', () => {
    const decision = listRecords(db, SID).find((r) => r.kind === 'decision')!;
    const changed = updateRecord(db, decision.id, { rejected: [] }, 'agent')!;
    expect(changed).toMatchObject({ why: 'one source of truth', rejected: [] });
    expect(() => updateRecord(db, decision.id, { method: 'test' }, 'agent')).toThrow(
      /not a field of a decision record: method/,
    );
    expect(() => updateRecord(db, decision.id, { kind: 'goal' }, 'agent')).toThrow(/kind/);
    const criterion = listRecords(db, SID).find((r) => r.kind === 'criterion')!;
    expect(updateRecord(db, criterion.id, { evidence: [] }, 'agent')?.evidence).toEqual([]);
    expect(updateRecord(db, 'no-such-record', { text: 'x' }, 'agent')).toBeNull();
  });

  test('close takes a closing state, and an answer for a question', () => {
    const question = listRecords(db, SID).find((r) => r.kind === 'question')!;
    expect(() => closeRecord(db, question.id, { state: 'open' }, 'owner')).toThrow(/state/);
    const answered = closeRecord(
      db,
      question.id,
      { state: 'answered', answer: 'drop it' },
      'owner',
    );
    expect(answered).toMatchObject({ state: 'answered', answer: 'drop it' });
    expect(store.listSessions(db).find((s) => s.id === SID)?.openQuestions).toBe(0);
    const change = listRecords(db, SID).find((r) => r.kind === 'untracked')!;
    expect(() => closeRecord(db, change.id, { state: 'undone', answer: 'x' }, 'owner')).toThrow(
      /only a question/,
    );
    expect(closeRecord(db, change.id, { state: 'captured' }, 'owner')?.state).toBe('captured');
    expect(closeRecord(db, 'no-such-record', { state: 'met' }, 'owner')).toBeNull();
  });

  test('evidence in the trash is left out, and goes for good with a purge', () => {
    const check = listRecords(db, SID).find((r) => r.kind === 'verification')!;
    expect(check.evidence).toEqual([shot]);
    store.trashItem(db, shot);
    expect(getRecord(db, check.id)?.evidence).toEqual([]);
    store.restoreItem(db, shot);
    expect(getRecord(db, check.id)?.evidence).toEqual([shot]);
    store.trashItem(db, shot);
    store.purgeItem(db, shot);
    store.restoreItem(db, shot);
    expect(getRecord(db, check.id)?.evidence).toEqual([]);
    expect(
      db.sqlite.query('SELECT * FROM work_record_evidence WHERE item_id = ?').all(shot),
    ).toEqual([]);
  });
});

describe('settings', () => {
  test('defaults until set', () => {
    expect(getSettings(db)).toEqual(DEFAULT_SETTINGS);
  });

  test('a patch is checked, stored and merged', () => {
    const patch = parseSettingsPatch({
      theme: 'dark',
      hiddenProjects: ['a', 'b', 'a'],
      trashRetentionDays: 14,
    });
    expect(setSettings(db, patch)).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'dark',
      hiddenProjects: ['a', 'b'],
      trashRetentionDays: 14,
    });
    expect(setSettings(db, parseSettingsPatch({ density: 'compact' }))).toMatchObject({
      theme: 'dark',
      density: 'compact',
    });
  });

  test.each([
    [{ theme: 'neon' }, /theme/],
    [{ density: 3 }, /density/],
    [{ defaultView: 'Board View' }, /defaultView/],
    [{ hiddenProjects: 'all' }, /hiddenProjects/],
    [{ trashRetentionDays: 0 }, /trashRetentionDays/],
    [{ trashRetentionDays: 1.5 }, /trashRetentionDays/],
    [{ colour: 'red' }, /unknown setting colour/],
    [[], /JSON object/],
  ])('refuses %j', (body, message) => {
    expect(() => parseSettingsPatch(body)).toThrow(SettingsError);
    expect(() => parseSettingsPatch(body)).toThrow(message);
  });

  test('a stored value that no longer fits falls back to the default', () => {
    db.sqlite.query("UPDATE settings SET value = '\"neon\"' WHERE key = 'theme'").run();
    db.sqlite.query("UPDATE settings SET value = 'not json' WHERE key = 'density'").run();
    expect(getSettings(db)).toMatchObject({ theme: 'system', density: 'comfortable' });
  });
});
