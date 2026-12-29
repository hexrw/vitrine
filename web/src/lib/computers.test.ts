import { describe, expect, test } from 'bun:test';
import type {
  ComputerLevel,
  ComputersResponse,
  LinkedComputer,
  LinkedSession,
} from '@shared/types';
import { computerGroups } from './computer-rows';
import {
  codeNow,
  computerFilters,
  computerLabel,
  computerRows,
  endBody,
  filterNow,
  firstRows,
  LEVELS,
  levelLine,
  linkedLine,
  listRows,
  mayLine,
  passesComputer,
  raiseLine,
  recordLine,
  refusalWords,
  rowState,
  rowsOf,
  sessionHref,
  stateLine,
  stateWord,
} from './computers';
import {
  COMPUTERS,
  COMPUTERS_PALETTE,
  COMPUTERS_ROWS,
  COMPUTERS_WORDS,
} from './glossary-computers';
import { REMOTE } from './glossary-remote';
import { matchesRow, matchesText } from './settings-page';

const session = (over: Partial<LinkedSession> = {}): LinkedSession => ({
  key: 'h:one',
  hostedId: 'one',
  sessionId: 'c-one',
  title: 'Tidy the shop',
  project: 'Shop',
  remote: 'github.com/example/shop',
  branch: 'main',
  ticket: null,
  state: 'running',
  status: 'busy',
  waitingFor: null,
  needsYou: false,
  statusAt: 10,
  updatedAt: 20,
  cacheUntil: null,
  path: '/sessions/one',
  ...over,
});

const computer = (over: Partial<LinkedComputer> = {}): LinkedComputer => ({
  id: 'b',
  name: 'Server',
  kind: 'server',
  url: 'https://server.example',
  level: 'look',
  callsHere: true,
  pairedAt: 1000,
  lastSeenAt: 2000,
  keyUntil: 9000,
  state: 'live',
  seenAt: null,
  why: null,
  daemon: true,
  sessions: [session()],
  actions: [],
  ...over,
});

const list = (...computers: LinkedComputer[]): ComputersResponse => ({
  self: { id: 'a', name: 'Desk', url: 'https://desk.example' },
  code: null,
  computers,
  now: 5000,
});

const when = (ms: number) => `at ${ms}`;

