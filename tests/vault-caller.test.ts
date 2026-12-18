// Who is asking the vault, against the real lsof (src/core/vault/caller.ts): a child process opens
// a loopback connection to a server in this process, and the server finds the child's pid from
// the peer address Bun hands it, as the vault's agent routes do. The parse is checked against
// what this machine's lsof prints, over IPv4, IPv6 and a server bound to every address.
import { describe, expect, test } from 'bun:test';
import { systemCommand } from '../src/core/run.ts';
import { peerPid } from '../src/core/vault/caller.ts';

const LSOF = Bun.which(systemCommand('lsof'));
const CURL = Bun.which(systemCommand('curl'));

describe.skipIf(!LSOF || !CURL)('the caller from the real lsof', () => {
  for (const [bind, connect] of [
    ['127.0.0.1', '127.0.0.1'],
    ['::1', '[::1]'],
    ['0.0.0.0', '127.0.0.1'],
  ] as const) {
    test(`a command's connection to ${connect} (server on ${bind}) names its process`, async () => {
      const server = Bun.serve({
        hostname: bind,
        port: 0,
        fetch: async (req, srv) => {
          const peer = srv.requestIP(req);
          return Response.json({ pid: peer ? await peerPid(peer) : null });
        },
      });
      try {
        const proc = Bun.spawn(
          [CURL ?? 'curl', '-s', '--max-time', '10', `http://${connect}:${server.port}/`],
          { stdout: 'pipe', stderr: 'ignore' },
        );
        const out = await new Response(proc.stdout).text();
        await proc.exited;
        expect(JSON.parse(out)).toEqual({ pid: proc.pid });
      } finally {
        server.stop(true);
      }
    });
  }
});
