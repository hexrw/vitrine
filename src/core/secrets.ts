// Secrets Vitrine is about to need: GitHub, GitLab and Jira logins, the board's own access
// token, and an API key for the helper. A non-empty environment variable wins; otherwise the
// value comes from <data>/secrets.env, which the Ansible role writes from its vault with mode 0600.
//
// One Jira site and one GitLab host have the variables in SECRETS. More of
// each are groups under a label of capital letters and digits:
// VITRINE_JIRA_<LABEL>_URL, _EMAIL and _TOKEN for a Jira site, and
// VITRINE_GITLAB_<LABEL>_URL and _TOKEN for a GitLab host. A group missing a
// part is ignored; each variable of a group can come from either place.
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
  /** An Anthropic API key for the helper's claude, when the machine's login should not be used. */
  anthropicApiKey: 'ANTHROPIC_API_KEY',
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

/** Where a variable is set: the environment, secrets.env, or nowhere. Never its value. */
export function secretKeySource(key: string): SecretSource | null {
  if (process.env[key]) return 'env';
  return fileSecrets()[key] ? 'file' : null;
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

export type SiteKind = 'jira' | 'gitlab';

/** A Jira site's or a GitLab host's login, from one labelled group of variables. */
export interface SiteSecret {
  label: string;
  url: string;
  /** Jira only; null for GitLab. */
  email: string | null;
  token: string;
  /** Where the token comes from. */
  source: SecretSource;
}

const SITE_KEY = /^VITRINE_(JIRA|GITLAB)_([A-Z0-9]+)_(URL|EMAIL|TOKEN)$/;

/** The labelled groups of one kind, in label order. Never logged: they hold tokens. */
export function siteSecrets(kind: SiteKind): SiteSecret[] {
  const file = fileSecrets();
  const labels = new Set<string>();
  for (const key of [...Object.keys(file), ...Object.keys(process.env)]) {
    const m = SITE_KEY.exec(key);
    if (m?.[1] === kind.toUpperCase() && m[2]) labels.add(m[2]);
  }
  const out: SiteSecret[] = [];
  for (const label of [...labels].sort()) {
    const value = (part: string) => {
      const key = `VITRINE_${kind.toUpperCase()}_${label}_${part}`;
      const env = process.env[key];
      if (env) return { value: env, source: 'env' as const };
      const stored = file[key];
      return stored ? { value: stored, source: 'file' as const } : null;
    };
    const url = value('URL');
    const token = value('TOKEN');
    const email = kind === 'jira' ? value('EMAIL') : null;
    if (!url || !token || (kind === 'jira' && !email)) continue;
    out.push({
      label,
      url: url.value,
      email: email?.value ?? null,
      token: token.value,
      source: token.source,
    });
  }
  return out;
}

/** The host a URL names, lowercase; null when it is not a URL. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Which labelled sites are set and where from: labels and hosts, never a value. */
export function siteStatus(): {
  kind: SiteKind;
  label: string;
  host: string | null;
  source: SecretSource;
}[] {
  return (['jira', 'gitlab'] as const).flatMap((kind) =>
    siteSecrets(kind).map((site) => ({
      kind,
      label: site.label,
      host: hostOf(site.url),
      source: site.source,
    })),
  );
}

/** The permission bits of secrets.env, or null when there is no such file. */
export function secretsFileMode(): number | null {
  try {
    return statSync(secretsFile()).mode & 0o777;
  } catch {
    return null;
  }
}
