// The owner's answers to a session's questions (src/core/answers.ts): the record they close and
// its versions, the ways offered (src/shared/answers.ts), sending now with a stand-in for the
// daemon, the prompt hook carrying waiting answers once, editing and withdrawing, and `vitrine
// answer` and `vitrine action list` as the owner runs them.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  AnswerError,
  answerPrompt,
  answersContext,
  deliverNow,
  editAnswer,
  giveAnswer,
  goneSessions,
  promptAnswers,
  sendFailed,
  startSending,
  takeForPrompt,
  undeliveredAnswers,
  waitingCounts,
  withdrawAnswer,
} from '../src/core/answers.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted } from '../src/core/hosted.ts';
import { archive } from '../src/core/lifecycle.ts';
import { createRecord, getRecord, listVersions, RecordError } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { listTodo } from '../src/core/todo.ts';
import { readState } from '../src/hooks/state.ts';
import { answerChoice } from '../src/shared/answers.ts';
import type { CacheStatus, QuestionRecord } from '../src/shared/types.ts';
import { makeCli } from './run-cli.ts';

// The command and hook tests run the CLI as child processes.
setDefaultTimeout(30_000);

const cli = makeCli('vitrine-answers-', 'unused');
/** At a shell outside any session, where alone `vitrine answer` works. */
const asOwner = (args: string[]) => cli.run(args, { env: { CLAUDE_CODE_SESSION_ID: '' } });
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;

let db: Db;
const T0 = Date.UTC(2026, 0, 1);

/** A folder that exists, for the sessions whose folder must be there. */
const SHOP = join(cli.home, 'shop');

