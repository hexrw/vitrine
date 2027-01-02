// A permission prompt nobody answers, declined while the person is away (src/server/away-decline.ts),
// the owner's Allow afterwards (src/core/refusals.ts), and what of both is kept. On a store of its
// own, with a clock and a person made up here; the held requests are ChatLive's own.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PresenceWord } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-away-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const { Hono } = await import('hono');
const { autoAcceptsOf, tellAccepted, verdictFor } = await import('../src/core/auto-accept.ts');
const { open } = await import('../src/core/db.ts');
const { listInbox } = await import('../src/core/inbox.ts');
const { neverRunLines, neverRunPath } = await import('../src/core/never-run-file.ts');
const { tellNeverRun } = await import('../src/core/refusal-notices.ts');
const { allowedCall, callDigest, GRANT_MS, refusalsOf, spendAllow } = await import(
  '../src/core/refusals.ts'
);
const schema = await import('../src/core/schema.ts');
const { followNeverRun, getSettings, resetSettings, setSettings } = await import(
  '../src/core/settings.ts'
);
const { AwayDecline, awayDeclineRoutes, BEFORE_END_MS, declinesAt } = await import(
  '../src/server/away-decline.ts'
);
const { ChatLive } = await import('../src/server/chat-live.ts');
const { DEVICE_MAY_SETTINGS, MAC_ONLY_SETTINGS, sessionMayChange } = await import(
  '../src/server/mac-only.ts'
);
const { NEVER_RUN } = await import('../src/shared/never-run-list.ts');
const { settingOf } = await import('../src/shared/settings-registry.ts');

const MIN = 60_000;
const START = Date.UTC(2026, 5, 1, 8);

afterAll(() => rmSync(HOME, { recursive: true, force: true }));

let n = 0;
async function setUp() {
  const db = open(join(HOME, `t${++n}.db`));
  const clock = { now: START };
  const person: { word: PresenceWord; asked: number } = { word: 'away', asked: 0 };
  const sent: [string, string][] = [];
  const daemon = { down: false };
  db.insert(schema.sessions).values({ id: 'cart', startedAt: START, updatedAt: START }).run();
  db.insert(schema.hostedSessions)
    .values({
      id: 'h1',
      origin: 'created',
      claudeSessionId: 'cart',
      cwd: '/Users/me/shop',
      state: 'running',
      createdAt: START,
      updatedAt: START,
    })
    .run();
  const chat = new ChatLive({
    now: () => clock.now,
    holdMs: 585_000,
    auto: (input) => allowedCall(db, input, clock.now) ?? verdictFor(db, input),
    onAuto: (input, rule) => {
      if (!spendAllow(db, input, clock.now)) tellAccepted(db, input, rule);
    },
  });
  const decline = new AwayDecline({
    db,
    chat,
    presence: async () => {
      person.asked++;
      return { word: person.word };
    },
    sender: {
      prompt: async (id, text) => {
        if (daemon.down) throw new Error('the session daemon does not run');
        sent.push([id, text]);
      },
    },
    notify: () => {},
    now: () => clock.now,
  });
  const replies: unknown[] = [];
  const asks = (command: string, over: Record<string, unknown> = {}) => {
    const reply = chat.hook('PermissionRequest', {
      session_id: 'cart',
      cwd: '/Users/me/shop',
      tool_name: 'Bash',
      tool_input: { command, description: `try ${replies.length}` },
      ...over,
    });
    void Promise.resolve(reply).then((r) => replies.push(r));
    return chat.requests().at(-1)?.id ?? '';
  };
  setSettings(db, { declineUnanswered: true, declineAfterMinutes: 5 });
  return { db, clock, person, sent, daemon, chat, decline, replies, asks };
}
let s: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  s?.chat.close();
  s = await setUp();
});
afterAll(() => s.chat.close());

const message = (reply: unknown) =>
  (reply as { hookSpecificOutput: { decision: { behavior: string; message?: string } } })
    .hookSpecificOutput.decision;

