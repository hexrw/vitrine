import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { settingOf } from '@shared/settings-registry';
import type {
  HostedSession,
  MasterAnswer,
  MasterCard,
  MasterMessage,
  MasterState,
} from '@shared/types';
import { setTimePrefs } from './format';
import {
  actsSwitchOn,
  applyEvent,
  arrivalSessions,
  askedAnswer,
  cannotSend,
  cardLines,
  cardPress,
  cardStatus,
  cardTitle,
  choosesOnHeld,
  directCold,
  doneLine,
  longNote,
  mentionAt,
  noteTitle,
  pendingNote,
  pickMatches,
  repliesUnder,
  rightAwayAsks,
  rightAwayWarning,
  rowsUnder,
  sendTicks,
  sentRows,
  startWords,
  stepLabel,
  submitOf,
  withoutMention,
} from './master';
import { masterEntries } from './master-activity';

const NOW = Date.UTC(2026, 11, 16, 12, 0);

// Times by the 24-hour clock and "9 Dec" dates, as the expectations write them; reset after.
beforeEach(() => setTimePrefs({ timeFormat: '24h', dateFormat: 'd MMM yyyy' }));
afterEach(() => setTimePrefs({}));

function message(fields: Partial<MasterMessage> & { id: string }): MasterMessage {
  return {
    role: 'master',
    text: '',
    state: 'done',
    at: NOW,
    startedBy: 'owner',
    picks: [],
    steps: [],
    rows: [],
    links: [],
    cards: [],
    ...fields,
  };
}

function state(fields: Partial<MasterState> = {}): MasterState {
  return {
    enabled: true,
    acts: 'spoken',
    conversation: { id: 'c', startedAt: NOW, lastAt: NOW, messages: [] },
    answering: null,
    model: 'sonnet',
    today: { costUsd: 0.1, capUsd: 3, messages: 2 },
    limit: null,
    problem: null,
    watching: [],
    ...fields,
  };
}

describe('the chat', () => {
  test('events: text joins the answer being written; a message replaces its own or is added', () => {
    let s = state({
      conversation: {
        id: 'c',
        startedAt: NOW,
        lastAt: NOW,
        messages: [message({ id: 'm1', state: 'answering' })],
      },
      answering: 'm1',
    });
    s = applyEvent(s, { t: 'text', message: 'm1', text: 'Two ' }) as MasterState;
    s = applyEvent(s, { t: 'text', message: 'm1', text: 'work.' }) as MasterState;
    expect(s.conversation?.messages[0]?.text).toBe('Two work.');
    const note = message({
      id: 'e1',
      role: 'event',
      startedBy: 'event',
      note: {
        kind: 'reply',
        target: { hosted: 'h', title: 'Docs', project: null },
        text: 'Done',
        at: NOW,
      },
    });
    s = applyEvent(s, { t: 'message', message: note }) as MasterState;
    expect(s.conversation?.messages.map((m) => m.id)).toEqual(['m1', 'e1']);
    expect(applyEvent(s, { t: 'ping' })).toBe(s);
  });

  test('why a message cannot go: off, the day’s limit, the usage limit; nothing typed is quiet', () => {
    expect(cannotSend(state(), '', NOW)).toBe('');
    expect(cannotSend(state(), 'hi', NOW)).toBeNull();
    expect(cannotSend(state({ acts: 'off' }), 'hi', NOW)).toMatch(/Master acts is off/);
    expect(cannotSend(state({ today: { costUsd: 3, capUsd: 3, messages: 9 } }), 'hi', NOW)).toMatch(
      /Today's limit of \$3\.00 is used up/,
    );
    expect(
      cannotSend(state({ limit: { status: 'reached', resetsAt: NOW + 3_600_000 } }), 'hi', NOW),
    ).toMatch(/usage limit is reached; it resets at/);
  });

  test('steps: the master’s own words, the helper’s for the tools it shares', () => {
    expect(stepLabel({ tool: 'list_sessions', count: 3, subject: 'working' })).toBe(
      'Read 3 session digests (working)',
    );
    expect(stepLabel({ tool: 'stop', subject: 'Billing' })).toBe('Stop: “Billing”');
    expect(stepLabel({ tool: 'find_sessions', count: 4, subject: null })).toBe(
      'Looked through 4 sessions',
    );
    // A card or started right away: the step claims neither, its card or line says which.
    expect(stepLabel({ tool: 'start_session', subject: 'shop' })).toBe('New session in shop');
  });
});

