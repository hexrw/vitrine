import { describe, expect, test } from 'bun:test';
import type { TicketSourceSettings, TicketSourceState } from '@shared/types';
import {
  afterConnect,
  projectChoices,
  removeQuestion,
  savedHost,
  sourceLine,
  sourcesThere,
  switchGitHub,
  toDelete,
  tokenPage,
  whereFrom,
  whoItIs,
} from './connections';

const AUTO: TicketSourceSettings = {
  github: null,
  jira: null,
  jiraSite: null,
  jiraProject: null,
  jiraJql: null,
};
const state = (s: Partial<TicketSourceState> & Pick<TicketSourceState, 'source'>) =>
  ({ on: false, set: false, label: null, problem: null, ...s }) as TicketSourceState;

describe('the line under each ticket source', () => {
  test('searching, with the account when it is known', () => {
    const github = state({
      source: 'github',
      on: true,
      label: 'example/shop on GitHub',
      account: 'octo',
    });
    expect(sourceLine(github, AUTO)).toBe('Automatic: searching example/shop on GitHub as octo');
    const jira = state({
      source: 'jira',
      on: true,
      set: true,
      label: 'PRJ on example.atlassian.net',
    });
    expect(sourceLine(jira, { ...AUTO, jira: true })).toBe(
      'On: searching PRJ on example.atlassian.net',
    );
  });

  test('not searching, and why, in plain words', () => {
    const noSite = state({
      source: 'jira',
      reason: 'no Jira site is connected',
      problem: 'No Jira site is connected: connect one in Settings, Connections.',
      connect: 'jira',
    });
    expect(sourceLine(noSite, AUTO)).toBe(
      'Automatic: not searching Jira, because no Jira site is connected',
    );
    const noLogin = state({ source: 'github', reason: 'no GitHub login is set up for github.com' });
    expect(sourceLine(noLogin, { ...AUTO, github: true })).toBe(
      'On: not searching GitHub, because no GitHub login is set up for github.com',
    );
    // An older server sends no reason: the problem stands in.
    const old = state({ source: 'github', problem: 'Its folder has no GitHub remote (origin).' });
    expect(sourceLine(old, AUTO)).toBe(
      'Automatic: not searching GitHub, because Its folder has no GitHub remote (origin)',
    );
  });

  test('off', () => {
    expect(sourceLine(state({ source: 'jira', set: true }), { ...AUTO, jira: false })).toBe(
      'Off: not searching Jira.',
    );
  });

  test('GitLab, by its own setting', () => {
    const gitlab = state({ source: 'gitlab', on: true, label: 'example/shop on GitLab' });
    expect(sourceLine(gitlab, AUTO)).toBe('Automatic: searching example/shop on GitLab');
    expect(sourceLine(gitlab, { ...AUTO, gitlab: false })).toBe('Off: not searching GitLab.');
  });
});

test('where the repository is on GitLab, GitHub is not spoken of', () => {
  const [github, jira, gitlab] = (['github', 'jira', 'gitlab'] as const).map((source) =>
    state({ source }),
  );
  const names = (...sources: (TicketSourceState | undefined)[]) =>
    sourcesThere(sources.flatMap((s) => s ?? [])).map((s) => s.source);
  expect(names(github, jira)).toEqual(['github', 'jira']);
  expect(names(github, jira, gitlab)).toEqual(['jira', 'gitlab']);
});

describe('the GitHub Project of a project', () => {
  const ref = (number: number, title: string) => ({
    owner: 'example',
    number,
    title,
    url: `https://github.com/orgs/example/projects/${number}`,
  });
  test('Automatic, Issues only, those linked to the repository, and another by its address', () => {
    expect(projectChoices(null, [ref(4, 'Delivery'), ref(7, 'Platform')])).toEqual([
      { value: 'auto', label: 'Automatic (none of 2)' },
      { value: 'issues', label: 'Issues only' },
      { value: 'example/4', label: 'Delivery (example/4)' },
      { value: 'example/7', label: 'Platform (example/7)' },
      { value: 'address', label: 'Another, by its address' },
    ]);
  });
  test('Automatic says which one it takes', () => {
    expect(projectChoices(null, [])[0]?.label).toBe('Automatic');
    expect(projectChoices(null, [ref(4, 'Delivery')])[0]?.label).toBe('Automatic (Delivery)');
  });
  test('the one set is a choice though it is not linked, and is listed once', () => {
    expect(projectChoices('example/9', []).map((c) => c.value)).toEqual([
      'auto',
      'issues',
      'example/9',
      'address',
    ]);
    expect(projectChoices('example/4', [ref(4, 'Delivery')]).map((c) => c.label)).toEqual([
      'Automatic (Delivery)',
      'Issues only',
      'Delivery (example/4)',
      'Another, by its address',
    ]);
    // GitHub's names know no capitals: the one set by its address is the one linked.
    expect(projectChoices('Example/4', [ref(4, 'Delivery')])[2]).toEqual({
      value: 'Example/4',
      label: 'Delivery (example/4)',
    });
    expect(projectChoices('issues', [])).toHaveLength(3);
  });
});