describe('a permission prompt nobody answers', () => {
  test('is declined after its minutes while the person is away, with why', async () => {
    s.asks('npm publish');
    s.clock.now += 4 * MIN;
    expect(await s.decline.look()).toEqual([]);
    expect(s.person.asked).toBe(0);
    s.clock.now += MIN;
    expect(await s.decline.look()).toHaveLength(1);
    await Bun.sleep(1);
    expect(message(s.replies[0])).toMatchObject({ behavior: 'deny' });
    expect(message(s.replies[0]).message).toStartWith(
      'Nobody was there to answer within 5 minutes, so Vitrine declined this for now',
    );
    const [notice] = listInbox(s.db).notifications;
    expect(notice).toMatchObject({ kind: 'auto-declined', about: { type: 'session', id: 'cart' } });
    expect(notice?.body).toStartWith('Bash: npm publish');
    expect(notice?.acts).toEqual([{ act: 'allow', id: expect.any(String) }]);
    expect(refusalsOf(s.db, 'cart')).toEqual([
      { at: s.clock.now, by: 'away', tool: 'Bash', target: 'npm publish', line: null },
    ]);
    // None of it counts as accepted.
    expect(autoAcceptsOf(s.db, 'cart')).toEqual([]);
  });

  test('waits on: off by default, not away, a session left out, or one just read', async () => {
    s.asks('npm publish');
    s.clock.now += 6 * MIN;
    for (const word of ['here', 'near', 'unknown'] as const) {
      s.person.word = word;
      expect([word, await s.decline.look()]).toEqual([word, []]);
    }
    s.person.word = 'away';
    setSettings(s.db, { declineExcept: ['h1'] });
    expect(await s.decline.look()).toEqual([]);
    setSettings(s.db, { declineExcept: [] });
    s.db.sqlite.run('UPDATE sessions SET viewed_at = ?', [s.clock.now - MIN]);
    expect(await s.decline.look()).toEqual([]);
    resetSettings(s.db, ['declineUnanswered']);
    s.clock.now += 2 * MIN;
    expect(await s.decline.look()).toEqual([]);
    setSettings(s.db, { declineUnanswered: true });
    expect(await s.decline.look()).toHaveLength(1);
  });

  test('is never a question, a plan, one to be accepted or one the owner kept', async () => {
    const later = async () => {
      s.clock.now += 6 * MIN;
      return s.decline.look();
    };
    s.asks('', {
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: 'Red?', options: [{ label: 'Yes' }] }] },
    });
    expect(await later()).toEqual([]);
    s.asks('', { tool_name: 'ExitPlanMode', tool_input: { plan: 'Do it' } });
    expect(await later()).toEqual([]);
    setSettings(s.db, { autoAccept: 'edits-commands', autoAcceptWaitSeconds: 600 });
    const id = s.asks('npm test');
    expect(await later()).toEqual([]);
    expect(s.chat.keep(id)).toBe(true);
    expect(await later()).toEqual([]);
    // One a session Vitrine does not run asked.
    setSettings(s.db, { autoAccept: 'nothing' });
    s.asks('ls', { session_id: 'elsewhere' });
    expect(await later()).toEqual([]);
  });

  test('in a terminal is declined just before Claude Code lets go of it', async () => {
    const hook = { at: START, until: START + 585_000 };
    expect(declinesAt(hook, 5)).toBe(START + 5 * MIN);
    expect(declinesAt(hook, 60)).toBe(hook.until - BEFORE_END_MS);
    expect(declinesAt({ at: START, until: Number.MAX_SAFE_INTEGER }, 60)).toBe(START + 60 * MIN);
  });
});

