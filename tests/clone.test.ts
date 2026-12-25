// Starting a session from a GitHub repository, the server's part (src/core/clone.ts,
// src/core/repositories.ts through src/server/clone-routes.ts): a repository typed read as host,
// owner and name, and every refusal; gh's logins (connected, logged out, no repo scope, not
// installed); the account's repositories from stubbed GraphQL answers, page by page; a repository
// already on this machine; the folder to clone into and its refusals; the clone streamed (its
// progress, success, failure, failure half-way, cancel, the stream closed, a second clone into the
// same folder, timeouts, gh missing) leaving nothing behind but a finished repository, and what a
// stopped server left removed at the next start. A fake gh (tests/github-stub.ts) clones from bare
// repositories here; nothing talks to GitHub. No token shows in any answer or log line.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CloneError,
  Clones,
  checkDestination,
  failureOf,
  parseRepository,
  progressOf,
  scrub,
} from '../src/core/clone.ts';
import { open } from '../src/core/db.ts';
import { GH } from '../src/core/forge-cli.ts';
import { projectForFolder } from '../src/core/projects.ts';
import { GitHubAccess } from '../src/core/repositories.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import type {
  HostedCloneDestination,
  HostedCloneEvent,
  HostedGitHubResponse,
  HostedRepositoriesResponse,
  HostedRepositoryResponse,
} from '../src/shared/types.ts';
import {
  bareRepository,
  type FakeGh,
  run,
  STUB_TOKEN,
  stubCredentials,
  stubGitHub,
  writeFakeGh,
} from './github-stub.ts';

setDefaultTimeout(30_000);

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-clone-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.HOME = join(root, 'home');
const home = process.env.HOME;
const work = join(home, 'Work');
mkdirSync(work, { recursive: true });

const TOKEN = 'clone-test-token';
const LOGIN = 'mira-okafor';
const db = open();
const state = join(root, 'state');
let clock = Date.now();
let gh: FakeGh;
const stub = stubGitHub({
  login: LOGIN,
  organizations: ['harbour-labs'],
  pageSize: 2,
  repositories: [
    { owner: LOGIN, name: 'pantry', private: true, pushedHoursAgo: 2 },
    { owner: 'harbour-labs', name: 'tide-tables', pushedHoursAgo: 26 },
    { owner: 'harbour-labs', name: 'lighthouse', private: true, pushedHoursAgo: 80 },
  ],
  others: [{ owner: 'octo-garden', name: 'greenhouse', pushedHoursAgo: 5 }],
});
const servers: ReturnType<typeof Bun.serve>[] = [];
const bridges: TerminalBridge[] = [];
let base = '';
/** Every answer's text, to look for the token in. */
const answered: string[] = [];
const logged: string[] = [];
const spies: { mockRestore: () => void }[] = [];

function serveBridge(github: GitHubAccess): string {
  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    socket: join(root, 'no-daemon.sock'),
    token: () => TOKEN,
    boardToken: () => undefined,
    vaultFindSession: async () => null,
    github,
  });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
  });
  servers.push(server);
  bridges.push(bridge);
  return `http://127.0.0.1:${server.port}`;
}

const access = (options: Partial<ConstructorParameters<typeof GitHubAccess>[0]> = {}) =>
  new GitHubAccess({
    credentials: stubCredentials(),
    fetch: stub.fetch,
    gh: () => gh.path,
    stateDir: state,
    now: () => clock,
    ...options,
  });

