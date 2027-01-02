// Reading the addresses work is known by: git remotes, pull and merge request
// URLs, issue URLs and ticket keys, for GitHub (and GitHub Enterprise),
// GitLab (gitlab.com and self-hosted), Jira and Linear. Pure functions: nothing
// here touches the store or the disk.
import type { ProjectForge, PullRequestForge, Tracker } from '../shared/types.ts';

/** The forge a host most likely runs, from its name alone. */
export function forgeOfHost(host: string): ProjectForge {
  const name = host.toLowerCase().replace(/:\d+$/, '');
  if (name === 'github.com' || /(^|[.-])github([.-]|$)/.test(name)) return 'github';
  if (name === 'gitlab.com' || /(^|[.-])gitlab([.-]|$)/.test(name)) return 'gitlab';
  return 'other';
}

/** A host in an address, for the patterns below: a name or an IP address, with its port. */
const HOST = '(?:[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?|\\[[0-9a-f:.]+\\])(?::\\d{1,5})?';
const ONLY_HOST = new RegExp(`^${HOST}$`, 'i');

/** Whether a text is a host and nothing more, so that an address made with it goes to that host. */
export const isHost = (text: string): boolean => ONLY_HOST.test(text);

// ------------------------------------------------------------------- remotes

export interface RemoteInfo {
  forge: ProjectForge;
  /** The web host, lower case: github.com, gitlab.com, git.example.com (with a port for http(s) remotes on one). */
  host: string;
  /** owner/repo on GitHub; group/subgroup/repo on GitLab. No .git suffix. */
  repoPath: string;
  /** The remote as configured, without any password or token in it. */
  url: string;
}

const cleanPath = (path: string) =>
  path
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');

