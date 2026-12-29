import { describe, expect, test } from 'bun:test';
import type { HostedSession, ProjectRef, SessionGroup } from '@shared/types';
import { switcherShown } from './header';
import {
  LIST_VIEW_KEY,
  listShown,
  sessionOfPath,
  switcherIds,
  switcherSections,
  switcherView,
} from './session-switcher';
import { DEFAULT_VIEW, type StateKey, type TerminalView, visibleIds } from './terminal-list';

const LABEL: Record<StateKey, string> = {
  needs: 'Needs you',
  working: 'Working',
  idle: 'Idle',
  elsewhere: 'Elsewhere',
  sleeping: 'Sleeping',
};

const project = (id: string, name: string): ProjectRef => ({
  id,
  name,
  forge: null,
  forgeHost: null,
  repoPath: null,
});
const SHOP = project('p-shop', 'shop');
const CATALOG = project('p-catalog', 'catalog');

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: id,
  cwd: `/Users/me/Work/${id}`,
  claudeSessionId: null,
  backing: 'terminal',
  state: 'sleeping',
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
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  dialog: null,
  project: null,
  claudeTitle: null,
  tickets: [],
  pullRequest: null,
  activeAt: 1,
  statusAt: null,
  ...over,
});

const SESSIONS = [
  hosted('coupon', { project: SHOP, state: 'running', status: 'busy', activeAt: 30 }),
  hosted('rounding', { project: SHOP, activeAt: 50, groupId: 'g1' }),
  hosted('images', { project: CATALOG, state: 'running', status: 'idle', activeAt: 40 }),
  hosted('search', { project: CATALOG, activeAt: 10 }),
];
const GROUPS: SessionGroup[] = [
  { id: 'g1', projectKey: 'p:p-shop', parentId: null, name: 'Checkout', position: 0, createdAt: 1 },
];
const view = (over: Partial<TerminalView> = {}): TerminalView => ({ ...DEFAULT_VIEW, ...over });
const src = (v: TerminalView) => ({
  sessions: SESSIONS,
  view: v,
  sessionGroups: GROUPS,
  stateLabel: LABEL,
  now: 100,
});

describe('one list for the column and the switcher', () => {
  test('the switcher keeps the column’s groups and order, the owner’s groups after a project’s loose rows', () => {
    const column = listShown(src(view())).groups;
    const sections = switcherSections(listShown(src(switcherView(view(), ''))).groups);
    expect(sections.map((s) => s.label)).toEqual(
      column.flatMap((g) =>
        g.folders ? [g.label, ...g.folders.map((f) => `${g.label} · ${f.name}`)] : [g.label],
      ),
    );
    expect(switcherIds(sections)).toEqual(visibleIds(column));
  });

  test('a fold is the column’s: the switcher lists the folded group’s rows too', () => {
    const folded = view({ collapsed: ['p:p-catalog'] });
    expect(visibleIds(listShown(src(folded)).groups)).not.toContain('images');
    const sections = switcherSections(listShown(src(switcherView(folded, ''))).groups);
    expect(switcherIds(sections)).toContain('images');
  });

  test('typing filters by the column’s words, on top of the list’s own filter', () => {
    const typed = switcherSections(listShown(src(switcherView(view(), 'round'))).groups);
    expect(switcherIds(typed)).toEqual(['rounding']);
    // The list's own words still hold: both must be found.
    const both = view({ filters: { ...DEFAULT_VIEW.filters, query: 'catalog' } });
    expect(switcherIds(switcherSections(listShown(src(switcherView(both, 'ima'))).groups))).toEqual(
      ['images'],
    );
    expect(
      switcherIds(switcherSections(listShown(src(switcherView(both, 'round'))).groups)),
    ).toEqual([]);
  });

  test('it lists this computer’s sessions whichever computer the column is set to', () => {
    const one = view();
    const other = { ...one, filters: { ...one.filters, computer: 'b' } };
    expect(switcherView(other, '').filters.computer).toBeUndefined();
    expect(switcherView(other, '')).toEqual(switcherView(one, ''));
  });

  test('ungrouped, one section without a heading; an empty section is left out', () => {
    const flat = switcherSections(listShown(src(switcherView(view({ group: 'none' }), ''))).groups);
    expect(flat).toHaveLength(1);
    expect(flat[0]?.label).toBe('');
    const onlyGrouped = switcherSections(listShown(src(switcherView(view(), 'rounding'))).groups);
    expect(onlyGrouped.map((s) => s.label)).toEqual(['shop · Checkout']);
  });

  test('the column’s query stands in for the view’s while it is deferred', () => {
    const v = view({ filters: { ...DEFAULT_VIEW.filters, query: 'coupon' } });
    expect(listShown(src(v), '').sorted).toHaveLength(SESSIONS.length);
    expect(listShown(src(v)).sorted.map((s) => s.id)).toEqual(['coupon']);
  });

  test('the view is the one the column stores', () => {
    expect(LIST_VIEW_KEY).toBe('vitrine.terminals.view');
  });
});

describe('when the header shows the switcher', () => {
  test('the column folded, or a narrow screen’s drawer; not beside the open column', () => {
    expect(switcherShown({ mobile: false, open: false })).toBe(true);
    expect(switcherShown({ mobile: true, open: false })).toBe(true);
    expect(switcherShown({ mobile: true, open: true })).toBe(true);
    expect(switcherShown({ mobile: false, open: true })).toBe(false);
  });

  test('the session a page shows, from its address', () => {
    expect(sessionOfPath('/sessions/h-1')).toEqual({ kind: 'hosted', id: 'h-1' });
    expect(sessionOfPath('/terminals/h-2')).toEqual({ kind: 'hosted', id: 'h-2' });
    expect(sessionOfPath('/s/abc-123')).toEqual({ kind: 'claude', id: 'abc-123' });
    expect(sessionOfPath('/sessions')).toBeNull();
    expect(sessionOfPath('/todo')).toBeNull();
  });
});