describe('a linked computer’s state', () => {
  test('live, both ways and one way', () => {
    expect(stateWord(computer())).toBe('Live');
    expect(stateLine(computer(), when)).toBe(COMPUTERS.line.live);
    const oneWay = computer({ callsHere: false });
    expect(stateWord(oneWay)).toBe('One way');
    expect(stateLine(oneWay, when)).toBe(COMPUTERS.line.liveOneWay);
  });

  test('away: since when, and why when there is more to say', () => {
    expect(stateLine(computer({ state: 'away', seenAt: 42 }), when)).toBe(
      'It cannot be reached. Last seen at 42.',
    );
    expect(
      stateLine(
        computer({ state: 'away', seenAt: null, why: 'It does not prove its name.' }),
        when,
      ),
    ).toBe('It cannot be reached. It does not prove its name. Not seen yet.');
  });

  test('refused says why; connecting says since when its rows are; inward says how to see it', () => {
    expect(
      stateLine(computer({ state: 'refused', seenAt: 42, why: 'Link the two again.' }), when),
    ).toBe('It does not let this Mac in. Link the two again. Last seen at 42.');
    expect(stateLine(computer({ state: 'connecting' }), when)).toBe(COMPUTERS.line.connecting);
    expect(stateLine(computer({ state: 'connecting', seenAt: 42 }), when)).toContain('at 42');
    const inward = computer({ state: 'inward', url: null, sessions: [] });
    expect([stateWord(inward), stateLine(inward, when)]).toEqual([
      'One way',
      COMPUTERS.line.inward,
    ]);
  });

  test('what it may do here, and until when', () => {
    expect(mayLine(computer(), when)).toContain('until at 9000');
    expect(mayLine(computer({ keyUntil: null }), when)).toBe(`${COMPUTERS.may.look}.`);
    // As far as its level here goes, and no less than that.
    const at = (level: ComputerLevel) => mayLine(computer({ level }), when);
    expect(at('look')).toContain('look at the sessions here, until');
    expect(at('work')).toContain('use their terminals');
    expect(at('work')).not.toContain('start');
    expect(at('host')).toContain('start new ones, until');
    expect(mayLine(computer({ callsHere: false, keyUntil: null }), when)).toBe(
      COMPUTERS.mayNothing,
    );
  });

  test('a level says what it lets it do; raising one asks about what is new alone', () => {
    const { look, work, host } = COMPUTERS.levels;
    expect(LEVELS.map(levelLine)).toEqual([
      `${look.does}.`,
      `${work.does}.`,
      `${work.does}. ${host.does}.`,
    ]);
    expect(raiseLine('look', 'work')).toBe(`${work.does}.`);
    expect(raiseLine('look', 'host')).toBe(`${work.does}. ${host.does}.`);
    expect(raiseLine('work', 'host')).toBe(`${host.does}.`);
    // Less, or the same: no question.
    expect(raiseLine('host', 'work')).toBeNull();
    expect(raiseLine('work', 'look')).toBeNull();
    expect(raiseLine('look', 'look')).toBeNull();
  });

  test('Settings finds the linked computers by what they may do', () => {
    for (const words of ['level', 'work', 'host', 'move', 'what it may do']) {
      expect(matchesText(COMPUTERS_ROWS.linked, words)).toBe(true);
    }
  });

  test('ending a link says what stops, by what it did', () => {
    expect(endBody(computer())).toStartWith(COMPUTERS.endBody.both);
    expect(endBody(computer({ callsHere: false }))).toStartWith(COMPUTERS.endBody.out);
    expect(endBody(computer({ url: null, state: 'inward' }))).toStartWith(COMPUTERS.endBody.in);
  });

  test('a link made now: both ways, or one way and whether remote access is off here', () => {
    const { self } = list();
    expect(linkedLine({ twoWay: true, self })).toBe(COMPUTERS.bothWays);
    expect(linkedLine({ twoWay: false, self })).toBe(COMPUTERS.oneWay);
    expect(linkedLine({ twoWay: false, self: { ...self, url: null } })).toBe(COMPUTERS.oneWayOff);
  });

  test('a refusal is said in the server’s sentence, a failure is not', () => {
    const said = 'That code does not work.';
    expect([400, 409, 429, 502].map((status) => refusalWords({ status, said }))).toEqual(
      Array(4).fill(said),
    );
    expect(refusalWords({ status: 500, said: 'internal error' })).toBeNull();
    expect(refusalWords({ status: 0, said: null })).toBeNull();
    expect(refusalWords(new Error('x'))).toBeNull();
    expect(refusalWords(null)).toBeNull();
  });

  test('a line of the record', () => {
    const read = { at: 7, method: 'GET', path: '/api/link/board', sessionId: null };
    expect(recordLine({ ...read, direction: 'in', status: 200 }, when)).toBe(
      'at 7 it asked here: GET /api/link/board 200',
    );
    expect(recordLine({ ...read, direction: 'out', status: null }, when)).toBe(
      'at 7 asked there: GET /api/link/board',
    );
  });
});

describe('a code shown on this page', () => {
  const shown = { expiresAt: 300_000, now: 0 };
  const code = (over: Partial<NonNullable<ComputersResponse['code']>> = {}) => ({
    expiresAt: shown.expiresAt,
    live: true,
    wrongTries: 0,
    ...over,
  });

  test('counts down, before and after the list has heard of it', () => {
    expect(codeNow(shown, undefined, 1000)).toEqual({ is: 'live', left: '4:59' });
    expect(codeNow(shown, { ...list(), code: code() }, 1000)).toEqual({ is: 'live', left: '4:59' });
    // The list still tells of an earlier code, which is over.
    const earlier = code({ expiresAt: 200_000, live: false });
    expect(codeNow(shown, { ...list(), code: earlier }, 1000).is).toBe('live');
  });

  test('used, by the computer linked since; an earlier link is not its', () => {
    const used = { ...list(computer({ pairedAt: 500 })), code: code({ live: false }) };
    expect(codeNow(shown, used, 1000)).toEqual({ is: 'used', by: 'Server' });
    const before = { ...list(computer({ pairedAt: -1 })), code: code({ live: false }) };
    expect(codeNow(shown, before, 1000)).toEqual({ is: 'over' });
  });

  test('over: ran out, or replaced by a newer one', () => {
    expect(codeNow(shown, undefined, 300_000)).toEqual({ is: 'over' });
    const newer = code({ expiresAt: 400_000 });
    expect(codeNow(shown, { ...list(), code: newer }, 1000)).toEqual({ is: 'over' });
  });
});

