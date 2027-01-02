// The server the end-to-end tests run against: a freshly seeded store in a
// temporary folder, Claude Code's folder and the home folder pointed inside
// it, and no provider sync. GitHub and Jira are fakes (tests/github-stub.ts, tests/jira-stub.ts). Playwright's webServer starts it (see
// playwright.config.ts) with VITRINE_PORT set; it removes the folder on exit.
//
// The seeded folder is kept as a template. The web server (app-server.ts) and the session daemon
// run on a copy of it at the path it was seeded at, and each spec file asks for a new copy with both
// started anew before its first test: `POST /reset` on a port of this process's own
// (VITRINE_E2E_CONTROL_PORT, reset.ts). `GET /ready` there answers 200 once both answer, and
// `POST /jira` makes the fake Jira fail or know more issues until the next reset (jira.ts), and
// `POST /github-projects` links GitHub Projects or takes the right to read them (github-projects.ts). This
// process keeps what outlives a reset: the ports, the template, the fake Jira (its address is in
// the seeded connections), the icon CDN and the process the seeded live sessions name.
//
// Icons are fetched from a stand-in for the npm CDN on a port of its own, never from esm.sh.
//
// The session daemon's terminals run a fake
// `claude` (tests/sessions-env.ts), with /bin/sh as the login shell, so the Sessions page has
// real terminals; its notifications go to a file, never to the desktop.
import { mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { socketPath } from '../../src/daemon/paths.ts';
import type { HostedSessionsResponse } from '../../src/shared/types.ts';
import { writeFakeBw } from '../bw-stub.ts';
import { fakeIconCdn } from '../fake-icon-cdn.ts';
import { bareRepository, writeFakeGh } from '../github-stub.ts';
import { type FakeIssue, startFakeJira } from '../jira-stub.ts';
import { FAKE_SDK, MAIN, writeFakeClaude } from '../sessions-env.ts';
import { GITHUB, TICKET_SEARCH } from './fixture.ts';
import type { GitHubProjectsState } from './github-projects.ts';
import type { JiraState } from './jira.ts';
import { Restorable } from './restorable.ts';
import { seed } from './seed.ts';

const port = Number(process.env.VITRINE_PORT);
const host = process.env.VITRINE_HOST;
if (!port || !host)
  throw new Error('VITRINE_HOST and VITRINE_PORT are not set: Playwright sets them');
const controlPort = Number(process.env.VITRINE_E2E_CONTROL_PORT) || 0;
delete process.env.VITRINE_E2E_CONTROL_PORT;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-e2e-')));
// Nothing reads the real ~/.claude, git settings or command line logins.
process.env.HOME = root;
process.env.VITRINE_PROVIDER_SYNC = 'off';
process.env.VITRINE_TOKEN_HELPERS = 'off';
process.env.VITRINE_CLASSIFIER_MODEL = 'off';
// The seeded live sessions name this process: alive while the server runs, and not the
// daemon's ancestor (the server is), so a hosted session's hooks never take it for a claude
// started inside a seeded session (nestedSession) and stay quiet.
const holder = Bun.spawn(['sleep', '86400'], { stdout: 'ignore', stderr: 'ignore' });
process.on('exit', () => holder.kill());
// Jira, faked: a small server on this machine (tests/jira-stub.ts), connected as Settings connects
// a site (connections.json, mode 0600). Nothing talks to a real Jira site. It outlives a reset, which
// takes back what a spec changed of it (`POST /jira`, jira.ts).
const jiraSeeded = (): FakeIssue[] => TICKET_SEARCH.jira.issues.map((i) => ({ ...i }));
const jiraIssues = jiraSeeded();
function setJira({ fail = null, issues = [] }: JiraState): void {
  jira.fail = fail;
  jiraIssues.splice(0, jiraIssues.length, ...jiraSeeded(), ...issues);
}
const jira = startFakeJira({
  email: TICKET_SEARCH.jira.email,
  token: TICKET_SEARCH.jira.token,
  account: TICKET_SEARCH.jira.account,
  issues: jiraIssues,
});
// The tickets the sessions name are of that site.
const seeded = await seed(root, { pid: holder.pid, jira: jira.url });
// Claude Code was told to trust the shop: Ask runs only in such a folder (src/server/ask.ts).
writeFileSync(
  join(seeded.claude, '.claude.json'),
  JSON.stringify({ projects: { [realpathSync(seeded.repo)]: { hasTrustDialogAccepted: true } } }),
);
console.log(`vitrine e2e: seeded ${root}${seeded.videoMade ? '' : ' (stored clip, no ffmpeg)'}`);

// Hosted sessions: the daemon and the terminals it starts see this environment.
const fakeClaude = join(root, 'fake-claude');
writeFakeClaude(fakeClaude);
writeFileSync(
  join(root, 'fake-ps'),
  `#!/bin/sh\nexec cat "${join(root, 'ps-table')}" 2>/dev/null\n`,
  {
    mode: 0o755,
  },
);
// Remote access's way in, faked: a tailscale in the state a spec writes to tailscale-state
// (absent: signed out; running, stopped, no-https, tagged, or taken: port 443 served by something
// else), keeping what `serve --bg` serves in tailscale-serve.json until the off form removes it.
// The real one never runs here (tests/e2e/remote.e2e.ts).
writeFileSync(
  join(root, 'fake-tailscale'),
  `#!/bin/sh
dir='${root}'
state=$(cat "$dir/tailscale-state" 2>/dev/null || echo signed-out)
name=mac.example.ts.net
self='"Self":{"DNSName":"'$name'.","UserID":7'
user='"User":{"7":{"LoginName":"someone@github"}}'
case "$1 $2" in
  "status --json")
    case "$state" in
      signed-out) echo '{"BackendState":"NeedsLogin"}'; exit 1 ;;
      stopped) echo '{"BackendState":"Stopped"}' ;;
      no-https) echo '{"BackendState":"Running","CertDomains":[],'"$self"'},'"$user"'}' ;;
      tagged) echo '{"BackendState":"Running","CertDomains":["'$name'"],'"$self"',"Tags":["tag:server"]},'"$user"'}' ;;
      *) echo '{"BackendState":"Running","CertDomains":["'$name'"],'"$self"'},'"$user"'}' ;;
    esac ;;
  "serve status")
    if [ "$state" = taken ]; then
      echo '{"TCP":{"443":{"HTTPS":true}},"Web":{"'$name':443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}'
    elif [ -f "$dir/tailscale-serve.json" ]; then cat "$dir/tailscale-serve.json"
    else echo '{}'; fi ;;
  "serve --bg")
    printf '{"TCP":{"443":{"HTTPS":true}},"Web":{"%s:443":{"Handlers":{"/":{"Proxy":"%s"}}}}}\\n' "$name" "$4" > "$dir/tailscale-serve.json" ;;
  "serve --https=443") rm -f "$dir/tailscale-serve.json" ;;
  *) echo 'fake: not run' >&2; exit 2 ;;
esac
`,
  { mode: 0o755 },
);
// Keep this Mac awake's hold, faked: a program that takes caffeinate's arguments (-i -w <pid>),
// writes them to caffeinate-args and waits while that process lives, as caffeinate does; and a
// pmset that says mains power. The real caffeinate never starts here (tests/e2e/settings.e2e.ts).
writeFileSync(
  join(root, 'fake-caffeinate'),
  `#!/bin/sh\necho "$@" > '${join(root, 'caffeinate-args')}'\nwhile kill -0 "$3" 2>/dev/null; do sleep 1; done\n`,
  { mode: 0o755 },
);
// ...and an ioreg that says nothing: no page here reads the real machine's idle time (docs/machine.md).
writeFileSync(join(root, 'fake-ioreg'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
writeFileSync(join(root, 'fake-pmset'), `#!/bin/sh\necho "Now drawing from 'AC Power'"\n`, {
  mode: 0o755,
});
// An iPhone's photo becomes a JPEG (src/core/heic.ts): here one of a few bytes.
writeFileSync(
  join(root, 'fake-sips'),
  `#!/bin/sh\nfor out in "$@"; do :; done\nprintf '\\377\\330\\377\\340' > "$out"\n`,
  { mode: 0o755 },
);
// VITRINE_ROOT goes too: a run started from a terminal of an installed Vitrine inherits that
// install's root, and the page served would be the install's build, not this checkout's.
for (const key of Object.keys(process.env)) {
  if (
    key.startsWith('HERDR_') ||
    key === 'CLAUDECODE' ||
    key.startsWith('CLAUDE_CODE_') ||
    key === 'VITRINE_ROOT'
  ) {
    delete process.env[key];
  }
}
Object.assign(process.env, {
  VITRINE_SESSION_SHELL: '/bin/sh',
  VITRINE_SESSION_CLAUDE: fakeClaude,
  VITRINE_SESSION_SDK: FAKE_SDK,
  VITRINE_NOTIFY_LOG: join(root, 'notify.log'),
  VITRINE_HERDR_BIN: join(root, 'no-herdr'),
  VITRINE_TAILSCALE_BIN: join(root, 'fake-tailscale'),
  // A second Vitrine on this machine may be linked with this one (tests/e2e/computers.e2e.ts).
  VITRINE_LINK_LOOPBACK: '1',
  VITRINE_COMPUTER_NAME: 'First',
  VITRINE_AWAKE_BIN: join(root, 'fake-caffeinate'),
  VITRINE_PMSET_BIN: join(root, 'fake-pmset'),
  VITRINE_IOREG_BIN: join(root, 'fake-ioreg'),
  VITRINE_SIPS_BIN: join(root, 'fake-sips'),
  // Where a session that runs elsewhere runs: the process table a spec writes to ps-table, else
  // none (only "Running elsewhere" is known), never this machine's own.
  VITRINE_PS_BIN: join(root, 'fake-ps'),
  // The heavy slot's automatic count reads this machine, not the one running the specs: one slot.
  VITRINE_SLOT_MACHINE: '16,4,6',
  // How loaded this machine is: quiet, or what a spec writes to machine-load-now (load.e2e.ts),
  // never the load of the machine running the specs. Four readings a second shorten every window.
  VITRINE_TEST_LOAD: join(root, 'machine-load-now'),
  VITRINE_LOAD_SAMPLE_MS: '250',
  // The scheduler's clock (docs/scheduling.md): a tick every half second, and moved forward by
  // what a spec writes to clock-skew (milliseconds), never by waiting.
  VITRINE_SCHEDULER_TICK_MS: '500',
  VITRINE_TEST_CLOCK: join(root, 'clock-skew'),
  FAKE_BUN: process.execPath,
  FAKE_MAIN: MAIN,
});
// The daemon's environment: this one, before the fakes below are put on PATH for the server.
const daemonEnv = { ...process.env, VITRINE_SESSIONS_SCAN_MS: '300' };

// GitHub, faked: a gh that clones from bare repositories here (printing git's progress for about
// two seconds), and GitHub's answers stubbed in app-server.ts (tests/github-stub.ts). Nothing talks
// to github.com.
const fakeGh = writeFakeGh(join(root, 'gh-bin'), join(root, 'gh-repos'), { login: GITHUB.login });
writeFileSync(join(fakeGh.dir, 'slow'), '');
for (const r of [...GITHUB.repositories, ...GITHUB.others]) {
  if (r.name !== GITHUB.failing) await bareRepository(fakeGh.repos, r.owner, r.name);
}
// Vaultwarden, faked: a bw on PATH that answers from a fixture (tests/fake-bw.ts), so the vault
// page's Vaultwarden part never runs the machine's own bw (vault.e2e.ts).
const fakeBw = writeFakeBw(join(root, 'bw'));
process.env.PATH = `${fakeBw.dir}:${fakeGh.dir}:${process.env.PATH ?? ''}`;

// The fake GitHub lives in the web server's process (app-server.ts), which a reset starts anew: what a
// spec says of its Projects is a file beside the folder, and a reset takes it back.
const projectsFile = `${root}.github-projects.json`;
const setGitHubProjects = ({ right = true, open = 0, linked = [] }: GitHubProjectsState): void =>
  writeFileSync(projectsFile, JSON.stringify({ right, open, linked, repo: 'example/shop' }));
setGitHubProjects({});
// Settings' Test connection reaches it over plain http on this machine.
process.env.VITRINE_TEST_JIRA_HTTP = '1';
writeFileSync(
  join(seeded.home, 'connections.json'),
  `${JSON.stringify({
    version: 1,
    jira: [
      {
        url: jira.url,
        email: TICKET_SEARCH.jira.email,
        token: TICKET_SEARCH.jira.token,
        account: TICKET_SEARCH.jira.account,
        connectedAt: Date.now(),
      },
    ],
  })}\n`,
  { mode: 0o600 },
);
// A GitLab login from secrets.env, for Settings' Connections to list with where it comes from.
// Nothing asks gitlab.example.com: the e2e server runs no provider sync.
writeFileSync(
  join(seeded.home, 'secrets.env'),
  'VITRINE_GITLAB_URL=https://gitlab.example.com\nVITRINE_GITLAB_TOKEN=glpat-e2eFakeGitLabToken0123\n',
  { mode: 0o600 },
);
// Icons come from a stand-in for the npm CDN (tests/fake-icon-cdn.ts): nothing reaches esm.sh.
const iconCdn = fakeIconCdn();
process.env.VITRINE_ICON_CDN = iconCdn.url;

// Everything above is in the folder now, and no program has run on it: the template.
const template = `${root}.seed`;
renameSync(root, template);

const app = `http://${host}:${port}`;
/** Whether the web server answers, and the session daemon through it. */
async function answers(): Promise<boolean> {
  const get = async (path: string, headers: Record<string, string> = {}): Promise<unknown> => {
    const res = await fetch(`${app}${path}`, {
      headers: { ...headers, connection: 'close' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`${path} answers ${res.status}`);
    return res.json();
  };
  await get('/api/sessions');
  const { token } = (await get('/api/hosted-sessions/token')) as { token: string };
  const hosted = await get('/api/hosted-sessions', { 'X-Vitrine-Token': token });
  return (hosted as HostedSessionsResponse).daemon;
}

/** Whether nothing listens on the web server's port, asked by taking it for a moment. */
function portFree(): boolean {
  try {
    Bun.listen({ hostname: host ?? '', port, socket: { data() {} } }).stop(true);
    return true;
  } catch {
    return false;
  }
}

const server = new Restorable({
  root,
  template,
  programs: [
    {
      name: 'the session daemon',
      argv: [process.execPath, MAIN, 'session', 'daemon'],
      env: daemonEnv,
    },
    {
      name: 'the web server',
      argv: [process.execPath, join(import.meta.dir, 'app-server.ts')],
      env: {
        ...process.env,
        VITRINE_E2E_GH: fakeGh.path,
        VITRINE_E2E_GITHUB_PROJECTS: projectsFile,
      },
    },
  ],
  answers,
  released: portFree,
  // On a Mac the socket is in the temp directory (src/daemon/paths.ts); a killed daemon leaves it.
  tidy: () => rmSync(socketPath(), { force: true }),
  log: (line) => console.error(`vitrine e2e: ${line}`),
});

const control = Bun.serve({
  hostname: '127.0.0.1',
  port: controlPort,
  // Seconds a reset may take before its caller is let go: its own limits are shorter.
  idleTimeout: 60,
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === '/ready') return new Response(null, { status: server.ready ? 200 : 503 });
    if (pathname === '/jira' && req.method === 'POST') {
      setJira((await req.json()) as JiraState);
      return new Response(null, { status: 204 });
    }
    if (pathname === '/github-projects' && req.method === 'POST') {
      setGitHubProjects((await req.json()) as GitHubProjectsState);
      return new Response(null, { status: 204 });
    }
    if (pathname !== '/reset' || req.method !== 'POST') {
      return new Response('POST /reset, POST /jira, POST /github-projects or GET /ready', {
        status: 404,
      });
    }
    try {
      setJira({});
      setGitHubProjects({});
      const took = await server.reset();
      const { stop, copy, start } = took;
      console.log(
        took.reused
          ? 'vitrine e2e: reset: nothing has used the seeded state yet'
          : `vitrine e2e: reset in ${stop + copy + start} ms (stop ${stop}, copy ${copy}, start ${start})`,
      );
      return Response.json(took);
    } catch (error) {
      console.error('vitrine e2e: the reset failed:', error);
      return new Response(String(error), { status: 500 });
    }
  },
});
console.log(`vitrine e2e: control on ${control.url.origin}`);

/** Ends everything and removes the folders. Playwright waits 5 s; a program is given 3. */
async function finish(code: number): Promise<never> {
  try {
    await server.close();
  } catch (error) {
    console.error('vitrine e2e:', error);
  }
  jira.stop();
  iconCdn.stop();
  rmSync(projectsFile, { force: true });
  process.exit(code);
}

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    void finish(0);
  });
}

try {
  await server.start();
} catch (error) {
  if (!stopping) {
    stopping = true;
    console.error('vitrine e2e: the server did not start:', error);
    await finish(1);
  }
}
