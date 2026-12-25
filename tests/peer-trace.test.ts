// One trace of a connection for both guards (peerTracer, src/core/vault/caller.ts): the account's
// answer and the session's from one run of lsof, one limit for all of it, and no run for a while
// after one that went over. lsof and the walk are stand-ins that count; the real ones are in
// account.test.ts and vault-caller.test.ts.
import { describe, expect, test } from 'bun:test';
import {
  type PeerAddress,
  type ProcessSession,
  peerTracer,
  TRACE_MS,
  TRACE_REST_MS,
  type TraceParts,
} from '../src/core/vault/caller.ts';
import { peerAddress } from '../src/server/gate.ts';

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

  test('two requests at the same moment share the run and the walk under way', async () => {
    const { tracer, ran } = tracing();
    const [account, one, two] = await Promise.all([
      tracer.of(peer()).account(),
      tracer.of(peer()).session(),
      tracer.of(peer()).session(),
    ]);
    expect([account, one, two]).toEqual(['this', SESSION, SESSION]);
    expect(ran).toEqual({ list: 1, above: 1 });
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
  test('nothing is started for a while, then it is tried again', async () => {
    let now = 1_000_000;
    let hangs = true;
    const { tracer, ran } = tracing({
      limitMs: 20,
      now: () => now,
      list: async () => (hangs ? never() : CLIENT + SERVER),
    });
    expect(await tracer.of(peer()).account()).toBe('unknown');
    expect(ran.list).toBe(1);
    hangs = false;
    now += TRACE_REST_MS - 1;
    expect(await tracer.of(peer()).account()).toBe('unknown');
    expect(await tracer.of(peer()).session()).toBeNull();
    expect(ran).toEqual({ list: 1, above: 0 });
    now += 1;
    const asked = peer();
    expect(await tracer.of(asked).account()).toBe('this');
    expect(await tracer.of(asked).session()).toEqual(SESSION);
    expect(ran).toEqual({ list: 2, above: 1 });
  });

  test('a server that was busy itself is no such case: the next one is traced', async () => {
    const { tracer, ran } = tracing({ limitMs: 20, list: never });
    const account = tracer.of(peer()).account();
    // Nothing else runs meanwhile, the limit's timer included.
    const until = performance.now() + 400;
    while (performance.now() < until) {}
    expect(await account).toBe('unknown');
    expect(tracer.overAt()).toBeNull();
    expect(await tracer.of(peer()).account()).toBe('unknown');
    expect(ran.list).toBe(2);
  });

  test('a tool that fails at once is no such case: it is asked each time', async () => {
    const { tracer, ran } = tracing({ list: async () => null });
    expect(await tracer.of(peer()).account()).toBe('unknown');
    expect(await tracer.of(peer()).session()).toBeNull();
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
