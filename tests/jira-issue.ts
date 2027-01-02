// What the fake Jira (jira-stub.ts) is given: types alone, so a spec, which runs in Node, can name them
// without the stub's Bun server.

export interface FakeIssue {
  key: string;
  summary: string;
  /** Jira's status name and its category key: new, indeterminate, done, or undefined (No Category). */
  status?: string;
  category?: 'new' | 'indeterminate' | 'done' | 'undefined';
  type?: string;
  /** Hours since it was last updated. */
  updatedHoursAgo?: number;
  /** Hours since its status went to another category (done: since it was finished); else as updated. */
  categoryHoursAgo?: number;
}

/** How its next answers fail; null: they do not. */
export type FakeJiraFail = '401' | '500' | 'slow' | null;
