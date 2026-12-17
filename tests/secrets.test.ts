import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { machineCredentials } from '../src/core/providers/credentials.ts';
import {
  parseSecrets,
  SECRETS,
  secret,
  secretStatus,
  secretsFile,
  secretsFileMode,
  siteSecrets,
  siteStatus,
} from '../src/core/secrets.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-secrets-'));
process.env.VITRINE_HOME = HOME;
for (const key of Object.values(SECRETS)) delete process.env[key];

process.env.VITRINE_TOKEN_HELPERS = 'off';
const SITE_KEYS = [
  'VITRINE_JIRA_TEAM_URL',
  'VITRINE_JIRA_TEAM_EMAIL',
  'VITRINE_JIRA_TEAM_TOKEN',
  'VITRINE_GITLAB_WORK_URL',
  'VITRINE_GITLAB_WORK_TOKEN',
];

afterEach(() => {
  rmSync(secretsFile(), { force: true });
  for (const key of [...Object.values(SECRETS), ...SITE_KEYS]) delete process.env[key];
});

afterAll(() => {
  rmSync(HOME, { recursive: true, force: true });
});

function secretsEnv(text: string, mode = 0o600): void {
  writeFileSync(secretsFile(), text);
  chmodSync(secretsFile(), mode);
}

describe('parseSecrets', () => {
  test('reads KEY=value lines and skips blanks, comments and lines without a key', () => {
    const text =
      '# written by Ansible\n\nA=1\n  # indented comment\nB=a=b\r\n=no key\nnot a pair\n';
    expect(parseSecrets(text)).toEqual({ A: '1', B: 'a=b' });
  });

  test('removes one pair of matching quotes and keeps the rest of the value as it is', () => {
    const text = 'A="two words"\nB=\'x\'\nC=""quoted""\nD="open\nE=say "hi"\nF=\n';
    expect(parseSecrets(text)).toEqual({
      A: 'two words',
      B: 'x',
      C: '"quoted"',
      D: '"open',
      E: 'say "hi"',
      F: '',
    });
  });
});

describe('secret', () => {
  test('is undefined when neither the environment nor secrets.env sets it', () => {
    expect(secret('githubToken')).toBeUndefined();
    secretsEnv('VITRINE_GITHUB_TOKEN=""\n');
    expect(secret('githubToken')).toBeUndefined();
  });

  test('comes from secrets.env', () => {
    secretsEnv('VITRINE_GITHUB_TOKEN="ghp_file"\nVITRINE_JIRA_URL="https://acme.atlassian.net"\n');
    expect(secret('githubToken')).toBe('ghp_file');
    expect(secret('jiraUrl')).toBe('https://acme.atlassian.net');
    expect(secret('gitlabToken')).toBeUndefined();
  });

  test('the environment wins over the file; an empty variable does not hide it', () => {
    secretsEnv('VITRINE_GITHUB_TOKEN="ghp_file"\nVITRINE_JIRA_TOKEN="jira_file"\n');
    process.env.VITRINE_GITHUB_TOKEN = 'ghp_env';
    process.env.VITRINE_JIRA_TOKEN = '';
    expect(secret('githubToken')).toBe('ghp_env');
    expect(secret('jiraToken')).toBe('jira_file');
  });

  test('reads the file again on each call, so a rotated secret needs no restart', () => {
    secretsEnv('VITRINE_BOARD_TOKEN="first"\n');
    expect(secret('boardToken')).toBe('first');
    secretsEnv('VITRINE_BOARD_TOKEN="second"\n');
    expect(secret('boardToken')).toBe('second');
  });
});

describe('secretStatus', () => {
  test('says where each secret comes from and never holds a value', () => {
    secretsEnv('VITRINE_GITHUB_TOKEN="ghp_file"\n');
    process.env.VITRINE_JIRA_EMAIL = 'me@example.com';
    const status = secretStatus();
    expect(status.map((s) => s.key)).toEqual(Object.values(SECRETS));
    expect(status.find((s) => s.name === 'githubToken')?.source).toBe('file');
    expect(status.find((s) => s.name === 'jiraEmail')?.source).toBe('env');
    expect(status.find((s) => s.name === 'gitlabUrl')?.source).toBeNull();
    const shown = JSON.stringify(status);
    expect(shown).not.toContain('ghp_file');
    expect(shown).not.toContain('me@example.com');
  });
});