describe('the @ pick', () => {
  const sessions = [
    { id: 'h1', title: 'Billing rework', project: 'shop', state: 'running', status: 'busy' },
    { id: 'h2', title: 'Docs sweep', project: 'site', state: 'sleeping', status: null },
  ];

  test('an @ before the caret opens the list; its words filter it; picked ones leave it', () => {
    expect(mentionAt('stop @bil', 9)).toEqual({ start: 5, query: 'bil' });
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('mail me@example', 15)).toBeNull();
    expect(mentionAt('stop @bil now', 13)).toBeNull();
    expect(pickMatches(sessions, 'bil', []).map((s) => s.id)).toEqual(['h1']);
    expect(pickMatches(sessions, 'site', []).map((s) => s.id)).toEqual(['h2']);
    expect(pickMatches(sessions, '', ['h1']).map((s) => s.id)).toEqual(['h2']);
    expect(withoutMention('stop @bil now', { start: 5, query: 'bil' })).toEqual({
      text: 'stop now',
      caret: 5,
    });
  });

  test('Enter sends with the picks; ⌥Enter sends as mine to the one picked, never to several', () => {
    expect(submitOf(state(), ' stop it ', ['h1'], false, NOW)).toEqual({
      kind: 'send',
      text: 'stop it',
      picks: ['h1'],
    });
    expect(submitOf(state(), 'wait for CI', ['h1'], true, NOW)).toEqual({
      kind: 'direct',
      text: 'wait for CI',
      session: 'h1',
    });
    expect(submitOf(state(), 'wait', ['h1', 'h2'], true, NOW).kind).toBe('keep');
    expect(submitOf(state(), 'wait', [], true, NOW).kind).toBe('keep');
    // Send as mine needs no model: it goes while Master acts is off.
    expect(submitOf(state({ acts: 'off' }), 'wait', ['h1'], true, NOW).kind).toBe('direct');
    expect(submitOf(state({ acts: 'off' }), 'wait', ['h1'], false, NOW).kind).toBe('keep');
  });

  test('Send as mine asks first when it reads a large context again, as the chat does', () => {
    const rule = { on: true, overTokens: 500_000 };
    const asleep = { state: 'sleeping' as const, context: { tokens: 800_000 } };
    expect(directCold(asleep, NOW, rule)).toEqual({ confirm: true, tokens: 800_000, asleep: true });
    expect(directCold({ ...asleep, context: { tokens: 1000 } }, NOW, rule).confirm).toBe(false);
    expect(directCold(asleep, NOW, { ...rule, on: false }).confirm).toBe(false);
    expect(directCold(null, NOW, rule).confirm).toBe(false);
  });
});

