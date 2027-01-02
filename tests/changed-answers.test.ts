// Changing an answer the session has heard (src/core/changed-answers.ts): the new answer stands and
// the one before is kept, the session is told once, by a prompt now or with its next one; what is
// listed of a session's answers and why some of them cannot be changed; Claude Code's own card.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  AnswerError,
  answerPrompt,
  deliverNow,
  editAnswer,
  giveAnswer,
  promptAnswers,
  takeForPrompt,
  undeliveredAnswers,
  withdrawAnswer,
} from '../src/core/answers.ts';
import {
  type ChangeInput,
  changeAnswer,
  givenAnswers,
  givenLine,
} from '../src/core/changed-answers.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { archive } from '../src/core/lifecycle.ts';
import { createRecord, getRecord, listVersions, updateRecord } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { listTodo, reopenTodo } from '../src/core/todo.ts';
import type { QuestionRecord } from '../src/shared/types.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const cli = makeCli('vitrine-changed-', 'unused');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;

let db: Db;
const T0 = Date.now() - 60_000;
const SHOP = join(cli.home, 'shop');

/** A session on the board that runs in a folder that exists. */
function session(id: string, hosted = false, cwd = SHOP): string {
  store.ensureSession(db, id, { name: id, cwd });
  if (hosted) createHosted(db, { cwd, claudeSessionId: id, state: 'running', origin: 'new' });
  return id;
}