describe('its sessions as rows', () => {
  test('a state is what a person here cares for', () => {
    const states = (over: Partial<LinkedSession>) => rowState(session(over));
    expect(states({ status: 'busy' })).toBe('working');
    expect(states({ status: null })).toBe('working');
    expect(states({ status: 'idle' })).toBe('idle');
    expect(states({ status: 'waiting' })).toBe('needs');
    expect(states({ status: 'idle', needsYou: true })).toBe('needs');
    // Outside Vitrine there, it still runs.
    expect(states({ state: 'elsewhere', status: 'idle' })).toBe('idle');
    expect(states({ state: 'sleeping', status: null, needsYou: true })).toBe('sleeping');
    expect(states({ state: 'exited', status: null })).toBe('sleeping');
    expect(states({ state: 'ended', status: 'ended' })).toBe('ended');
    expect(states({ state: 'a later word' })).toBe('ended');
  });

  test('a row holds its computer, its state in words and where it opens', () => {
    const [row] = computerRows(list(computer()));
    expect(row).toMatchObject({
      id: 'b/h:one',
      computerId: 'b',
      computer: 'Server',
      title: 'Tidy the shop',
      state: 'working',
      stateWord: 'Working',
      dot: 'busy',
      needsYou: false,
      href: 'https://server.example/sessions/one',
      lastSeenAt: null,
      updatedAt: 20,
    });
    const asleep = session({ state: 'sleeping', status: null, needsYou: true });
    expect(computerRows(list(computer({ sessions: [asleep] })))[0]).toMatchObject({
      state: 'sleeping',
      needsYou: true,
    });
  });

  test('away or refused, its rows say when they were right; being asked, they stand', () => {
    const seen = (state: LinkedComputer['state']) =>
      computerRows(list(computer({ state, seenAt: 42 })))[0]?.lastSeenAt;
    expect([seen('away'), seen('refused'), seen('connecting')]).toEqual([42, 42, null]);
  });

  test('two computers with the same session keys have rows apart; none linked, none', () => {
    const rows = computerRows(list(computer(), computer({ id: 'c', name: 'Laptop' })));
    expect(rows.map((r) => r.id)).toEqual(['b/h:one', 'c/h:one']);
    expect(computerRows(list())).toEqual([]);
    expect(computerRows(undefined)).toEqual([]);
  });

  test('a short list keeps what waits, then what runs; six rows need no button', () => {
    const many = (n: number) =>
      computerRows(
        list(
          computer({
            sessions: Array.from({ length: n }, (_, i) =>
              session({ key: `h:${i}`, state: 'sleeping', status: null }),
            ).with(-1, session({ key: 'h:waits', status: 'waiting' })),
          }),
        ),
      );
    expect(firstRows(many(6))).toHaveLength(6);
    expect(firstRows(many(9)).map((r) => r.id)).toEqual([
      'b/h:waits',
      'b/h:0',
      'b/h:1',
      'b/h:2',
      'b/h:3',
    ]);
  });

  test('a link goes to a session’s page on the address that was typed, and nowhere else', () => {
    expect(sessionHref('https://server.example/', '/s/c-one')).toBe(
      'https://server.example/s/c-one',
    );
    expect(sessionHref('http://127.0.0.1:4848', '/sessions/one')).toBe(
      'http://127.0.0.1:4848/sessions/one',
    );
    expect(sessionHref(null, '/sessions/one')).toBeNull();
    expect(sessionHref('javascript:alert(1)', '/sessions/one')).toBeNull();
    expect(sessionHref('https://server.example', '//evil.example/x')).toBeNull();
    expect(sessionHref('https://server.example', '/sessions/../api/x')).toBeNull();
    expect(sessionHref('https://server.example', '@evil.example/s/x')).toBeNull();
  });

  test('two of one name are told apart by their address', () => {
    const twins = list(computer(), computer({ id: 'c', url: 'https://other.example' }));
    expect(twins.computers.map((c) => computerLabel(c, twins))).toEqual([
      'Server (server.example)',
      'Server (other.example)',
    ]);
    const like = list(computer({ name: 'desk' }));
    expect(rowsOf(like.computers[0] as LinkedComputer, like)[0]?.computer).toBe(
      'desk (server.example)',
    );
  });
});

