// Answering a session's question from the board (src/server/answer-routes.ts) through the terminal
// bridge, against a daemon process and the fake claude: the bridge's checks, an answer sent now
// to a session that waits for a prompt, one that works (queued, as typing would), one that has
// ended (woken first), one that waits on a dialog (kept for the next prompt, with the reason),
// and an answer that waits: listed, edited, sent now, withdrawn.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { giveAnswer } from '../src/core/answers.ts';
import { open } from '../src/core/db.ts';
import { getHosted } from '../src/core/hosted.ts';
import { createRecord, getRecord } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { call } from '../src/daemon/client.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type {
  AnswerResponse,
  AnswersResponse,
  GivenAnswersResponse,
  HostedSessionResponse,
  QuestionRecord,
} from '../src/shared/types.ts';
import { type Daemon, sandbox, startDaemon, until } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s. Terminals are
// wide, so a prompt's echo stays on one row of the screen.
setDefaultTimeout(40_000);

const box = sandbox('vitrine-answers-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon;
let server: Bun.Server<BridgeSocket>;
let base = '';
let token = '';
const told: string[][] = [];

beforeAll(async () => {
  daemon = await startDaemon(box);
  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    // This process asks as the owner's page does; owner-only.test.ts asks as a session.
    vaultFindSession: async () => null,
    hub: { clients: 1, notify: (ids) => told.push([...(ids ?? [])]) },
  });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response('upgraded'),
  });
  base = `http://127.0.0.1:${server.port}`;
  token = terminalToken();
});

