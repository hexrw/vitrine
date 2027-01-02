// GitHub without GitHub, for the clone tests (server, e2e): a fake `gh` and stubbed GraphQL answers.
// Nothing here talks to github.com or clones from it.
//
// The fake gh (a /bin/sh script) answers what Vitrine asks of the real one:
//   gh auth status --json hosts   the login written at creation; {"hosts":{}} when the file
//                                 logged-out is beside it; status.json beside it, when there, instead
//   gh repo clone [HOST/]OWNER/REPO <folder> -- <git flags>
//                                 clones <repos>/OWNER/REPO.git with git (file://, so git prints its
//                                 progress), passing the git flags on; says as gh does that there is
//                                 no such repository when that one is missing. Files beside it change
//                                 what it does: slow (prints progress for about two seconds first),
//                                 fail-midway (writes part of the folder, then fails as git does),
//                                 hang (writes part of the folder and never ends, for Cancel and
//                                 the timeouts). Each clone's arguments go to calls.log and its
//                                 environment to clone.env.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Credentials } from '../src/core/providers/credentials.ts';
import type { FetchLike } from '../src/core/providers/http.ts';
import { child } from './run-cli.ts';

/** The stub's token: it must never show in an answer or a log line. */
export const STUB_TOKEN = 'ghp_stubTOKEN0123456789abcdefABCDEF';

export interface StubRepository {
  owner: string;
  name: string;
  private?: boolean;
  /** Hours since the last push. */
  pushedHoursAgo?: number;
  description?: string;
}

export interface FakeGh {
  /** The executable. */
  path: string;
  /** The folder it sits in, where the files that change what it does go. */
  dir: string;
  /** Where the bare repositories it clones from are: <repos>/<owner>/<name>.git. */
  repos: string;
}

/** Writes the fake gh into `dir`, logged in to github.com as `login` with `scopes`. */
export function writeFakeGh(
  dir: string,
  repos: string,
  { login, scopes = 'gist, read:org, repo, workflow' }: { login: string; scopes?: string },
): FakeGh {
  mkdirSync(dir, { recursive: true });
  mkdirSync(repos, { recursive: true });
  const status = JSON.stringify({
    hosts: {
      'github.com': [
        {
          state: 'success',
          active: true,
          host: 'github.com',
          login,
          tokenSource: 'keyring',
          scopes,
          gitProtocol: 'https',
        },
      ],
    },
  });
  const path = join(dir, 'gh');
  writeFileSync(
    path,
    `#!/bin/sh
here='${dir}'
repos='${repos}'
case "$1 $2" in
  "auth status")
    if [ -f "$here/logged-out" ]; then
      echo 'You are not logged into any GitHub hosts. To log in, run: gh auth login' >&2
      echo '{"hosts":{}}'
      exit 0
    fi
    if [ -f "$here/status.json" ]; then cat "$here/status.json"; else echo '${status}'; fi
    exit 0 ;;
  "repo clone")
    repo="$3"; dest="$4"; shift 4
    [ "$1" = "--" ] && shift
    echo "$repo $dest $*" >> "$here/calls.log"
    env > "$here/clone.env"
    case "$repo" in */*/*) repo="\${repo#*/}" ;; esac
    if [ -f "$here/hang" ]; then
      echo $$ > "$here/hang.pid"
      echo "Cloning into '$dest'..." >&2
      mkdir -p "$dest/.git"; echo part > "$dest/part"
      printf 'Receiving objects:   3%% (1/30)\\r' >&2
      sleep 600
      exit 0
    fi
    if [ -f "$here/fail-midway" ]; then
      echo "Cloning into '$dest'..." >&2
      mkdir -p "$dest/.git"; echo part > "$dest/part"
      printf 'Receiving objects:  41%% (12/30)\\r' >&2
      echo 'error: RPC failed; curl 92 HTTP/2 stream 5 was not closed cleanly: CANCEL (err 8)' >&2
      echo 'fatal: early EOF' >&2
      exit 128
    fi
    if [ ! -d "$repos/$repo.git" ]; then
      echo "GraphQL: Could not resolve to a Repository with the name '$repo'. (repository)" >&2
      exit 1
    fi
    if [ -f "$here/slow" ]; then
      echo "Cloning into '$dest'..." >&2
      for p in 0 9 21 34 48 63 77 90 100; do
        printf 'Receiving objects: %3d%% (%d/240)\\r' "$p" $((p * 240 / 100)) >&2
        sleep 0.25
      done
      printf 'Receiving objects: 100%% (240/240), done.\\n' >&2
      for p in 0 50 100; do printf 'Resolving deltas: %3d%% (%d/80)\\r' "$p" $((p * 80 / 100)) >&2; sleep 0.2; done
      printf 'Resolving deltas: 100%% (80/80), done.\\n' >&2
    fi
    exec git clone "$@" "file://$repos/$repo.git" "$dest" ;;
esac
echo "fake gh: not faked: $*" >&2
exit 2
`,
  );
  chmodSync(path, 0o755);
  return { path, dir, repos };
}

