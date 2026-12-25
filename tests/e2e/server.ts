// The server the end-to-end test runs against: a freshly seeded store in a
// temporary folder, Claude Code's folder and the home folder pointed inside
// it, and no provider sync. GitHub and Jira are fakes (tests/github-stub.ts, tests/jira-stub.ts). Playwright's webServer starts it (see
// playwright.config.ts) with VITRINE_PORT set; it removes the folder on exit.
//
// The helper and the master answer through stand-ins for the Agent SDK (tests/e2e/helper-sdk.ts,
// tests/e2e/master-sdk.ts).
//
// Icons are fetched from a stand-in for the npm CDN on a port of its own, never from esm.sh.
//
// It also runs a session daemon on that store, whose terminals run a fake
// `claude` (tests/sessions-env.ts), with /bin/sh as the login shell, so the Sessions page has
// real terminals; its notifications go to a file, never to the desktop.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFakeBw } from '../bw-stub.ts';
import { startFakeComposio } from '../composio-stub.ts';
import { fakeIconCdn } from '../fake-icon-cdn.ts';
import { bareRepository, stubCredentials, stubGitHub, writeFakeGh } from '../github-stub.ts';
import { startFakeJira } from '../jira-stub.ts';
import { FAKE_SDK, MAIN, writeFakeClaude } from '../sessions-env.ts';
import { COMPOSIO_KEY, GITHUB, TICKET_SEARCH } from './fixture.ts';
import { seed } from './seed.ts';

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
const seeded = await seed(root, { pid: holder.pid });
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
  VITRINE_AWAKE_BIN: join(root, 'fake-caffeinate'),
  VITRINE_PMSET_BIN: join(root, 'fake-pmset'),
  VITRINE_SIPS_BIN: join(root, 'fake-sips'),
  // Where a session that runs elsewhere runs: the process table a spec writes to ps-table, else
  // none (only "Running elsewhere" is known), never this machine's own.
  VITRINE_PS_BIN: join(root, 'fake-ps'),
  // The heavy slot's automatic count reads this machine, not the one running the specs: one slot.
  VITRINE_SLOT_MACHINE: '16,4,6',
  // The scheduler's clock (docs/scheduling.md): a tick every half second, and moved forward by
  // what a spec writes to clock-skew (milliseconds), never by waiting.
  VITRINE_SCHEDULER_TICK_MS: '500',
  VITRINE_TEST_CLOCK: join(root, 'clock-skew'),
  FAKE_BUN: process.execPath,
  FAKE_MAIN: MAIN,
});
const daemon = Bun.spawn([process.execPath, MAIN, 'session', 'daemon'], {
  env: { ...process.env, VITRINE_SESSIONS_SCAN_MS: '300' },
  stdout: 'inherit',
  stderr: 'inherit',
});

// GitHub, faked: a gh that clones from bare repositories here (printing git's progress for about
// two seconds), and GitHub's answers stubbed (tests/github-stub.ts). Nothing talks to github.com.
const fakeGh = writeFakeGh(join(root, 'gh-bin'), join(root, 'gh-repos'), { login: GITHUB.login });
writeFileSync(join(fakeGh.dir, 'slow'), '');
for (const r of [...GITHUB.repositories, ...GITHUB.others]) {
  if (r.name !== GITHUB.failing) await bareRepository(fakeGh.repos, r.owner, r.name);
}
// Vaultwarden, faked: a bw on PATH that answers from a fixture (tests/fake-bw.ts), so the vault
// page's Vaultwarden part never runs the machine's own bw (vault.e2e.ts).
const fakeBw = writeFakeBw(join(root, 'bw'));
process.env.PATH = `${fakeBw.dir}:${fakeGh.dir}:${process.env.PATH ?? ''}`;
const github = stubGitHub({
  login: GITHUB.login,
  organizations: [...GITHUB.organizations],
  repositories: [...GITHUB.repositories],
  others: [...GITHUB.others],
  issues: [...TICKET_SEARCH.github],
});

// Jira, faked: a small server on this machine (tests/jira-stub.ts), connected as Settings connects
// a site (connections.json, mode 0600). Nothing talks to a real Jira site.
const jira = startFakeJira({
  email: TICKET_SEARCH.jira.email,
  token: TICKET_SEARCH.jira.token,
  account: TICKET_SEARCH.jira.account,
  issues: TICKET_SEARCH.jira.issues.map((i) => ({ ...i })),
});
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
// Composio, faked (tests/composio-stub.ts): its client is pointed here. The setting stays off and
// no key is kept until a spec adds one (tests/e2e/composio.e2e.ts); nothing reaches Composio.
const composio = startFakeComposio({ key: COMPOSIO_KEY });
process.env.VITRINE_COMPOSIO_API = composio.url;

// Imported only now: the store's paths come from the environment set above.
const { serve } = await import('../../src/server/serve.ts');
const { fakeHelperSdk } = await import('./helper-sdk.ts');
const { fakeMasterSdk } = await import('./master-sdk.ts');
const running = serve({
  github: { credentials: stubCredentials(), fetch: github.fetch, gh: () => fakeGh.path },
  // The helper's model is a few rules (tests/e2e/helper-sdk.ts); no claude runs for it.
  helper: {
    sdk: async () => fakeHelperSdk,
    claude: async () => ({ ok: true, path: '/bin/false', version: '9.9.9' }),
  },
  // The master's too (tests/e2e/master-sdk.ts); its acts reach the e2e daemon for real.
  master: {
    sdk: async () => fakeMasterSdk,
    claude: async () => ({ ok: true, path: '/bin/false', version: '9.9.9' }),
  },
});

/** Waits for `promise`, at most `ms` (the timer also keeps the process alive meanwhile). */
const atMost = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.catch((error: unknown) => console.error(error)), Bun.sleep(ms)]);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    holder.kill();
    daemon.kill('SIGTERM');
    jira.stop();
    // Playwright waits 5 s. The server's stop does not settle while a terminal's WebSocket was
    // open, and the daemon ends its terminals first: neither is waited for longer than 3 s.
    Promise.all([atMost(running.stop(), 3000), atMost(daemon.exited, 3000)]).then(() => {
      if (daemon.exitCode === null) daemon.kill('SIGKILL');
      // A terminal's program may still be writing into the folder as it goes: try again.
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          rmSync(root, { recursive: true, force: true });
          break;
        } catch (error) {
          if (attempt === 4) console.error(`vitrine e2e: could not remove ${root}:`, error);
          Bun.sleepSync(100);
        }
      }
      process.exit(0);
    });
  });
}