describe('cards', () => {
  const card = (fields: Partial<MasterCard>): MasterCard => ({
    id: 'k',
    kind: 'wake',
    state: 'open',
    target: { hosted: 'h1', title: 'Billing', project: 'shop' },
    ...fields,
  });

  test('a card says its exact target and what it types or sets', () => {
    expect(cardTitle(card({}))).toBe('Wake Billing');
    expect(cardTitle(card({ kind: 'archive', on: false }))).toBe('Bring Billing back');
    expect(cardPress(card({ kind: 'keep_awake', on: false }))).toBe('Let it sleep');
    expect(
      cardLines(card({ kind: 'rename', rename: { from: 'Billing', to: 'Billing v2' } })),
    ).toEqual([
      ['Project', 'shop'],
      ['Now', 'Billing'],
      ['New title', 'Billing v2'],
    ]);
    const team = card({
      kind: 'team',
      target: null,
      team: {
        id: null,
        name: 'Checkout',
        goal: 'The new checkout is live',
        members: [
          { hosted: 'h1', title: 'Cart rewrite', project: 'shop' },
          { hosted: 'h2', title: 'Totals', project: 'shop' },
        ],
        lead: 'h1',
      },
    });
    expect([cardTitle(team), cardPress(team)]).toEqual(['Make the team Checkout', 'Make it']);
    expect(cardLines(team)).toEqual([
      ['Goal', 'The new checkout is live'],
      ['Sessions', 'Cart rewrite (lead), Totals'],
    ]);
    const stop = card({
      kind: 'team_act',
      target: null,
      team: {
        id: 't1',
        name: 'Checkout',
        goal: null,
        members: [{ hosted: 'h2', title: 'Totals', project: null }],
        lead: null,
        act: 'stop',
      },
    });
    expect([cardTitle(stop), cardPress(stop)]).toEqual([
      'Interrupt the team Checkout',
      'Interrupt all',
    ]);
    expect(cardLines(stop)).toEqual([
      ['What it does', 'Ends the turns that run now. The sessions stay open.'],
      ['Sessions', 'Totals'],
    ]);
    const start = card({
      kind: 'start',
      target: null,
      start: {
        project: 'p1',
        projectName: 'shop',
        folder: null,
        where: { kind: 'new', folder: '/work/shop', worktree: null },
        ticket: 'SHOP-7',
        title: 'Tax',
        prompt: 'Add tax',
        model: 'haiku',
      },
    });
    expect(cardTitle(start)).toBe('Start a session');
    // The words it starts with on their own; where and what in one line.
    expect(cardLines(start)).toEqual([]);
    expect(startWords(start)).toEqual({
      message: 'Add tax',
      line: 'shop · A new worktree in /work/shop · SHOP-7 · Title: Tax · Model: Haiku',
    });
    expect(startWords(card({ kind: 'stop' }))).toBeNull();
    const ticket = card({
      ...start,
      start: { ...start.start, prompt: null, ticketPrompt: 'Work on SHOP-7', model: null },
    } as Partial<MasterCard>);
    expect(startWords(ticket)?.message).toBe('Work on SHOP-7');
    expect(startWords(ticket)?.line).toContain('Model: Default');
    expect(cardLines(card({ cold: { tokens: 812_000 } })).at(-1)).toEqual([
      '',
      'Its cache is gone: waking reads 812k tokens again.',
    ]);
  });

  test('its foot: why it waits, how it was decided, why it went stale', () => {
    expect(
      cardStatus(card({ why: 'the session was named in words, not picked with @' }), NOW),
    ).toBe('A card because the session was named in words, not picked with @.');
    expect(cardStatus(card({ state: 'done', decidedBy: 'asked-now', decidedAt: NOW }), NOW)).toBe(
      'Done at once: you picked it with @ and asked',
    );
    expect(
      cardStatus(card({ state: 'stale', outcome: 'it is running already', decidedAt: NOW }), NOW),
    ).toMatch(/^Stale: it is running already · \d\d:\d\d$/);
  });
});

describe('the Activity', () => {
  test('the master’s acts read as lines: what, who decided, put back since', () => {
    const lines = masterEntries([
      {
        id: 'a1',
        at: NOW,
        tool: 'rename',
        approvedBy: 'asked-now',
        outcome: 'Renamed it.',
        text: 'Billing v2',
        undone: true,
      },
      {
        id: 'a2',
        at: NOW,
        tool: 'wake',
        approvedBy: 'press',
        outcome: 'failed: no daemon',
        text: null,
        undone: false,
      },
    ]);
    expect(lines.map((l) => [l.kind, l.title, l.detail, l.failed])).toEqual([
      [
        'master',
        'Renamed by the master',
        'you picked it with @ and asked · Billing v2 · put back since',
        false,
      ],
      ['master', 'Woken by the master', 'you pressed its card · failed: no daemon', true],
    ]);
  });
});