/** A git remote URL (https, ssh, scp-like git@host:path, git://) or null when it is a local path. */
export function parseRemote(raw: string | null | undefined): RemoteInfo | null {
  const text = raw?.trim() ?? '';
  if (!text || text.includes('\0')) return null;
  if (!text.includes('://')) {
    // scp-like: [user@]host:path
    const scp = /^(?:([^@\s/:]+)(?::[^@\s/]*)?@)?([^@\s/:]+):([^\s]+)$/.exec(text);
    if (!scp?.[2] || !scp[3] || scp[2].length < 2) return null;
    const host = scp[2].toLowerCase();
    const repoPath = cleanPath(scp[3]);
    if (!isHost(host) || !repoPath.includes('/')) return null;
    const user = scp[1] ? `${scp[1]}@` : '';
    return { forge: forgeOfHost(host), host, repoPath, url: `${user}${host}:${scp[3]}` };
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const scheme = url.protocol.replace(/:$/, '').toLowerCase();
  if (!['https', 'http', 'ssh', 'git', 'git+ssh', 'ssh+git'].includes(scheme)) return null;
  const web = scheme === 'https' || scheme === 'http';
  const host = (web ? url.host : url.hostname).toLowerCase();
  const repoPath = cleanPath(decodeURIComponent(url.pathname));
  if (!isHost(host) || !repoPath.includes('/')) return null;
  // Tokens live in the user part of http(s) remotes; ssh keeps its user name only.
  const user = !web && url.username ? `${url.username}@` : '';
  const port = url.port ? `:${url.port}` : '';
  return {
    forge: forgeOfHost(host),
    host,
    repoPath,
    url: `${scheme}://${user}${url.hostname.toLowerCase()}${port}${url.pathname}`,
  };
}

// ----------------------------------------------------- pull and merge requests

export interface PullRequestAddress {
  forge: PullRequestForge;
  host: string;
  repoPath: string;
  /** The pull request number; a GitLab merge request's iid. */
  number: number;
  /** Canonical: https://host/owner/repo/pull/N or https://host/group/repo/-/merge_requests/N. */
  url: string;
}

const SEG = '[^/\\s?#]+';
const TAIL = '(?:[/?#]\\S*)?$';
const GITHUB_PULL = new RegExp(`^(https?)://(${HOST})/(${SEG}/${SEG})/pull/(\\d+)${TAIL}`, 'i');
const GITLAB_MR = new RegExp(
  `^(https?)://(${HOST})/((?:${SEG}/)+?${SEG})/-/merge_requests/(\\d+)${TAIL}`,
  'i',
);
// Before GitLab 12 merge requests lived at /group/repo/merge_requests/N.
const GITLAB_MR_OLD = new RegExp(
  `^(https?)://([a-z0-9._-]*gitlab[a-z0-9._-]*(?::\\d{1,5})?)/((?:${SEG}/)+?${SEG})/merge_requests/(\\d+)${TAIL}`,
  'i',
);

/** A GitHub pull request or GitLab merge request, from any URL that points into one. */
export function parsePullRequestUrl(raw: string | null | undefined): PullRequestAddress | null {
  const text = raw?.trim() ?? '';
  const github = GITHUB_PULL.exec(text);
  if (github) {
    const [, scheme = 'https', host = '', repoPath = '', n = ''] = github;
    const h = host.toLowerCase();
    return {
      forge: 'github',
      host: h,
      repoPath,
      number: Number(n),
      url: `${scheme.toLowerCase()}://${h}/${repoPath}/pull/${Number(n)}`,
    };
  }
  const gitlab = GITLAB_MR.exec(text) ?? GITLAB_MR_OLD.exec(text);
  if (gitlab) {
    const [, scheme = 'https', host = '', repoPath = '', n = ''] = gitlab;
    const h = host.toLowerCase();
    return {
      forge: 'gitlab',
      host: h,
      repoPath,
      number: Number(n),
      url: `${scheme.toLowerCase()}://${h}/${repoPath}/-/merge_requests/${Number(n)}`,
    };
  }
  return null;
}

// --------------------------------------------------------------- work items

/** ABC-123 style keys (Jira, Linear): two to ten letters and digits, a dash, a number. */
const KEY = /^([A-Za-z][A-Za-z0-9_]{1,9})-(\d{1,7})$/;

/** The key in upper case when the text is one, else null. */
export function ticketKey(text: string | null | undefined): string | null {
  const m = KEY.exec(text?.trim() ?? '');
  return m ? `${m[1]!.toUpperCase()}-${Number(m[2])}` : null;
}

/** PRJ for PRJ-1176. */
export const keyPrefix = (key: string): string => key.slice(0, key.lastIndexOf('-'));

export interface WorkItemAddress {
  tracker: Tracker;
  host: string | null;
  /** owner/repo (or group/sub/repo) for GitHub and GitLab issues, the workspace for Linear, null for Jira. */
  scope: string | null;
  /** As people write it: PRJ-1176, ENG-42, #123. */
  key: string;
  /** The issue number for GitHub and GitLab issues (GitLab's iid). */
  number: number | null;
  url: string | null;
  /** Identity within the store: the key for key-style trackers, host/scope#number for forge issues. */
  ref: string;
}

const JIRA = new RegExp(
  `^(https?)://(${HOST})((?:/${SEG})*?)/browse/([A-Za-z][A-Za-z0-9_]+-\\d+)${TAIL}`,
  'i',
);
const JIRA_SELECTED =
  /^(https?):\/\/([a-z0-9.-]+\.atlassian\.net)\/\S*[?&]selectedIssue=([A-Za-z][A-Za-z0-9_]+-\d+)/i;
const LINEAR = new RegExp(
  `^https://linear\\.app/(${SEG})/issue/([A-Za-z][A-Za-z0-9]*-\\d+)${TAIL}`,
  'i',
);
const FORGE_ISSUE = new RegExp(`^(https?)://(${HOST})/(${SEG}/${SEG})/issues/(\\d+)${TAIL}`, 'i');
const GITLAB_ISSUE = new RegExp(
  `^(https?)://(${HOST})/((?:${SEG}/)+?${SEG})/-/(?:issues|work_items)/(\\d+)${TAIL}`,
  'i',
);

/** Identity of a forge issue. */
export const issueRef = (host: string, scope: string, n: number) => `${host}/${scope}#${n}`;

/** A Jira or Linear key as a work item address on a known tracker. */
export function keyAddress(
  key: string,
  tracker: Tracker,
  host: string | null,
  base: string | null,
): WorkItemAddress {
  const url =
    tracker === 'jira' && base
      ? `${base}/browse/${key}`
      : tracker === 'linear' && base
        ? `${base}/issue/${key}`
        : null;
  const scope = tracker === 'linear' && base ? (base.split('/').pop() ?? null) : null;
  return { tracker, host, scope, key, number: null, url, ref: key };
}

/** A Jira, Linear, GitHub or GitLab issue from its URL. */
export function parseWorkItemUrl(raw: string | null | undefined): WorkItemAddress | null {
  const text = raw?.trim() ?? '';
  const jira = JIRA.exec(text);
  if (jira) {
    const [, scheme = 'https', host = '', context = '', key = ''] = jira;
    const h = host.toLowerCase();
    return keyAddress(key.toUpperCase(), 'jira', h, `${scheme.toLowerCase()}://${h}${context}`);
  }
  const selected = JIRA_SELECTED.exec(text);
  if (selected) {
    const [, scheme = 'https', host = '', key = ''] = selected;
    const h = host.toLowerCase();
    return keyAddress(key.toUpperCase(), 'jira', h, `${scheme.toLowerCase()}://${h}`);
  }
  const linear = LINEAR.exec(text);
  if (linear) {
    const [, workspace = '', key = ''] = linear;
    return keyAddress(key.toUpperCase(), 'linear', 'linear.app', `https://linear.app/${workspace}`);
  }
  const gitlab = GITLAB_ISSUE.exec(text);
  if (gitlab) {
    const [, scheme = 'https', host = '', scope = '', n = ''] = gitlab;
    const h = host.toLowerCase();
    return {
      tracker: 'gitlab',
      host: h,
      scope,
      key: `#${Number(n)}`,
      number: Number(n),
      url: `${scheme.toLowerCase()}://${h}/${scope}/-/issues/${Number(n)}`,
      ref: issueRef(h, scope, Number(n)),
    };
  }
  const issue = FORGE_ISSUE.exec(text);
  if (issue) {
    const [, scheme = 'https', host = '', scope = '', n = ''] = issue;
    const h = host.toLowerCase();
    const gitlabHost = forgeOfHost(h) === 'gitlab';
    return {
      tracker: gitlabHost ? 'gitlab' : 'github',
      host: h,
      scope,
      key: `#${Number(n)}`,
      number: Number(n),
      url: gitlabHost
        ? `${scheme.toLowerCase()}://${h}/${scope}/-/issues/${Number(n)}`
        : `${scheme.toLowerCase()}://${h}/${scope}/issues/${Number(n)}`,
      ref: issueRef(h, scope, Number(n)),
    };
  }
  return null;
}

/** Every key-style ticket in a text (a pull request title, say). */
export function keysIn(text: string | null | undefined): string[] {
  const found = new Set<string>();
  for (const m of (text ?? '').matchAll(/\b([A-Z][A-Z0-9_]{1,9})-(\d{1,7})\b/g)) {
    found.add(`${m[1]}-${Number(m[2])}`);
  }
  return [...found];
}
