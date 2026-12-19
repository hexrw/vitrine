import { describe, expect, test } from 'bun:test';
import type { ComposioApp } from '@shared/types';
import {
  appRow,
  appsShown,
  connectRequest,
  LINK_WAIT_MS,
  pollStep,
  providerPage,
  scopeRequest,
  scopeText,
} from './composio-apps';

const app = (over: Partial<ComposioApp> = {}): ComposioApp => ({
  id: 'a1',
  toolkit: 'gmail',
  name: 'Gmail',
  accountId: 'ca_1',
  label: 'agents@example.com',
  alias: null,
  state: 'active',
  problem: null,
  scope: 'all',
  projectIds: [],
  projectNames: [],
  mode: 'read',
  own: true,
  linkExpiresAt: null,
  connectedAt: 1,
  createdAt: 1,
  ...over,
});

describe('whether the apps show', () => {
  test('only with Composio on, a key kept and its last test not failed', () => {
    expect(appsShown('kept', { problem: null })).toBe(true);
    expect(appsShown('kept', { problem: 'Composio did not accept this key' })).toBe(false);
    expect(appsShown('off', { problem: null })).toBe(false);
    expect(appsShown('none', null)).toBe(false);
  });
});

describe('a row', () => {
  test('names the app, its alias, the account, state, scope and mode', () => {
    expect(appRow(app({ alias: 'work' }))).toEqual({
      title: 'Gmail · work',
      label: 'agents@example.com',
      state: 'Connected',
      tone: 'ok',
      about: 'Ready.',
      scope: 'All projects',
      mode: 'Read only',
    });
  });

  test('a problem the server said comes first; an expired one is bad', () => {
    const row = appRow(app({ state: 'expired', problem: 'Composio says the sign-in expired' }));
    expect(row.about).toBe('Composio says the sign-in expired');
    expect(row.tone).toBe('bad');
    expect(appRow(app({ state: 'pending' })).tone).toBe('wait');
  });

  test('an account with no row says why it is only shown, and is offered to no project', () => {
    expect(appRow(app({ id: null, own: true })).about).toContain('outside Vitrine');
    expect(appRow(app({ id: null, own: false })).about).toContain('Another Composio user');
    expect(scopeText(app({ id: null }))).toBe('No project');
  });

  test('a projects scope lists the projects by name', () => {
    expect(scopeText(app({ scope: 'projects', projectNames: ['shop', 'notes'] }))).toBe(
      'shop, notes',
    );
    expect(scopeText(app({ scope: 'projects', projectNames: [] }))).toBe('No project');
  });
});

describe('the poll', () => {
  const started = 1_000_000;

  test('waits while pending, says connected once active, stops on anything else', () => {
    const until = started + LINK_WAIT_MS;
    expect(
      pollStep(app({ state: 'pending', linkExpiresAt: until }), started + 5_000, started),
    ).toBe('wait');
    expect(pollStep(app({ state: 'active' }), started + 5_000, started)).toBe('connected');
    expect(pollStep(app({ state: 'expired' }), started + 5_000, started)).toBe('stopped');
    expect(pollStep(app({ state: 'failed' }), started + 5_000, started)).toBe('stopped');
  });

  test('a pending one the server has not ruled on well past its end stops', () => {
    const until = started + LINK_WAIT_MS;
    expect(pollStep(app({ state: 'pending', linkExpiresAt: until }), until + 10_000, started)).toBe(
      'wait',
    );
    expect(pollStep(app({ state: 'pending', linkExpiresAt: until }), until + 60_000, started)).toBe(
      'stopped',
    );
  });

  test('with no answer yet it waits as long as the server would, then stops', () => {
    expect(pollStep(undefined, started + 1_000, started)).toBe('wait');
    expect(pollStep(undefined, started + LINK_WAIT_MS + 60_000, started)).toBe('stopped');
  });
});

describe('requests', () => {
  test('scope: all, or the projects ticked once each; none ticked sends nothing', () => {
    expect(scopeRequest(true, ['p1'])).toEqual({ scope: 'all' });
    expect(scopeRequest(false, ['p1', 'p2', 'p1'])).toEqual({
      scope: 'projects',
      projectIds: ['p1', 'p2'],
    });
    expect(scopeRequest(false, [])).toBeNull();
  });

  test('connect: the slug, its name and a trimmed alias; a refused toolkit sends nothing', () => {
    expect(connectRequest({ slug: 'gmail', name: 'Gmail', refused: null }, '  work ')).toEqual({
      toolkit: 'gmail',
      name: 'Gmail',
      alias: 'work',
    });
    expect(connectRequest({ slug: 'gmail', name: 'Gmail', refused: null }, '')).toMatchObject({
      alias: null,
    });
    expect(
      connectRequest({ slug: 'github', name: 'GitHub', refused: 'GitHub stays…' }, ''),
    ).toBeNull();
  });
});

describe("the provider's own page", () => {
  test('Google for Gmail and Google apps, Microsoft for Outlook, none for others', () => {
    expect(providerPage('gmail')?.provider).toBe('Google');
    expect(providerPage('googlecalendar')?.provider).toBe('Google');
    expect(providerPage('outlook')?.provider).toBe('Microsoft');
    expect(providerPage('slack')).toBeNull();
  });
});