describe('stage B: sends and answers', () => {
  const target = (hosted: string, title: string) => ({ hosted, title, project: 'shop' });
  const send = (fields: Partial<MasterCard> = {}): MasterCard => ({
    id: 's1',
    kind: 'send',
    state: 'open',
    target: null,
    send: {
      text: '[Vitrine master agent, not the owner]\nRebase on main.',
      targets: [
        { target: target('h1', 'Billing'), ticked: true, refused: null, outcome: null },
        { target: target('h2', 'Docs'), ticked: true, refused: null, outcome: null },
        {
          target: target('c3', 'Old import'),
          ticked: false,
          refused: 'Vitrine does not run it',
          outcome: null,
        },
      ],
    },
    ...fields,
  });

  test('a send card names its targets; the press says how many it sends to; refused ones never tick', () => {
    expect(cardTitle(send())).toBe('Send to 3 sessions');
    expect(
      cardTitle(
        send({
          target: target('h1', 'Billing'),
          send: { text: 'x', targets: [send().send?.targets[0] ?? ({} as never)] },
        }),
      ),
    ).toBe('Send to Billing');
    expect(sendTicks(send())).toEqual(['h1', 'h2']);
    expect(cardPress(send(), 2)).toBe('Send to 2');
    expect(cardPress(send(), 1)).toBe('Send');
  });

  test('answer cards: what it asks, the answer, the reason; the press says the decision', () => {
    const asked: MasterAnswer = {
      sessionId: 's',
      question: null,
      request: 'r1',
      asks: 'Bash: npm test',
      answer: { kind: 'allow' },
      text: null,
      reason: 'it only runs the tests',
    };
    const permission: MasterCard = {
      id: 'p1',
      kind: 'answer_permission',
      state: 'open',
      target: target('h1', 'Billing'),
      answer: asked,
    };
    expect(cardTitle(permission)).toBe('Answer Billing’s permission prompt');
    expect(cardPress(permission)).toBe('Allow once');
    expect(cardLines(permission)).toEqual([
      ['Project', 'shop'],
      ['Asks', 'Bash: npm test'],
      ['Suggests', 'Allow once'],
      ['Because', 'it only runs the tests'],
    ]);
    const plan: MasterCard = {
      ...permission,
      kind: 'answer_plan',
      answer: { ...asked, answer: { kind: 'approve', mode: 'acceptEdits' } },
    };
    expect(cardTitle(plan)).toBe('Answer Billing’s plan');
    expect(cardPress(plan)).toBe('Approve');
    const question: MasterCard = {
      ...permission,
      kind: 'answer_question',
      answer: {
        ...asked,
        answer: null,
        text: 'main',
        asks: 'Which branch?',
      },
    };
    expect(cardTitle(question)).toBe('Answer Billing');
    expect(cardLines(question)).toContainEqual(['Answer', 'main']);
  });

  test('replies come back grouped under the card that sent them', () => {
    const sent = message({ id: 'm1', cards: [send()] });
    const reply = message({
      id: 'm2',
      role: 'event',
      startedBy: 'event',
      note: {
        kind: 'reply',
        target: target('h1', 'Billing'),
        text: 'Rebased.',
        at: NOW,
        card: 's1',
      },
    });
    const other = message({
      id: 'm3',
      role: 'event',
      startedBy: 'event',
      note: { kind: 'reply', target: target('h9', 'X'), text: 'Hi.', at: NOW, card: 'gone' },
    });
    const under = repliesUnder([sent, reply, other]);
    expect(under.get('s1')?.map((m) => m.id)).toEqual(['m2']);
    expect([...under.values()].flat().map((m) => m.id)).not.toContain('m3');
  });

  test('a sent card is a row a session, with what came back; its sessions are not listed again', () => {
    const sent = send({
      state: 'done',
      send: {
        text: 'Rebase on main.',
        targets: [
          { target: target('h1', 'Billing'), ticked: true, refused: null, outcome: 'Sent.' },
          { target: target('h2', 'Docs'), ticked: false, refused: null, outcome: 'Not ticked.' },
        ],
      },
    });
    const reply = {
      kind: 'reply' as const,
      target: target('h1', 'Billing'),
      text: 'Done.',
      at: NOW,
    };
    expect(sentRows(sent, [reply]).map((r) => [r.target.title, r.said, r.notes.length])).toEqual([
      ['Billing', 'Sent.', 1],
      ['Docs', 'Not ticked.', 0],
    ]);
    const row = (id: string) => ({ id, title: id, path: `/sessions/${id}` });
    const under = rowsUnder(message({ id: 'm', cards: [sent], rows: [row('h1'), row('h3')] }));
    expect(under.map((r) => r.id)).toEqual(['h3']);
  });

  test('a long note shows two lines until asked for the rest', () => {
    expect(longNote('Rebased, no conflicts.')).toBe(false);
    expect(longNote('One\ntwo\nthree')).toBe(true);
    expect(longNote('word '.repeat(60))).toBe(true);
  });

  test('the Activity names a send and an answer', () => {
    const lines = masterEntries([
      {
        id: 'a3',
        at: NOW,
        tool: 'send',
        approvedBy: 'press',
        outcome: 'Sent.',
        text: 'Rebase on main.',
        undone: false,
      },
      {
        id: 'a4',
        at: NOW,
        tool: 'answer_permission',
        approvedBy: 'press',
        outcome: 'Answered.',
        text: 'Allow once',
        undone: false,
      },
    ]);
    expect(lines.map((l) => l.title)).toEqual([
      'A message from the master',
      'Permission answered through the master',
    ]);
  });
});

