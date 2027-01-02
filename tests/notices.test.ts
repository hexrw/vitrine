// What a system notification says (src/core/notices.ts), for each thing that is told; what a press on
// one may answer; and by which way it goes (src/core/notice-way.ts). Pure: no store, no process.
import { describe, expect, test } from 'bun:test';
import { type WayFacts, wayOf } from '../src/core/notice-way.ts';
import { answerOf, makeNotice, offerOf, offerOfSystem } from '../src/core/notices.ts';
import { INBOX_KINDS } from '../src/shared/inbox-kinds.ts';
import { NOTICE_GROUPS, NOTICES_ON, noticeKindOf, noticeOn } from '../src/shared/notice-kinds.ts';
import type {
  AppSettings,
  ChatRequest,
  DesktopSession,
  SystemRequest,
} from '../src/shared/types.ts';

const AT = 1_800_000_000_000;
const settings = {} as AppSettings;
const session: DesktopSession = {
  id: 'claude-1',
  hostedId: 'hosted-1',
  project: 'shop',
  title: 'Fix the checkout',
};
const SAYS = { text: true, sound: false };

const request = (over: Partial<ChatRequest>): ChatRequest =>
  ({
    id: 'r1',
    sessionId: 'claude-1',
    kind: 'permission',
    tool: 'Bash',
    target: 'bun test',
    detail: null,
    suggestions: [],
    questions: null,
    plan: null,
    ...over,
  }) as ChatRequest;

const asked = (labels: string[], over: Record<string, unknown> = {}): ChatRequest =>
  request({
    kind: 'question',
    tool: 'AskUserQuestion',
    target: null,
    questions: [
      {
        question: 'Which database?',
        header: 'Database',
        multiSelect: false,
        options: labels.map((label) => ({ label, description: null })),
        answer: null,
        notes: null,
        ...over,
      },
    ],
  });

describe('what one says', () => {
  test('a permission prompt: the session, the kind, the whole command, the card it is on', () => {
    const offer = offerOf(request({}), settings);
    const notice = makeNotice(
      { kind: 'permission', id: 'n1', at: AT, session, text: offer.text ?? '', offer },
      SAYS,
    );
    expect(notice).toEqual({
      id: 'n1',
      kind: 'permission',
      title: 'Fix the checkout',
      subtitle: 'Asks for permission · shop',
      body: 'Bash: bun test',
      picture: '/api/sessions/claude-1/icon.png?size=256',
      group: 'session:claude-1',
      replaces: 'session:claude-1:permission',
      urgent: true,
      sound: false,
      to: '/sessions/hosted-1',
      actions: [
        { id: 'allow', label: 'Allow once' },
        { id: 'deny', label: 'Deny' },
      ],
      shows: offer.shows ?? '',
      at: AT,
    });
  });

  test('a finished turn: how long it worked and its last words, quiet whatever the sound is', () => {
    const notice = makeNotice(
      {
        kind: 'finished',
        id: 'n2',
        at: AT,
        session: { ...session, project: null },
        workedMs: 12 * 60_000,
        text: 'The checkout works again.',
      },
      { text: true, sound: true },
    );
    expect(notice).toMatchObject({
      subtitle: 'Finished after 12 min',
      body: 'The checkout works again.',
      replaces: 'session:claude-1:finished',
      urgent: false,
      sound: false,
      actions: [],
    });
  });

  test('a turn that only promised the rest says so', () => {
    const facts = { kind: 'finished', id: 'n', at: AT, session, workedMs: 62_000 } as const;
    expect(makeNotice({ ...facts, text: 'Next I will…', early: true }, SAYS).subtitle).toBe(
      'May have stopped before the end · shop',
    );
    expect(makeNotice({ ...facts, text: null }, SAYS)).toMatchObject({
      subtitle: 'Finished after 1 min · shop',
      body: '',
    });
  });

  test('a long text is cut at a word, on one line, and a secret is never in it', () => {
    const text = `Use the key sk-ant-api03-${'a'.repeat(95)} \n\n and ${'then go on '.repeat(40)}`;
    const { body } = makeNotice({ kind: 'question', id: 'n', at: AT, session, text }, SAYS);
    expect(body).not.toContain('sk-ant');
    expect(body).toContain('[redacted]');
    expect(body).not.toContain('\n');
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).toMatch(/ (then|go|on)…$/);
  });

  test('with what a session says hidden: the title and the kind alone, and nothing to answer', () => {
    const offer = offerOf(request({}), { notificationsHide: true } as AppSettings);
    const notice = makeNotice(
      { kind: 'permission', id: 'n', at: AT, session, text: 'Bash: bun test', offer },
      { text: false, sound: true },
    );
    expect(notice).toMatchObject({
      title: 'Fix the checkout',
      subtitle: 'Asks for permission',
      body: '',
      actions: [],
      sound: true,
    });
  });

  test('a session Vitrine does not run leads to its record; one without a session to where it is', () => {
    const own = { ...session, hostedId: null };
    expect(
      makeNotice({ kind: 'question', id: 'n', at: AT, session: own, text: 'x' }, SAYS).to,
    ).toBe('/s/claude-1');
    const limit = makeNotice(
      {
        kind: 'limits',
        id: 'n',
        at: AT,
        session: null,
        title: 'Plan limit',
        text: '90%',
        to: '/usage',
      },
      SAYS,
    );
    expect(limit).toMatchObject({
      title: 'Plan limit',
      subtitle: 'Limits and heavy use',
      picture: null,
      group: 'vitrine',
      to: '/usage',
      urgent: false,
    });
  });

  test('a linked computer’s session stands apart from one here with the same id', () => {
    const notice = makeNotice(
      {
        kind: 'computer',
        id: 'n',
        at: AT,
        session: null,
        title: 'Fix the checkout',
        text: 'Which one?',
        computer: 'Studio',
        group: 'computer:c1:claude-1',
        to: '/todo',
      },
      SAYS,
    );
    expect(notice).toMatchObject({
      subtitle: 'Needs you · Studio',
      group: 'computer:c1:claude-1',
      replaces: 'computer:c1:claude-1:computer',
      urgent: true,
    });
  });
});

