// The New session dialog's GitHub part, worked out from what the server says: whether a
// repository can be cloned here (and what to run when not), which of the account's repositories a
// search finds, whether text typed reads as a repository, where it is cloned by default, whether
// the folder is trusted once cloned, and how a clone's progress reads.
import type {
  HostedCloneEvent,
  HostedForgeAccount,
  HostedGitHubResponse,
  HostedRepository,
} from '@shared/types';

/**
 * What the GitHub part shows: the check under way; gh missing, or logged in nowhere (each with
 * what to run); or the account repositories are listed for (github.com's first).
 */
export type GitHubState =
  | { kind: 'checking' }
  | { kind: 'missing'; problem: string; fix: string | null }
  | { kind: 'logged-out'; problem: string; fix: string | null }
  | { kind: 'ready'; account: HostedForgeAccount };

export function githubState(status: HostedGitHubResponse | null | undefined): GitHubState {
  if (!status) return { kind: 'checking' };
  if (!status.cli) {
    return {
      kind: 'missing',
      problem: status.problem ?? 'The GitHub CLI (gh) is not installed where Vitrine runs.',
      fix: status.fix,
    };
  }
  const account = status.accounts.find((a) => !a.problem);
  if (!account) {
    return {
      kind: 'logged-out',
      problem: status.problem ?? 'gh is not logged in to GitHub.',
      fix: status.fix ?? 'gh auth login',
    };
  }
  return { kind: 'ready', account };
}

/**
 * The repositories a search finds, in the order given (the most recently pushed first): every word
 * in owner/name or the description; "owner/name" typed, by both halves (harbour/tide finds
 * harbour-labs/tide-tables).
 */
export function matchRepositories<
  T extends Pick<HostedRepository, 'owner' | 'name' | 'description'>,
>(repositories: readonly T[], query: string): T[] {
  const typed = query.trim().toLowerCase();
  if (!typed) return [...repositories];
  const halves = /^([^\s/]*)\/([^\s/]*)$/.exec(typed);
  if (halves) {
    const [, owner = '', name = ''] = halves;
    return repositories.filter(
      (r) => r.owner.toLowerCase().includes(owner) && r.name.toLowerCase().includes(name),
    );
  }
  const words = typed.split(/\s+/);
  return repositories.filter((r) => {
    const text = `${r.owner}/${r.name} ${r.description ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/**
 * Text typed in the repository search that reads as a repository (owner/name, host/owner/name, or
 * its URL): as it is to be asked for, and as owner/name to show; null otherwise. Loose: the server
 * reads it again, strictly, before anything runs.
 */
export function typedRepository(text: string): { input: string; full: string } | null {
  const typed = text.trim();
  if (!typed || /\s/.test(typed) || typed.length > 300) return null;
  const path =
    /^(?:https?:\/\/[^/]+\/|ssh:\/\/[^/]+\/|[\w.-]+@[^/:]+:|[a-z0-9-]+(?:\.[a-z0-9-]+)+\/)?([A-Za-z0-9][A-Za-z0-9_-]*)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?(?:\/.*)?$/i.exec(
      typed,
    );
  const owner = path?.[1];
  const name = path?.[2];
  if (!owner || !name || name.includes('..')) return null;
  return { input: typed, full: `${owner}/${name}` };
}

/** owner/name, with the host in front when it is not github.com. */
export const repositoryName = (r: { host: string; owner: string; name: string }): string =>
  `${r.host === 'github.com' ? '' : `${r.host}/`}${r.owner}/${r.name}`;

/**
 * Whether "Trust this folder" is ticked for a repository just cloned: only when it is the
 * account's own or one of its organisations' (the server's word). Someone else's, or one that
 * cannot be told, leaves Claude Code's own question to show.
 */
export const trustAfterClone = (own: boolean | null | undefined): boolean => own === true;

/** A clone as the dialog follows it. */
export type CloneState =
  | { kind: 'idle' }
  | {
      kind: 'cloning';
      id: string | null;
      path: string | null;
      makes: string | null;
      phase: string | null;
      percent: number | null;
      stopping: boolean;
    }
  /** `path`: where it was going, once it had started (nothing is left there). */
  | { kind: 'failed'; error: string; path: string | null }
  | { kind: 'cancelled' }
  | { kind: 'done'; path: string };

/** The state after one of the clone's events. */
export function cloneStep(state: CloneState, event: HostedCloneEvent): CloneState {
  const going =
    state.kind === 'cloning'
      ? state
      : {
          kind: 'cloning' as const,
          id: null,
          path: null,
          makes: null,
          phase: null,
          percent: null,
          stopping: false,
        };
  switch (event.t) {
    case 'started':
      return { ...going, id: event.id, path: event.path, makes: event.makes };
    case 'progress':
      return { ...going, phase: event.phase, percent: event.percent };
    case 'done':
      return { kind: 'done', path: event.path };
    case 'failed':
      return { kind: 'failed', error: event.error, path: going.path };
    case 'cancelled':
      return { kind: 'cancelled' };
  }
}

/** git's phase in the words the dialog shows: "Receiving objects" stays, "Cloning" is "Starting". */
export function progressText(phase: string | null, percent: number | null): string {
  const words = !phase || phase === 'Cloning' ? 'Starting the clone' : phase;
  return percent === null ? words : `${words}, ${percent}%`;
}
