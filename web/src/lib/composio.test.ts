import { describe, expect, test } from 'bun:test';
import { SETTING_GROUPS } from '@shared/settings-registry';
import type { Connection } from '@shared/types';
import {
  composioKeyProblem,
  composioOf,
  composioReady,
  composioRequest,
  composioView,
  composioWho,
  keptLine,
} from './composio';
import { COMPOSIO } from './glossary-composio';

const login = (over: Partial<Connection> = {}): Connection => ({
  provider: 'composio',
  host: 'backend.composio.dev',
  url: 'https://backend.composio.dev',
  source: 'settings',
  variables: [],
  email: null,
  account: 'project Agents in Example Org',
  problem: null,
  testedAt: 1765000000000,
  connectedAt: 1765000000000,
  removable: true,
  movable: false,
  copied: false,
  projects: [],
  region: 'us',
  userId: 'vitrine_0a1b2c3d4e5f',
  keyHint: 'ak…9z',
  ...over,
});

const jira = (): Connection => ({
  ...login(),
  provider: 'jira',
  host: 'example.atlassian.net',
  url: 'https://example.atlassian.net',
  region: null,
  userId: null,
  keyHint: null,
});

describe('Composio in Settings', () => {
  test('the entry and its group share one name, and the group says what leaves this Mac', () => {
    const group = SETTING_GROUPS.find((g) => g.id === 'composio');
    expect(group?.label).toBe(COMPOSIO.title);
    expect(group?.description).toContain('passes through Composio’s servers');
    expect(group?.description).toContain('Composio keeps the connected apps’ logins');
  });

  test('the login is found among the connections', () => {
    expect(composioOf([jira()])).toBeNull();
    expect(composioOf([jira(), login()])?.host).toBe('backend.composio.dev');
  });

  test('off shows how to turn it on, and a kept key stays removable', () => {
    expect(composioView(false, null)).toEqual({ kind: 'off', kept: null });
    expect(composioView(false, login()).kind).toBe('off');
    expect(composioView(true, null)).toEqual({ kind: 'none' });
    expect(composioView(true, login()).kind).toBe('kept');
  });

  test('the kept key shows its region, user and ends, never more', () => {
    expect(keptLine(login())).toBe('US region · acts as user vitrine_0a1b2c3d4e5f · key ak…9z');
    expect(keptLine(login({ region: 'eu' }))).toContain('EU (Frankfurt) region');
    expect(keptLine(login({ keyHint: null }))).toContain('key …');
  });

  test('who the key is: the failure first, then the answer, else not tested', () => {
    expect(composioWho(login())).toEqual({
      text: 'Answered as project Agents in Example Org',
      failed: false,
    });
    expect(composioWho(login({ problem: 'Composio did not accept this key.' }))).toEqual({
      text: 'Last test failed: Composio did not accept this key.',
      failed: true,
    });
    expect(composioWho(login({ account: null })).text).toBe(COMPOSIO.notTested);
  });

  test('the request carries the key without spaces and the region', () => {
    expect(composioRequest(' ak_abc\n def ', 'eu')).toEqual({
      site: 'eu',
      region: 'eu',
      token: 'ak_abcdef',
    });
  });

  test('a user key is refused before it is sent', () => {
    expect(composioKeyProblem('uak_0123456789')).toBe(COMPOSIO.userKey);
    expect(composioKeyProblem('ak_0123456789')).toBeNull();
    expect(composioReady('uak_0123456789', 'us', null)).toBe(false);
  });

  test('Test and Save need a key typed, or the kept one in its own region', () => {
    expect(composioReady('', 'us', null)).toBe(false);
    expect(composioReady('ak_0123456789', 'us', null)).toBe(true);
    expect(composioReady('', 'us', login())).toBe(true);
    expect(composioReady('', 'eu', login())).toBe(false);
  });
});
