// One trace of a connection for both guards (peerTracer, src/core/vault/caller.ts): the account's
// answer and the session's from one run of lsof, one limit for all of it, and no run for a read
// for a while after one that went over. lsof and the walk are stand-ins that count; the real ones are in
// account.test.ts and vault-caller.test.ts.
import { describe, expect, test } from 'bun:test';
import {
  ofRead,
  type PeerAddress,
  type ProcessSession,
  peerTracer,
  TRACE_MS,
  TRACE_REST_MS,
  type TraceParts,
  walkUp,
} from '../src/core/vault/caller.ts';
import { peerAddress } from '../src/server/gate.ts';
import { rememberPeers } from '../src/server/peers.ts';

const ME = process.geteuid?.() ?? 0;
const SERVER = `p900\nu${ME}\nf12\nn127.0.0.1:4747->127.0.0.1:50150\n`;
const CLIENT = `p300\nu${ME}\nf38\nn127.0.0.1:50150->127.0.0.1:4747\n`;
const SESSION: ProcessSession = {
  sessionId: 'c0ffee00-0000-4000-8000-000000000007',
  cwd: '/work/shop',
  pid: 200,
};

/** One request's far end: another object for each request, as the server makes them. */
const peer = (): PeerAddress => ({ address: '127.0.0.1', port: 50150, serverPort: 4747 });

/** A tracer over stand-ins, and how often each was started. */
function tracing(parts: TraceParts = {}) {
  const ran = { list: 0, above: 0 };
  const { list = async () => CLIENT + SERVER, above = async () => SESSION, ...rest } = parts;
  const tracer = peerTracer({
    // Linux too reads the account from what lsof lists here.
    tables: null,
    ...rest,
    list: (port, signal) => {
      ran.list++;
      return list(port, signal);
    },
    above: (pid, signal) => {
      ran.above++;
      return above(pid, signal);
    },
  });
  return { tracer, ran };
}

const never = () => new Promise<never>(() => {});

describe('on Linux, from its own tables', () => {
  const HEAD =
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid\n';
  // 50150 is C3E6 and 4747 is 128B.
  const TABLE = `${HEAD}   1: 0100007F:C3E6 0100007F:128B 01 00000000:00000000 00:00000000 00000000  ${ME}        0 41234 1 0\n`;

  test('both answers from one reading, without lsof', async () => {
    let reads = 0;
    const asked: number[] = [];
    const { tracer, ran } = tracing({
      tables: async () => {
        reads++;
        return TABLE;
      },
      holder: async (inode) => {
        asked.push(inode);
        return 300;
      },
    });
    const one = peer();
    expect(await tracer.of(one).account()).toBe('this');
    expect(asked).toEqual([]);
    expect(await tracer.of(one).session()).toEqual(SESSION);
    expect([reads, asked, ran]).toEqual([1, [41234], { list: 0, above: 1 }]);
  });

  test('a look that fails is said so, one that runs over is cut short, a closed one is gone', async () => {
    const failing = tracing({
      tables: async () => TABLE,
      holder: async () => {
        throw new Error('no /proc');
      },
    });
    const one = peer();
    expect(await failing.tracer.of(one).session()).toBeNull();
    expect(failing.tracer.of(one).failed()).toBe(true);
    const slow = tracing({ tables: async () => TABLE, holder: never, limitMs: 20 });
    const two = peer();
    expect(await slow.tracer.of(two).session()).toBeNull();
    expect(slow.tracer.of(two).cutShort()).toBe(true);
    expect(slow.tracer.overAt()).not.toBeNull();
    const over = tracing({ tables: async () => HEAD });
    expect(await over.tracer.of(peer()).session()).toBe('gone');
    expect(over.ran.above).toBe(0);
  });

  test('without the tables lsof stands in', async () => {
    const { tracer, ran } = tracing({ tables: async () => '\n' });
    expect(await tracer.of(peer()).session()).toEqual(SESSION);
    expect(ran).toEqual({ list: 1, above: 1 });
  });
});

