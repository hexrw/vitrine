import { describe, expect, test } from 'bun:test';
import type { HostedSession, SearchHit, SessionCard } from '@shared/types';
import { toEntries } from './board';
import { type ModeContext, paletteShows } from './modes';
import {
  FIRST_ACTIONS,
  FOUND,
  firstActions,
  foundLines,
  PALETTE,
  PHONE_TOP,
  paletteLine,
  phoneResults,
  sessionLines,
  sessionsOf,
} from './palette';

const card = (id: string, over: Partial<SessionCard> = {}): SessionCard => ({
  id,
  name: null,
  cwd: null,
  project: null,
  ticket: null,
  status: 'idle',
  waitingFor: null,
  host: null,
  branch: null,
  prUrl: null,
  summary: null,
  startedAt: null,
  updatedAt: null,
  endedAt: null,
  archived: false,
  counts: {},
  lastItemAt: 0,
  covers: [],
  ...over,
});

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: null,
  cwd: '/Users/me/Work/shop',
  claudeSessionId: null,
  backing: 'terminal',
  state: 'running',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: null,
  exitedAt: null,
  lastAttachedAt: null,
  status: 'idle',
  waitingFor: null,
  viewers: 0,
  activeAt: 1,
  ...over,
});

const hit = (over: Partial<SearchHit>): SearchHit => ({
  kind: 'session',
  sessionId: 's1',
  itemId: null,
  recordId: null,
  workItemId: null,
  title: 'Fix the cart total',
  snippet: '',
  highlights: [],
  inTitle: false,
  score: 1,
  at: null,
  ...over,
});

describe('what Enter does on a line of the palette', () => {
  test('sessions, tickets and things found open; they have an address for a new tab', () => {
    for (const value of ['s:1f2e', 't:PRJ-1', 'hosted:h1', 'hit:0:session:s1:null:null']) {
      expect(paletteLine(value)).toBe('opens');
    }
  });

  test('pages and actions are done, a key leads to the list of keys, the last line searches', () => {
    expect(paletteLine('action:todo')).toBe('runs');
    expect(paletteLine('action:project:p1')).toBe('runs');
    expect(paletteLine('page:rename')).toBe('runs');
    expect(paletteLine('keys:board:board.hide')).toBe('key');
    expect(paletteLine('search:all')).toBe('search');
    expect(PALETTE.enter[paletteLine('search:all')]).toBe('opens the search');
  });
});

describe('the first actions, with nothing typed', () => {
  test('are chosen by what they are, wherever they stand in the list', () => {
    const all = ['board', 'board-layout', 'terminals', 'new-session', 'inbox', 'usage', 'todo'];
    expect(firstActions(all.map((id) => ({ id }))).map((a) => a.id)).toEqual([
      'new-session',
      'todo',
      'inbox',
      'terminals',
    ]);
    // One the mode leaves out is simply not there.
    expect(firstActions([{ id: 'usage' }, { id: 'inbox' }]).map((a) => a.id)).toEqual(['inbox']);
  });

  test('show in the simple mode, a phone’s too, and in Advanced mode', () => {
    const modes: ModeContext[] = [
      { mode: 'simple', vault: false },
      { mode: 'simple', vault: false, device: true },
      { mode: 'advanced', vault: false },
    ];
    for (const ctx of modes) {
      for (const id of FIRST_ACTIONS) expect([id, paletteShows(id, ctx)]).toEqual([id, true]);
    }
  });
});

