// Secrets Vitrine is about to need: GitHub, GitLab and Jira logins, and the board's own access
// token. A non-empty environment variable wins; otherwise the value comes from
// <data>/secrets.env, which the Ansible role writes from its vault with mode 0600.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from './paths.ts';

/** Each secret and the variable that holds it, in the environment and in secrets.env. */
export const SECRETS = {
  githubToken: 'VITRINE_GITHUB_TOKEN',
  gitlabToken: 'VITRINE_GITLAB_TOKEN',
  gitlabUrl: 'VITRINE_GITLAB_URL',
  jiraUrl: 'VITRINE_JIRA_URL',
  jiraEmail: 'VITRINE_JIRA_EMAIL',
  jiraToken: 'VITRINE_JIRA_TOKEN',
  boardToken: 'VITRINE_BOARD_TOKEN',
} as const;

export type SecretName = keyof typeof SECRETS;
export type SecretSource = 'env' | 'file';

export const secretsFile = () => join(homeDir(), 'secrets.env');

/**
 * `KEY=value` lines. Blank lines and `#` comments are skipped, and one pair of matching quotes
 * around a value is removed, so `KEY="value"` holds exactly `value`.
 */
export function parseSecrets(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const eq = line.indexOf('=');
    if (line.trimStart().startsWith('#') || eq < 1) continue;
    let value = line.slice(eq + 1);
    const quote = value[0];
    if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) {
      value = value.slice(1, -1);
    }
    values[line.slice(0, eq).trim()] = value;
  }
  return values;
}

function fileSecrets(): Record<string, string> {
  try {
    return parseSecrets(readFileSync(secretsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function find(name: SecretName, file: Record<string, string>) {
  const key = SECRETS[name];
  const env = process.env[key];
  if (env) return { value: env, source: 'env' as const };
  const value = file[key];
  return value ? { value, source: 'file' as const } : null;
}

/** The secret's value, or undefined when neither the environment nor secrets.env sets it. */
export function secret(name: SecretName): string | undefined {
  return find(name, fileSecrets())?.value;
}

/** Which secrets are set and where from, never their values. */
export function secretStatus(): { name: SecretName; key: string; source: SecretSource | null }[] {
  const file = fileSecrets();
  return (Object.keys(SECRETS) as SecretName[]).map((name) => ({
    name,
    key: SECRETS[name],
    source: find(name, file)?.source ?? null,
  }));
}

/** The permission bits of secrets.env, or null when there is no such file. */
export function secretsFileMode(): number | null {
  try {
    return statSync(secretsFile()).mode & 0o777;
  } catch {
    return null;
  }
}
