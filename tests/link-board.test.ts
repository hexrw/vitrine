// The rows a linked computer is sent (src/server/link/board.ts): which sessions, under which name,
// what counts as needing the person; and the hub's count of pages without the linked computers.
import { describe, expect, test } from 'bun:test';
import { ChangeHub } from '../src/server/app.ts';
import { linkedSessions, RECENT_DAYS, ROWS_MAX } from '../src/server/link/board.ts';
import type { HostedSession, ProjectRef, SessionCard } from '../src/shared/types.ts';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const SHOP: ProjectRef = {
  id: 'p1',
  name: 'shop',
  forge: 'github',
  forgeHost: 'github.com',
  repoPath: 'acme/shop',
};

const hosted = (id: string, more: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: null,
  cwd: '/Users/me/shop',
  claudeSessionId: null,
  backing: 'terminal',
  state: 'running',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: null,
  rows: null,
  createdAt: NOW - DAY,
  updatedAt: NOW - DAY,
  startedAt: null,
  exitedAt: null,
  lastAttachedAt: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  ...more,
});

const card = (id: string, more: Partial<SessionCard> = {}): SessionCard => ({
  id,
  name: null,
  cwd: '/Users/me/shop',
  project: null,
  ticket: null,
  status: 'ended',
  waitingFor: null,
  host: null,
  branch: null,
  prUrl: null,
  summary: null,
  startedAt: NOW - DAY,
  updatedAt: NOW - DAY,
  endedAt: null,
  archived: false,
  counts: {},
  lastItemAt: 0,
  covers: [],
  ...more,
});

const rows = (h: HostedSession[], c: SessionCard[]) => linkedSessions(h, c, [SHOP], NOW);

describe('the rows', () => {
  test('a session Vitrine runs, with what its board row knows; no folder, no conversation', () => {
    const [row, ...rest] = rows(
      [
        hosted('h1', {
          title: 'Fix the cart',
          claudeSessionId: 'c1',
          status: 'busy',
          project: SHOP,
          tickets: ['PRJ-7'],
          statusAt: NOW - 5,
          activeAt: NOW - 3,
          cache: {
            refreshedAt: NOW,
            expiresAt: NOW + 9,
            lifetimeMs: 9,
            lifetimeFrom: 'written',
            tokens: 1,
          },
        }),
      ],
      [card('c1', { status: 'busy', branch: 'cart', summary: 'words of the session' })],
    );
    expect(rest).toEqual([]);
    expect(row).toEqual({
      key: 'h:h1',
      hostedId: 'h1',
      sessionId: 'c1',
      title: 'Fix the cart',
      project: 'shop',
      remote: 'github.com/acme/shop',
      branch: 'cart',
      ticket: 'PRJ-7',
      state: 'running',
      status: 'busy',
      waitingFor: null,
      needsYou: false,
      statusAt: NOW - 5,
      updatedAt: NOW - 3,
      cacheUntil: NOW + 9,
      path: '/sessions/h1',
    });
    expect(JSON.stringify(row)).not.toContain('/Users/me');
  });

  test('its name: given, else Claude’s, else its first prompt, else its folder', () => {
    const named = (more: Partial<HostedSession>) => rows([hosted('h1', more)], [])[0]?.title;
    expect(named({ claudeTitle: 'Cart', firstPrompt: 'fix it', boardTitle: 'Mine' })).toBe('Mine');
    expect(named({ claudeTitle: 'Cart', firstPrompt: 'fix it' })).toBe('Cart');
    expect(named({ firstPrompt: 'fix it' })).toBe('fix it');
    expect(named({})).toBe('shop');
    expect(named({ title: 'x'.repeat(900) })).toHaveLength(200);
  });

  test('what needs the person: a dialog, a question, an action item, a check', () => {
    const needs = (h: Partial<HostedSession>, c: Partial<SessionCard> = {}) =>
      rows([hosted('h1', { claudeSessionId: 'c1', ...h })], [card('c1', c)])[0]?.needsYou;
    expect(needs({ status: 'waiting' })).toBe(true);
    expect(needs({ dialog: 'trust' })).toBe(true);
    expect(needs({ dialog: 'shell' })).toBe(true);
    expect(needs({ status: 'busy' }, { openQuestions: 1 })).toBe(true);
    expect(needs({ state: 'sleeping' }, { openActions: 2 })).toBe(true);
    expect(needs({ status: 'busy' })).toBe(false);
  });

  test('of the others: those that run, need the person, or did something lately', () => {
    const old = NOW - (RECENT_DAYS + 1) * DAY;
    const shown = rows(
      [
        hosted('h1', { claudeSessionId: 'c1' }),
        hosted('h2', { claudeSessionId: 'c2', archivedAt: NOW }),
      ],
      [
        card('c1'),
        card('c2', { status: 'busy' }),
        card('live', { status: 'idle', updatedAt: old }),
        card('asks', { openQuestions: 1, updatedAt: old - 1 }),
        card('lately', { name: 'Docs', projectId: 'p1' }),
        card('old', { updatedAt: old }),
        card('archived', { archived: true, status: 'waiting' }),
      ],
    );
    expect(shown.map((r) => `${r.key} ${r.state} ${r.path}`)).toEqual([
      'h:h1 running /sessions/h1',
      's:lately ended /s/lately',
      's:live elsewhere /s/live',
      's:asks ended /s/asks',
    ]);
    expect(shown[1]).toMatchObject({
      title: 'Docs',
      project: 'shop',
      remote: 'github.com/acme/shop',
    });
  });

  test('one that runs outside Vitrine says so, with Claude’s own status', () => {
    const [row] = rows(
      [hosted('h1', { claudeSessionId: 'c1', state: 'sleeping', liveElsewhere: true })],
      [card('c1', { status: 'waiting', waitingFor: 'permission prompt' })],
    );
    expect(row).toMatchObject({
      state: 'elsewhere',
      status: 'waiting',
      waitingFor: 'permission prompt',
      needsYou: true,
    });
  });

  test('at most so many, the latest first, and never without one that needs the person', () => {
    const many = Array.from({ length: ROWS_MAX + 20 }, (_, i) =>
      card(`c${i}`, { updatedAt: NOW - i * 1000 }),
    );
    many.push(card('asks', { openQuestions: 1, updatedAt: NOW - 300 * DAY }));
    const shown = rows([], many);
    expect(shown).toHaveLength(ROWS_MAX);
    expect([shown[0]?.sessionId, shown.at(-1)?.sessionId]).toEqual(['c0', 'asks']);
  });
});

test('the hub counts a linked computer among those that listen, not among the pages', () => {
  const hub = new ChangeHub(1);
  const said: string[] = [];
  hub.onClients((clients, pages) => said.push(`${clients} ${pages}`));
  const leave = hub.subscribe(() => {}, { linked: true });
  const page = hub.subscribe(() => {});
  leave();
  leave();
  page();
  expect(said).toEqual(['1 0', '2 1', '1 1', '0 0']);
  hub.close();
});
