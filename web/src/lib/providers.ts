// The provider sync in words: which login reads a host, what to set up when none does, and
// what the last run did. Secret names only, never their values.
import type { CredentialSource, ProviderName, ProviderRun } from '@shared/types';

export const PROVIDER_LABEL: Record<ProviderName, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
};

const CREDENTIAL: Record<CredentialSource, string> = {
  env: 'a Vitrine secret in the environment',
  file: 'a Vitrine secret in secrets.env',
  gh: 'the gh login on this machine',
  glab: 'the glab login on this machine',
  settings: 'the login connected in Settings',
};

export const credentialText = (source: CredentialSource) => CREDENTIAL[source];

export interface SetupGuidance {
  /** The secrets for the first host or site of the provider. */
  secrets: string[];
  /** The same for each further host or site, under a label of capitals and digits. */
  labelled: string[];
  /** A command-line login Vitrine reads instead, when there is one. */
  login: string | null;
}

const GUIDANCE: Record<ProviderName, SetupGuidance> = {
  github: { secrets: ['VITRINE_GITHUB_TOKEN'], labelled: [], login: 'gh auth login' },
  gitlab: {
    secrets: ['VITRINE_GITLAB_URL', 'VITRINE_GITLAB_TOKEN'],
    labelled: ['VITRINE_GITLAB_<LABEL>_URL', 'VITRINE_GITLAB_<LABEL>_TOKEN'],
    login: 'glab auth login',
  },
  jira: {
    secrets: ['VITRINE_JIRA_URL', 'VITRINE_JIRA_EMAIL', 'VITRINE_JIRA_TOKEN'],
    labelled: [
      'VITRINE_JIRA_<LABEL>_URL',
      'VITRINE_JIRA_<LABEL>_EMAIL',
      'VITRINE_JIRA_<LABEL>_TOKEN',
    ],
    login: null,
  },
};

/** What to set so the sync can read a provider's host. */
export const setupGuidance = (provider: ProviderName): SetupGuidance => GUIDANCE[provider];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "15 checked, 2 changed, 1 failed, 3 skipped; 12 requests". */
export function runSummary(run: ProviderRun): string {
  const checked = run.pullRequests.checked + run.workItems.checked;
  const changed = run.pullRequests.changed + run.workItems.changed;
  const failed = run.pullRequests.failed + run.workItems.failed;
  const parts = [
    `${checked} checked`,
    changed > 0 ? `${changed} changed` : 'nothing changed',
    failed > 0 ? `${failed} failed` : null,
    run.skipped > 0 ? `${run.skipped} skipped` : null,
  ].filter((p) => p !== null);
  return `${parts.join(', ')}; ${plural(run.calls, 'request', 'requests')}`;
}

/** When a host whose rate limit is spent may be called again; null when it may now. */
export function rateLimitText(until: number | null, now: number): string | null {
  if (until === null || until <= now) return null;
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  return `Rate limit spent; resumes in ${minutes} min`;
}