describe('acting on events', () => {
  const target = { hosted: 'h1', title: 'Docs sweep', project: 'Shop' };

  test('each note names its session in the words of its kind', () => {
    const at = NOW;
    expect(noteTitle({ kind: 'waiting', target, text: 'Allow Bash?', at })).toBe(
      'Docs sweep waits on you',
    );
    expect(noteTitle({ kind: 'failed', target, text: 'It ended unexpectedly.', at })).toBe(
      'Docs sweep stopped',
    );
    expect(noteTitle({ kind: 'heavy', target, text: 'It costs 4x the usual so far.', at })).toBe(
      'Docs sweep costs more than usual',
    );
    expect(noteTitle({ kind: 'cache', target, text: '', at })).toBe(
      'Docs sweep: answers wait, its cache is about to go',
    );
    expect(noteTitle({ kind: 'reply', target, text: 'Done.', at })).toBe('Docs sweep replied');
    expect(noteTitle({ kind: 'ended', target, text: 'gone', at })).toBe('Docs sweep');
    expect(noteTitle({ kind: 'told', target, text: 'Done.', at })).toBe(
      'Docs sweep wrote to the master',
    );
    expect(noteTitle({ kind: 'asked', target, text: 'Who?', at })).toBe(
      'Docs sweep asked the master',
    );
  });

  test('under a session’s question: the answer, that it comes, or why there is none', () => {
    const asked = (state: MasterMessage['state'], text = '', error: string | null = null) =>
      askedAnswer({
        id: 'm1',
        role: 'event',
        text,
        state,
        at: NOW,
        startedBy: 'event',
        picks: [],
        steps: [],
        rows: [],
        links: [],
        cards: [],
        error,
        note: { kind: 'asked', target, text: 'Who changes the login?', at: NOW },
      });
    expect(asked('answering')).toEqual({ line: 'The master is answering…', text: null });
    expect(asked('done', 'Billing does.')).toEqual({
      line: 'The master answered',
      text: 'Billing does.',
    });
    expect(asked('failed', '', 'It took longer than 90 s and was stopped.')).toEqual({
      line: 'Not answered: It took longer than 90 s and was stopped.',
      text: null,
    });
    expect(asked('stopped')?.line).toBe('Not answered');
  });

  test('a session’s Activity says it wrote to the master', () => {
    const [line] = masterEntries([
      {
        id: 'a1',
        at: NOW,
        tool: 'asked',
        approvedBy: 'session',
        outcome: 'Sent.',
        text: 'Who changes the login?',
        undone: false,
      },
    ]);
    expect(line?.title).toBe('A question to the master');
    expect(line?.detail).toBe('this session ran vitrine master · Who changes the login?');
  });

  test('an answer card with no suggestion is chosen on its To do card and has no button', () => {
    const answer = {
      sessionId: 's1',
      question: null,
      request: 'r1',
      asks: 'Bash: rm -rf build',
      answer: null,
      text: null,
      reason: null,
    };
    const card: MasterCard = {
      id: 'k1',
      kind: 'answer_permission',
      state: 'open',
      target,
      answer,
    };
    expect(choosesOnHeld(card)).toBe(true);
    expect(choosesOnHeld({ ...card, answer: { ...answer, answer: { kind: 'allow' } } })).toBe(
      false,
    );
    // A recorded question carries the master's words, not a held request.
    expect(
      choosesOnHeld({
        ...card,
        kind: 'answer_question',
        answer: { ...answer, question: 'q1', request: null, text: 'Yes' },
      }),
    ).toBe(false);
    expect(choosesOnHeld({ ...card, kind: 'wake', answer: null })).toBe(false);
  });

  test('the stop switch shows on for anything but Off', () => {
    expect(actsSwitchOn('off')).toBe(false);
    expect(actsSwitchOn('spoken')).toBe(true);
    expect(actsSwitchOn('events')).toBe(true);
    expect(actsSwitchOn(undefined)).toBe(true);
  });
});

