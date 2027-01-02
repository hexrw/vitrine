// The fake GitHub's Projects (tests/github-stub.ts), as a spec wants them: what it says here holds
// until it says something else, or until a reset.
import type { StubProjects } from '../github-projects.ts';
import { tellServer } from './control.ts';

/** What is left out is as seeded: the right to read Projects, and none linked. */
export type GitHubProjectsState = Partial<Pick<StubProjects, 'right' | 'open' | 'linked'>>;

export const setGitHubProjects = (state: GitHubProjectsState): Promise<void> =>
  tellServer('/github-projects', state);
