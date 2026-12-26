// `vitrine connections` and the doctor's logins line, run as the command, against the fake Jira
// (tests/jira-stub.ts) and a small GitHub and GitLab on this machine answering GET /user as they
// do. The token is read from standard input, never an argument, and never printed.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type FakeComposio, startFakeComposio } from './composio-stub.ts';
import { type FakeJira, startFakeJira } from './jira-stub.ts';
import { makeCli } from './run-cli.ts';

const JIRA_TOKEN = 'ATATT3xFfGF0_cliTestToken_0123456789';
const GH_TOKEN = 'ghp_cliTEST0123456789abcdefABCDEF';
const GL_TOKEN = 'glpat-cliTEST0123456789abcd';
const EMAIL = 'me@example.com';
const cli = makeCli('vitrine-connections-cli-', 'connections-cli');
// VITRINE_PORT: doctor's probe of this machine's server (paths.ts localUrl) reaches no real one.
// In no session, as at the owner's shell: logins are the owner's.
const env = { VITRINE_TEST_JIRA_HTTP: '1', VITRINE_PORT: '9', CLAUDE_CODE_SESSION_ID: '' };
let jira: FakeJira;
let forge: ReturnType<typeof Bun.serve>;
let forgeHost = '';
const seen: string[] = [];

/**
 * The limit of a case that runs the command `runs` times: each opens the store and exits, 0.4 s on
 * a CI runner (2 cores) as it is, up to 1.7 s while the runner is busy, so 3 s each with room.
 * Bun's own 5 s would be one second a run for five.
 */
const forRuns = (runs: number) => runs * 3000;

const run = async (args: string[], opts: { stdin?: string; env?: Record<string, string> } = {}) => {
  const ran = await cli.run(args, { ...opts, env: { ...env, ...opts.env } });
  seen.push(ran.out, ran.err);
  return ran;
};

beforeAll(() => {
  jira = startFakeJira({ email: EMAIL, token: JIRA_TOKEN, account: 'Mira Okafor', issues: [] });
  forge = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const path = new URL(req.url).pathname;
      const github =
        path === '/api/v3/user' && req.headers.get('authorization') === `Bearer ${GH_TOKEN}`;
      const gitlab = path === '/api/v4/user' && req.headers.get('private-token') === GL_TOKEN;
      if (github) return Response.json({ login: 'octo' });
      if (gitlab) return Response.json({ username: 'mira' });
      return Response.json({ message: 'Bad credentials' }, { status: 401 });
    },
  });
  forgeHost = `127.0.0.1:${forge.port}`;
});

afterAll(() => {
  jira.stop();
  forge.stop(true);
});

describe('vitrine connections', () => {
  test(
    'inside a session none is added, removed or moved; the list answers',
    async () => {
      const inside = { env: { CLAUDE_CODE_SESSION_ID: 'connections-cli' } };
      for (const args of [
        ['add', 'github'],
        ['add', 'composio', 'eu'],
        ['remove', 'github.com'],
        ['move', 'github.com'],
      ]) {
        const refused = await run(['connections', ...args], { stdin: GH_TOKEN, ...inside });
        expect([args[0], refused.code]).toEqual([args[0], 2]);
        expect(refused.err).toContain('a login is something only the owner changes: in Settings');
      }
      expect((await run(['connections'], inside)).code).toBe(0);
    },
    forRuns(5),
  );

  test(
    'add: tested first; a refused token keeps nothing; a token is never an argument',
    async () => {
      const refused = await run(['connections', 'add', 'jira', jira.url, '--email', EMAIL], {
        stdin: 'ATATT3xWrong0123456789',
      });
      expect(refused.code).toBe(1);
      expect(refused.err).toContain(
        'Not added: Jira did not accept this API token for this email.',
      );
      expect(() => readFileSync(join(cli.home, 'connections.json'), 'utf8')).toThrow();

      const added = await run(['connections', 'add', 'jira', jira.url, '--email', EMAIL], {
        stdin: `${JIRA_TOKEN}\n`,
      });
      expect(added.code).toBe(0);
      expect(added.out).toBe(`Jira ${jira.host}: added, as Mira Okafor.\n`);
      expect(statSync(join(cli.home, 'connections.json')).mode & 0o777).toBe(0o600);

      const github = await run(['connections', 'add', 'github', `http://${forgeHost}`], {
        stdin: GH_TOKEN,
      });
      expect(github.out).toBe(`GitHub ${forgeHost}: added, as octo.\n`);
      // There is no option for a token.
      expect((await run(['connections', 'add', 'github', '--token', GH_TOKEN])).code).toBe(2);
    },
    forRuns(4),
  );

  test('list and test: where each login comes from and who it is, never a token', async () => {
    const listed = await run(['connections']);
    expect(listed.code).toBe(0);
    expect(listed.out).toContain(
      `Jira ${jira.host}\n  from     added in Vitrine\n  account  Mira Okafor (me@example.com)\n  used by  no project\n`,
    );
    expect(listed.out).toContain(
      `GitHub ${forgeHost}\n  from     added in Vitrine\n  account  octo\n`,
    );
    const tested = await run(['connections', 'test', jira.host]);
    expect(tested.out).toBe(`Jira ${jira.host}: works, as Mira Okafor\n`);
  });

  test(
    'move: copied after a passing test, the variables to delete named; remove only what was added here',
    async () => {
      const gitlab = { VITRINE_GITLAB_URL: `http://${forgeHost}`, VITRINE_GITLAB_TOKEN: GL_TOKEN };
      const outside = await run(['connections', 'remove', forgeHost, '--provider', 'gitlab'], {
        env: gitlab,
      });
      expect(outside.code).toBe(1);
      expect(outside.err).toContain(
        'comes from environment: VITRINE_GITLAB_URL, VITRINE_GITLAB_TOKEN: remove it there.',
      );
      const moved = await run(['connections', 'move', forgeHost, '--provider', 'gitlab'], {
        env: gitlab,
      });
      expect(moved.code).toBe(0);
      expect(moved.out).toContain(
        `GitLab ${forgeHost}: copied into ${join(cli.home, 'connections.json')}, as mira.`,
      );
      expect(moved.out).toContain(
        "Now delete these; until then the environment wins:\n  VITRINE_GITLAB_URL  (the server's environment)\n  VITRINE_GITLAB_TOKEN  (the server's environment)\n",
      );
      const listed = await run(['connections'], { env: gitlab });
      expect(listed.out).toContain(
        '(kept in Vitrine too: the environment wins until it is deleted)',
      );
      const doctor = await run(['doctor'], { env: gitlab });
      expect(doctor.out).toContain(`jira ${jira.host} (added in Vitrine)`);
      expect(doctor.out).toContain(
        `gitlab ${forgeHost} (environment: VITRINE_GITLAB_URL, VITRINE_GITLAB_TOKEN)`,
      );

      const removed = await run(['connections', 'remove', forgeHost, '--provider', 'github']);
      expect(removed.out).toBe(`GitHub ${forgeHost}: removed.\n`);
      for (const text of seen) {
        for (const token of [JIRA_TOKEN, GH_TOKEN, GL_TOKEN]) expect(text).not.toContain(token);
      }
    },
    forRuns(5),
  );
});