async function api(path: string, init: RequestInit = {}, at = base): Promise<Response> {
  const res = await fetch(`${at}/api/hosted-sessions${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': TOKEN },
  });
  if (!res.headers.get('content-type')?.includes('ndjson')) answered.push(await res.clone().text());
  return res;
}

async function json<T>(path: string, at = base): Promise<T> {
  const res = await api(path, {}, at);
  expect(res.status).toBe(200);
  return (await res.json()) as T;
}

async function error(res: Response, status: number): Promise<string> {
  expect(res.status).toBe(status);
  return ((await res.json()) as { error: string }).error;
}

/** A clone's stream, read a line at a time. */
class Events {
  readonly seen: HostedCloneEvent[] = [];
  readonly #reader: { read(): Promise<{ value?: Uint8Array; done: boolean }> };
  readonly #decoder = new TextDecoder();
  #rest = '';
  #ended = false;

  constructor(res: Response) {
    if (!res.body) throw new Error('no stream');
    this.#reader = res.body.getReader();
  }

  /** Reads until an event passes `until` (or the stream ends); that event. */
  async next(
    until: (e: HostedCloneEvent) => boolean = () => true,
  ): Promise<HostedCloneEvent | null> {
    for (;;) {
      const line = this.#rest.indexOf('\n');
      if (line >= 0) {
        const event = JSON.parse(this.#rest.slice(0, line)) as HostedCloneEvent;
        answered.push(this.#rest.slice(0, line));
        this.#rest = this.#rest.slice(line + 1);
        this.seen.push(event);
        if (until(event)) return event;
        continue;
      }
      if (this.#ended) return null;
      const { value, done } = await this.#reader.read();
      if (done) this.#ended = true;
      else this.#rest += this.#decoder.decode(value, { stream: true });
    }
  }

  /** Everything to the end. */
  async all(): Promise<HostedCloneEvent[]> {
    while (await this.next(() => false)) {}
    return this.seen;
  }
}

const clone = (repository: string, destination: string, at = base) =>
  api('/clones', { method: 'POST', body: JSON.stringify({ repository, destination }) }, at);

/** The hidden folders clones leave beside a destination while they run. */
const hidden = (folder: string) =>
  existsSync(folder) ? readdirSync(folder).filter((f) => f.includes('.vitrine-clone-')) : [];

const flag = (name: string, on: boolean) => {
  const path = join(gh.dir, name);
  if (on) writeFileSync(path, '');
  else rmSync(path, { force: true });
};

const gone = async (what: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error('timed out');
    await Bun.sleep(50);
  }
};

beforeAll(async () => {
  gh = writeFakeGh(join(root, 'bin'), join(root, 'gh-repos'), { login: LOGIN });
  await bareRepository(gh.repos, LOGIN, 'pantry');
  await bareRepository(gh.repos, 'harbour-labs', 'tide-tables');
  // tide-tables is on this machine already: a project's folder, its origin on GitHub.
  const tide = join(work, 'tide-tables');
  mkdirSync(tide, { recursive: true });
  await run(['git', 'init', '-q', '-b', 'main'], tide);
  await run(
    ['git', 'remote', 'add', 'origin', 'https://github.com/harbour-labs/tide-tables.git'],
    tide,
  );
  projectForFolder(db, tide);
  mkdirSync(join(work, 'shop'), { recursive: true });
  projectForFolder(db, join(work, 'shop'));
  for (const method of ['log', 'warn', 'error'] as const) {
    spies.push(
      spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      }),
    );
  }
  base = serveBridge(access());
});

afterAll(() => {
  // Any clone still running stops with its bridge.
  for (const bridge of bridges) bridge.close();
  for (const server of servers) server.stop(true);
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
  // The files that run after this one share its console.
  for (const spy of spies) spy.mockRestore();
});

describe('a repository typed', () => {
  const hosts = ['github.com'];
  test('owner/name, host/owner/name, https and ssh URLs, .git optional, read as host, owner and name', () => {
    for (const typed of [
      'harbour-labs/tide-tables',
      'harbour-labs/tide-tables.git',
      'github.com/harbour-labs/tide-tables',
      'https://github.com/harbour-labs/tide-tables',
      'https://github.com/harbour-labs/tide-tables.git',
      'https://www.github.com/harbour-labs/tide-tables/',
      'https://github.com/harbour-labs/tide-tables/tree/main/src',
      'git@github.com:harbour-labs/tide-tables.git',
      'ssh://git@github.com/harbour-labs/tide-tables',
      '  harbour-labs/tide-tables  ',
    ]) {
      expect(parseRepository(typed, hosts)).toEqual({
        repository: {
          forge: 'github',
          host: 'github.com',
          owner: 'harbour-labs',
          name: 'tide-tables',
        },
        problem: null,
      });
    }
    expect(parseRepository('octo-garden/.github', hosts).repository?.name).toBe('.github');
    expect(
      parseRepository('ghe.example.com/team/tool', ['github.com', 'ghe.example.com']).repository,
    ).toEqual({ forge: 'github', host: 'ghe.example.com', owner: 'team', name: 'tool' });
    // owner/name goes to the one host gh is logged in to when github.com is not among them.
    expect(parseRepository('team/tool', ['ghe.example.com']).repository?.host).toBe(
      'ghe.example.com',
    );
  });

  test('whitespace, a leading dash, .., shell characters, bad names and hosts not logged in are refused', () => {
    const refused = (typed: string, hostsIn: string[] = hosts) => {
      const read = parseRepository(typed, hostsIn);
      expect(read.repository).toBeNull();
      return read.problem;
    };
    expect(refused('')).toContain('owner/name');
    expect(refused('harbour labs/tide')).toContain('no spaces');
    expect(refused('acme/x\nrm')).toContain('no spaces');
    expect(refused('-acme/x')).toContain('dash');
    expect(refused('acme/-x')).toContain('Not a repository name');
    expect(refused('acme/../x')).toContain('..');
    expect(refused('acme/x..y')).toContain('..');
    for (const typed of [
      'acme/x;rm',
      'acme/$(id)',
      'acme/`id`',
      'acme/x|y',
      "acme/x'",
      'acme/x&',
      'acme/x>y',
    ]) {
      expect(refused(typed)).toContain('only letters');
    }
    expect(refused('acme')).toContain('owner/name');
    expect(refused('a/b/c/d')).toContain('owner/name');
    expect(refused('ftp://github.com/a/b')).toContain('owner/name');
    expect(refused('https://evil.example.com/acme/x')).toBe(
      'gh is not logged in to evil.example.com: run gh auth login --hostname evil.example.com.',
    );
    expect(refused('acme/x', [])).toBe('gh is not logged in to github.com: run gh auth login.');
    expect(refused('_acme/x')).toContain('Not an account');
  });

  test('git progress, failures and tokens as they are read', () => {
    expect(progressOf('Receiving objects:  45% (9/20)')).toEqual({
      phase: 'Receiving objects',
      percent: 45,
    });
    expect(progressOf('remote: Counting objects: 100% (9/9), done.')).toEqual({
      phase: 'Counting objects',
      percent: 100,
    });
    expect(progressOf('remote: Enumerating objects: 13, done.')).toEqual({
      phase: 'Enumerating objects',
      percent: null,
    });
    expect(progressOf("Cloning into '/x'...")).toEqual({ phase: 'Cloning', percent: null });
    expect(progressOf('fatal: early EOF')).toBeNull();
    expect(
      failureOf(
        ['Receiving objects: 4%', 'error: RPC failed', 'fatal: early EOF'],
        128,
        'github.com',
      ),
    ).toBe('Early EOF');
    expect(
      failureOf(['To get started with GitHub CLI, please run:  gh auth login'], 4, 'github.com'),
    ).toBe('gh is not logged in to github.com: run gh auth login.');
    expect(failureOf([], 9, 'github.com')).toBe('gh exited with code 9.');
    expect(scrub(`https://x:${STUB_TOKEN}@github.com/a/b token ${STUB_TOKEN}`)).not.toContain(
      STUB_TOKEN,
    );
  });

  test('the endpoint: GitHub’s own spelling, whether it is the account’s, where it is already', async () => {
    const tide = await json<HostedRepositoryResponse>(
      `/github/repository?repository=${encodeURIComponent('https://github.com/Harbour-Labs/Tide-Tables.git')}`,
    );
    expect(tide.repository).toEqual({
      forge: 'github',
      host: 'github.com',
      owner: 'harbour-labs',
      name: 'tide-tables',
    });
    expect(tide.found?.private).toBe(false);
    expect(tide.problem).toBeNull();
    // An organisation of the account's: its own.
    expect(tide.own).toBe(true);
    expect(tide.here.map((h) => [h.path, h.project?.name])).toEqual([
      [join(work, 'tide-tables'), 'tide-tables'],
    ]);
    // The usual parent, where most known projects are; beside the copy already there.
    expect(tide.destination).toBe(join(work, 'tide-tables-2'));

    const pantry = await json<HostedRepositoryResponse>(
      '/github/repository?repository=mira-okafor/pantry',
    );
    expect(pantry.own).toBe(true);
    expect(pantry.found?.private).toBe(true);
    expect(pantry.here).toEqual([]);
    expect(pantry.destination).toBe(join(work, 'pantry'));

    const theirs = await json<HostedRepositoryResponse>(
      '/github/repository?repository=octo-garden/greenhouse',
    );
    expect(theirs.own).toBe(false);
    expect(theirs.found?.name).toBe('greenhouse');

    const missing = await json<HostedRepositoryResponse>(
      '/github/repository?repository=nobody/nothing',
    );
    expect(missing.found).toBeNull();
    expect(missing.problem).toBe(
      'github.com has no repository nobody/nothing, or this login cannot see it.',
    );

    const bad = await json<HostedRepositoryResponse>(
      `/github/repository?repository=${encodeURIComponent('acme/x; rm -rf ~')}`,
    );
    expect(bad.repository).toBeNull();
    expect(bad.problem).toContain('no spaces');
    // GitHub was asked read-only, with the token, at its own API only.
    expect(stub.requests.length).toBeGreaterThan(0);
    for (const r of stub.requests) {
      expect(r.url).toBe('https://api.github.com/graphql');
      expect(r.token).toBe(true);
      expect(r.query.trim().startsWith('query')).toBe(true);
    }
  });
});