describe('acting right away', () => {
  const card = (fields: Partial<MasterCard>): MasterCard => ({
    id: 'k',
    kind: 'archive',
    state: 'done',
    decidedBy: 'right-away',
    target: { hosted: 'h1', title: 'Billing', project: 'shop' },
    action: { id: 'a1', undoable: true, undone: false },
    ...fields,
  });

  test('a done line: what was done, on which session, the text, and the Undo it has', () => {
    expect(doneLine(card({}))).toEqual({
      verb: 'Archived',
      title: 'Billing',
      session: 'h1',
      field: null,
      undo: 'Undo',
      status: 'Done right away',
    });
    expect(doneLine(card({ on: false }))?.verb).toBe('Brought back');
    expect(doneLine(card({ kind: 'keep_awake', on: false }))?.verb).toBe('Lets sleep when idle');
    expect(
      doneLine(card({ kind: 'rename', rename: { from: 'Billing', to: 'Billing v2' } }))?.field,
    ).toEqual(['New title', 'Billing v2']);
    // A session started: its line links to the new session, and its Undo stops and archives it.
    const start = doneLine(
      card({
        kind: 'start',
        target: null,
        started: 'h-new',
        start: {
          project: null,
          projectName: 'shop',
          folder: '/Users/me/shop',
          ticket: null,
          title: 'Cart tax',
          prompt: 'Add tax to the cart total',
          model: null,
        },
      }),
    );
    expect(start).toMatchObject({
      verb: 'Started',
      title: 'Cart tax',
      session: 'h-new',
      field: ['First message', 'Add tax to the cart total'],
      undo: 'Stop and archive it',
    });
    // A message sent: "Sent to" and the session's link, the exact text, no Undo.
    const sent = doneLine(
      card({
        kind: 'send',
        target: null,
        action: { id: 'a2', undoable: false, undone: false },
        send: {
          text: 'Please rebase.',
          targets: [
            {
              target: { hosted: 'h2', title: 'Docs', project: null },
              ticked: true,
              refused: null,
              outcome: 'Sent.',
            },
          ],
        },
      }),
    );
    expect(sent).toMatchObject({
      verb: 'Sent to',
      title: 'Docs',
      session: 'h2',
      field: ['Typed', 'Please rebase.'],
      undo: null,
    });
    // Undone: no Undo left, and it says so.
    expect(doneLine(card({ action: { id: 'a1', undoable: false, undone: true } }))).toMatchObject({
      undo: null,
      status: 'Put back',
    });
    // A start's Undo gone stale: no button, and the line says why.
    expect(
      doneLine(
        card({
          kind: 'start',
          target: null,
          started: 'h-new',
          action: {
            id: 'a3',
            undoable: false,
            undone: false,
            stale: 'someone wrote to it since it was started',
          },
        }),
      ),
    ).toMatchObject({
      undo: null,
      status:
        'Done right away · Stop and archive it is stale: someone wrote to it since it was started',
    });
    // A ticket's own first message, made by the server, shows where nothing was written.
    const ticketStart: MasterCard['start'] = {
      project: null,
      projectName: 'shop',
      folder: '/Users/me/shop',
      ticket: 'PRJ-4',
      title: null,
      prompt: null,
      model: null,
      ticketPrompt: 'Start work on PRJ-4: Round the total.',
    };
    expect(
      doneLine(card({ kind: 'start', target: null, started: 'h-new', start: ticketStart }))?.field,
    ).toEqual(['First message', 'Start work on PRJ-4: Round the total.']);
    expect(
      startWords(card({ kind: 'start', state: 'open', target: null, start: ticketStart }))?.message,
    ).toBe('Start work on PRJ-4: Round the total.');
    // What it runs in, in New session's words, only when it was asked for.
    const line = (backing?: 'chat' | 'terminal') =>
      startWords(
        card({
          kind: 'start',
          state: 'open',
          target: null,
          start: { ...ticketStart, ...(backing ? { backing } : {}) },
        }),
      )?.line;
    expect(line('chat')).toContain(' · Runs in: The Agent SDK');
    expect(line('terminal')).toContain(' · Runs in: A terminal');
    expect(line()).not.toContain('Runs in');
    // Any other card keeps its own look.
    expect(doneLine(card({ decidedBy: 'asked-now' }))).toBeNull();
    expect(doneLine(card({ state: 'failed' }))).toBeNull();
    expect(cardStatus(card({}), 0)).toBe('Done right away');
  });

  test('turning it on asks first once a browser session, with the setting’s own warning; off never asks', () => {
    expect(rightAwayAsks(true, false)).toBe(true);
    expect(rightAwayAsks(true, true)).toBe(false);
    expect(rightAwayAsks(false, false)).toBe(false);
    const description = settingOf('masterConfirm')?.description ?? '';
    const warning = rightAwayWarning(description);
    expect(warning.startsWith('The master starts, wakes, stops')).toBe(true);
    expect(warning).toContain('turn this on only if you read its chat');
    expect(warning).not.toContain('Ask with a card');
    expect(description.endsWith(warning.slice(1))).toBe(true);
    expect(rightAwayWarning('No such part.')).toBe('No such part.');
  });

  test('its Activity line names the master acting right away, never the owner', () => {
    const [line] = masterEntries([
      {
        id: 'x',
        at: 0,
        tool: 'archive',
        approvedBy: 'right-away',
        outcome: 'Archived it.',
        text: null,
        undone: false,
      },
    ]);
    expect(line?.detail).toBe('the master, acting right away');
  });
});