describe('GitHub switched while its Project is given by its address', () => {
  const saved = { ...AUTO, githubProject: 'example/4' };
  const typing = { ...saved, githubProject: null };
  test('Off takes the field away: with no address yet, the Project that is set stays', () => {
    expect(switchGitHub(typing, false, saved, true)).toEqual({
      draft: { ...saved, github: false },
      byAddress: false,
    });
  });
  test('an address that was given stays, and so does Automatic where nothing is being typed', () => {
    const given = { ...saved, githubProject: 'example/7' };
    expect(switchGitHub(given, false, saved, true)).toEqual({
      draft: { ...given, github: false },
      byAddress: true,
    });
    expect(switchGitHub(typing, false, saved, false)).toEqual({
      draft: { ...typing, github: false },
      byAddress: false,
    });
    expect(switchGitHub(typing, true, saved, true)).toEqual({
      draft: { ...typing, github: true },
      byAddress: true,
    });
  });
});

describe('connecting a Jira site from the project page', () => {
  test('sets the site and the suggested key, keeps a key already set, turns Jira on when off', () => {
    expect(afterConnect(AUTO, 'example.atlassian.net', 'PRJ')).toEqual({
      ...AUTO,
      jiraSite: 'example.atlassian.net',
      jiraProject: 'PRJ',
    });
    expect(
      afterConnect({ ...AUTO, jira: false, jiraProject: 'OPS' }, 'example.atlassian.net', 'PRJ'),
    ).toMatchObject({ jira: true, jiraProject: 'OPS', jiraSite: 'example.atlassian.net' });
    expect(savedHost({ site: { host: 'example.atlassian.net' } })).toBe('example.atlassian.net');
    expect(savedHost({ connection: { host: 'github.com' } })).toBe('github.com');
  });
});

describe('a connection in Settings', () => {
  test('where it comes from names the variables; who it is; what Remove stops', () => {
    const env = [
      { name: 'VITRINE_JIRA_URL', where: 'env' as const },
      { name: 'VITRINE_JIRA_EMAIL', where: 'env' as const },
      { name: 'VITRINE_JIRA_TOKEN', where: 'file' as const },
    ];
    expect(whereFrom({ source: 'env', variables: env })).toBe(
      'The environment: VITRINE_JIRA_URL, VITRINE_JIRA_EMAIL and VITRINE_JIRA_TOKEN',
    );
    expect(whereFrom({ source: 'gh', variables: [] })).toBe('The machine’s GitHub login (gh)');
    expect(whereFrom({ source: 'settings', variables: [] })).toBe('Added here');
    expect(toDelete(env)).toBe(
      'VITRINE_JIRA_URL and VITRINE_JIRA_EMAIL from the server’s environment (its shell profile or service) and the lines VITRINE_JIRA_TOKEN from secrets.env',
    );
    expect(whoItIs({ account: null, problem: null })).toEqual({
      text: 'Not tested yet',
      failed: false,
    });
    expect(whoItIs({ account: 'octo', problem: null }).text).toBe('As octo');
    expect(whoItIs({ account: null, problem: 'GitHub did not accept this token.' })).toEqual({
      text: 'GitHub did not accept this token.',
      failed: true,
    });
    const shop = { id: '1', name: 'shop' };
    const lab = { id: '2', name: 'lab' };
    expect(removeQuestion({ host: 'github.com', projects: [shop, lab] })).toBe(
      'Remove github.com? shop and lab will stop searching it.',
    );
    expect(removeQuestion({ host: 'github.com', projects: [] })).toBe(
      'Remove github.com? No project uses it.',
    );
  });

  test("each provider's token page", () => {
    expect(tokenPage('github', '')).toBe('https://github.com/settings/personal-access-tokens/new');
    expect(tokenPage('github', 'github.example.com')).toBe(
      'https://github.example.com/settings/tokens',
    );
    expect(tokenPage('gitlab', 'gitlab.example.com')).toBe(
      'https://gitlab.example.com/-/user_settings/personal_access_tokens',
    );
    expect(tokenPage('jira', 'x')).toContain('id.atlassian.com');
  });
});