describe('the owner’s Allow', () => {
  /** Declines a call and gives the act's id. */
  const declined = async (command: string) => {
    s.asks(command);
    s.clock.now += 6 * MIN;
    await s.decline.look();
    return listInbox(s.db).notifications[0]?.acts?.[0]?.id ?? '';
  };
  const app = () => {
    const made = new Hono();
    awayDeclineRoutes(made, s.decline);
    return made;
  };
  const allow = (id: string) =>
    app().request(`/api/hosted-sessions/declined/${id}/allow`, { method: 'POST' });

  test('tells the session, and that one call runs once without asking', async () => {
    const id = await declined('npm publish');
    const answer = await allow(id);
    expect([answer.status, await answer.json()]).toEqual([200, { allowed: true }]);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]?.[0]).toBe('h1');
    expect(s.sent[0]?.[1]).toContain('(Bash: npm publish)');
    expect(listInbox(s.db).notifications[0]?.acts).toEqual([]);
    // Another command asks as ever.
    s.asks('npm publish --tag next');
    expect(s.chat.requests()).toHaveLength(1);
    expect(s.chat.requests()[0]?.auto).toBeUndefined();
    // The same one, described in other words, runs.
    s.asks('npm publish');
    await Bun.sleep(5);
    expect(message(s.replies.at(-1))).toEqual({ behavior: 'allow' });
    expect(autoAcceptsOf(s.db, 'cart')).toEqual([]);
    // Once.
    s.asks('npm publish');
    expect(s.chat.requests()[0]?.auto).toBeUndefined();
    expect((await allow(id)).status).toBe(404);
  });

  test('is taken back when the session cannot be told, and lapses', async () => {
    const id = await declined('npm publish');
    s.daemon.down = true;
    const refused = await allow(id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: 'The session could not be told: the session daemon does not run',
    });
    const call = {
      session_id: 'cart',
      cwd: '/Users/me/shop',
      tool_name: 'Bash',
      tool_input: { command: 'npm publish' },
    };
    expect(allowedCall(s.db, call, s.clock.now)).toBeNull();
    s.daemon.down = false;
    expect((await allow(id)).status).toBe(200);
    expect(allowedCall(s.db, call, s.clock.now + GRANT_MS - 1)?.accept).toBe(true);
    expect(allowedCall(s.db, call, s.clock.now + GRANT_MS)).toBeNull();
    expect((await allow('none')).status).toBe(404);
  });

  test('is for the folder it was asked in, which the notice names', async () => {
    const id = await declined('rm -rf build');
    expect(listInbox(s.db).notifications[0]?.body).toStartWith(
      'Bash: rm -rf build\nIn /Users/me/shop\n',
    );
    expect((await allow(id)).status).toBe(200);
    s.asks('rm -rf build', { cwd: '/Users/me/other' });
    await Bun.sleep(5);
    expect(s.chat.requests()).toHaveLength(1);
    s.asks('rm -rf build');
    await Bun.sleep(5);
    expect(message(s.replies.at(-1))).toEqual({ behavior: 'allow' });
  });

  test('a time limit of its own changes nothing of what a command does', async () => {
    s.asks('', { tool_input: { command: 'npm test', timeout: 300_000 } });
    s.clock.now += 6 * MIN;
    await s.decline.look();
    expect(listInbox(s.db).notifications[0]?.acts).toHaveLength(1);
  });

  const input = (command: string) => ({ tool_input: { command } });
  test.each<[string, Record<string, unknown>]>([
    ['a command longer than the notice holds', input(`echo ${'a '.repeat(200)}b`)],
    ['one of two lines', input('npm test # all green\nnpm publish')],
    ['one with letters nobody sees', input('npm test\u3164')],
    ['one with a secret left out', input('deploy --token abcdef')],
    [
      'one outside the sandbox',
      { tool_input: { command: 'npm test', dangerouslyDisableSandbox: true } },
    ],
    [
      'a file written',
      { tool_name: 'Write', tool_input: { file_path: '/Users/me/shop/a.sh', content: 'ls' } },
    ],
    ['one whose folder is not known', { ...input('npm test'), cwd: undefined }],
  ])('is not given from the Inbox for %s, which says where it is', async (_what, over) => {
    s.asks('', over);
    s.clock.now += 6 * MIN;
    expect(await s.decline.look()).toHaveLength(1);
    const [notice] = listInbox(s.db).notifications;
    expect(notice?.acts).toBeUndefined();
    expect(notice?.body).toEndWith('ask the session to try again and answer its card.');
    expect(refusalsOf(s.db, 'cart')).toHaveLength(1);
    const row = s.db.select().from(schema.autoAccepts).get();
    const refused = await allow(row?.id ?? '');
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error:
        'The Inbox does not show all it would do: ask the session to try again and answer its card.',
    });
    expect(s.sent).toEqual([]);
  });

  test('is of that very call: its digest is of all but the words about it', () => {
    const bash = (input: Record<string, unknown>, cwd = '/srv/shop') =>
      callDigest({ tool: 'Bash', input, cwd });
    const one = bash({ command: 'ls', description: 'a', timeout: 5 });
    expect(bash({ description: 'b', command: 'ls' })).toBe(one);
    expect(bash({ command: 'ls', dangerouslyDisableSandbox: true })).not.toBe(one);
    expect(bash({ command: 'ls' }, '/srv/other')).not.toBe(one);
    const write = (content: string) =>
      callDigest({ tool: 'Write', input: { file_path: 'a', content } });
    expect(write('x')).not.toBe(write('y'));
  });
});

