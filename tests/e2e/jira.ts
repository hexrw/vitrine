// The fake Jira (tests/jira-stub.ts) lives in the e2e server's own process (server.ts): what a spec
// changes of it is asked for on that process's port, and a reset takes it back.
import type { FakeIssue, FakeJiraFail } from '../jira-issue.ts';
import { tellServer } from './control.ts';

/** What is left out is as seeded. */
export interface JiraState {
  /** How its next answers fail. */
  fail?: FakeJiraFail;
  /** Issues beside the seeded ones. */
  issues?: FakeIssue[];
}

export const setJira = (state: JiraState): Promise<void> => tellServer('/jira', state);