beforeAll(() => {
  db = open();
  mkdirSync(SHOP, { recursive: true });
  for (const id of ['plain', 'hosted', 'cli', 'hook']) store.ensureSession(db, id, { name: id });
  createHosted(db, {
    cwd: SHOP,
    claudeSessionId: 'hosted',
    state: 'running',
    origin: 'new',
  });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

function ask(session: string, text: string, extra: Record<string, unknown> = {}): QuestionRecord {
  const r = createRecord(db, session, { kind: 'question', text, ...extra }, 'agent');
  if (r?.kind !== 'question') throw new Error('no question');
  return r;
}

const reread = (id: string) => getRecord(db, id) as QuestionRecord;

describe('the record', () => {
  test('a question keeps the answers it offers, in order and each once', () => {
    const q = ask('plain', 'Which coupon code?', { options: ['SPRING', 'SUMMER', 'SPRING'] });
    expect(q.options).toEqual(['SPRING', 'SUMMER']);
    expect(() => ask('plain', 'Too many?', { options: Array(11).fill('x') })).toThrow(RecordError);
    expect(() => ask('plain', 'Blank?', { options: [' '] })).toThrow(RecordError);
  });

  test('an answer for the next prompt closes the question in the owner’s words, as a version', () => {
    const q = ask('plain', 'Keep the old coupon endpoint?');
    const a = giveAnswer(db, q.id, 'Keep it for one release', 'next', T0);
    expect(a).toMatchObject({
      state: 'answered',
      answer: 'Keep it for one release',
      closedAt: T0,
      closedBy: 'owner',
      delivery: { via: 'next', state: 'waiting', at: T0, failed: null },
    });
    const versions = listVersions(db, q.id) ?? [];
    expect(versions.map((v) => [v.by, v.record.state])).toEqual([
      ['agent', 'open'],
      ['owner', 'answered'],
    ]);
    expect(() => giveAnswer(db, q.id, 'Again', 'next')).toThrow(AnswerError);
    expect(() => giveAnswer(db, q.id, '   ', 'next')).toThrow();
    expect(() => giveAnswer(db, 'no-such-question', 'x', 'next')).toThrow('no question');
  });

  test('an answer still waiting can be edited and withdrawn, and then the session never hears of it', () => {
    const q = ask('hook', 'Ship on Friday?');
    giveAnswer(db, q.id, 'Yes', 'next', T0);
    expect(editAnswer(db, q.id, 'Yes, after the review', T0 + 1).answer).toBe(
      'Yes, after the review',
    );
    const back = withdrawAnswer(db, q.id, T0 + 2);
    expect(back).toMatchObject({ state: 'open', answer: null, delivery: null, closedAt: null });
    // The prompt hook does not report the reopening: the session never had the answer.
    const n = listVersions(db, q.id)?.length ?? 0;
    expect(readState('hook', `o-${q.id}-${n}`)).toBe('');
    expect(takeForPrompt(db, 'hook', 'next prompt', T0 + 3)).toBeNull();
    expect(() => editAnswer(db, q.id, 'x')).toThrow(AnswerError);
    expect(() => withdrawAnswer(db, q.id)).toThrow(AnswerError);
  });
});

describe('the ways offered', () => {
  const cache = (expiresAt: number, tokens = 120_000): CacheStatus => ({
    refreshedAt: expiresAt - 300_000,
    expiresAt,
    lifetimeMs: 300_000,
    lifetimeFrom: 'written',
    tokens,
  });
  const now = T0;

  test('a session Vitrine does not host takes it with the next prompt only', () => {
    expect(answerChoice({ hostedId: null }, now)).toMatchObject({
      actions: ['next'],
      only: 'not-hosted',
    });
    expect(
      answerChoice({ hostedId: 'h', hostedState: 'sleeping', liveElsewhere: true }, now),
    ).toMatchObject({ actions: ['next'], only: 'elsewhere' });
  });

  test('a live cache: Answer (waking a sleeping session first), or kept for the next prompt', () => {
    expect(
      answerChoice({ hostedId: 'h', hostedState: 'running', cache: cache(now + 60_000) }, now),
    ).toEqual({ actions: ['answer', 'next'], only: null, wakes: false, tokens: null });
    expect(
      answerChoice({ hostedId: 'h', hostedState: 'sleeping', cache: cache(now + 60_000) }, now)
        .wakes,
    ).toBe(true);
  });

  test('an expired or unknown cache: the next prompt first, or now with the tokens re-read', () => {
    expect(
      answerChoice({ hostedId: 'h', hostedState: 'exited', cache: cache(now - 1) }, now),
    ).toEqual({ actions: ['next', 'wake'], only: null, wakes: true, tokens: 120_000 });
    expect(answerChoice({ hostedId: 'h', hostedState: 'running', cache: null }, now)).toEqual({
      actions: ['next', 'wake'],
      only: null,
      wakes: false,
      tokens: null,
    });
  });
});

describe('sending now', () => {
  const sent: { id: string; text: string }[] = [];
  const ok = {
    prompt: async (id: string, text: string) => {
      sent.push({ id, text });
    },
  };

  test('the prompt names the question, its id and text, and the answer; then it is sent', async () => {
    const q = ask('hosted', 'Use the staging database?');
    giveAnswer(db, q.id, 'Yes, staging', 'now', T0);
    const done = await deliverNow(db, q.id, ok);
    expect(done.delivery).toMatchObject({ via: 'now', state: 'sent', failed: null });
    const text = sent.at(-1)?.text ?? '';
    expect(text).toBe(
      `Vitrine: the owner answers your question q${q.position} (record ${q.id}), ` +
        '"Use the staging database?". Their answer: Yes, staging',
    );
    expect(promptAnswers(text)).toEqual([q.id]);
    // The prompt hook sees the prompt it was typed as: delivered, and not added again.
    expect(takeForPrompt(db, 'hosted', text)).toBeNull();
    expect(reread(q.id).delivery).toMatchObject({ via: 'now', state: 'delivered' });
  });

  test('a multi-line answer goes on lines of its own', () => {
    const q = { ...ask('hosted', 'Which steps?'), answer: 'one\ntwo' };
    expect(answerPrompt(q)).toEndWith('. Their answer, in their own words:\n\none\ntwo');
  });

  test('a send that fails keeps the answer for the next prompt, with the reason', async () => {
    const q = ask('hosted', 'Rename the table?');
    giveAnswer(db, q.id, 'No', 'now', T0);
    const failing = {
      prompt: async () => {
        throw new Error('Claude is waiting on a question in this session');
      },
    };
    const kept = await deliverNow(db, q.id, failing);
    expect(kept).toMatchObject({ state: 'answered', answer: 'No' });
    expect(kept.delivery).toMatchObject({
      via: 'next',
      state: 'waiting',
      failed: { reason: 'Claude is waiting on a question in this session' },
    });
    // Sent now again from the page: it goes.
    startSending(db, q.id);
    expect((await deliverNow(db, q.id, ok)).delivery?.state).toBe('sent');
  });

  test('an archived session: its answer waits apart from the open items; sent now, it is brought back first', async () => {
    store.ensureSession(db, 'shelved', { name: 'shelved' });
    const row = createHosted(db, {
      cwd: SHOP,
      claudeSessionId: 'shelved',
      state: 'sleeping',
      origin: 'new',
    });
    archive(db, [row.id], 'owner');
    const q = ask('shelved', 'Keep the old API?');
    // For the next prompt: it waits, and the session stays archived; not among the open items.
    giveAnswer(db, q.id, 'Yes', 'next', T0);
    const todo = listTodo(db, 'open', T0);
    expect(todo.waiting?.some((i) => i.record.id === q.id)).toBe(false);
    const listed = todo.waitingGone?.find((i) => i.record.id === q.id);
    expect(listed?.session).toMatchObject({
      id: 'shelved',
      archived: true,
      hostedState: 'sleeping',
      gone: 'archived',
    });
    expect(getHosted(db, row.id)?.archivedAt).not.toBeNull();
    // Sent now: back in the lists, then typed in (the daemon wakes it in its turn).
    startSending(db, q.id);
    const seen: (number | null | undefined)[] = [];
    const watching = {
      prompt: async (id: string) => {
        seen.push(getHosted(db, id)?.archivedAt);
      },
    };
    expect((await deliverNow(db, q.id, watching)).delivery?.state).toBe('sent');
    expect(seen).toEqual([null]);
    expect(store.getSession(db, 'shelved')?.archived).toBe(false);
  });

  test('a session Vitrine does not host is never typed into', async () => {
    const before = sent.length;
    const q = ask('plain', 'Merge it?');
    giveAnswer(db, q.id, 'Merge', 'now', T0);
    const kept = await deliverNow(db, q.id, ok);
    expect(sent.length).toBe(before);
    expect(kept.delivery?.failed?.reason).toBe('the session is not hosted by Vitrine');
    expect(kept.delivery?.state).toBe('waiting');
  });
});

describe('with the next prompt', () => {
  test('the hook adds the waiting answers once, names each question, and marks them delivered', () => {
    const a = ask('hook', 'Which port?');
    const b = ask('hook', 'Which region?');
    giveAnswer(db, a.id, '8080', 'next', T0);
    giveAnswer(db, b.id, 'eu-west-1', 'next', T0);
    expect(waitingCounts(db).get('hook')).toBe(2);
    const context = takeForPrompt(db, 'hook', 'go on', T0 + 5) ?? '';
    expect(context).toContain('Vitrine, from the owner: answers to your questions');
    expect(context).toContain(`- q${a.position} (record ${a.id}), "Which port?": 8080`);
    expect(context).toContain(`- q${b.position} (record ${b.id}), "Which region?": eu-west-1`);
    expect(reread(a.id).delivery).toMatchObject({ via: 'next', state: 'delivered', at: T0 + 5 });
    expect(takeForPrompt(db, 'hook', 'and again', T0 + 6)).toBeNull();
    expect(waitingCounts(db).get('hook')).toBeUndefined();
  });

  test('an answer being sent now is left alone, unless it was cut off long ago', () => {
    const q = ask('hook', 'Retry the job?');
    giveAnswer(db, q.id, 'Retry once', 'now', T0);
    expect(takeForPrompt(db, 'hook', 'x', T0 + 1000)).toBeNull();
    expect(takeForPrompt(db, 'hook', 'x', T0 + 10 * 60_000)).toContain('Retry once');
    expect(sendFailed(db, q.id, 'late', T0)).toBeNull();
  });

  test('the To do list carries the answers not delivered yet, with their sessions', () => {
    const q = ask('hosted', 'Bump the version?');
    giveAnswer(db, q.id, 'Minor', 'next', T0);
    const todo = listTodo(db, 'open', T0);
    const item = todo.waiting?.find((i) => i.record.id === q.id);
    expect(item?.session).toMatchObject({
      id: 'hosted',
      hostedState: 'running',
      liveElsewhere: false,
      answersWaiting: undeliveredAnswers(db, 'hosted').length,
    });
    expect(todo.items.some((i) => i.record.id === q.id)).toBe(false);
  });

  test('a session whose folder is gone: its answer waits apart, and withdrawn it is no answer at all', () => {
    const temp = join(cli.home, 'tmp-session');
    mkdirSync(temp, { recursive: true });
    store.ensureSession(db, 'temp', { name: 'temp', cwd: temp });
    const q = ask('temp', 'Which size?');
    giveAnswer(db, q.id, 'Large, please', 'next', T0);
    expect(listTodo(db, 'open', T0).waiting?.some((i) => i.record.id === q.id)).toBe(true);
    rmSync(temp, { recursive: true, force: true });
    const todo = listTodo(db, 'open', T0);
    expect(todo.waiting?.some((i) => i.record.id === q.id)).toBe(false);
    expect(todo.waitingGone?.find((i) => i.record.id === q.id)?.session.gone).toBe('folder');
    expect(goneSessions(db, ['temp', 'hosted', 'nobody'])).toEqual(new Map([['temp', 'folder']]));
    withdrawAnswer(db, q.id);
    const after = listTodo(db, 'open', T0);
    expect(after.waitingGone?.some((i) => i.record.id === q.id)).toBe(false);
  });

  test('the words for several answers', () => {
    expect(answersContext([])).toBeNull();
  });
});

describe('the command and the hook', () => {
  test('vitrine answer --next keeps it; action list shows it; the prompt hook carries it once', async () => {
    const q = ask('cli', 'Which branch?', { options: ['main', 'release'] });
    const answered = await asOwner(['answer', q.id, 'release', '--next']);
    expect(answered.err).toBe('');
    expect(answered.out.trim()).toBe(`answered q${q.position}: kept for the session's next prompt`);
    const listed = await cli.run(['action', 'list', '--session', 'cli']);
    expect(listed.out).toContain('1 answer from the owner not delivered yet:');
    expect(listed.out).toContain('"release" waits for the next prompt');

    const hook = (prompt: string) =>
      cli.run(['hook', 'prompt'], {
        stdin: JSON.stringify({ session_id: 'cli', prompt, hook_event_name: 'UserPromptSubmit' }),
        env: { CLAUDE_CODE_SESSION_ID: '' },
      });
    const first = await hook('carry on');
    const context = JSON.parse(first.out).hookSpecificOutput.additionalContext as string;
    expect(context).toContain(`q${q.position} (record ${q.id}), "Which branch?": release`);
    // The owner's change is not told a second way.
    expect(context).not.toContain('answered by the owner');
    const second = await hook('carry on');
    expect(second.out).toBe('');
    expect(second.err).toBe('');
  });

  test('vitrine answer by short name, and without a way: next for a session Vitrine does not host', async () => {
    const q = ask('cli', 'Squash the commits?');
    const r = await asOwner(['answer', `q${q.position}`, 'Squash', '--session', 'cli']);
    expect(r.out.trim()).toBe(`answered q${q.position}: kept for the session's next prompt`);
    expect(reread(q.id).delivery?.via).toBe('next');
    const again = await asOwner(['answer', q.id, 'No']);
    expect(again.code).not.toBe(0);
    expect(again.err).toContain('is answered already');
    expect((await asOwner(['answer', q.id, 'x', '--now', '--next'])).err).toContain('not both');
  });

  test('vitrine answer --withdraw takes an answer back; action list shows a gone session’s answers apart', async () => {
    const q = ask('cli', 'Ship on Friday?');
    await asOwner(['answer', q.id, 'Monday', '--next']);
    const back = await asOwner(['answer', '--withdraw', `q${q.position}`, '--session', 'cli']);
    expect(back.err).toBe('');
    expect(back.out.trim()).toBe(
      `withdrew the answer to q${q.position}: the question is open again`,
    );
    expect(reread(q.id)).toMatchObject({ state: 'open', answer: null, delivery: null });
    const twice = await asOwner(['answer', '--withdraw', q.id]);
    expect(twice.code).not.toBe(0);
    expect(twice.err).toContain('does not wait any more');
    expect((await asOwner(['answer', '--withdraw', q.id, 'text'])).err).toContain('no answer text');

    // A session that is gone (archived): its answer is apart, with the way to withdraw it.
    store.ensureSession(db, 'gone-cli', { name: 'Old test session' });
    const shelf = createHosted(db, {
      cwd: SHOP,
      claudeSessionId: 'gone-cli',
      state: 'exited',
      origin: 'new',
    });
    archive(db, [shelf.id], 'owner');
    const left = ask('gone-cli', 'Which size?');
    giveAnswer(db, left.id, 'Large, please', 'next', T0);
    const listed = await cli.run(['action', 'list', '--all', '--session', 'cli']);
    expect(listed.out).not.toMatch(/not delivered yet:[^\n]*\n(?: {2}.*\n)*.*Large, please/);
    expect(listed.out).toContain(
      '1 answer left for a session that is gone (archived, or its folder removed); not open:',
    );
    expect(listed.out).toContain(
      `"Large, please" (archived; vitrine answer --withdraw ${left.id})`,
    );
    expect((await asOwner(['answer', '--withdraw', left.id])).code).toBe(0);
    expect((await cli.run(['action', 'list', '--all', '--session', 'cli'])).out).not.toContain(
      'Large, please',
    );
  });

  test('no session answers or takes back an answer, its own question’s included', async () => {
    const own = ask('cli', 'Drop the old endpoint?');
    const other = ask('plain', 'Rename the table?');
    const waiting = ask('cli', 'Which region?');
    giveAnswer(db, waiting.id, 'The nearest', 'next', T0);
    const inside: Record<string, string>[] = [
      { CLAUDE_CODE_SESSION_ID: 'cli' },
      { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: 'a-terminal' },
    ];
    for (const env of inside) {
      for (const args of [
        [own.id, 'Yes'],
        [own.id, 'Yes', '--now'],
        [other.id, 'Yes', '--next'],
        [`q${own.position}`, 'Yes', '--session', 'cli'],
        ['--withdraw', waiting.id],
      ]) {
        const r = await cli.run(['answer', ...args], { env });
        expect([args, r.code]).toEqual([args, 2]);
        expect(r.err).toContain('only the owner answers a session’s question');
        expect(r.err).toContain('vitrine human');
      }
    }
    expect(reread(own.id)).toMatchObject({ state: 'open', answer: null });
    expect(reread(other.id)).toMatchObject({ state: 'open', answer: null });
    expect(reread(waiting.id)).toMatchObject({ state: 'answered', answer: 'The nearest' });
    expect((await asOwner(['answer', '--withdraw', waiting.id])).code).toBe(0);
    expect(reread(waiting.id).state).toBe('open');
  });

  test('what the owner said in Vitrine is not changed by a session; what it was told in the chat is its own record', async () => {
    const q = ask('cli', 'Ship it on Monday?');
    giveAnswer(db, q.id, 'No, on Tuesday', 'next', T0);
    const said = createRecord(
      db,
      'cli',
      { kind: 'human', text: 'Not right', category: 'rejected', asked: false },
      'owner',
    );
    if (!said) throw new Error('no record');
    const [qr, hr] = [`q${q.position}`, `h${said.position}`];
    const asCli = (args: string[]) => cli.run([...args, '--session', 'cli']);
    for (const args of [
      ['mark', qr, '--answer', 'Yes, on Monday'],
      ['mark', qr, '--text', 'Wait until Tuesday?'],
      ['mark', qr, 'open'],
      ['action', qr, 'dropped'],
      ['mark', hr, '--text', 'Looks right'],
      ['mark', hr, 'retracted'],
    ]) {
      const r = await asCli(args);
      expect([args, r.code]).toEqual([args, 2]);
      expect(r.err).toContain('it shows as their word');
    }
    expect(reread(q.id)).toMatchObject({ text: 'Ship it on Monday?', answer: 'No, on Tuesday' });
    expect(getRecord(db, said.id)).toMatchObject({ text: 'Not right', state: 'done' });

    // Told in the chat: the session records it, as its own record, and may correct it.
    const chat = ask('cli', 'Keep the old theme?');
    const ref = `q${chat.position}`;
    const told = await asCli(['human', 'Keep it', '--approved', '--asked', '--re', ref]);
    expect(told.code).toBe(0);
    expect(reread(chat.id)).toMatchObject({ state: 'answered', closedBy: 'agent' });
    expect((await asCli(['mark', ref, '--answer', 'Keep it for a release'])).code).toBe(0);
    expect((await asCli(['action', 'Post the notes'])).code).toBe(0);
    // The owner at a shell changes either.
    const owner = await asOwner(['mark', hr, '--text', 'Not right yet', '--session', 'cli']);
    expect(owner.err).toBe('');
    expect(owner.code).toBe(0);
    // Nothing of these waits for the hook's tests below.
    withdrawAnswer(db, q.id);
  });

  test('the prompt hook says nothing, quickly, when nothing waits', () => {
    const start = performance.now();
    expect(takeForPrompt(db, 'plain-nothing', 'hello')).toBeNull();
    expect(performance.now() - start).toBeLessThan(50);
  });
});