afterAll(async () => {
  server?.stop(true);
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

const api = (path: string, init: RequestInit = {}, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/hosted-sessions/answers${path}`, {
    ...init,
    headers: { 'X-Vitrine-Token': token, 'Content-Type': 'application/json', ...headers },
  });
const post = (body: unknown) => api('', { method: 'POST', body: JSON.stringify(body) });
const screen = async (id: string) => (await call('read', { id, lines: 60 })).text;
const reread = (id: string) => getRecord(db, id) as QuestionRecord;

/** A hosted session on the fake claude, ready, with its Claude session on the board. */
async function hosted(name: string): Promise<{ id: string; claude: string }> {
  const cwd = join(box.work, name);
  mkdirSync(cwd, { recursive: true });
  const res = await fetch(`${base}/api/hosted-sessions`, {
    method: 'POST',
    headers: { 'X-Vitrine-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd, title: name, cols: 400, rows: 40 }),
  });
  const { session } = (await res.json()) as HostedSessionResponse;
  const claude = await until(() => getHosted(db, session.id)?.claudeSessionId, 'the session id');
  await until(async () => (await screen(session.id)).includes('fake claude'), 'claude ready');
  store.ensureSession(db, claude, { name });
  return { id: session.id, claude };
}

function ask(session: string, text: string): QuestionRecord {
  const r = createRecord(db, session, { kind: 'question', text }, 'agent');
  if (r?.kind !== 'question') throw new Error('no question');
  return r;
}

const line = (q: QuestionRecord, answer: string) =>
  `reply: Vitrine: the owner answers your question q${q.position} (record ${q.id}), ` +
  `"${q.text}". Their answer: ${answer}`;

describe('answering from the board', () => {
  test('refused without the terminal token or from another site; nothing changes', async () => {
    const s = await hosted('checks');
    const q = ask(s.claude, 'Deploy today?');
    const body = JSON.stringify({ question: q.id, text: 'Yes', via: 'now' });
    const bare = await fetch(`${base}/api/hosted-sessions/answers`, { method: 'POST', body });
    expect(bare.status).toBe(403);
    const cross = await api('', { method: 'POST', body }, { Origin: 'https://evil.example' });
    expect(cross.status).toBe(403);
    expect(reread(q.id)).toMatchObject({ state: 'open', answer: null, delivery: null });
    expect((await post({ question: q.id, text: 'Yes', via: 'later' })).status).toBe(400);
    expect((await post({ question: 'no-such-question', text: 'Yes', via: 'next' })).status).toBe(
      404,
    );
  });

  test('now, to a session waiting for a prompt: typed in as one prompt naming the question', async () => {
    const s = await hosted('idle');
    const q = ask(s.claude, 'Which port?');
    const res = await post({ question: q.id, text: '8080', via: 'now' });
    expect(res.status).toBe(200);
    const { item } = (await res.json()) as AnswerResponse;
    expect(item.record).toMatchObject({ state: 'answered', answer: '8080' });
    expect((item.record as QuestionRecord).delivery?.state).toBe('sending');
    await until(() => reread(q.id).delivery?.state === 'sent', 'sent');
    await until(async () => (await screen(s.id)).includes(line(q, '8080')), 'the prompt');
    expect((await screen(s.id)).split(line(q, '8080')).length).toBe(2);
    expect(told.some((ids) => ids.includes(s.claude))).toBe(true);
  });

  test('now, to a session at work: queued, as typing would', async () => {
    const s = await hosted('busy');
    await call('prompt', { id: s.id, text: 'busy 2' });
    const q = ask(s.claude, 'Retry the job?');
    await post({ question: q.id, text: 'Retry once', via: 'now' });
    await until(() => reread(q.id).delivery?.state === 'sent', 'sent', 15_000);
    const text = await until(
      async () => {
        const t = await screen(s.id);
        return t.includes(line(q, 'Retry once')) ? t : null;
      },
      'the queued prompt',
      15_000,
    );
    expect(text.indexOf('done')).toBeLessThan(text.indexOf(line(q, 'Retry once')));
  });

  test('now, to a session that has ended: woken first, then typed in', async () => {
    const s = await hosted('ended');
    await call('stop', { id: s.id });
    expect(getHosted(db, s.id)?.state).toBe('exited');
    const q = ask(s.claude, 'Keep the branch?');
    await post({ question: q.id, text: 'Keep it', via: 'now' });
    await until(() => reread(q.id).delivery?.state === 'sent', 'sent', 30_000);
    expect(getHosted(db, s.id)?.state).toBe('running');
    const text = await until(
      async () => {
        const t = await screen(s.id);
        return t.includes(line(q, 'Keep it')) ? t : null;
      },
      'the prompt after the wake',
      15_000,
    );
    expect(text).toContain(`fake claude ${s.claude} ready`);
  });

  test('now, to a session waiting on a dialog: kept for the next prompt with the reason', async () => {
    const s = await hosted('asking');
    await call('prompt', { id: s.id, text: 'ask' });
    await until(async () => (await screen(s.id)).includes('question?'), 'the dialog');
    await until(
      async () => (await call('get', { id: s.id })).status === 'waiting',
      'Claude to wait',
    );
    const q = ask(s.claude, 'Drop the column?');
    await post({ question: q.id, text: 'No', via: 'now' });
    await until(() => reread(q.id).delivery?.state === 'waiting', 'kept', 15_000);
    expect(reread(q.id).delivery).toMatchObject({ via: 'next', state: 'waiting' });
    expect(reread(q.id).delivery?.failed?.reason).toContain('waiting on a question');
    expect(await screen(s.id)).not.toContain('Drop the column?');

    // Listed as waiting; edited; then sent now once the dialog is answered.
    const listed = (await (await api(`?session=${s.claude}`)).json()) as AnswersResponse;
    expect(listed.items.map((i) => i.record.id)).toEqual([q.id]);
    expect(listed.items[0]?.session).toMatchObject({ hostedId: s.id, answersWaiting: 1 });
    expect(listed.session).toMatchObject({ id: s.claude, hostedState: 'running' });
    const edited = await api(`/${q.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ text: 'No, keep it' }),
    });
    expect(((await edited.json()) as AnswerResponse).item.record).toMatchObject({
      answer: 'No, keep it',
    });
    await call('send', { id: s.id, data: 'fine\r' });
    await until(async () => (await call('get', { id: s.id })).status === 'idle', 'idle again');
    expect((await api(`/${q.id}/send`, { method: 'POST' })).status).toBe(200);
    await until(() => reread(q.id).delivery?.state === 'sent', 'sent now', 15_000);
    await until(async () => (await screen(s.id)).includes(line(q, 'No, keep it')), 'the prompt');
    expect((await api(`/${q.id}/send`, { method: 'POST' })).status).toBe(409);
    expect((await api(`/${q.id}`, { method: 'DELETE' })).status).toBe(409);
  });

  test('changed: typed in once as a changed answer, also when the same press comes again', async () => {
    const s = await hosted('changed');
    const q = ask(s.claude, 'Which port?');
    const change = (body: unknown, headers = {}) =>
      api(`/${q.id}/change`, { method: 'POST', body: JSON.stringify(body) }, headers);
    // Nothing to change while it is open, and nothing without the token.
    expect((await change({ text: '9090', via: 'now', id: 'press-0001' })).status).toBe(409);
    await post({ question: q.id, text: '8080', via: 'now' });
    await until(() => reread(q.id).delivery?.state !== 'sending', 'the first answer');
    await until(async () => (await screen(s.id)).includes(line(q, '8080')), 'the first reply');
    const refused = await change(
      { text: '9090', via: 'now', id: 'press-0001' },
      {
        'X-Vitrine-Token': 'wrong',
      },
    );
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await change({ text: '9090', via: 'later', id: 'press-0001' })).status).toBe(400);
    const press = { text: '9090', why: 'the proxy has 8080', via: 'now', id: 'press-0001' };
    const [first, again] = await Promise.all([change(press), change(press)]);
    expect([first.status, again.status]).toEqual([200, 200]);
    await until(() => reread(q.id).delivery?.state !== 'sending', 'the changed answer');
    await until(
      // Longer than a row of the screen: read without its line breaks.
      async () => (await screen(s.id)).replace(/\s+/g, '').includes('Theirnewanswer:9090'),
      'the changed reply',
    );
    expect((await change(press)).status).toBe(200);
    expect(reread(q.id)).toMatchObject({
      answer: '9090',
      answerFrom: 'page',
      earlier: [{ answer: '8080', from: 'page' }],
    });
    const list = (await (await api(`/given?session=${s.claude}`)).json()) as GivenAnswersResponse;
    expect(list.items.map((g) => [g.id, g.question.answer])).toEqual([[q.id, '9090']]);
    expect(list.session?.id).toBe(s.claude);
    expect((await api('/given')).status).toBe(400);
  });

  test('an answer waiting for the next prompt is withdrawn: the question is open again', async () => {
    const s = await hosted('withdrawn');
    const q = ask(s.claude, 'Rename the table?');
    const kept = await post({ question: q.id, text: 'Yes', via: 'next' });
    expect(((await kept.json()) as AnswerResponse).item.record).toMatchObject({
      state: 'answered',
      delivery: { via: 'next', state: 'waiting' },
    });
    expect((await api(`/${q.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(reread(q.id)).toMatchObject({ state: 'open', answer: null, delivery: null });
    expect(await screen(s.id)).not.toContain('Rename the table?');
    // Answered elsewhere meanwhile: no second answer.
    giveAnswer(db, q.id, 'No', 'next');
    expect((await post({ question: q.id, text: 'Yes', via: 'next' })).status).toBe(409);
  });
});