describe('its sessions in the Sessions list', () => {
  const rows = (over: Partial<LinkedComputer>, of: Partial<LinkedSession> = {}) => {
    const answer = list(computer({ sessions: [session(of)], ...over }));
    return listRows(rowsOf(answer.computers[0] as LinkedComputer, answer));
  };

  test('a row keeps its title, its state’s word and its address there', () => {
    const [row] = rows({ url: 'https://server.example' }, { path: '/sessions/one' });
    expect(row).toMatchObject({
      title: 'Tidy the shop',
      href: 'https://server.example/sessions/one',
      lastSeenAt: null,
    });
    expect(rows({ url: null })[0]?.href).toBeNull();
  });

  test('of a computer that is away none asks or works; the heading has when they were right', () => {
    const asks = { state: 'running', status: 'waiting', needsYou: true } as const;
    expect(rows({ state: 'live' }, asks)[0]).toMatchObject({ state: 'needs', needsYou: true });
    const away = rows({ state: 'away', seenAt: 7 }, asks);
    expect(away[0]).toMatchObject({ state: 'sleeping', needsYou: false, lastSeenAt: 7 });
    expect(computerGroups(away)).toMatchObject([{ needs: 0, lastSeenAt: 7 }]);
  });

  test('one that ended there has the dash, and says that it ended', () => {
    expect(rows({}, { state: 'archived' })[0]).toMatchObject({
      state: 'sleeping',
      word: 'Ended',
    });
  });
});

describe('the filter by computer', () => {
  test('none while none is linked; else all, this one and each other', () => {
    expect(computerFilters(undefined)).toEqual([]);
    expect(computerFilters(list())).toEqual([]);
    expect(computerFilters(list(computer()))).toEqual([
      { value: 'all', label: 'All computers' },
      { value: 'here', label: 'Desk' },
      { value: 'b', label: 'Server' },
    ]);
  });

  test('a remembered computer no longer linked shows all', () => {
    expect(filterNow('b', list(computer()))).toBe('b');
    expect(filterNow('b', list())).toBe('all');
    expect(filterNow('here', undefined)).toBe('all');
  });

  test('what passes', () => {
    const passed = (filter: string) => [null, 'b', 'c'].filter((id) => passesComputer(filter, id));
    expect(passed('all')).toEqual([null, 'b', 'c']);
    expect(passed('here')).toEqual([null]);
    expect(passed('b')).toEqual(['b']);
  });
});

describe('found in Settings and the palette', () => {
  test('the words a person would type find the group', () => {
    for (const query of ['link', 'computer', 'server', 'pair', 'link a computer', 'end the link']) {
      expect([query, matchesRow(COMPUTERS_WORDS, query)]).toEqual([query, true]);
    }
  });

  test('a search for Remote access finds that group alone', () => {
    expect(matchesRow(COMPUTERS_WORDS, REMOTE.title)).toBe(false);
  });

  test('each palette entry opens the group', () => {
    expect(Object.values(COMPUTERS_PALETTE).map((e) => e.search.group)).toEqual([
      'computers',
      'computers',
      'computers',
    ]);
  });
});