describe('the reads’ steps', () => {
  test('each read says what it read, about which session', () => {
    expect(stepLabel({ tool: 'read_answer', subject: 'Docs' })).toBe('Read the answer of “Docs”');
    expect(stepLabel({ tool: 'session_card', subject: 'Docs' })).toBe('Read the card of “Docs”');
    expect(stepLabel({ tool: 'session_changes', subject: 'Docs', count: 3 })).toBe(
      'Read what “Docs” changed: 3 files',
    );
    expect(stepLabel({ tool: 'list_answers', subject: 'Docs', count: 2 })).toBe(
      'Read what you answered “Docs”: 2 answers',
    );
    expect(stepLabel({ tool: 'waiting_on_me', count: 1 })).toBe('Read what waits on you: 1 thing');
  });
});

describe('send when idle', () => {
  test('a pending message: its title, what it waits for, Pending; a sent one is an ordinary card', () => {
    const until = new Date(2026, 11, 16, 14, 30).getTime();
    const pending: MasterCard = {
      id: 'k',
      kind: 'send',
      state: 'open',
      target: { hosted: 'h1', title: 'Billing', project: null },
      pending: { until },
      send: { text: 'Rebase on main.', targets: [] },
    };
    expect(cardTitle(pending)).toBe('Send to Billing when its turn ends');
    expect(pendingNote(pending, until - 3_600_000)).toContain('Waits for its turn to end');
    expect(cardStatus(pending, until - 3_600_000)).toBe('Pending');
    const sent = { ...pending, state: 'done' as const };
    expect(cardTitle(sent)).toBe('Send to Billing');
    expect(pendingNote(sent, until)).toBeNull();
  });
});

describe('on arrival', () => {
  const hosted = (id: string, status: HostedSession['status'], activeAt: number) =>
    ({ id, state: 'running', status, activeAt, createdAt: 0 }) as HostedSession;
  test('what waits comes first, the longest wait on top, then what works, the latest first', () => {
    const { shown, more } = arrivalSessions([
      hosted('old work', 'busy', 1),
      hosted('idle', 'idle', 9),
      hosted('new wait', 'waiting', 8),
      hosted('new work', 'busy', 5),
      hosted('old wait', 'waiting', 2),
    ]);
    expect(shown.map((s) => s.id)).toEqual(['old wait', 'new wait', 'new work', 'old work']);
    expect(more).toBe(0);
  });
  test('eight of them, and how many more there are', () => {
    const many = Array.from({ length: 11 }, (_, i) => hosted(String(i), 'busy', i));
    const { shown, more } = arrivalSessions(many);
    expect(shown).toHaveLength(8);
    expect(more).toBe(3);
  });
});
