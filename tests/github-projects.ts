// What the fake GitHub (github-stub.ts) is given of GitHub Projects: types alone, so a spec, which runs
// in Node, can name them without the stub.

/** A GitHub Project linked to every repository, with its items in its own order. */
export interface StubProject {
  owner: string;
  number: number;
  title: string;
  /** The options of its Status. */
  statuses: string[];
  /** A draft has no number. An issue or a pull request is described here alone. */
  items: {
    status?: string | null;
    title: string;
    number?: number;
    pull?: boolean;
    state?: 'OPEN' | 'CLOSED' | 'MERGED';
    /** owner/name of its repository; the one of the question when left out. */
    repo?: string;
    labels?: string[];
    archived?: boolean;
    updatedHoursAgo?: number;
  }[];
}

/** What is linked, and whether the login may read it. */
export interface StubProjects {
  right: boolean;
  /** How many open issues the repository has. */
  open?: number;
  /** The repository its items belong to when they name none. */
  repo: string;
  linked: StubProject[];
}
