// `vitrine question` with supporting material, run as a child process: a description, files of
// the session's folder, a diagram and a table, options with tips, explanations and attachments,
// the refusals, and --wait (answered in time; not answered).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { giveAnswer } from '../src/core/answers.ts';
import { type Db, open } from '../src/core/db.ts';
import { listRecords } from '../src/core/records.ts';
import type { QuestionRecord } from '../src/shared/types.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);
const SID = 'question-cli';
const cli = makeCli('vitrine-question-cli-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const FOLDER = join(cli.home, 'shop');
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f6' +
    '0d0a0000000049454e44ae426082',
  'hex',
);
let db: Db | null = null;
const store = () => {
  db ??= open();
  return db;
};
const run = (args: string[], stdin?: string) =>
  cli.run(['question', ...args], { cwd: FOLDER, ...(stdin ? { stdin } : {}) });
const questions = () =>
  listRecords(store(), SID).filter((r): r is QuestionRecord => r.kind === 'question');

beforeAll(() => {
  mkdirSync(join(FOLDER, 'shots'), { recursive: true });
  writeFileSync(join(FOLDER, 'shots', 'today.png'), PNG);
  writeFileSync(join(FOLDER, 'shots', 'sidebar.png'), PNG);
  writeFileSync(join(FOLDER, 'flow.mmd'), 'graph TD; cart-->total');
  writeFileSync(join(FOLDER, 'sizes.tsv'), 'Width\tFits\n1280\tyes\n');
  writeFileSync(join(cli.home, 'outside.png'), PNG);
});
afterAll(() => {
  db?.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

describe('vitrine question', () => {
  test('a description, attachments, and options with their tips, explanations and attachments', async () => {
    const ran = await run(
      [
        'Where should the cart total go?',
        '--default',
        'keep it under the items',
        '--detail',
        '-',
        '--attach',
        'shots/today.png',
        '--diagram',
        'flow.mmd',
        '--table',
        'sizes.tsv',
        '--option',
        'Sidebar',
        '--tip',
        'Always visible on wide screens',
        '--explain',
        'The total stays in view.',
        '--option-attach',
        'shots/sidebar.png',
        '--option',
        'Under the items',
        '--tip',
        'Where it is today',
        '--multiple',
        '--options-only',
      ],
      'Wide screens leave the right side **empty**.',
    );
    expect(ran.err).not.toContain('error');
    expect(ran.out).toStartWith('recorded q1 question "Where should the cart total go?"');
    const [q] = questions();
    expect(q).toMatchObject({
      detail: 'Wide screens leave the right side **empty**.',
      options: ['Sidebar', 'Under the items'],
      multiple: true,
      freeText: false,
      defaultAction: 'keep it under the items',
    });
    expect(q?.attachments?.map((a) => a.kind)).toEqual(['item', 'mermaid', 'table']);
    expect(q?.attachments?.[0]).toMatchObject({ item: { kind: 'image', title: 'today.png' } });
    expect(q?.attachments?.[2]).toMatchObject({
      columns: ['Width', 'Fits'],
      rows: [['1280', 'yes']],
    });
    expect(q?.choices?.[0]).toMatchObject({
      label: 'Sidebar',
      tip: 'Always visible on wide screens',
      detail: 'The total stays in view.',
      attachments: [{ kind: 'item', item: { kind: 'image', title: 'sidebar.png' } }],
    });
    expect(q?.choices?.[1]).toMatchObject({ tip: 'Where it is today', attachments: [] });
  });

  test('refusals say which part and why, and store nothing', async () => {
    const before = questions().length;
    const cases: [string[], RegExp][] = [
      [
        ['Which?', '--tip', 'too early', '--option', 'A'],
        /--tip belongs to the --option before it/,
      ],
      [['Which?', '--option', 'A', '--tip', 'one', '--tip', 'two'], /one --tip per --option/],
      [['Which?', '--attach', join(cli.home, 'outside.png')], /outside the session's folder/],
      [['Which?', '--attach', '#999999'], /no item #999999/],
      [['Which?', '--wait', '101'], /--wait takes 1 to 100 seconds/],
      [
        ['Which?', '--detail', '-', '--diagram', '-'],
        /only one of --detail, --diagram and --remember/,
      ],
    ];
    for (const [args, message] of cases) {
      const ran = await run(args);
      expect([args.join(' '), ran.code]).toEqual([args.join(' '), 2]);
      expect(ran.err).toMatch(message);
    }
    expect(questions().length).toBe(before);
  });

  test('--wait prints the answer the owner gives in time, and no prompt carries it', async () => {
    const waiting = run(['Ship today?', '--default', 'ship tomorrow', '--wait', '20']);
    let q: QuestionRecord | undefined;
    for (let i = 0; i < 200 && !q?.waitingUntil; i++) {
      await Bun.sleep(50);
      q = questions().find((r) => r.text === 'Ship today?');
    }
    expect(q?.waitingUntil).toBeGreaterThan(Date.now());
    giveAnswer(store(), q?.id ?? '', 'Yes, after lunch', 'now');
    const ran = await waiting;
    expect(ran.out).toContain('the owner answered: Yes, after lunch');
    expect(questions().find((r) => r.id === q?.id)?.delivery).toMatchObject({
      state: 'delivered',
      wait: 'taken',
    });
  });

  test('--wait not answered in time: recorded, the answer will arrive as a prompt', async () => {
    const ran = await run(['Drop the old endpoint?', '--default', 'keep it', '--wait', '1']);
    const q = questions().find((r) => r.text === 'Drop the old endpoint?');
    expect(ran.out).toContain(
      `Recorded as q${q?.position}; the owner has not answered yet. Continue with your stated ` +
        'default or end your turn; the answer will arrive as a prompt.',
    );
    expect(q?.waitingUntil).toBeNull();
  });

  test('notes for a late answer, and going on without one, on its own question alone', async () => {
    const asked = await run(
      ['Which icon?', '--default', 'the leaf', '--remember', '-'],
      'Icon.tsx',
    );
    expect(asked.code).toBe(0);
    const own = () => questions().find((r) => r.text === 'Which icon?');
    const ref = `q${own()?.position}`;
    expect(own()?.remember?.text).toBe('Icon.tsx');
    expect((await run([ref, 'remember', 'Icon.tsx, branch icons'])).out).toContain(
      `noted for ${ref} question`,
    );
    expect(own()?.remember?.text).toBe('Icon.tsx, branch icons');
    expect((await run([ref, 'went-on', 'Took the leaf'])).out).toContain(
      'still open for the owner',
    );
    expect(own()).toMatchObject({ state: 'open', wentOn: { text: 'Took the leaf' } });
    // Read back in full by its short name.
    const shown = (await cli.run(['action', ref], { cwd: FOLDER })).out;
    expect(shown).toContain('your note for a late answer:\nIcon.tsx, branch icons');
    expect(shown).toContain('went on with:\nTook the leaf');

    const before = questions().length;
    const refused: [string[], string][] = [
      [[ref, 'remember', 'x'.repeat(1501)], 'remember: at most 1500 characters (this is 1501)'],
      [[ref, 'remember'], `say what: vitrine question ${ref} remember`],
      [[ref, 'later', 'x'], `${ref} takes remember "..." or went-on "...", not later`],
      [[ref], `${ref} is the name of a question`],
      [['Which', 'icon', 'now?'], 'give the question as one quoted argument'],
      [['q99', 'remember', 'x'], 'no record q99 in this session'],
    ];
    for (const [args, said] of refused) {
      const ran = await run(args);
      expect([args[1], ran.code]).toEqual([args[1], 2]);
      expect(ran.err).toContain(said);
    }
    expect(questions().length).toBe(before);
    expect(own()?.remember?.text).toBe('Icon.tsx, branch icons');
  });

  test('another session’s question takes no note, by its record id or its session’s', async () => {
    const id = questions()[0]?.id ?? '';
    const other = { env: { CLAUDE_CODE_SESSION_ID: 'question-cli-other' }, cwd: FOLDER };
    for (const act of ['remember', 'went-on']) {
      const byId = await cli.run(['question', id, act, 'x'], other);
      expect([act, byId.code]).toEqual([act, 2]);
      expect(byId.err).toContain('in this session');
      const named = await cli.run(['question', 'q1', act, 'x', '--session', SID], other);
      expect([act, named.code]).toEqual([act, 2]);
      expect(named.err).toContain('is about that session alone');
    }
    expect(questions()[0]).not.toHaveProperty('remember');
    expect(questions()[0]).not.toHaveProperty('wentOn');
  });
});