describe('secretsFileMode', () => {
  test('is null without the file, else its permission bits', () => {
    expect(secretsFileMode()).toBeNull();
    secretsEnv('A=1\n', 0o640);
    expect(secretsFileMode()).toBe(0o640);
  });
});

describe('more Jira sites and GitLab hosts', () => {
  const file = [
    'VITRINE_JIRA_URL="https://example.atlassian.net"',
    'VITRINE_JIRA_EMAIL="me@example.com"',
    'VITRINE_JIRA_TOKEN="jira_one"',
    'VITRINE_JIRA_TEAM_URL="https://team.atlassian.net/"',
    'VITRINE_JIRA_TEAM_EMAIL="me@team.example"',
    'VITRINE_JIRA_TEAM_TOKEN="jira_two"',
    // Incomplete: no token, so no site.
    'VITRINE_JIRA_HALF_URL="https://half.atlassian.net"',
    'VITRINE_GITLAB_WORK_URL="https://git.work.example"',
    'VITRINE_GITLAB_WORK_TOKEN="glpat_work"',
    '',
  ].join('\n');

  test('each label groups a site; incomplete ones are left out; the environment wins', () => {
    secretsEnv(file);
    process.env.VITRINE_JIRA_TEAM_TOKEN = 'jira_env';
    expect(siteSecrets('jira')).toEqual([
      {
        label: 'TEAM',
        url: 'https://team.atlassian.net/',
        email: 'me@team.example',
        token: 'jira_env',
        source: 'env',
      },
    ]);
    expect(siteSecrets('gitlab')).toEqual([
      {
        label: 'WORK',
        url: 'https://git.work.example',
        email: null,
        token: 'glpat_work',
        source: 'file',
      },
    ]);
  });

  test("each Jira site's own login answers for its host; the single-site variables still work", () => {
    secretsEnv(file);
    const credentials = machineCredentials();
    expect(credentials.jira('example.atlassian.net')).toMatchObject({
      base: 'https://example.atlassian.net',
      email: 'me@example.com',
      token: 'jira_one',
      source: 'file',
    });
    expect(credentials.jira('team.atlassian.net')).toMatchObject({
      base: 'https://team.atlassian.net',
      host: 'team.atlassian.net',
      email: 'me@team.example',
      token: 'jira_two',
    });
    expect(credentials.jira('half.atlassian.net')).toBeNull();
    expect(credentials.jiraHosts?.()).toEqual(['example.atlassian.net', 'team.atlassian.net']);
  });

  test("a GitLab host's own login, next to gitlab.com's", async () => {
    secretsEnv(`${file}VITRINE_GITLAB_TOKEN="glpat_com"\n`);
    const credentials = machineCredentials();
    expect(await credentials.gitlab('git.work.example')).toEqual({
      token: 'glpat_work',
      source: 'file',
      api: 'https://git.work.example/api/v4',
      label: 'WORK',
    });
    expect(await credentials.gitlab('gitlab.com')).toMatchObject({ token: 'glpat_com' });
    expect(await credentials.gitlab('git.other.example')).toBeNull();
  });

  test('the status names labels, hosts and sources, never a value', () => {
    secretsEnv(file);
    const status = siteStatus();
    expect(status).toEqual([
      { kind: 'jira', label: 'TEAM', host: 'team.atlassian.net', source: 'file' },
      { kind: 'gitlab', label: 'WORK', host: 'git.work.example', source: 'file' },
    ]);
    const shown = JSON.stringify(status);
    for (const value of ['jira_two', 'glpat_work', 'me@team.example']) {
      expect(shown).not.toContain(value);
    }
  });
});
