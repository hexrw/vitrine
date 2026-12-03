import { describe, expect, test } from 'bun:test';
import type { ProviderRun } from '@shared/types';
import {
  credentialText,
  PROVIDER_LABEL,
  rateLimitText,
  runSummary,
  setupGuidance,
} from './providers';

describe('credentialText', () => {
  test('says which login a host is read with', () => {
    expect(credentialText('gh')).toBe('the gh login on this machine');
    expect(credentialText('glab')).toBe('the glab login on this machine');
    expect(credentialText('env')).toBe('a Vitrine secret in the environment');
    expect(credentialText('file')).toBe('a Vitrine secret in secrets.env');
  });
});

describe('setupGuidance', () => {
  test('names the secrets to set for each provider, never a value', () => {
    expect(setupGuidance('github').secrets).toEqual(['VITRINE_GITHUB_TOKEN']);
    expect(setupGuidance('github').login).toBe('gh auth login');
    expect(setupGuidance('gitlab').secrets).toEqual(['VITRINE_GITLAB_URL', 'VITRINE_GITLAB_TOKEN']);
    expect(setupGuidance('gitlab').login).toBe('glab auth login');
    expect(setupGuidance('jira').secrets).toEqual([
      'VITRINE_JIRA_URL',
      'VITRINE_JIRA_EMAIL',
      'VITRINE_JIRA_TOKEN',
    ]);
    expect(setupGuidance('jira').login).toBeNull();
  });

  test('a second site or host takes a labelled group', () => {
    expect(setupGuidance('jira').labelled).toEqual([
      'VITRINE_JIRA_<LABEL>_URL',
      'VITRINE_JIRA_<LABEL>_EMAIL',
      'VITRINE_JIRA_<LABEL>_TOKEN',
    ]);
    expect(setupGuidance('gitlab').labelled).toEqual([
      'VITRINE_GITLAB_<LABEL>_URL',
      'VITRINE_GITLAB_<LABEL>_TOKEN',
    ]);
    expect(setupGuidance('github').labelled).toEqual([]);
    expect(PROVIDER_LABEL.gitlab).toBe('GitLab');
  });
});

const run = (patch: Partial<ProviderRun> = {}): ProviderRun => ({
  startedAt: 1000,
  finishedAt: 5000,
  trigger: 'manual',
  calls: 12,
  pullRequests: { checked: 10, changed: 2, failed: 0 },
  workItems: { checked: 5, changed: 0, failed: 1 },
  skipped: 3,
  errors: [],
  ...patch,
});

describe('runSummary', () => {
  test('adds up a run in one line', () => {
    expect(runSummary(run())).toBe('15 checked, 2 changed, 1 failed, 3 skipped; 12 requests');
    expect(
      runSummary(
        run({
          calls: 1,
          skipped: 0,
          pullRequests: { checked: 1, changed: 0, failed: 0 },
          workItems: { checked: 0, changed: 0, failed: 0 },
        }),
      ),
    ).toBe('1 checked, nothing changed; 1 request');
  });
});

describe('rateLimitText', () => {
  test('says when calls may resume, or nothing once they may', () => {
    expect(rateLimitText(null, 0)).toBeNull();
    expect(rateLimitText(1000, 5000)).toBeNull();
    expect(rateLimitText(5000 + 12 * 60_000, 5000)).toBe('Rate limit spent; resumes in 12 min');
  });
});