describe('the never-run list', () => {
  test('a refusal is kept each time and told once per session and line', () => {
    const call = (command: string) => ({
      sessionId: 'cart',
      hostedId: 'h1',
      tool: 'Bash',
      input: { command },
    });
    tellNeverRun(s.db, call('rm -rf ~'), 'rm -r ~', START);
    tellNeverRun(s.db, call('rm -rf ~/'), 'rm -r ~', START + 1);
    tellNeverRun(s.db, call('mkfs /dev/sda'), 'mkfs*', START + 2);
    const notices = listInbox(s.db).notifications;
    expect(notices.map((x) => [x.kind, x.count])).toEqual([
      ['never-run', 1],
      ['never-run', 1],
    ]);
    expect(notices.at(-1)?.body).toBe('rm -rf ~\nOn the list as: rm -r ~');
    expect(refusalsOf(s.db, 'cart').map((r) => [r.by, r.target, r.line])).toEqual([
      ['never-run', 'mkfs /dev/sda', 'mkfs*'],
      ['never-run', 'rm -rf ~/', 'rm -r ~'],
      ['never-run', 'rm -rf ~', 'rm -r ~'],
    ]);
  });

  test('is a setting whose file the hook reads; with no file the default holds', async () => {
    expect(getSettings(s.db).neverRun).toEqual([...NEVER_RUN]);
    expect(neverRunLines()).toEqual(NEVER_RUN);
    setSettings(s.db, { neverRun: ['mkfs*', 'terraform destroy'] });
    expect(neverRunLines()).toEqual(['mkfs*', 'terraform destroy']);
    // Taken away or spoilt, it is the default list; the server puts it right as it starts.
    rmSync(neverRunPath());
    expect(neverRunLines()).toEqual(NEVER_RUN);
    await Bun.write(neverRunPath(), '{"lines": "none"}');
    expect(neverRunLines()).toEqual(NEVER_RUN);
    followNeverRun(s.db);
    expect(neverRunLines()).toEqual(['mkfs*', 'terraform destroy']);
    setSettings(s.db, { neverRun: [] });
    expect(neverRunLines()).toEqual([]);
    resetSettings(s.db, ['neverRun']);
    expect(await Bun.file(neverRunPath()).exists()).toBe(false);
  });
});

test('no session, helper or paired device changes any of it', () => {
  for (const key of [
    'neverRun',
    'declineUnanswered',
    'declineAfterMinutes',
    'declineExcept',
  ] as const) {
    const def = settingOf(key);
    expect([key, def && sessionMayChange(def), def?.helper]).toEqual([key, false, 'never']);
    expect([MAC_ONLY_SETTINGS.has(key), DEVICE_MAY_SETTINGS.has(key)]).toEqual([true, false]);
  }
});