beforeAll(() => {
  db = open();
  mkdirSync(SHOP, { recursive: true });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

function ask(sid: string, text: string, extra: Record<string, unknown> = {}): QuestionRecord {
  const r = createRecord(db, sid, { kind: 'question', text, ...extra }, 'agent');
  if (r?.kind !== 'question') throw new Error('no question');
  return r;
}

const reread = (id: string) => getRecord(db, id) as QuestionRecord;

/** An answered question whose answer the session has heard with a prompt. */
function heard(sid: string, text: string, answer: string, extra = {}): QuestionRecord {
  const q = ask(sid, text, extra);
  giveAnswer(db, q.id, answer, 'next', T0, 'page');
  takeForPrompt(db, sid, 'go on', T0 + 1);
  return reread(q.id);
}

let press = 0;
const to = (text: string, more: Partial<ChangeInput> = {}): ChangeInput => ({
  text,
  via: 'next',
  id: `press-${String(++press).padStart(4, '0')}`,
  from: 'page',
  ...more,
});

const refusal = (fn: () => unknown): { status: number; message: string } => {
  try {
    fn();
  } catch (error) {
    if (error instanceof AnswerError) return { status: error.status, message: error.message };
    throw error;
  }
  throw new Error('not refused');
};

describe('changing an answer', () => {
  test('the new answer stands, the one before is kept, and the question stays answered', () => {
    const q = heard(session('kept'), 'Which port?', '8080');
    const { record, first } = changeAnswer(
      db,
      q.id,
      to('9090', { why: 'the proxy has 8080' }),
      T0 + 5,
    );
    expect(first).toBe(true);
    expect(record).toMatchObject({
      state: 'answered',
      answer: '9090',
      closedAt: q.closedAt,
      settledBy: 'owner',
      answerFrom: 'page',
      change: { at: T0 + 5, why: 'the proxy has 8080' },
      earlier: [{ answer: '8080', at: T0, from: 'page' }],
      delivery: { via: 'next', state: 'waiting' },
    });
    const answers = (listVersions(db, q.id) ?? []).map((v) => (v.record as QuestionRecord).answer);
    expect(answers).toContain('8080');
    expect(answers.at(0) === '9090' || answers.at(-1) === '9090').toBe(true);
  });

  test('changed twice, both answers before it are kept, oldest first', () => {
    const sid = session('twice');
    const q = heard(sid, 'Which colour?', 'red');
    changeAnswer(db, q.id, to('blue'), T0 + 5);
    takeForPrompt(db, sid, 'next', T0 + 6);
    const { record } = changeAnswer(db, q.id, to('green'), T0 + 7);
    expect(record.earlier?.map((e) => e.answer)).toEqual(['red', 'blue']);
    expect(answerPrompt(record)).toContain('Their answer before: "blue".');
  });

  test('the same press again changes nothing, also once the answer has moved on', () => {
    const sid = session('once');
    const q = heard(sid, 'Ship?', 'yes');
    const press = to('no');
    expect(changeAnswer(db, q.id, press).first).toBe(true);
    const versions = listVersions(db, q.id)?.length ?? 0;
    expect(changeAnswer(db, q.id, press)).toMatchObject({ first: false, record: { answer: 'no' } });
    takeForPrompt(db, sid, 'next');
    changeAnswer(db, q.id, to('yes, after all'));
    expect(changeAnswer(db, q.id, press)).toMatchObject({
      first: false,
      record: { answer: 'yes, after all' },
    });
    expect(listVersions(db, q.id)?.length).toBe(versions + 2);
  });

  test('an answer given in the chat, and a question marked answered, are changed the same way', () => {
    const sid = session('chat');
    const q = ask(sid, 'Keep the table?');
    updateRecord(db, q.id, { state: 'answered', answer: 'yes' }, 'agent', {
      internal: { closedVia: 'chat' },
    });
    expect(reread(q.id).settledBy).toBe('chat');
    expect(changeAnswer(db, q.id, to('drop it')).record.settledBy).toBe('owner');
    const bare = ask(sid, 'Is it fine?');
    updateRecord(db, bare.id, { state: 'answered' }, 'owner');
    const { record } = changeAnswer(db, bare.id, to('no, it is not'));
    expect(record.earlier).toEqual([{ answer: null, at: expect.any(Number), from: null }]);
    expect(answerPrompt(record)).toContain('marked it answered, without words');
  });

  test('refused: open, dropped, still waiting, the same words, no words, no id', () => {
    const sid = session('refused');
    const q = ask(sid, 'Open?');
    expect(refusal(() => changeAnswer(db, q.id, to('x'))).status).toBe(409);
    giveAnswer(db, q.id, 'yes', 'next');
    expect(refusal(() => changeAnswer(db, q.id, to('no'))).message).toContain('not heard');
    takeForPrompt(db, sid, 'go');
    expect(refusal(() => changeAnswer(db, q.id, to(' yes '))).status).toBe(400);
    expect(refusal(() => changeAnswer(db, q.id, to('  '))).status).toBe(400);
    expect(refusal(() => changeAnswer(db, q.id, to('no', { id: 'x' }))).status).toBe(400);
    expect(refusal(() => changeAnswer(db, 'nothing-here', to('no'))).status).toBe(404);
    const dropped = ask(sid, 'Not needed?');
    updateRecord(db, dropped.id, { state: 'dropped', closedWhy: 'settled by the code' }, 'agent');
    expect(refusal(() => changeAnswer(db, dropped.id, to('yes'))).message).toContain('without an');
    expect(reread(q.id)).toMatchObject({ answer: 'yes' });
    expect(reread(q.id).earlier).toBeUndefined();
  });

  test('a changed answer that waits is edited in place; withdrawn, the one before stands again', () => {
    const sid = session('back');
    const q = heard(sid, 'Which name?', 'cart');
    changeAnswer(db, q.id, to('basket', { why: 'the shop says so' }));
    expect(editAnswer(db, q.id, 'bag')).toMatchObject({ answer: 'bag', change: expect.anything() });
    const back = withdrawAnswer(db, q.id);
    expect(back).toMatchObject({
      state: 'answered',
      answer: 'cart',
      answerFrom: 'page',
      delivery: { state: 'delivered' },
    });
    expect(back.earlier).toBeUndefined();
    expect(back.change).toBeUndefined();
    expect(takeForPrompt(db, sid, 'go on')).toBeNull();
    // And it can be changed again.
    expect(changeAnswer(db, q.id, to('trolley')).record.answer).toBe('trolley');
  });

  test('reopened and answered anew, it is an answer, not a change', () => {
    const sid = session('anew');
    const q = heard(sid, 'Which day?', 'Monday');
    changeAnswer(db, q.id, to('Tuesday'));
    takeForPrompt(db, sid, 'go');
    reopenTodo(db, [q.id]);
    const again = giveAnswer(db, q.id, 'Friday', 'next');
    expect(again.change).toBeUndefined();
    expect(answerPrompt(again)).toStartWith('Vitrine: the owner answers your question');
  });
});

describe('telling the session', () => {
  test('now: one prompt with both answers and why, which the hook knows; then it is sent', async () => {
    const sid = session('now', true);
    const q = heard(sid, 'Which port?', '8080');
    changeAnswer(db, q.id, to('9090', { via: 'now', why: 'the proxy\nhas 8080' }));
    const typed: string[] = [];
    const sent = await deliverNow(db, q.id, {
      prompt: async (_id, text) => void typed.push(text),
    });
    expect(typed).toEqual([
      `Vitrine: the owner changed their answer to your question q1 (record ${q.id}), "Which port?". ` +
        'Go by the new answer. Work done on the one before may need redoing: check it, and say ' +
        'what you redo and what cannot be undone. Their answer before: "8080". Why they changed ' +
        'it: "the proxy has 8080". Their new answer: 9090',
    ]);
    expect(sent.delivery?.state).toBe('sent');
    expect(promptAnswers(typed[0] ?? '')).toEqual([q.id]);
    expect(takeForPrompt(db, sid, typed[0] ?? '')).toBeNull();
    expect(reread(q.id).delivery?.state).toBe('delivered');
  });

  test('a new answer of several lines goes on lines of its own', () => {
    const q = heard(session('lines'), 'What to write?', 'a word');
    const { record } = changeAnswer(db, q.id, to('one\ntwo'));
    expect(answerPrompt(record)).toEndWith('Their new answer, in their own words:\n\none\ntwo');
  });

  test('next: the owner’s next prompt carries it once, as a change', () => {
    const sid = session('next');
    const q = heard(sid, 'Which port?', '8080');
    changeAnswer(db, q.id, to('9090'));
    const context = takeForPrompt(db, sid, 'go on') ?? '';
    expect(context).toStartWith('Vitrine, from the owner: an answer to your question');
    expect(context).toContain('the owner changed their answer. Their answer before: "8080".');
    expect(context).toContain('Their new answer: 9090');
    expect(context).toEndWith(
      'These are the owner’s own words: act on them, and do not ask again.',
    );
    expect(takeForPrompt(db, sid, 'go on')).toBeNull();
  });

  test('a send that fails keeps it for the next prompt', async () => {
    const sid = session('fails', true);
    const q = heard(sid, 'Which port?', '8080');
    changeAnswer(db, q.id, to('9090', { via: 'now' }));
    await deliverNow(db, q.id, {
      prompt: async () => {
        throw new Error('a dialog is open');
      },
    });
    expect(undeliveredAnswers(db, sid).map((a) => [a.answer, a.delivery?.state])).toEqual([
      ['9090', 'waiting'],
    ]);
  });
});

describe('a session nothing reaches', () => {
  test('its folder gone: refused, and the list says so; archived with its folder there: not', () => {
    const lost = join(cli.home, 'lost');
    mkdirSync(lost, { recursive: true });
    const gone = session('gone', false, lost);
    const q = heard(gone, 'Which port?', '8080');
    rmSync(lost, { recursive: true });
    expect(refusal(() => changeAnswer(db, q.id, to('9090'))).message).toContain('folder');
    expect(givenAnswers(db, gone).map((g) => g.fixed)).toEqual(['folder']);
    const away = session('away', true);
    const kept = heard(away, 'Which port?', '8080');
    archive(db, [givenHosted(away)], 'owner');
    expect(changeAnswer(db, kept.id, to('9090')).record.delivery?.state).toBe('waiting');
  });
});

/** The hosted session of a Claude session made here. */
function givenHosted(claude: string): string {
  const row = db
    .select({ id: t.hostedSessions.id, claude: t.hostedSessions.claudeSessionId })
    .from(t.hostedSessions)
    .all()
    .find((r) => r.claude === claude);
  if (!row) throw new Error('not hosted');
  return row.id;
}

/** What Claude Code's transcript says the owner decided, as the indexer stores it. */
function decided(sid: string, key: string, kind: string, outcome: string, detail: object, at = T0) {
  return db
    .insert(t.activityDecisions)
    .values({
      sessionId: sid,
      key,
      kind,
      outcome,
      askedAt: at - 10,
      at,
      tool: kind === 'permission' ? 'Bash' : null,
      text: null,
      detail: JSON.stringify(detail),
    })
    .returning()
    .get();
}

const CARD = {
  questions: [
    {
      question: 'Which store?',
      header: 'Store',
      multiSelect: false,
      options: [
        { label: 'SQLite', description: 'One file' },
        { label: 'Postgres', description: null },
      ],
    },
    { question: 'Which name?', header: null, multiSelect: false, options: [] },
  ],
  answers: { 'Which store?': 'SQLite', 'Which name?': 'shop' },
};

describe('Claude Code’s own card', () => {
  test('its first change makes a record with the first answer, and is listed once', () => {
    const sid = session('card');
    const row = decided(sid, 'toolu_1', 'question', 'answered', CARD);
    const ids = givenAnswers(db, sid).map((g) => [g.id, g.question.answer, g.fixed]);
    expect(ids).toEqual([
      [`ask-${row.id}-1`, 'shop', null],
      [`ask-${row.id}-0`, 'SQLite', null],
    ]);
    const { record } = changeAnswer(db, `ask-${row.id}-0`, to('Postgres'));
    expect(record).toMatchObject({
      text: 'Which store?',
      options: ['SQLite', 'Postgres'],
      answer: 'Postgres',
      earlier: [{ answer: 'SQLite', at: T0, from: 'claude' }],
    });
    expect(record.choices?.[0]?.detail).toBe('One file');
    const after = givenAnswers(db, sid);
    expect(after).toHaveLength(2);
    expect(after.find((g) => g.id === record.id)?.call).toEqual({ id: 'toolu_1', n: 0 });
    // By its old name too: the same record, never a second one.
    takeForPrompt(db, sid, 'go');
    expect(changeAnswer(db, `ask-${row.id}-0`, to('MySQL')).record.id).toBe(record.id);
  });

  test('refused, nothing is recorded; a question the card did not ask is not found', () => {
    const sid = session('card-refused');
    const row = decided(sid, 'toolu_2', 'question', 'answered', CARD);
    expect(refusal(() => changeAnswer(db, `ask-${row.id}-0`, to('SQLite'))).status).toBe(400);
    expect(refusal(() => changeAnswer(db, `ask-${row.id}-7`, to('x'))).status).toBe(404);
    expect(refusal(() => changeAnswer(db, 'ask-999999-0', to('x'))).status).toBe(404);
    expect(givenAnswers(db, sid).map((g) => g.ref)).toEqual([null, null]);
  });
});

describe('the list', () => {
  test('newest first, each with why it cannot be changed', () => {
    const sid = session('list');
    decided(sid, 'toolu_3', 'permission', 'approved', { action: 'rm -r build' }, T0 - 50);
    decided(sid, 'toolu_4', 'plan', 'approved', { plan: '# Move the cart' }, T0 - 40);
    const q = heard(sid, 'Which port?', '8080');
    const dropped = ask(sid, 'Not needed?');
    updateRecord(db, dropped.id, { state: 'dropped', closedWhy: 'settled by the code' }, 'agent');
    ask(sid, 'Still open?');
    const list = givenAnswers(db, sid);
    expect(list.map((g) => [g.kind, g.ref, g.fixed])).toEqual([
      ['question', 'q2', 'no-answer'],
      ['question', 'q1', null],
      ['plan', null, 'plan'],
      ['permission', null, 'acted'],
    ]);
    expect(list[3]?.question).toMatchObject({ text: 'Bash: rm -r build', answer: 'Allowed' });
    changeAnswer(db, q.id, to('9090'));
    const changed = givenAnswers(db, sid)[0];
    expect(changed).toMatchObject({ id: q.id, fixed: 'waiting' });
    expect(changed && givenLine(changed)).toBe('q1  Which port?: "9090" (changed; before: "8080")');
  });

  test('To do’s closed view says of each answered question whether it can be changed', () => {
    const q = heard(session('closed'), 'Which port?', '8080');
    const item = () => listTodo(db, 'closed').items.find((i) => i.record.id === q.id);
    expect(item()?.fixed).toBeNull();
    changeAnswer(db, q.id, to('9090'));
    expect(item()?.fixed).toBe('waiting');
  });

  test('vitrine answers lists them, inside a session too', async () => {
    const sid = session('command');
    heard(sid, 'Which port?', '8080');
    const run = await cli.run(['answers', '--session', sid], {
      env: { CLAUDE_CODE_SESSION_ID: sid },
    });
    expect(run.code).toBe(0);
    expect(run.out).toContain('q1  Which port?: "8080"');
  });
});