describe('one trace answers both guards', () => {
  test('the account and the session of one request, from one run and one walk', async () => {
    const { tracer, ran } = tracing();
    const asked = peer();
    // One after the other, as the guards ask.
    expect(await tracer.of(asked).account()).toBe('this');
    expect(ran).toEqual({ list: 1, above: 0 });
    expect(await tracer.of(asked).session()).toEqual(SESSION);
    expect(await tracer.of(asked).session()).toEqual(SESSION);
    expect(ran).toEqual({ list: 1, above: 1 });
  });

  test('each keeps its own answer: another account, a connection that is over, no session', async () => {
    const answers = async (parts: TraceParts) => {
      const trace = tracing(parts).tracer.of(peer());
      return [await trace.account(), await trace.session()];
    };
    expect(await answers({ list: async () => SERVER })).toEqual(['other', null]);
    expect(await answers({ list: async () => '' })).toEqual(['gone', 'gone']);
    expect(await answers({ above: async () => null })).toEqual(['this', null]);
    expect(await answers({ above: async () => 'gone' })).toEqual(['this', 'gone']);
  });

  test('both guards of a request at the same moment share its run; two requests of a process, the walk', async () => {
    const { tracer, ran } = tracing();
    const asked = peer();
    const [account, one, two] = await Promise.all([
      tracer.of(asked).account(),
      tracer.of(asked).session(),
      tracer.of(peer()).session(),
    ]);
    expect([account, one, two]).toEqual(['this', SESSION, SESSION]);
    expect(ran).toEqual({ list: 2, above: 1 });
  });

  test('a request over a port whose last caller is still being looked at is not taken for that one', async () => {
    // The first run began while the owner's page was there, and ends after the port went on.
    const seen = [CLIENT + SERVER, SERVER];
    const { tracer } = tracing({
      list: async () => {
        const text = seen.shift() ?? '';
        await Bun.sleep(20);
        return text;
      },
    });
    const first = tracer.of(peer()).account();
    const next = tracer.of(peer()).account();
    expect(await Promise.all([first, next])).toEqual(['this', 'other']);
  });

  test('a later request over the same port is looked at anew: it may be another caller', async () => {
    let listed = CLIENT + SERVER;
    const { tracer, ran } = tracing({ list: async () => listed });
    expect(await tracer.of(peer()).account()).toBe('this');
    listed = SERVER;
    expect(await tracer.of(peer()).account()).toBe('other');
    expect(ran.list).toBe(2);
  });

  test('a request has one far end while its connection is open, and none after', () => {
    const req = new Request('http://localhost:4747/api/settings');
    const other = new Request('http://localhost:4747/api/settings');
    let open = true;
    const server = {
      port: 4747,
      requestIP: () => (open ? { address: '127.0.0.1', port: 50150 } : null),
    };
    const first = peerAddress(req, server);
    expect(first).toEqual(peer());
    expect(peerAddress(req, server)).toBe(first);
    expect(peerAddress(other, server)).not.toBe(first);
    open = false;
    expect(peerAddress(req, server)).toBeNull();
  });
});