/** Runs a command as an awaited child with a deadline (see child in tests/run-cli.ts). */
export async function run(cmd: string[], cwd: string, deadlineMs = 20_000): Promise<string> {
  const { code, out, err } = await child(cmd, { cwd, deadlineMs });
  if (code !== 0) throw new Error(`${cmd.join(' ')}: ${err || out}`);
  return out.trim();
}

const GIT = [
  'git',
  '-c',
  'user.email=t@example.com',
  '-c',
  'user.name=Test',
  '-c',
  'commit.gpgsign=false',
];

/** A bare repository <repos>/<owner>/<name>.git with a README in one commit, its default branch main. */
export async function bareRepository(repos: string, owner: string, name: string): Promise<string> {
  const bare = join(repos, owner, `${name}.git`);
  const seed = join(repos, '.seed', owner, name);
  mkdirSync(seed, { recursive: true });
  await run([...GIT, 'init', '-q', '-b', 'main'], seed);
  writeFileSync(join(seed, 'README.md'), `# ${name}\n`);
  await run([...GIT, 'add', 'README.md'], seed);
  await run([...GIT, 'commit', '-q', '-m', 'first'], seed);
  mkdirSync(join(repos, owner), { recursive: true });
  await run([...GIT, 'clone', '-q', '--bare', seed, bare], repos);
  return bare;
}

/** Credentials whose GitHub login is the stub's token, on github.com only. */
export const stubCredentials = (hosts: readonly string[] = ['github.com']): Credentials => ({
  github: (host) => (hosts.includes(host) ? { token: STUB_TOKEN, source: 'gh' } : null),
  gitlab: () => null,
  jira: () => null,
});

/** An issue or pull request of a stubbed repository, as the Ticket field's search finds it. */
export interface StubIssue {
  owner: string;
  name: string;
  number: number;
  title: string;
  pull?: boolean;
  state?: 'OPEN' | 'CLOSED' | 'MERGED';
  /** Hours since it was last updated. */
  updatedHoursAgo?: number;
  /** A closed one's: hours since it was closed; else as updated. */
  closedHoursAgo?: number;
  labels?: string[];
}

export interface StubGitHub {
  fetch: FetchLike;
  /** The requests made: where, and whether the stub's token went with them. */
  requests: { url: string; query: string; token: boolean }[];
  /**
   * Makes the next answers fail: 401 (a login not accepted), 500, or partial (what it can of the
   * data, with an error beside it, as GraphQL does when a part could not be read).
   */
  fail: '401' | '500' | 'partial' | null;
}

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

