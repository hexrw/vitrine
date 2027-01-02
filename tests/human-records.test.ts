// The human-action record kind in the store, and the store helpers the CLI
// uses: records by short name and evidence that is added, not replaced.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  addEvidence,
  closeRecord,
  createRecord,
  findRecord,
  getRecord,
  listRecords,
  listVersions,
  updateRecord,
} from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { RECORD_KINDS, type WorkRecord } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-human-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

const SID = 'with-a-human';
let db: Db;
let proof = 0;
let question: WorkRecord;

beforeAll(async () => {
  db = open();
  store.ensureSession(db, SID);
  store.ensureSession(db, 'other');
  proof = await store.addItem(db, SID, { kind: 'note', title: 'proof', body: 'seen it' });
  question = createRecord(db, SID, { kind: 'question', text: 'Drop the old endpoint?' }, 'agent')!;
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe('human actions', () => {
  test('is a kind, listed last', () => {
    expect(RECORD_KINDS.at(-1)).toBe('human');
  });

  test('records what the human did, who asked, what it concerns; the agent wrote it', () => {
    const record = createRecord(
      db,
      SID,
      {
        kind: 'human',
        text: 'Approved dropping the old endpoint',
        category: 'approved',
        asked: true,
        relatesTo: question.id,
        evidence: [proof],
      },
      'agent',
    );
    expect(record).toMatchObject({
      kind: 'human',
      state: 'done',
      category: 'approved',
      asked: true,
      relatesTo: question.id,
      evidence: [proof],
      createdBy: 'agent',
      position: 1,
    });
    expect(record?.closedAt).toBe(record?.createdAt ?? -1);
    expect(listRecords(db, SID).map((r) => r.kind)).toEqual(['question', 'human']);
  });

  test('on their own initiative, with nothing related', () => {
    const record = createRecord(
      db,
      SID,
      { kind: 'human', text: 'Created the Stripe test account', category: 'manual', asked: false },
      'agent',
    );
    expect(record).toMatchObject({ asked: false, relatesTo: null, position: 2 });
  });

  test.each([
    [{ kind: 'human', text: 'x', asked: true }, /category/],
    [{ kind: 'human', text: 'x', category: 'approved' }, /asked/],
    [{ kind: 'human', text: 'x', category: 'liked', asked: true }, /category: one of approved/],
    [{ kind: 'human', text: 'x', category: 'approved', asked: 'yes' }, /asked: true when/],
    [
      { kind: 'human', text: 'x', category: 'approved', asked: true, relatesTo: 'nope' },
      /relatesTo: no other record nope/,
    ],
    [
      { kind: 'human', text: 'x', category: 'approved', asked: true, relatesTo: '../x' },
      /relatesTo: the id/,
    ],
    [{ kind: 'human', text: 'x', category: 'approved', asked: true, state: 'open' }, /state/],
    [{ kind: 'goal', text: 'x', category: 'approved' }, /not a field of a goal record: category/],
  ])('refuses %j', (input, message) => {
    expect(() => createRecord(db, SID, input, 'agent')).toThrow(message);
  });

  test('refuses a related record of another session, or itself', () => {
    const foreign = createRecord(db, 'other', { kind: 'goal', text: 'theirs' }, 'agent')!;
    expect(() =>
      createRecord(
        db,
        SID,
        { kind: 'human', text: 'x', category: 'checked', asked: true, relatesTo: foreign.id },
        'agent',
      ),
    ).toThrow(/relatesTo/);
    const own = findRecord(db, SID, 'human', 2)!;
    expect(() => updateRecord(db, own.id, { relatesTo: own.id }, 'agent')).toThrow(/relatesTo/);
  });

  test('can be retracted, and its fields changed', () => {
    const own = findRecord(db, SID, 'human', 2)!;
    expect(closeRecord(db, own.id, { state: 'retracted' }, 'agent')?.state).toBe('retracted');
    const changed = updateRecord(db, own.id, { category: 'supplied', asked: true }, 'owner');
    expect(changed).toMatchObject({ category: 'supplied', asked: true, updatedBy: 'owner' });
  });
});

describe('the owner’s answer to a check the session reported they did', () => {
  const report = (category = 'checked', by: 'agent' | 'owner' = 'agent') =>
    createRecord(db, SID, { kind: 'human', text: 'Saw 35.70', category, asked: true }, by)!;

  test('confirmed: their word from then on; who reported it and when stay', () => {
    const r = report();
    expect(r).toMatchObject({ ownerWord: null, createdBy: 'agent' });
    expect(
      updateRecord(db, r.id, { ownerWord: 'confirmed' }, 'owner', { now: 5000 }),
    ).toMatchObject({
      state: 'done',
      text: 'Saw 35.70',
      ownerWord: { word: 'confirmed', at: 5000 },
      createdBy: 'agent',
      createdAt: r.createdAt,
      updatedBy: 'owner',
    });
    // Pressed twice, it was confirmed when it was first confirmed.
    const again = updateRecord(db, r.id, { ownerWord: 'confirmed' }, 'owner', { now: 6000 });
    expect(again).toMatchObject({ ownerWord: { word: 'confirmed', at: 5000 } });
    expect(listVersions(db, r.id)?.map((v) => v.by)).toEqual(['agent', 'owner']);
  });

  test('not what they said: taken back, and marked so', () => {
    const r = report();
    expect(updateRecord(db, r.id, { ownerWord: 'disputed' }, 'owner', { now: 5000 })).toMatchObject(
      { state: 'retracted', ownerWord: { word: 'disputed', at: 5000 } },
    );
  });

  test('a session gives neither, for its own report or any other record', () => {
    const r = report();
    for (const ownerWord of ['confirmed', 'disputed']) {
      expect(() => updateRecord(db, r.id, { ownerWord }, 'agent')).toThrow(/only the owner/);
    }
    expect(() =>
      createRecord(
        db,
        SID,
        { kind: 'human', text: 'x', category: 'checked', asked: true, ownerWord: 'confirmed' },
        'agent',
      ),
    ).toThrow(/ownerWord/);
    expect(getRecord(db, r.id)).toMatchObject({ ownerWord: null, state: 'done' });
  });

  test('a confirmed report the session rewrites is a report again', () => {
    const r = report();
    updateRecord(db, r.id, { ownerWord: 'confirmed' }, 'owner');
    expect(updateRecord(db, r.id, { text: 'Saw every total' }, 'agent')).toMatchObject({
      ownerWord: null,
    });
  });

  test('only of such a report, and given alone', () => {
    const patch = { ownerWord: 'confirmed' };
    expect(() => updateRecord(db, report('approved').id, patch, 'owner')).toThrow(/only of/);
    expect(() => updateRecord(db, report('checked', 'owner').id, patch, 'owner')).toThrow(
      /only of/,
    );
    expect(() => updateRecord(db, question.id, patch, 'owner')).toThrow(/not a field/);
    expect(() => updateRecord(db, report().id, { ...patch, text: 'y' }, 'owner')).toThrow(/alone/);
    expect(() => updateRecord(db, report().id, { ownerWord: 'maybe' }, 'owner')).toThrow(/one of/);
  });
});

describe('store helpers', () => {
  test('findRecord by kind and position, in its session only', () => {
    expect(findRecord(db, SID, 'question', 1)?.id).toBe(question.id);
    expect(findRecord(db, 'other', 'question', 1)).toBeNull();
    expect(findRecord(db, SID, 'question', 9)).toBeNull();
  });

  test('addEvidence keeps what a record had', async () => {
    const second = await store.addItem(db, SID, { kind: 'note', body: 'more' });
    const human = findRecord(db, SID, 'human', 1)!;
    expect(addEvidence(db, human.id, [second, proof], 'agent')?.evidence).toEqual([proof, second]);
    expect(addEvidence(db, 'no-such-record', [proof], 'agent')).toBeNull();
  });
});