describe('what a press may answer', () => {
  test('a question of a few short choices has them as its buttons', () => {
    const offer = offerOf(asked(['Postgres', 'SQLite']), settings);
    expect(offer.actions).toEqual([
      { id: 'choice:0', label: 'Postgres' },
      { id: 'choice:1', label: 'SQLite' },
    ]);
    const given = answerOf(asked(['Postgres', 'SQLite']), offer, 'choice:1', null, settings);
    expect(given).toEqual({ kind: 'answers', answers: { 'Which database?': 'SQLite' } });
  });

  test('another question of one has Reply, with the words typed', () => {
    for (const q of [
      asked(['a', 'b', 'c', 'd', 'e']),
      asked(['x'.repeat(60), 'y']),
      asked(['a', 'b'], { multiSelect: true }),
    ]) {
      const offer = offerOf(q, settings);
      expect(offer.actions).toEqual([{ id: 'reply', label: 'Reply' }]);
      expect(answerOf(q, offer, 'reply', '  the second  ', settings)).toEqual({
        kind: 'answers',
        answers: { 'Which database?': 'the second' },
      });
      expect(answerOf(q, offer, 'reply', '   ', settings)).toBeNull();
    }
  });

  test('several questions, one too long to show, a plan: read on the card', () => {
    const two = asked(['a', 'b']);
    two.questions = [...(two.questions ?? []), ...(two.questions ?? [])];
    const long = asked(['a', 'b'], { question: 'Why? '.repeat(60) });
    const plan = request({ kind: 'plan', tool: 'ExitPlanMode', target: null, plan: 'Do it' });
    for (const r of [two, long, plan]) expect(offerOf(r, settings).actions).toEqual([]);
  });

  test('Allow stands only under the whole command, as the notification shows it', () => {
    const shown = (target: string) => {
      const offer = offerOf(request({ target }), settings);
      const facts = { kind: 'permission', id: 'n', at: AT, session, text: offer.text } as const;
      return makeNotice({ ...facts, offer }, SAYS);
    };
    const plain = `echo ${'a'.repeat(115)}`;
    expect(shown(plain)).toMatchObject({ body: `Bash: ${plain}`, shows: expect.any(String) });
    for (const target of [
      // Its value is left out of a notification.
      'deploy --token  "abc123"',
      'deploy --token "abc123"',
      // Two spaces would stand as one.
      'grep "a  b" notes.txt',
      'bun test\u00a0src',
      // Letters that draw nothing.
      `bun test${'\u3164'.repeat(20)}src`,
      `bun test${'\u2800'.repeat(20)}src`,
      'bun test\ufe0f',
      'bun test\u200b',
      'bun test\nbun run build',
    ]) {
      expect([target, shown(target).actions]).toEqual([target, []]);
      expect(shown(target).shows).toBeUndefined();
    }
  });

  test('the same for what a session asks the app to do', () => {
    const open = (target: string) =>
      offerOfSystem(
        { id: 's1', action: 'open-url', target, folder: '/srv', state: 'waiting' } as SystemRequest,
        settings,
      );
    const long = `https://shop.example/${'a'.repeat(79)}`;
    expect(open(long)).toMatchObject({
      text: `Open an address: ${long}`,
      shows: expect.any(String),
    });
    expect(open(long).actions.map((a) => a.id)).toEqual(['allow', 'deny']);
    const facts = { kind: 'permission', id: 'n', at: AT, session, text: open(long).text } as const;
    expect(makeNotice(facts, SAYS).body).toEndWith(long);
    for (const target of [`${long}${'a'.repeat(21)}`, 'https://shop.example/?token=abc&to=cart']) {
      expect([target, open(target).actions]).toEqual([target, []]);
    }
  });

  test('none when the owner turned the buttons off', () => {
    const off = { notificationAnswers: false } as AppSettings;
    expect(offerOf(request({}), off).actions).toEqual([]);
    expect(offerOf(asked(['a', 'b']), off).actions).toEqual([]);
  });

  test('a command that changed since, or a button it did not have, answers nothing', () => {
    const offer = offerOf(request({}), settings);
    expect(answerOf(request({}), offer, 'allow', null, settings)).toEqual({ kind: 'allow' });
    expect(answerOf(request({}), offer, 'deny', null, settings)).toEqual({ kind: 'deny' });
    expect(
      answerOf(request({ target: 'rm -rf build' }), offer, 'allow', null, settings),
    ).toBeNull();
    // Another request in the same words is another.
    expect(answerOf(request({ id: 'r2' }), offer, 'allow', null, settings)).toBeNull();
    expect(answerOf(request({}), offer, 'choice:0', null, settings)).toBeNull();
    expect(answerOf(request({}), offer, 'reply', 'yes', settings)).toBeNull();
    const question = offerOf(asked(['a', 'b']), settings);
    expect(answerOf(asked(['b', 'a']), question, 'choice:0', null, settings)).toBeNull();
  });
});