describe('gh’s logins', () => {
  test('connected: as which account, on which host, through gh, with its scopes and protocol', async () => {
    const status = await json<HostedGitHubResponse>('/github');
    expect(status.cli).toBe(true);
    expect(status.problem).toBeNull();
    expect(status.parent).toBe(work);
    expect(status.accounts).toEqual([
      {
        forge: 'github',
        host: 'github.com',
        login: LOGIN,
        organizations: ['harbour-labs'],
        scopes: ['gist', 'read:org', 'repo', 'workflow'],
        privateRepositories: true,
        protocol: 'https',
        problem: null,
        fix: null,
      },
    ]);
  });

  test('logged out: what to run; without the repo scope: how to add it', async () => {
    flag('logged-out', true);
    clock += 60_000;
    try {
      const out = await json<HostedGitHubResponse>('/github');
      expect(out.accounts).toEqual([]);
      expect(out.problem).toBe('gh is not logged in to GitHub.');
      expect(out.fix).toBe('gh auth login');
      expect(await error(await api('/github/repositories'), 503)).toBe(
        'gh is not logged in to github.com: run gh auth login.',
      );
      expect(await error(await clone('mira-okafor/pantry', '~/Work/pantry-x'), 503)).toBe(
        'gh is not logged in to GitHub: run gh auth login.',
      );
    } finally {
      flag('logged-out', false);
    }
    writeFileSync(
      join(gh.dir, 'status.json'),
      JSON.stringify({
        hosts: {
          'github.com': [
            {
              state: 'success',
              active: true,
              host: 'github.com',
              login: LOGIN,
              scopes: 'gist, read:org',
              gitProtocol: 'ssh',
            },
          ],
        },
      }),
    );
    clock += 60_000;
    try {
      const [account] = (await json<HostedGitHubResponse>('/github')).accounts;
      expect(account?.privateRepositories).toBe(false);
      expect(account?.protocol).toBe('ssh');
      expect(account?.fix).toBe('gh auth refresh --scopes repo');
    } finally {
      unlinkSync(join(gh.dir, 'status.json'));
      clock += 60_000;
    }
  });

  test('gh not installed: said so, and nothing is cloned', async () => {
    const at = serveBridge(access({ gh: () => null }));
    const status = await json<HostedGitHubResponse>('/github', at);
    expect(status.cli).toBe(false);
    expect(status.accounts).toEqual([]);
    expect(status.problem).toBe('The GitHub CLI (gh) is not installed where Vitrine runs.');
    expect(status.fix).toBe(process.platform === 'darwin' ? 'brew install gh' : null);
    const why = await error(await clone('mira-okafor/pantry', '~/Work/pantry-y', at), 503);
    expect(why).toStartWith('The GitHub CLI (gh) is not installed where Vitrine runs');
    expect(existsSync(join(work, 'pantry-y'))).toBe(false);
  });
});