/** Every question about Projects, in the shapes of github-project.ts; null for any other. */
function projectAnswer(
  { right, open = 0, repo, linked }: StubProjects,
  query: string,
  variables: Record<string, unknown>,
  now: number,
): unknown {
  const about = /projectsV2\(|projectV2\(|projectItems\(/.exec(query)?.[0];
  if (!about) return null;
  if (!right) {
    const message =
      "Your token has not been granted the required scopes to execute this query. The 'number' field requires one of the following scopes: ['read:project'].";
    return { errors: [{ type: 'INSUFFICIENT_SCOPES', message }] };
  }
  const facts = (p: StubProject) => ({
    id: `PVT_${p.owner}_${p.number}`,
    number: p.number,
    title: p.title,
    url: `https://github.com/orgs/${p.owner}/projects/${p.number}`,
    closed: false,
    owner: { login: p.owner },
  });
  if (about === 'projectsV2(') {
    const nodes = linked.map(facts);
    return { data: { repository: { issues: { totalCount: open }, projectsV2: { nodes } } } };
  }
  if (about === 'projectItems(') {
    const all = linked.flatMap((p) => p.items.map((item) => ({ item, project: facts(p) })));
    const numbers = [...query.matchAll(/issueOrPullRequest\(number: (\d+)\)/g)].map((m) =>
      Number(m[1]),
    );
    const found = numbers.map((n) => {
      const here = all.filter(({ item }) => item.number === n);
      const nodes = here.map(({ item, project }) => ({
        isArchived: item.archived === true,
        project: { id: project.id },
      }));
      return [`n${n}`, { state: here[0]?.item.state ?? 'OPEN', projectItems: { nodes } }];
    });
    return { data: { repository: { id: 'R_1', ...Object.fromEntries(found) }, nodes: [] } };
  }
  const project = linked.find((p) => p.owner === variables.owner && p.number === variables.number);
  if (!project) {
    const message = `Could not resolve to a ProjectV2 with the number ${variables.number}.`;
    return { data: { repositoryOwner: null }, errors: [{ type: 'NOT_FOUND', message }] };
  }
  const nodes = project.items.map((item, i) => {
    const at = new Date(now - (item.updatedHoursAgo ?? 1) * 3_600_000).toISOString();
    const of = item.repo ?? repo;
    const state = item.state ?? 'OPEN';
    const shared = { title: item.title, updatedAt: at };
    const content =
      item.number === undefined
        ? { __typename: 'DraftIssue', ...shared }
        : {
            __typename: item.pull ? 'PullRequest' : 'Issue',
            ...shared,
            number: item.number,
            ...(item.pull ? { pullState: state, isDraft: false } : { state }),
            url: `https://github.com/${of}/${item.pull ? 'pull' : 'issues'}/${item.number}`,
            closedAt: state === 'OPEN' ? null : at,
            labels: { nodes: (item.labels ?? []).map((name) => ({ name })) },
            repository: { nameWithOwner: of },
          };
    return {
      id: `PVTI_${project.number}_${i}`,
      isArchived: item.archived === true,
      fieldValueByName: item.status ? { name: item.status } : null,
      content,
    };
  });
  const items = {
    totalCount: nodes.length,
    pageInfo: { hasNextPage: false, endCursor: null },
    nodes,
  };
  const field = { options: project.statuses.map((name) => ({ name })) };
  return { data: { repositoryOwner: { projectV2: { ...facts(project), field, items } } } };
}

/**
 * GitHub's GraphQL API as the stub answers it: the viewer and its organisations, the viewer's
 * repositories `pageSize` at a time in the order given, and one repository by owner and name
 * (`others` are found that way too, but not listed); `issues` found by a search (repo:, words in
 * the title, is:open; the most recently updated first), by number, or as a repository's issues
 * (no pull requests) of one state, `first` at a time, updated at or after `since` when that is
 * asked, with how many there are; the GitHub Projects linked to one (`projects`, asked at each
 * question, so a test can change them; none by itself). Refuses anything but a query.
 */
export function stubGitHub({
  login,
  organizations = [],
  repositories,
  others = [],
  issues = [],
  pageSize = 100,
  now = Date.now(),
  projects = () => ({ right: true, repo: 'example/shop', linked: [] }),
}: {
  login: string;
  organizations?: string[];
  repositories: StubRepository[];
  others?: StubRepository[];
  issues?: StubIssue[];
  pageSize?: number;
  now?: number;
  projects?: () => StubProjects | Promise<StubProjects>;
}): StubGitHub {
  const requests: StubGitHub['requests'] = [];
  const stub: StubGitHub = { fetch: (url, init) => fetch(url, init), requests, fail: null };
  const node = (r: StubRepository) => ({
    name: r.name,
    owner: { login: r.owner },
    isPrivate: r.private === true,
    pushedAt: new Date(now - (r.pushedHoursAgo ?? 1) * 3_600_000).toISOString(),
    description: r.description ?? null,
    isFork: false,
    isArchived: false,
  });
  const answer = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'x-ratelimit-remaining': '4999' },
    });
  const fetch: FetchLike = async (url, init) => {
    const headers = new Headers(init.headers);
    const body = JSON.parse(String(init.body ?? '{}')) as {
      query?: string;
      variables?: Record<string, unknown>;
    };
    const query = body.query ?? '';
    requests.push({
      url,
      query,
      token: headers.get('authorization') === `bearer ${STUB_TOKEN}`,
    });
    if (url !== 'https://api.github.com/graphql' || /\bmutation\b/.test(query)) {
      return new Response('{"message":"not stubbed"}', { status: 404 });
    }
    if (stub.fail === '401') {
      return new Response('{"message":"Bad credentials"}', { status: 401 });
    }
    if (stub.fail === '500') return new Response('{"message":"Server Error"}', { status: 500 });
    const ofProjects = projectAnswer(await projects(), query, body.variables ?? {}, now);
    if (ofProjects) return answer(ofProjects);
    if (/organizations\(/.test(query)) {
      return answer({
        data: {
          viewer: { login, organizations: { nodes: organizations.map((o) => ({ login: o })) } },
        },
      });
    }
    if (/repositories\(/.test(query)) {
      const after = body.variables?.after;
      const start = typeof after === 'string' ? Number(after.replace('cursor-', '')) : 0;
      const page = repositories.slice(start, start + pageSize);
      const end = start + page.length;
      return answer({
        data: {
          viewer: {
            repositories: {
              totalCount: repositories.length,
              pageInfo: { hasNextPage: end < repositories.length, endCursor: `cursor-${end}` },
              nodes: page.map(node),
            },
          },
        },
      });
    }
    const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
    const issueNode = (i: StubIssue) => ({
      __typename: i.pull ? 'PullRequest' : 'Issue',
      number: i.number,
      title: i.title,
      state: i.state === 'MERGED' ? 'MERGED' : (i.state ?? 'OPEN'),
      ...(i.pull ? { merged: i.state === 'MERGED', isDraft: false } : {}),
      url: `https://github.com/${i.owner}/${i.name}/${i.pull ? 'pull' : 'issues'}/${i.number}`,
      updatedAt: ago(i.updatedHoursAgo ?? 1),
      closedAt:
        (i.state ?? 'OPEN') === 'OPEN' ? null : ago(i.closedHoursAgo ?? i.updatedHoursAgo ?? 1),
      labels: { nodes: (i.labels ?? []).slice(0, 5).map((name) => ({ name })) },
    });
    if (/\bsearch\(/.test(query)) {
      const terms = String(body.variables?.q ?? '').split(/\s+/);
      const repo = terms
        .find((w) => w.startsWith('repo:'))
        ?.slice(5)
        .toLowerCase();
      const open = terms.includes('is:open');
      const words = terms.filter((w) => w && !/^[a-z]+:/.test(w)).map((w) => w.toLowerCase());
      const found = issues
        .filter((i) => `${i.owner}/${i.name}`.toLowerCase() === repo)
        .filter((i) => !open || (i.state ?? 'OPEN') === 'OPEN')
        .filter((i) => words.every((w) => i.title.toLowerCase().includes(w)))
        .sort((a, b) => (a.updatedHoursAgo ?? 1) - (b.updatedHoursAgo ?? 1));
      return answer({ data: { search: { nodes: found.map(issueNode) } } });
    }
    if (/issueOrPullRequest\(/.test(query)) {
      const owner = String(body.variables?.owner ?? '').toLowerCase();
      const name = String(body.variables?.name ?? '').toLowerCase();
      const found = issues.find(
        (i) =>
          i.owner.toLowerCase() === owner &&
          i.name.toLowerCase() === name &&
          i.number === body.variables?.number,
      );
      return answer({
        data: { repository: { issueOrPullRequest: found ? issueNode(found) : null } },
      });
    }
    if (/repository\(owner/.test(query)) {
      const owner = String(body.variables?.owner ?? '').toLowerCase();
      const name = String(body.variables?.name ?? '').toLowerCase();
      const of = (r: { owner: string; name: string }) =>
        r.owner.toLowerCase() === owner && r.name.toLowerCase() === name;
      const found = [...repositories, ...others].find(of);
      const wanted = /\bissues\(states: (OPEN|CLOSED)\b/.exec(query)?.[1];
      if (wanted && (found || issues.some(of))) {
        const { since, after, first } = body.variables ?? {};
        const from = typeof since === 'string' ? Date.parse(since) : 0;
        const all = issues
          .filter((i) => of(i) && !i.pull && (i.state ?? 'OPEN') === wanted)
          .filter((i) => now - (i.updatedHoursAgo ?? 1) * 3_600_000 >= from)
          .sort((a, b) => (a.updatedHoursAgo ?? 1) - (b.updatedHoursAgo ?? 1));
        const start = typeof after === 'string' ? Number(after.replace('cursor-', '')) : 0;
        const page = all.slice(start, start + Math.min(Number(first ?? 0), 100));
        const end = start + page.length;
        return answer({
          data: {
            repository: {
              issues: {
                totalCount: all.length,
                pageInfo: {
                  hasNextPage: end < all.length,
                  endCursor: page.length > 0 ? `cursor-${end}` : null,
                },
                nodes: page.map(issueNode),
              },
            },
          },
          ...(stub.fail === 'partial'
            ? { errors: [{ message: 'Something went wrong while executing your query.' }] }
            : {}),
        });
      }
      return found
        ? answer({ data: { repository: node(found) } })
        : answer({
            data: { repository: null },
            errors: [
              {
                type: 'NOT_FOUND',
                path: ['repository'],
                message: `Could not resolve to a Repository with the name '${owner}/${name}'.`,
              },
            ],
          });
    }
    return new Response('{"message":"not stubbed"}', { status: 400 });
  };
  return stub;
}