describe('by which way', () => {
  const facts: WayFacts = {
    on: true,
    elsewhere: false,
    app: null,
    itself: false,
    pages: 0,
    typing: false,
  };
  const way = (over: Partial<WayFacts>) => wayOf({ ...facts, ...over });

  test('the app while it is open, else a page that is, else the server’s own', () => {
    expect(way({ app: 'rich', pages: 2 })).toBe('app');
    expect(way({ pages: 2 })).toBe('page');
    expect(way({})).toBe('fallback');
  });

  test('an older app says by itself what it knows, and is not asked for the rest', () => {
    expect(way({ app: 'older', itself: true, pages: 1 })).toBe('itself');
    expect(way({ app: 'older', pages: 1 })).toBe('page');
    expect(way({ app: 'older' })).toBe('fallback');
  });

  test('not to somebody typing in its terminal, but for the app, which sees what is in front', () => {
    expect(way({ typing: true })).toBe('none');
    expect(way({ typing: true, pages: 1 })).toBe('none');
    expect(way({ typing: true, app: 'rich' })).toBe('app');
  });

  test('none when it is off, and none here while a linked computer tells it', () => {
    expect(way({ on: false, app: 'rich', pages: 1 })).toBe('none');
    expect(way({ elsewhere: true, app: 'rich', pages: 1 })).toBe('elsewhere');
  });
});

describe('the kinds', () => {
  test('what is told today stays on; of what the Inbox has only a blocker is on', () => {
    expect(NOTICES_ON).toEqual([
      'question',
      'permission',
      'blocked',
      'finished',
      'again',
      'computer',
    ]);
    expect(NOTICE_GROUPS.filter((g) => g.inbox && g.on).map((g) => g.id)).toEqual(['blocked']);
    expect(noticeOn('waiting')).toBe(true);
    expect(noticeOn('waiting', [])).toBe(false);
    expect(noticeOn('limits')).toBe(false);
    expect(noticeOn('test', [])).toBe(true);
  });

  test('each Inbox kind named is one, and in one group', () => {
    const named = NOTICE_GROUPS.flatMap((g) => g.inbox ?? []);
    const known = new Set(INBOX_KINDS.map((k) => k.kind));
    expect(named.filter((kind) => !known.has(kind))).toEqual([]);
    expect(new Set(named).size).toBe(named.length);
    expect(noticeKindOf('plan-limit')).toBe('limits');
    expect(noticeKindOf('store')).toBeNull();
  });
});