describe('the account’s repositories', () => {
  test('page by page, the most recently pushed first, private ones marked', async () => {
    const first = await json<HostedRepositoriesResponse>('/github/repositories?host=github.com');
    expect(first.host).toBe('github.com');
    expect(first.total).toBe(3);
    expect(first.repositories.map((r) => [`${r.owner}/${r.name}`, r.private])).toEqual([
      ['mira-okafor/pantry', true],
      ['harbour-labs/tide-tables', false],
    ]);
    expect(first.repositories[0]?.pushedAt).toBeGreaterThan(first.repositories[1]?.pushedAt ?? 0);
    expect(first.next).toBe('cursor-2');
    const second = await json<HostedRepositoriesResponse>(
      `/github/repositories?after=${first.next}`,
    );
    expect(second.repositories.map((r) => r.name)).toEqual(['lighthouse']);
    expect(second.next).toBeNull();
  });

  test('refused: a page that is no cursor, a host gh is not logged in to, no login to read with', async () => {
    expect(
      await error(await api(`/github/repositories?after=${encodeURIComponent(';rm')}`), 400),
    ).toBe('Not a page of repositories.');
    expect(await error(await api('/github/repositories?host=ghe.example.com'), 503)).toBe(
      'gh is not logged in to ghe.example.com: run gh auth login --hostname ghe.example.com.',
    );
    const at = serveBridge(access({ credentials: stubCredentials([]) }));
    expect(await error(await api('/github/repositories', {}, at), 503)).toBe(
      'Vitrine has no GitHub login for github.com: run gh auth login.',
    );
  });
});

