import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseSecrets,
  SECRETS,
  secret,
  secretStatus,
  secretsFile,
  secretsFileMode,
} from '../src/core/secrets.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-secrets-'));
process.env.VITRINE_HOME = HOME;
for (const key of Object.values(SECRETS)) delete process.env[key];

afterEach(() => {
  rmSync(secretsFile(), { force: true });
  for (const key of Object.values(SECRETS)) delete process.env[key];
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