describe('the limit is the whole trace’s', () => {
  const LIMIT = 200;

  test('is a second and a half, and half a minute of rest', () => {
    expect([TRACE_MS, TRACE_REST_MS]).toEqual([1500, 30_000]);
  });

  test('a tool that hangs is waited for once by both guards, and stopped', async () => {
    let stopped = false;
    const { tracer, ran } = tracing({
      limitMs: LIMIT,
      now: () => 5000,
      list: (_port, signal) => {
        signal.addEventListener('abort', () => {
          stopped = true;
        });
        return never();
      },
    });
    expect(tracer.overAt()).toBeNull();
    const asked = peer();
    expect(await tracer.of(asked).account()).toBe('unknown');
    const from = performance.now();
    expect(await tracer.of(asked).session()).toBeNull();
    // No second wait.
    expect(performance.now() - from).toBeLessThan(LIMIT / 2);
    expect(ran).toEqual({ list: 1, above: 0 });
    expect(stopped).toBe(true);
    expect(tracer.overAt()).toBe(5000);
  });

  test('the walk has what lsof left of it', async () => {
    const limitMs = 400;
    const { tracer } = tracing({
      limitMs,
      list: async () => {
        await Bun.sleep(250);
        return CLIENT + SERVER;
      },
      above: never,
    });
    const from = performance.now();
    expect(await tracer.of(peer()).session()).toBeNull();
    const took = performance.now() - from;
    expect(took).toBeGreaterThan(limitMs - 20);
    // Two limits, one after the other, would be 650 ms.
    expect(took).toBeLessThan(600);
    expect(tracer.overAt()).not.toBeNull();
  });
});

describe('after a trace that ran over', () => {
  /** A tracer whose lsof hung once, at 1,000,000, and answers from then on. */
  const afterOver = async () => {
    const at = { now: 1_000_000 };
    let hangs = true;
    const made = tracing({
      limitMs: 20,
      now: () => at.now,
      list: async () => (hangs ? never() : CLIENT + SERVER),
    });
    expect(await made.tracer.of(peer()).account()).toBe('unknown');
    expect(made.ran.list).toBe(1);
    hangs = false;
    return { ...made, at };
  };

  test('nothing is started for a read for a while, then it is tried again', async () => {
    const { tracer, ran, at } = await afterOver();
    at.now += TRACE_REST_MS - 1;
    const read = ofRead(peer());
    expect(await tracer.of(read).account()).toBe('unknown');
    expect(await tracer.of(read).session()).toBeNull();
    expect(ran).toEqual({ list: 1, above: 0 });
    at.now += 1;
    const next = ofRead(peer());
    expect(await tracer.of(next).account()).toBe('this');
    expect(await tracer.of(next).session()).toEqual(SESSION);
    expect(ran).toEqual({ list: 2, above: 1 });
  });

  test('a write right after it is traced, beside a read that is not', async () => {
    const { tracer, ran } = await afterOver();
    const [read, write] = await Promise.all([
      tracer.of(ofRead(peer())).session(),
      tracer.of(peer()).session(),
    ]);
    expect([read, write]).toEqual([null, SESSION]);
    expect(ran).toEqual({ list: 2, above: 1 });
  });

  test('a write waits for a tool that hangs each time, one limit', async () => {
    const { tracer, ran } = tracing({ limitMs: 60, list: never });
    for (const runs of [1, 2]) {
      const from = performance.now();
      const write = peer();
      expect(await tracer.of(write).account()).toBe('unknown');
      expect(await tracer.of(write).session()).toBeNull();
      expect(performance.now() - from).toBeGreaterThan(50);
      expect(ran.list).toBe(runs);
    }
  });

  test('by the request: a common read may rest; a write, a WebSocket’s upgrade and the owner’s own reads never do', async () => {
    const { tracer, ran } = await afterOver();
    const server = { port: 4747, requestIP: () => ({ address: '127.0.0.1', port: 50150 }) };
    const asked = async (init: RequestInit, path = '/api/hosted-sessions') => {
      const end = peerAddress(new Request(`http://localhost:4747${path}`, init), server);
      if (!end) throw new Error('no far end');
      const before = ran.list;
      await tracer.of(end).account();
      return ran.list - before;
    };
    for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(await asked({ method })).toBe(0);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      expect(await asked({ method })).toBe(1);
    expect(await asked({ headers: { Upgrade: 'websocket' } })).toBe(1);
    // A read that is the owner's alone is traced as a write is, however its path is spelled.
    for (const path of [
      '/api/master',
      '/api/master/stream',
      '/api/%6daster',
      '/api//helper/',
      '/api/hosted-sessions/s-1/asks',
      '/api/hosted-sessions/s-1/chat/kept-draft',
      '/api/backup',
      '/api/vault',
      '/api/data/tables',
    ])
      expect([path, await asked({ method: 'GET' }, path)]).toEqual([path, 1]);
    expect(await asked({ method: 'HEAD' }, '/api/master')).toBe(1);
    // What the other reads of the bridge are opened with: a page asks for it once, as it loads.
    for (const path of ['/api/hosted-sessions/token', '/api/hosted-sessions/%74oken'])
      expect([path, await asked({ method: 'GET' }, path)]).toEqual([path, 1]);
  });

  test('what was cut short is not kept for the connection; what was found is', async () => {
    const { tracer, ran, at } = await afterOver();
    const remembered = rememberPeers(
      (end) => tracer.of(end).account(),
      (account) => account !== 'other',
      () => at.now,
      (end) => tracer.of(end).cutShort() || tracer.of(end).failed(),
    );
    expect(await remembered(ofRead(peer()))).toBe('unknown');
    expect(ran.list).toBe(1);
    expect(await remembered(peer())).toBe('this');
    expect(ran.list).toBe(2);
    expect(await remembered(peer())).toBe('this');
    expect(ran.list).toBe(2);
  });

  test('a server that was busy itself is no such case: the next one is traced', async () => {
    const { tracer, ran } = tracing({ limitMs: 20, list: never });
    const account = tracer.of(peer()).account();
    // Nothing else runs meanwhile, the limit's timer included.
    const until = performance.now() + 400;
    while (performance.now() < until) {}
    expect(await account).toBe('unknown');
    expect(tracer.overAt()).toBeNull();
    expect(await tracer.of(ofRead(peer())).account()).toBe('unknown');
    expect(ran.list).toBe(2);
  });

  test('a tool that fails at once is no such case: it is asked each time', async () => {
    const { tracer, ran } = tracing({ list: async () => null });
    expect(await tracer.of(ofRead(peer())).account()).toBe('unknown');
    expect(await tracer.of(ofRead(peer())).session()).toBeNull();
    const throws = tracing({
      list: async () => {
        throw new Error('no such program');
      },
    });
    expect(await throws.tracer.of(peer()).account()).toBe('unknown');
    expect(ran.list).toBe(2);
    expect([tracer.overAt(), throws.tracer.overAt()]).toEqual([null, null]);
  });
});

