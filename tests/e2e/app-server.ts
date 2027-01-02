// The web server of the e2e server (server.ts), a process of its own so that a reset gives it a
// new memory: the product's `serve()` with GitHub, Composio, the helper's model and the master's
// faked. server.ts starts it with the environment it needs, and stops it with SIGTERM.
//
// The helper, the master and the prompt audit answer through stand-ins for the Agent SDK
// (tests/e2e/helper-sdk.ts, tests/e2e/master-sdk.ts, tests/e2e/audit-sdk.ts).
import { startFakeComposio } from '../composio-stub.ts';
import type { StubProjects } from '../github-projects.ts';
import { stubCredentials, stubGitHub } from '../github-stub.ts';
import { COMPOSIO_KEY, GITHUB, TICKET_BOARD_SEED, TICKET_SEARCH } from './fixture.ts';

const gh = process.env.VITRINE_E2E_GH;
if (!gh) throw new Error('VITRINE_E2E_GH is not set: server.ts starts this');

// Which GitHub Projects are linked, as the last spec set it (github-projects.ts): read anew for each
// question, since it may change while this runs.
const projectsFile = process.env.VITRINE_E2E_GITHUB_PROJECTS;
if (!projectsFile) throw new Error('VITRINE_E2E_GITHUB_PROJECTS is not set: server.ts starts this');
const projects = (): Promise<StubProjects> => Bun.file(projectsFile).json();

const github = stubGitHub({
  login: GITHUB.login,
  organizations: [...GITHUB.organizations],
  repositories: [...GITHUB.repositories],
  others: [...GITHUB.others],
  issues: [...TICKET_SEARCH.github],
  projects,
});
// The tickets board reads a repository's issues by their state, and finds more of them than the
// Ticket field's search does.
const boardLabels: Record<number, readonly string[] | undefined> = TICKET_BOARD_SEED.labels;
const boardIssues = stubGitHub({
  login: GITHUB.login,
  repositories: [],
  others: [...GITHUB.others],
  issues: [
    ...TICKET_SEARCH.github.map((issue) => ({
      ...issue,
      labels: [...(boardLabels[issue.number] ?? [])],
    })),
    ...TICKET_BOARD_SEED.github.map((issue) => ({
      ...issue,
      labels: 'labels' in issue ? [...issue.labels] : [],
    })),
  ],
  projects,
});
const githubFetch: typeof github.fetch = (url, init) =>
  (/\bissues\(states:/.test(String(init?.body ?? '')) ? boardIssues : github).fetch(url, init);
// Composio, faked (tests/composio-stub.ts): its client is pointed here. The setting stays off and
// no key is kept until a spec adds one (tests/e2e/composio.e2e.ts); nothing reaches Composio. It
// keeps its connections in memory, so it lives and goes with this process.
const composio = startFakeComposio({ key: COMPOSIO_KEY });
process.env.VITRINE_COMPOSIO_API = composio.url;

const { serve } = await import('../../src/server/serve.ts');
const { hello } = await import('../../src/daemon/client.ts');
const { fakeHelperSdk } = await import('./helper-sdk.ts');
const { fakeMasterSdk } = await import('./master-sdk.ts');
const { fakeAuditSdk } = await import('./audit-sdk.ts');

// The daemon starts beside this process. The server starts once it answers, as on an install
// whose daemon runs: what the server looks for as it starts is there.
const by = performance.now() + 20_000;
while (!(await hello())) {
  if (performance.now() > by) throw new Error('the session daemon did not answer in 20 s');
  await Bun.sleep(20);
}

const running = serve({
  github: { credentials: stubCredentials(), fetch: githubFetch, gh: () => gh },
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
  // The prompt audit's (tests/e2e/audit-sdk.ts); by itself none starts here, as this data folder
  // is not one install.sh set up. The reviewer shares it and stays off.
  improve: {
    sdk: async () => fakeAuditSdk,
    claude: async () => ({ ok: true, path: '/bin/false', version: '9.9.9' }),
  },
});

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    // The server's stop does not settle while a terminal's WebSocket was open, and the folder it
    // works in is thrown away next: not waited for longer than a second. The timer also keeps the
    // process alive meanwhile.
    void Promise.race([
      running.stop().catch((error: unknown) => console.error(error)),
      Bun.sleep(1000),
    ]).then(() => process.exit(0));
  });
}