describe('the folder to clone into', () => {
  const check = (path: string) =>
    json<HostedCloneDestination>(`/clones/destination?path=${encodeURIComponent(path)}`);

  test('a new folder in the usual place, ~/ read as the home folder', async () => {
    expect(await check('~/Work/pantry')).toEqual({
      path: join(work, 'pantry'),
      makes: null,
      empty: false,
      problem: null,
    });
  });

  test('an empty folder is taken; one missing parent is made, two are not', async () => {
    mkdirSync(join(work, 'empty'), { recursive: true });
    expect(checkDestination(join(work, 'empty'))).toEqual({
      path: join(work, 'empty'),
      makes: null,
      empty: true,
      problem: null,
    });
    expect(checkDestination('~/Code/pantry')).toEqual({
      path: join(home, 'Code', 'pantry'),
      makes: join(home, 'Code'),
      empty: false,
      problem: null,
    });
    expect(checkDestination('~/Code/oss/pantry').problem).toBe(
      `${join(home, 'Code')} does not exist: only one missing folder is made.`,
    );
  });

  test('the real path of the parent counts; a link as the destination is refused', () => {
    symlinkSync(work, join(home, 'w'));
    expect(checkDestination('~/w/pantry').path).toBe(join(work, 'pantry'));
    symlinkSync(join(root, 'elsewhere'), join(work, 'link'));
    expect(checkDestination('~/Work/link').problem).toBe(
      `${join(work, 'link')} is a symbolic link.`,
    );
  });

  test('refused: not empty, a file, inside a repository, a temporary folder, not absolute', () => {
    expect(checkDestination('~/Work/tide-tables').problem).toBe(
      `${join(work, 'tide-tables')} already exists and is not empty.`,
    );
    writeFileSync(join(work, 'notes.txt'), 'x');
    expect(checkDestination('~/Work/notes.txt').problem).toBe(
      `${join(work, 'notes.txt')} is a file.`,
    );
    expect(checkDestination('~/Work/tide-tables/vendor/x').problem).toBe(
      `${join(work, 'tide-tables', 'vendor', 'x')} would be inside the git repository at ${join(work, 'tide-tables')}.`,
    );
    expect(checkDestination('~/Work/tide-tables/vendor').problem).toBe(
      `${join(work, 'tide-tables', 'vendor')} would be inside the git repository at ${join(work, 'tide-tables')}.`,
    );
    const temp = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-clone-elsewhere-')));
    try {
      expect(checkDestination(join(temp, 'pantry')).problem).toBe(
        `${join(temp, 'pantry')} is in a temporary folder: repositories are not cloned there.`,
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
    expect(checkDestination('Work/pantry').problem).toBe(
      'Type an absolute path, or one starting with ~/.',
    );
    expect(checkDestination('').problem).toBe('Type the folder to clone into.');
    expect(checkDestination('/').problem).toBe('Choose a folder to clone into.');
  });
});

describe('the clone', () => {
  test('streams git’s progress and lands the repository in the folder, nothing else left', async () => {
    flag('slow', true);
    const res = await clone('mira-okafor/pantry', '~/Work/pantry');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    const events = await new Events(res).all();
    flag('slow', false);
    const dest = join(work, 'pantry');
    expect(events[0]).toMatchObject({ t: 'started', path: dest, makes: null });
    const phases = events.flatMap((e) => (e.t === 'progress' ? [e.phase] : []));
    expect(phases).toContain('Receiving objects');
    expect(phases).toContain('Resolving deltas');
    expect(events.some((e) => e.t === 'progress' && e.percent === 100)).toBe(true);
    expect(events.at(-1)).toEqual({ t: 'done', path: dest });
    expect(readFileSync(join(dest, 'README.md'), 'utf8')).toBe('# pantry\n');
    expect(await run(['git', 'remote', 'get-url', 'origin'], dest)).toBe(
      `file://${join(gh.repos, LOGIN, 'pantry.git')}`,
    );
    expect(hidden(work)).toEqual([]);
    expect(existsSync(state) ? readdirSync(state) : []).toEqual([]);
    // gh ran with git's progress, no submodules, nothing that could ask.
    const call = readFileSync(join(gh.dir, 'calls.log'), 'utf8').trim().split('\n').at(-1) ?? '';
    expect(call).toMatch(
      /^mira-okafor\/pantry \S+\/\.pantry\.vitrine-clone-[a-f0-9]{12} --progress --no-recurse-submodules$/,
    );
    const env = readFileSync(join(gh.dir, 'clone.env'), 'utf8');
    expect(env).toContain('GH_PROMPT_DISABLED=1');
    expect(env).toContain('GIT_TERMINAL_PROMPT=0');
    expect(env).not.toContain(STUB_TOKEN);
  });

  test('a failed clone says why and leaves nothing at the destination', async () => {
    const res = await clone('harbour-labs/lighthouse', '~/Work/lighthouse');
    const events = await new Events(res).all();
    expect(events.at(-1)).toEqual({
      t: 'failed',
      error:
        "GraphQL: Could not resolve to a Repository with the name 'harbour-labs/lighthouse'. (repository)",
    });
    expect(existsSync(join(work, 'lighthouse'))).toBe(false);
    expect(hidden(work)).toEqual([]);
  });

  test('failing half-way: the part written and the parent made for it are removed', async () => {
    flag('fail-midway', true);
    try {
      const events = await new Events(await clone('mira-okafor/pantry', '~/Fresh/pantry')).all();
      expect(events[0]).toMatchObject({ t: 'started', makes: join(home, 'Fresh') });
      expect(events.at(-1)).toEqual({ t: 'failed', error: 'Early EOF' });
      expect(existsSync(join(home, 'Fresh'))).toBe(false);
    } finally {
      flag('fail-midway', false);
    }
  });

  test('cancel stops gh and git and cleans up; so does closing the stream', async () => {
    flag('hang', true);
    try {
      const events = new Events(await clone('mira-okafor/pantry', '~/Work/pantry-hang'));
      const started = await events.next((e) => e.t === 'started');
      if (started?.t !== 'started') throw new Error('not started');
      // The fake has written part of the folder by the time it reports receiving.
      await events.next((e) => e.t === 'progress' && e.phase === 'Receiving objects');
      await gone(() => existsSync(join(gh.dir, 'hang.pid')));
      const pid = Number(readFileSync(join(gh.dir, 'hang.pid'), 'utf8'));
      expect(hidden(work)).toHaveLength(1);
      // A second clone into the same folder meanwhile is refused.
      expect(await error(await clone('mira-okafor/pantry', '~/Work/pantry-hang'), 409)).toBe(
        `A clone into ${join(work, 'pantry-hang')} is already running.`,
      );
      expect((await api(`/clones/${started.id}`, { method: 'DELETE' })).status).toBe(200);
      expect(await events.next((e) => e.t !== 'progress')).toEqual({ t: 'cancelled' });
      expect(hidden(work)).toEqual([]);
      expect(existsSync(join(work, 'pantry-hang'))).toBe(false);
      expect(() => process.kill(pid, 0)).toThrow();
      expect((await api(`/clones/${started.id}`, { method: 'DELETE' })).status).toBe(404);
      unlinkSync(join(gh.dir, 'hang.pid'));

      // The page going away closes the stream: the clone stops all the same.
      const abort = new AbortController();
      const res = await fetch(`${base}/api/hosted-sessions/clones`, {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': TOKEN },
        body: JSON.stringify({
          repository: 'mira-okafor/pantry',
          destination: '~/Work/pantry-gone',
        }),
      });
      await new Events(res).next((e) => e.t === 'progress' && e.phase === 'Receiving objects');
      await gone(() => hidden(work).length === 1);
      abort.abort();
      await gone(() => hidden(work).length === 0);
      expect(existsSync(join(work, 'pantry-gone'))).toBe(false);
    } finally {
      flag('hang', false);
    }
  });

  test('too long, or too long quiet: stopped, said so, nothing left', async () => {
    flag('hang', true);
    try {
      const repository = {
        forge: 'github' as const,
        host: 'github.com',
        owner: LOGIN,
        name: 'pantry',
      };
      for (const [options, said] of [
        [{ timeoutMs: 1200 }, 'The clone took longer than 1 second and was stopped.'],
        [{ quietMs: 700 }, 'Nothing came from the clone for 1 second, so it was stopped.'],
      ] as const) {
        const clones = new Clones({ stateDir: state, ...options });
        const path = join(work, 'pantry-slow');
        const res = new Response(
          clones.start({
            tool: GH,
            command: gh.path,
            repository,
            destination: { path, makes: null },
          }),
        );
        const events = await new Events(res).all();
        expect(events.at(-1)).toEqual({
          t: 'failed',
          error: `${said} Nothing was left at ${path}.`,
        });
        expect(hidden(work)).toEqual([]);
        expect(existsSync(path)).toBe(false);
      }
    } finally {
      flag('hang', false);
    }
  });

  test('refused before anything runs: a bad repository, a bad folder, nothing given', async () => {
    expect(await error(await clone('acme/x;id', '~/Work/x'), 400)).toContain('only letters');
    expect(await error(await clone('mira-okafor/pantry', '~/Work/tide-tables'), 400)).toBe(
      `${join(work, 'tide-tables')} already exists and is not empty.`,
    );
    expect(await error(await clone('', '~/Work/x'), 400)).toBe(
      'expected { repository, destination }',
    );
    expect(readFileSync(join(gh.dir, 'calls.log'), 'utf8')).not.toContain('acme');
  });

  test('what a stopped server left is removed at the next start; nothing else is touched', async () => {
    mkdirSync(state, { recursive: true });
    const left = join(work, '.left.vitrine-clone-0123456789ab');
    mkdirSync(join(left, '.git'), { recursive: true });
    writeFileSync(
      join(state, '0123456789ab.json'),
      JSON.stringify({
        id: '0123456789ab',
        path: join(work, 'left'),
        temp: left,
        makes: null,
        pid: null,
      }),
    );
    // A note naming a folder that is no clone's is dropped, the folder left alone.
    writeFileSync(
      join(state, 'bad.json'),
      JSON.stringify({
        path: join(work, 'shop2'),
        temp: join(work, 'shop'),
        makes: null,
        pid: null,
      }),
    );
    access();
    expect(existsSync(left)).toBe(false);
    expect(existsSync(join(work, 'shop'))).toBe(true);
    expect(readdirSync(state)).toEqual([]);
    expect(await new Clones({ stateDir: state }).sweep()).toBe(0);
  });

  test('a refusal is a CloneError with the status it answers', () => {
    expect(new CloneError('x', 503).status).toBe(503);
  });
});

test('no token in any answer or log line', () => {
  expect(answered.length).toBeGreaterThan(10);
  for (const text of [...answered, ...logged]) expect(text).not.toContain(STUB_TOKEN);
});