describe('vitrine connections: Composio', () => {
  const KEY = 'ak_cliMARKERcomposio0123456789ab';
  let composio: FakeComposio;
  const at = () => ({ env: { VITRINE_COMPOSIO_API: composio.url } });

  beforeAll(() => {
    composio = startFakeComposio({ key: KEY, project: 'Agents', org: 'Example Org' });
  });
  afterAll(() => composio.stop());

  test(
    'off: not added, nothing sent; on: a user key refused, a wrong one kept nowhere',
    async () => {
      const off = await run(['connections', 'add', 'composio'], { stdin: KEY, ...at() });
      expect(off.code).toBe(1);
      expect(off.err).toContain('Composio is off');
      expect(composio.requests).toEqual([]);
      // Only the owner turns it on: never from inside a Claude Code session.
      const inside = await run(['settings', 'set', 'composio', 'true'], {
        env: { CLAUDE_CODE_SESSION_ID: 'connections-cli' },
      });
      expect(inside.code).toBe(2);
      expect(inside.err).toContain('composio is one of the Composio settings');
      const outside = { env: { CLAUDE_CODE_SESSION_ID: '' } };
      expect((await run(['settings', 'set', 'composio', 'true'], outside)).code).toBe(0);

      const user = await run(['connections', 'add', 'composio'], {
        stdin: 'uak_0123456789abcdef',
        ...at(),
      });
      expect(user.code).toBe(2);
      expect(user.err).toContain('That is a Composio user key');
      expect(composio.requests).toEqual([]);

      const wrong = await run(['connections', 'add', 'composio'], {
        stdin: 'ak_wrong0123456789abcdef',
        ...at(),
      });
      expect(wrong.code).toBe(1);
      expect(wrong.err).toContain('Not added: Composio did not accept this key');
      const file = JSON.parse(readFileSync(join(cli.home, 'connections.json'), 'utf8'));
      expect(file.composio ?? null).toBeNull();
    },
    forRuns(5),
  );

  test(
    'add, list, test and the doctor: who it answered as, never the key; remove forgets it',
    async () => {
      const added = await run(['connections', 'add', 'composio', 'us'], {
        stdin: `${KEY}\n`,
        ...at(),
      });
      expect(added.code).toBe(0);
      expect(added.out).toMatch(
        /^Composio backend\.composio\.dev: added, as project Agents in Example Org; Vitrine acts as user vitrine_[0-9a-f]{12}\.\n$/,
      );
      expect(composio.requests.at(-1)).toMatchObject({ path: '/api/v3.1/auth/session/info' });

      const listed = await run(['connections'], at());
      expect(listed.out).toContain(
        'Composio backend.composio.dev\n  from     added in Vitrine\n  account  project Agents in Example Org\n  region   US, user vitrine_',
      );
      expect(listed.out).toContain(', key ak…ab\n');

      const tested = await run(['connections', 'test', 'composio'], at());
      expect(tested.out).toBe(
        'Composio backend.composio.dev: works, as project Agents in Example Org\n',
      );

      const doctor = await run(['doctor'], at());
      expect(doctor.out).toMatch(
        /composio +on, US region, user vitrine_[0-9a-f]{12}; key answered as project Agents in Example Org at the last test/,
      );

      const removed = await run(['connections', 'remove', 'composio'], at());
      expect(removed.out).toBe('Composio backend.composio.dev: removed.\n');
      expect(readFileSync(join(cli.home, 'connections.json'), 'utf8')).not.toContain(KEY);
      for (const text of seen) expect(text).not.toContain(KEY);
    },
    forRuns(5),
  );
});