describe('a trace that failed', () => {
  const failed = async (parts: TraceParts) => {
    const trace = tracing({ installed: () => true, ...parts }).tracer.of(peer());
    const said = await trace.session();
    return [said, trace.failed(), trace.cutShort()];
  };
  const throws = async () => {
    throw new Error('stopped');
  };

  test('is told apart from one that found no session, and from a machine without lsof', async () => {
    expect(await failed({ above: async () => null })).toEqual([null, false, false]);
    expect(await failed({ list: async () => null })).toEqual([null, true, false]);
    expect(await failed({ list: throws })).toEqual([null, true, false]);
    expect(await failed({ above: throws })).toEqual([null, true, false]);
    expect(await failed({ list: async () => null, installed: () => false })).toEqual([
      null,
      false,
      false,
    ]);
    expect(await failed({ list: never, limitMs: 10 })).toEqual([null, false, true]);
  });

  test('a walk that ends below the top fails; one that reaches it finds no session', async () => {
    const { signal } = new AbortController();
    const self = process.pid;
    const walk = (parentOf: (pid: number) => number | null) =>
      walkUp(self, signal, parentOf, async (from, parents) => {
        for (let at: number | null = from; at !== null && at > 1; ) at = await parents(at);
        return null;
      });
    expect(await walk(() => 1)).toBeNull();
    await expect(walk(() => null)).rejects.toThrow('could not be read');
  });
});
