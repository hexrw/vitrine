// Whether a Vitrine answers at the install's address (src/core/server-answers.ts), against small
// servers of the test's own, and `vitrine doctor --server`, which install.sh runs at its end.
import { afterAll, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { askServer, noAnswerText, waitForServer } from '../src/core/server-answers.ts';
import { makeCli } from './run-cli.ts';

const cli = makeCli('vitrine-server-answers-', 'server-answers-1');
const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
  rmSync(cli.home, { recursive: true, force: true });
});

/** A web server that answers each path given and says 404 to the rest. */
function serving(paths: Record<string, () => Response>): { url: string; port: number } {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (req) =>
      paths[new URL(req.url).pathname]?.() ?? new Response('not found', { status: 404 }),
  });
  stops.push(() => void server.stop(true));
  return { url: `http://127.0.0.1:${server.port}`, port: server.port ?? 0 };
}

const STATUS = { '/api/desktop/status': () => Response.json({ version: '0.3.0', daemon: true }) };

/** An address nothing listens at: a server's, once it stopped. */
async function nobody(): Promise<string> {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
  const url = `http://127.0.0.1:${server.port}`;
  await server.stop(true);
  return url;
}

describe('askServer', () => {
  test('a Vitrine, and one from before the status route', async () => {
    expect(await askServer(serving(STATUS).url)).toBe('vitrine');
    const older = serving({ '/api/sessions': () => Response.json({ sessions: [] }) });
    expect(await askServer(older.url)).toBe('vitrine');
  });

  test('another program at the port is not one, whatever it answers', async () => {
    expect(await askServer(serving({}).url)).toBe('other');
    const page = () => new Response('<h1>Hello</h1>', { headers: { 'content-type': 'text/html' } });
    const pages = serving({ '/api/desktop/status': page, '/api/sessions': page });
    expect(await askServer(pages.url)).toBe('other');
    const json = serving({ '/api/desktop/status': () => Response.json({ ok: true }) });
    expect(await askServer(json.url)).toBe('other');
    const broken = serving({ '/api/desktop/status': () => new Response('', { status: 500 }) });
    expect(await askServer(broken.url)).toBe('other');
  });

  test('nothing there', async () => {
    expect(await askServer(await nobody())).toBe('none');
  });
});

describe('waitForServer', () => {
  test('waits for one that is slow to start', async () => {
    let asked = 0;
    const slow = serving({
      '/api/desktop/status': () => {
        asked += 1;
        return asked < 3
          ? new Response('', { status: 503 })
          : Response.json({ version: '0.3.0', daemon: false });
      },
    });
    expect(await waitForServer(slow.url, 5000)).toBe('vitrine');
    expect(asked).toBe(3);
  });

  test('gives up when the time is over', async () => {
    const before = Date.now();
    expect(await waitForServer(await nobody(), 600)).toBe('none');
    expect(Date.now() - before).toBeLessThan(5000);
  });
});

describe('noAnswerText', () => {
  const at = {
    answer: 'none',
    url: 'http://localhost:4747',
    port: 4747,
    data: '/Users/me/vitrine/data',
    waitMs: 15_000,
    mac: true,
    ss: false,
  } as const;

  test('the port and the log, with what each system has', () => {
    const mac = noAnswerText(at);
    expect(mac).toContain('Nothing answered at http://localhost:4747 for 15 seconds');
    expect(mac).toContain('lsof -nP -iTCP:4747 -sTCP:LISTEN');
    expect(mac).toContain("tail -n 50 '/Users/me/vitrine/data/server.log'");
    expect(mac).toContain('VITRINE_PORT=4748 ./install.sh');
    expect(mac).not.toContain('\n');
    const linux = noAnswerText({ ...at, mac: false, ss: true });
    expect(linux).toContain("ss -ltnp 'sport = :4747'");
    expect(linux).toContain('journalctl --user -u vitrine.service');
    expect(linux).not.toContain('server.log');
    expect(noAnswerText({ ...at, mac: false })).toContain('lsof -nP');
  });

  test('another program that answers is said to be one', () => {
    expect(noAnswerText({ ...at, answer: 'other' })).toContain(
      'Something answers at http://localhost:4747, but it is not Vitrine',
    );
  });
});

describe('vitrine doctor', () => {
  test('--server says where Vitrine answers; the server line names another program', async () => {
    const up = await cli.run(['doctor', '--server'], {
      env: { VITRINE_HOST: '127.0.0.1', VITRINE_PORT: String(serving(STATUS).port) },
    });
    expect(up.code).toBe(0);
    expect(up.out).toMatch(/^Vitrine answers at http:\/\/localhost:\d+\n$/);
    const other = await cli.run(['doctor'], {
      env: { VITRINE_HOST: '127.0.0.1', VITRINE_PORT: String(serving({}).port) },
    });
    expect(other.out).toMatch(/^server +NOT Vitrine at http:\/\/localhost:\d+/m);
  }, 30_000);
});

describe('vitrine serve', () => {
  // launchd and systemd start the server again once it has ended, never while it hangs.
  test('ends when another program has its port, and says so', async () => {
    const taken = String(serving({}).port);
    const run = await cli.run(['serve', '--host', '127.0.0.1', '--port', taken]);
    expect(run.code).toBe(1);
    expect(run.err).toMatch(new RegExp(`^vitrine: .*port ${taken} in use`, 'm'));
  }, 30_000);
});
