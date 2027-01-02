// The fake Jira (tests/jira-stub.ts) lives in the e2e server's own process (server.ts): what a spec
// changes of it is asked for on that process's port, and a reset takes it back.
import type { FakeIssue, FakeJiraFail } from '../jira-issue.ts';

/** What is left out is as seeded. */
export interface JiraState {
  /** How its next answers fail. */
  fail?: FakeJiraFail;
  /** Issues beside the seeded ones. */
  issues?: FakeIssue[];
}

export async function setJira(state: JiraState): Promise<void> {
  const port = process.env.VITRINE_E2E_CONTROL_PORT;
  if (!port) throw new Error('VITRINE_E2E_CONTROL_PORT is not set: playwright.config.ts sets it');
  const res = await fetch(`http://127.0.0.1:${port}/jira`, {
    method: 'POST',
    body: JSON.stringify(state),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`the fake Jira did not change: ${res.status}`);
}
