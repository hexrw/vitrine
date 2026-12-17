// Questions with supporting material (src/core/question-rich.ts, src/core/questions.ts): the
// record's new fields and each refusal, asking with files of the session's folder, and waiting
// for the answer: held for the wait and taken, never also carried by a prompt; not answered in
// time, it travels the usual way.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { giveAnswer, takeForPrompt, undeliveredAnswers } from '../src/core/answers.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  AskError,
  askQuestions,
  outcomeText,
  parseTable,
  waitForAnswers,
} from '../src/core/questions.ts';
import { createRecord, getRecord, listRecords, RecordError } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import type { QuestionRecord } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-questions-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const FOLDER = join(HOME, 'shop');
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f6' +
    '0d0a0000000049454e44ae426082',
  'hex',
);
let db: Db;

beforeAll(() => {
  mkdirSync(join(FOLDER, 'shots'), { recursive: true });
  db = open();
  store.ensureSession(db, 's1', { cwd: FOLDER });
  store.ensureSession(db, 's2', { cwd: FOLDER });
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const question = (id: string) => getRecord(db, id) as QuestionRecord;
const ask = (input: Record<string, unknown>, sid = 's1') =>
  createRecord(db, sid, { kind: 'question', text: 'Which layout?', ...input }, 'agent');

describe('the record', () => {
  test('keeps a description, options with tips and attachments, the flags, and reads items back', async () => {
    const shot = await store.addItem(db, 's1', { kind: 'note', body: 'today' });
    const q = ask({
      detail: 'The summary sits **under** the items today.',
      choices: [
        {
          label: 'Sidebar',
          tip: 'Always visible on wide screens',
          detail: 'Moves the total up.',
          attachments: [{ kind: 'item', itemId: shot, title: 'Today' }],
        },
        { label: 'Under the items' },
      ],
      multiple: true,
      freeText: false,
      attachments: [
        { kind: 'mermaid', source: 'graph TD; cart-->summary' },
        { kind: 'table', columns: ['Width', 'Fits'], rows: [['1280']] },
      ],
      defaultAction: 'keep it under the items',
    }) as QuestionRecord;
    const back = question(q.id);
    expect(back).toMatchObject({
      options: ['Sidebar', 'Under the items'],
      detail: 'The summary sits **under** the items today.',
      multiple: true,
      freeText: false,
      waitingUntil: null,
      defaultAction: 'keep it under the items',
    });
    expect(back.choices?.[0]).toMatchObject({ tip: 'Always visible on wide screens' });
    const attached = back.choices?.[0]?.attachments[0];
    expect(attached?.kind === 'item' && attached.item?.id).toBe(shot);
    expect(back.attachments?.[1]).toEqual({
      kind: 'table',
      columns: ['Width', 'Fits'],
      rows: [['1280', '']],
      title: null,
    });
    // The board's list carries the same.
    const listed = listRecords(db, 's1').find((r) => r.id === q.id) as QuestionRecord;
    expect(listed.choices?.[0]?.attachments[0]).toMatchObject({ item: { id: shot } });
    // A plain question reads as before.
    const plain = ask({ options: ['Yes', 'No'] }) as QuestionRecord;
    expect(question(plain.id)).toMatchObject({
      options: ['Yes', 'No'],
      choices: [],
      multiple: false,
      freeText: true,
      attachments: [],
    });
  });

  test('refuses what does not fit, saying which part and why', async () => {
    const theirs = await store.addItem(db, 's2', { kind: 'note', body: 'theirs' });
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ attachments: [{ kind: 'item', itemId: theirs }] }, /another session's/],
      [{ attachments: [{ kind: 'item', itemId: 999_999 }] }, /no item #999999/],
      [{ choices: [{ label: 'A', tip: 'two\nlines' }] }, /choices\[0\]\.tip: one line/],
      [{ choices: [{ label: 'A' }, { label: 'A' }] }, /offered twice/],
      [{ choices: [{ label: 'A', why: 'x' }] }, /unknown field why/],
      [{ detail: 'x'.repeat(4001) }, /detail: at most 4000/],
      [{ attachments: Array(7).fill({ kind: 'mermaid', source: 'a' }) }, /attachments: at most 6/],
      [
        { attachments: [{ kind: 'table', columns: Array(9).fill('c'), rows: [] }] },
        /columns: at most 8/,
      ],
      [{ attachments: [{ kind: 'picture', src: 'x' }] }, /kind: one of item, mermaid, table/],
      [{ multiple: 'yes' }, /multiple: true or false/],
    ];
    for (const [input, message] of cases) {
      expect(() => ask(input)).toThrow(message);
      expect(() => ask(input)).toThrow(RecordError);
    }
  });
});

describe('asking with files', () => {
  test('a picture, a diagram and a table of the session folder; files elsewhere, too big or of another kind are refused before anything is stored', async () => {
    writeFileSync(join(FOLDER, 'shots', 'cart.png'), PNG);
    writeFileSync(join(FOLDER, 'flow.mmd'), 'graph TD; a-->b');
    writeFileSync(join(FOLDER, 'sizes.csv'), 'Width,"Fits, really"\n1280,yes\n');
    const before = store.sessionItems(db, 's1').length;
    const [q] = await askQuestions(
      db,
      's1',
      [
        {
          text: 'Which cart?',
          attachments: [
            { kind: 'file', path: 'shots/cart.png', title: 'The cart today' },
            { kind: 'file', path: join(FOLDER, 'flow.mmd') },
          ],
          options: [{ label: 'Wide', attachments: [{ kind: 'file', path: 'sizes.csv' }] }],
        },
      ],
      FOLDER,
    );
    const items = store.sessionItems(db, 's1');
    expect(items.length).toBe(before + 1);
    expect(items.at(-1)).toMatchObject({ kind: 'image', title: 'The cart today' });
    const back = question(q?.id ?? '');
    expect(back.attachments?.[0]).toMatchObject({ kind: 'item', item: { kind: 'image' } });
    expect(back.attachments?.[1]).toMatchObject({ kind: 'mermaid', source: 'graph TD; a-->b' });
    expect(back.choices?.[0]?.attachments[0]).toMatchObject({
      kind: 'table',
      columns: ['Width', 'Fits, really'],
      rows: [['1280', 'yes']],
    });

    const outside = join(HOME, 'elsewhere.png');
    writeFileSync(outside, PNG);
    writeFileSync(join(FOLDER, 'big.log'), 'x'.repeat((10 << 20) + 1));
    writeFileSync(join(FOLDER, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
    const theirs = await store.addItem(db, 's2', { kind: 'note', body: 'theirs' });
    const records = listRecords(db, 's1').length;
    const count = store.sessionItems(db, 's1').length;
    const refused: [Record<string, unknown>, RegExp][] = [
      [{ kind: 'file', path: outside }, /outside the session's folder/],
      [{ kind: 'file', path: 'big.log' }, /big\.log is 10\.0 MB; at most 10\.0 MB/],
      [{ kind: 'file', path: 'blob.bin' }, /not an image, a PDF or text/],
      [{ kind: 'file', path: 'gone.png' }, /no file gone\.png/],
      [{ kind: 'item', itemId: theirs }, /another session's/],
    ];
    for (const [attachment, message] of refused) {
      const run = askQuestions(
        db,
        's1',
        [
          {
            text: 'Which?',
            attachments: [{ kind: 'file', path: 'shots/cart.png' }, attachment as never],
          },
        ],
        FOLDER,
      );
      await expect(run).rejects.toThrow(message);
      await expect(run).rejects.toBeInstanceOf(AskError);
    }
    expect(listRecords(db, 's1').length).toBe(records);
    expect(store.sessionItems(db, 's1').length).toBe(count);
    await expect(askQuestions(db, 's1', [], FOLDER)).rejects.toThrow(/one to 4/);
  });

  test('one file named at the question and under each option is published once', async () => {
    writeFileSync(join(FOLDER, 'pick.txt'), 'line 1\nline 2\n');
    const before = store.sessionItems(db, 's1').length;
    const [q] = await askQuestions(
      db,
      's1',
      [
        {
          text: 'Keep which line?',
          attachments: [{ kind: 'file', path: 'pick.txt' }],
          options: [
            { label: 'Line 1', attachments: [{ kind: 'file', path: join(FOLDER, 'pick.txt') }] },
            { label: 'Line 2', attachments: [{ kind: 'file', path: 'pick.txt' }] },
          ],
        },
      ],
      FOLDER,
    );
    const items = store.sessionItems(db, 's1');
    expect(items.length).toBe(before + 1);
    const back = question(q?.id ?? '');
    const named = [back.attachments?.[0], ...(back.choices ?? []).map((c) => c.attachments[0])];
    expect(named.map((a) => (a?.kind === 'item' ? a.itemId : null))).toEqual(
      Array(3).fill(items.at(-1)?.id),
    );
  });

  test('a CSV with quotes and a TSV read as tables', () => {
    expect(parseTable('a,"b ""c"""\r\n1,2\n\n', false)).toEqual({
      columns: ['a', 'b "c"'],
      rows: [['1', '2']],
    });
    expect(parseTable('a\tb\n1\t2', true).rows).toEqual([['1', '2']]);
  });
});

describe('waiting for the answer', () => {
  test('an answer given within the wait comes back through it and no prompt carries it', async () => {
    const [q] = await askQuestions(db, 's1', [{ text: 'Ship today?' }], FOLDER);
    const id = q?.id ?? '';
    const progress: number[] = [];
    const waiting = waitForAnswers(db, [id], {
      seconds: 5,
      pollMs: 20,
      progressMs: 30,
      onProgress: (waited) => progress.push(waited),
    });
    await Bun.sleep(120);
    expect(question(id).waitingUntil).toBeGreaterThan(Date.now());
    const given = giveAnswer(db, id, 'Yes, after lunch', 'now');
    expect(given.delivery).toMatchObject({ state: 'waiting', wait: 'held' });
    const [outcome] = await waiting;
    expect(outcome?.status).toBe('answered');
    expect(question(id).delivery).toMatchObject({ state: 'delivered', wait: 'taken' });
    expect(question(id).waitingUntil).toBeNull();
    expect(progress.length).toBeGreaterThan(0);
    expect(takeForPrompt(db, 's1', 'next prompt')).toBeNull();
    expect(undeliveredAnswers(db, 's1').map((r) => r.id)).not.toContain(id);
    expect(outcomeText(outcome ? [outcome] : [])).toContain('the owner answered: Yes, after lunch');
  });

  test('a prompt sent while the call still waits does not carry the held answer', async () => {
    const [q] = await askQuestions(db, 's1', [{ text: 'Rename the field?' }], FOLDER);
    const id = q?.id ?? '';
    const stop = new AbortController();
    const waiting = waitForAnswers(db, [id], { seconds: 10, pollMs: 5000, signal: stop.signal });
    await Bun.sleep(50);
    giveAnswer(db, id, 'Yes, to total', 'next');
    expect(takeForPrompt(db, 's1', 'a prompt meanwhile')).toBeNull();
    stop.abort();
    expect((await waiting).map((o) => o.status)).toEqual(['answered']);
    expect(question(id).delivery).toMatchObject({ state: 'delivered', wait: 'taken' });
  });

  test('not answered in time: the recorded result once, and a later answer travels the usual way', async () => {
    const [q] = await askQuestions(db, 's1', [{ text: 'Drop the old endpoint?' }], FOLDER);
    const id = q?.id ?? '';
    const outcomes = await waitForAnswers(db, [id], { seconds: 0.2, pollMs: 20 });
    expect(outcomes.map((o) => o.status)).toEqual(['open']);
    expect(outcomeText(outcomes)).toBe(
      `Recorded as q${q?.position}; the owner has not answered yet. Continue with your stated ` +
        'default or end your turn; the answer will arrive as a prompt.',
    );
    expect(db.sqlite.query('SELECT count(*) AS n FROM question_waits').get()).toEqual({ n: 0 });
    const later = giveAnswer(db, id, 'Keep it one more release', 'next');
    expect(later.delivery?.wait).toBeUndefined();
    expect(takeForPrompt(db, 's1', 'hello')).toContain('Keep it one more release');
  });

  test('several questions: answered ones come back, open ones are named; an abort ends the wait', async () => {
    const [a, b] = await askQuestions(db, 's1', [{ text: 'One?' }, { text: 'Two?' }], FOLDER);
    const ids = [a?.id ?? '', b?.id ?? ''];
    const stop = new AbortController();
    const waiting = waitForAnswers(db, ids, { seconds: 30, pollMs: 20, signal: stop.signal });
    await Bun.sleep(80);
    giveAnswer(db, ids[0] ?? '', 'First', 'next');
    await Bun.sleep(80);
    const started = Date.now();
    stop.abort();
    const outcomes = await waiting;
    expect(Date.now() - started).toBeLessThan(1000);
    expect(outcomes.map((o) => o.status)).toEqual(['answered', 'open']);
    const text = outcomeText(outcomes);
    expect(text).toContain('the owner answered: First');
    expect(text).toContain(`Recorded as q${b?.position}; the owner has not answered yet.`);
    expect(text).toContain('the answers still open will arrive as a prompt');
  });
});