describe('the sessions a query finds', () => {
  const keys = (cards: SessionCard[], list: HostedSession[], query = 'cart') =>
    sessionLines(toEntries(cards, 'sessions'), list, query).map((l) => l.key);

  test('one that Vitrine runs is one line, its card in the Sessions list', () => {
    const cards = [card('c1', { name: 'Cart total', updatedAt: 5 }), card('c2', { name: 'Cart' })];
    const list = [hosted('h1', { claudeSessionId: 'c1', claudeTitle: 'Cart total', activeAt: 5 })];
    expect(keys(cards, list)).toEqual(['hosted:h1', 's:c2']);
  });

  test('so it is when only one of its two titles has the words', () => {
    // Named on the board alone.
    const other = hosted('h1', { claudeSessionId: 'c1', title: 'Rounding', claudeTitle: null });
    expect(keys([card('c1', { name: 'Cart total' })], [other])).toEqual(['hosted:h1']);
    // Named in the list alone, as one that has no Claude session yet.
    expect(keys([], [hosted('h2', { claudeTitle: 'Cart, again' })])).toEqual(['hosted:h2']);
    expect(keys([], [other])).toEqual([]);
  });

  test('archived, or running in another terminal, its page on the board tells more', () => {
    const cards = [card('c1', { name: 'Cart total' }), card('c2', { name: 'Cart two' })];
    const list = [
      hosted('h1', { claudeSessionId: 'c1', claudeTitle: 'Cart total', archivedAt: 9 }),
      hosted('h2', {
        claudeSessionId: 'c2',
        claudeTitle: 'Cart two',
        state: 'sleeping',
        liveElsewhere: true,
      }),
    ];
    expect(keys(cards, list).sort()).toEqual(['s:c1', 's:c2']);
  });

  test('two records of one Claude session are one line: the one that runs', () => {
    const list = [
      hosted('old', { claudeSessionId: 'c1', claudeTitle: 'Cart', state: 'sleeping', activeAt: 9 }),
      hosted('new', { claudeSessionId: 'c1', claudeTitle: 'Cart', activeAt: 3 }),
    ];
    expect(keys([card('c1', { name: 'Cart' })], list)).toEqual(['hosted:new']);
    expect(keys([], list)).toEqual(['hosted:new']);
  });

  test('what needs the owner stands first, then the one used last', () => {
    const cards = [
      card('c1', { name: 'Cart one', updatedAt: 90 }),
      card('c2', { name: 'Cart two', updatedAt: 10, status: 'waiting' }),
    ];
    const list = [
      hosted('h3', { claudeTitle: 'Cart three', status: 'waiting', activeAt: 20 }),
      hosted('h4', { claudeTitle: 'Cart four', activeAt: 50 }),
    ];
    const lines = sessionLines(toEntries(cards, 'sessions'), list, 'cart');
    expect(lines.map((l) => [l.key, l.needs])).toEqual([
      ['hosted:h3', true],
      ['s:c2', true],
      ['s:c1', false],
      ['hosted:h4', false],
    ]);
  });

  test('with nothing typed only the board’s, and a ticket is a line beside its sessions', () => {
    const cards = [
      card('c1', { name: 'One', ticket: 'PRJ-1', updatedAt: 2 }),
      card('c2', { name: 'Two', ticket: 'PRJ-1', updatedAt: 1 }),
    ];
    const entries = [...toEntries(cards, 'tickets'), ...toEntries(cards, 'sessions')];
    const lines = sessionLines(entries, [hosted('h9')], '');
    expect(lines.map((l) => l.key)).toEqual(['t:PRJ-1', 's:c1', 's:c2']);
    expect([...sessionsOf(lines)]).toEqual(['c1', 'c2']);
  });
});

describe('what is found in everything', () => {
  test('a session listed above is not found again by its title, its prompt or its report', () => {
    const lines = sessionLines(
      toEntries([card('s1', { name: 'Fix the cart total' })], 'sessions'),
      [hosted('h2', { claudeSessionId: 's2', claudeTitle: 'Cart, in the list' })],
      'cart',
    );
    const note = hit({ kind: 'note', itemId: 7, title: 'What to look at' });
    const hits = [
      hit({ kind: 'report' }),
      hit({ kind: 'session' }),
      note,
      hit({ kind: 'prompt', sessionId: 's2' }),
    ];
    // What it holds has a title of its own.
    expect(foundLines(hits, sessionsOf(lines))).toEqual([note]);
  });

  test('a session not listed is one line, its best hit; a ticket and the rest stay', () => {
    const hits = [
      hit({ kind: 'report', score: 9 }),
      hit({ kind: 'workItem', sessionId: null, workItemId: 'w1', title: 'PRJ-12 Cart' }),
      hit({ kind: 'prompt', score: 3 }),
      hit({ kind: 'record', recordId: 'r1', recordKind: 'decision' }),
      hit({ kind: 'record', recordId: 'r2', recordKind: 'verification' }),
    ];
    expect(foundLines(hits, new Set()).map((h) => h.kind)).toEqual([
      'report',
      'workItem',
      'record',
      'record',
    ]);
  });

  test('a few are listed, however many were asked for', () => {
    const many = Array.from({ length: 20 }, (_, i) => hit({ kind: 'note', itemId: i }));
    expect(foundLines(many, new Set())).toHaveLength(FOUND);
  });
});

describe('the results’ height on a phone', () => {
  test('ends above the keyboard, or clear of the home indicator while none is up', () => {
    expect(phoneResults(516, true)).toBe(`calc(516px - ${PHONE_TOP} - 3rem - 2px - 0.5rem)`);
    expect(phoneResults(852, false)).toContain('852px');
    expect(phoneResults(852, false)).toContain('env(safe-area-inset-bottom)');
  });
});
