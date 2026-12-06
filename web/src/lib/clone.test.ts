import { describe, expect, test } from 'bun:test';
import type { HostedForgeAccount, HostedGitHubResponse, HostedRepository } from '@shared/types';
import {
  type CloneState,
  cloneStep,
  githubState,
  matchRepositories,
  progressText,
  repositoryName,
  trustAfterClone,
  typedRepository,
} from './clone';

const account = (over: Partial<HostedForgeAccount> = {}): HostedForgeAccount => ({
  forge: 'github',
  host: 'github.com',
  login: 'mira-okafor',
  organizations: ['harbour-labs'],
  scopes: ['repo', 'read:org'],
  privateRepositories: true,
  protocol: 'https',
  problem: null,
  fix: null,
  ...over,
});

const status = (over: Partial<HostedGitHubResponse> = {}): HostedGitHubResponse => ({
  cli: true,
  accounts: [account()],
  problem: null,
  fix: null,
  parent: '/Users/me/Work',
  ...over,
});

const repo = (
  owner: string,
  name: string,
  description: string | null = null,
): HostedRepository => ({
  forge: 'github',
  host: 'github.com',
  owner,
  name,
  private: false,
  pushedAt: 1,
  description,
  fork: false,
  archived: false,
});

describe('whether the GitHub part can clone', () => {
  test('connected: the account it lists for, the first whose login works', () => {
    expect(githubState(status())).toEqual({ kind: 'ready', account: account() });
    const broken = account({ host: 'github.com', problem: 'gh’s login no longer works.' });
    const ghe = account({ host: 'ghe.example.com', login: 'mo' });
    expect(githubState(status({ accounts: [broken, ghe] }))).toEqual({
      kind: 'ready',
      account: ghe,
    });
  });

  test('not connected: what is missing and the command that fixes it', () => {
    expect(githubState(undefined)).toEqual({ kind: 'checking' });
    expect(
      githubState(
        status({ accounts: [], problem: 'gh is not logged in to GitHub.', fix: 'gh auth login' }),
      ),
    ).toEqual({
      kind: 'logged-out',
      problem: 'gh is not logged in to GitHub.',
      fix: 'gh auth login',
    });
    const broken = account({
      problem: 'gh’s login to github.com no longer works.',
      fix: 'gh auth login',
    });
    expect(
      githubState(status({ accounts: [broken], problem: broken.problem, fix: broken.fix })),
    ).toEqual({
      kind: 'logged-out',
      problem: 'gh’s login to github.com no longer works.',
      fix: 'gh auth login',
    });
    expect(
      githubState(
        status({
          cli: false,
          accounts: [],
          problem: 'The GitHub CLI (gh) is not installed where Vitrine runs.',
          fix: 'brew install gh',
        }),
      ),
    ).toEqual({
      kind: 'missing',
      problem: 'The GitHub CLI (gh) is not installed where Vitrine runs.',
      fix: 'brew install gh',
    });
  });
});

describe('choosing a repository', () => {
  const list = [
    repo('mira-okafor', 'pantry', 'Recipes and a shopping list'),
    repo('harbour-labs', 'tide-tables'),
    repo('harbour-labs', 'buoy-firmware', 'Firmware for the tide buoys'),
  ];

  test('a search finds by name, owner or description, every word, in the order given', () => {
    expect(matchRepositories(list, '').map((r) => r.name)).toEqual([
      'pantry',
      'tide-tables',
      'buoy-firmware',
    ]);
    expect(matchRepositories(list, 'harbour').map((r) => r.name)).toEqual([
      'tide-tables',
      'buoy-firmware',
    ]);
    expect(matchRepositories(list, 'TIDE').map((r) => r.name)).toEqual([
      'tide-tables',
      'buoy-firmware',
    ]);
    expect(matchRepositories(list, 'harbour/tide').map((r) => r.name)).toEqual(['tide-tables']);
    expect(matchRepositories(list, 'shopping list').map((r) => r.name)).toEqual(['pantry']);
    expect(matchRepositories(list, 'nothing')).toEqual([]);
  });

  test('owner/name or a URL pasted reads as a repository; other text does not', () => {
    const cases: [string, string][] = [
      ['octo-garden/greenhouse', 'octo-garden/greenhouse'],
      ['https://github.com/octo-garden/greenhouse', 'octo-garden/greenhouse'],
      ['https://github.com/octo-garden/greenhouse.git', 'octo-garden/greenhouse'],
      ['https://github.com/octo-garden/greenhouse/tree/main/src', 'octo-garden/greenhouse'],
      ['git@github.com:octo-garden/greenhouse.git', 'octo-garden/greenhouse'],
      ['ssh://git@github.com/octo-garden/greenhouse', 'octo-garden/greenhouse'],
      ['github.com/octo-garden/.github', 'octo-garden/.github'],
    ];
    for (const [typed, full] of cases) {
      expect(typedRepository(` ${typed} `)).toEqual({ input: typed, full });
    }
    for (const typed of ['greenhouse', 'octo garden/x', 'a/b..c', '', '/x']) {
      expect(typedRepository(typed)).toBeNull();
    }
    expect(repositoryName({ host: 'github.com', owner: 'a', name: 'b' })).toBe('a/b');
    expect(repositoryName({ host: 'ghe.example.com', owner: 'a', name: 'b' })).toBe(
      'ghe.example.com/a/b',
    );
  });
});

describe('once cloned', () => {
  test('the folder is trusted only for the account’s own repository or its organisation’s', () => {
    expect(trustAfterClone(true)).toBe(true);
    expect(trustAfterClone(false)).toBe(false);
    expect(trustAfterClone(null)).toBe(false);
    expect(trustAfterClone(undefined)).toBe(false);
  });
});

describe('a clone as it goes', () => {
  test('started, git’s phases and percents, then done, failed or cancelled', () => {
    let state: CloneState = { kind: 'idle' };
    state = cloneStep(state, { t: 'started', id: 'abc', path: '/w/pantry', makes: null });
    expect(state).toMatchObject({ kind: 'cloning', id: 'abc', path: '/w/pantry', phase: null });
    state = cloneStep(state, { t: 'progress', phase: 'Receiving objects', percent: 45 });
    expect(state).toMatchObject({
      kind: 'cloning',
      id: 'abc',
      phase: 'Receiving objects',
      percent: 45,
    });
    expect(cloneStep(state, { t: 'done', path: '/w/pantry' })).toEqual({
      kind: 'done',
      path: '/w/pantry',
    });
    expect(cloneStep(state, { t: 'failed', error: 'Early EOF' })).toEqual({
      kind: 'failed',
      error: 'Early EOF',
      path: '/w/pantry',
    });
    expect(cloneStep(state, { t: 'cancelled' })).toEqual({ kind: 'cancelled' });
    expect(progressText('Receiving objects', 45)).toBe('Receiving objects, 45%');
    expect(progressText('Enumerating objects', null)).toBe('Enumerating objects');
    expect(progressText('Cloning', null)).toBe('Starting the clone');
    expect(progressText(null, null)).toBe('Starting the clone');
  });
});
