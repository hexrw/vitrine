// The way in through Tailscale's proxy (src/server/remote/tailscale.ts), with a fake runner: no
// real `tailscale` ever runs here. Each state check() can find, and its words; On runs exactly one
// serve command and reads it back; a port served by something else is never taken over; Off runs
// the off form only for what is ours; nothing ever runs `funnel` or `reset`.
import { describe, expect, test } from 'bun:test';
import type { Ran, RunOptions } from '../src/core/run.ts';
import { findProgram, readServing, readStatus, tailscale } from '../src/server/remote/tailscale.ts';

const BIN = '/opt/example/tailscale';
const NAME = 'mac.example.ts.net';
const LOGIN = 'ana@example.com';
const PORT = 4747;

const ran = (out: string, code: number | null = 0, more: Partial<Ran> = {}): Ran => ({
  code,
  signal: null,
  out,
  err: '',
  stdout: Buffer.from(out),
  timedOut: false,
  failed: null,
  ...more,
});

const status = (change: Record<string, unknown> = {}, self: Record<string, unknown> = {}) =>
  JSON.stringify({
    BackendState: 'Running',
    CertDomains: [NAME],
    Self: { DNSName: `${NAME}.`, UserID: 7, ...self },
    User: { '7': { LoginName: LOGIN } },
    ...change,
  });

const ours = (port = PORT, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    TCP: { '443': { HTTPS: true } },
    Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } },
    ...extra,
  });

/** A fake runner: answers each command by its words, and keeps what ran. */
function fake(answers: Record<string, Ran | (() => Ran)>) {
  const calls: string[] = [];
  const run = async (argv: string[], options: RunOptions): Promise<Ran> => {
    expect(options.timeoutMs).toBeGreaterThan(0);
    expect(argv[0]).toBe(BIN);
    const words = argv.slice(1).join(' ');
    calls.push(words);
    const answer = answers[words];
    if (!answer) throw new Error(`not expected: ${words}`);
    return typeof answer === 'function' ? answer() : answer;
  };
  return { run, calls, way: tailscale({ run, program: () => BIN }) };
}

const SERVE_ON = `serve --bg --https=443 http://127.0.0.1:${PORT}`;
const SERVE_OFF = 'serve --https=443 off';
const STATUS = 'status --json';
const SERVE_STATUS = 'serve status --json';

describe('check()', () => {
  test('ready: the name without its dot, and the login of the user the Mac belongs to', async () => {
    const { way, calls } = fake({ [STATUS]: ran(status()) });
    expect(await way.check()).toEqual({ ok: true, value: { name: NAME, login: LOGIN } });
    expect(calls).toEqual([STATUS]);
  });

  const states: [string, string | null, Ran | null][] = [
    ['not-installed', 'not installed', null],
    ['not-installed', 'not installed', ran('', null, { failed: 'ENOENT' })],
    ['not-running', 'not running', ran('', 1, { err: 'failed to connect to local Tailscale' })],
    ['not-running', 'not running', ran(status({ BackendState: 'Stopped' }))],
    ['signed-out', 'not signed in', ran(status({ BackendState: 'NeedsLogin' }), 1)],
    ['no-name', 'MagicDNS', ran(status({}, { DNSName: '' }))],
    ['no-https', 'HTTPS certificates', ran(status({ CertDomains: [] }))],
    ['no-https', 'HTTPS certificates', ran(status({ CertDomains: undefined }))],
    ['no-login', 'tagged', ran(status({}, { Tags: ['tag:server'] }))],
    ['no-login', 'tagged', ran(status({ User: {} }))],
    ['not-running', 'not running', ran('not json')],
  ];
  for (const [code, words, answer] of states) {
    test(`${code}: says "${words}" and what to do`, async () => {
      const run = async () => answer as Ran;
      const way = tailscale({ run, program: () => (answer ? BIN : null) });
      const got = await way.check();
      expect(got.ok).toBe(false);
      if (got.ok) return;
      expect(got.refusal.code).toBe(code as typeof got.refusal.code);
      expect(got.refusal.words).toContain(words as string);
      expect(got.refusal.todo).toBeTruthy();
    });
  }
});

describe('on()', () => {
  test('runs exactly the one serve command to the loopback server, then reads it back', async () => {
    let served = false;
    const { way, calls } = fake({
      [STATUS]: ran(status()),
      [SERVE_STATUS]: () => ran(served ? ours() : '{}'),
      [SERVE_ON]: () => {
        served = true;
        return ran('');
      },
    });
    expect(await way.on(PORT)).toEqual({ ok: true, value: { name: NAME, login: LOGIN } });
    expect(calls).toEqual([STATUS, SERVE_STATUS, SERVE_ON, SERVE_STATUS]);
    expect(calls.join(' ')).not.toMatch(/funnel|reset/);
  });

  test('already ours (after a restart): nothing is run but the reads', async () => {
    const { way, calls } = fake({ [STATUS]: ran(status()), [SERVE_STATUS]: ran(ours()) });
    expect((await way.on(PORT)).ok).toBe(true);
    expect(calls).toEqual([STATUS, SERVE_STATUS, SERVE_STATUS]);
  });

  test('a port served by something else is never taken over', async () => {
    for (const other of [
      ours(3000),
      JSON.stringify({ TCP: { '443': { TCPForward: '127.0.0.1:22' } } }),
      JSON.stringify({
        TCP: { '443': { HTTPS: true } },
        Web: {
          [`${NAME}:443`]: {
            Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` }, '/x': { Path: '/tmp' } },
          },
        },
      }),
    ]) {
      const { way, calls } = fake({ [STATUS]: ran(status()), [SERVE_STATUS]: ran(other) });
      const got = await way.on(PORT);
      expect(got.ok ? null : got.refusal.code).toBe('port-taken');
      expect(calls).toEqual([STATUS, SERVE_STATUS]);
    }
  });

  test('open to the internet, or an answer it does not understand: refused, nothing run', async () => {
    const funnel = ours(PORT, { AllowFunnel: { [`${NAME}:443`]: true } });
    for (const [answer, code] of [
      [ran(funnel), 'public'],
      [ran('No serve config... maybe'), 'unreadable'],
      [ran(JSON.stringify({ Something: {} })), 'unreadable'],
      [ran('', 1), 'unreadable'],
    ] as const) {
      const { way, calls } = fake({ [STATUS]: ran(status()), [SERVE_STATUS]: answer });
      const got = await way.on(PORT);
      expect(got.ok ? null : got.refusal.code).toBe(code);
      expect(calls).toEqual([STATUS, SERVE_STATUS]);
    }
  });

  test('read back as something else: not verified, and undone', async () => {
    let served = false;
    const { way, calls } = fake({
      [STATUS]: ran(status()),
      [SERVE_STATUS]: () => ran(served ? 'garbled' : '{}'),
      [SERVE_ON]: () => {
        served = true;
        return ran('');
      },
      [SERVE_OFF]: ran(''),
    });
    const got = await way.on(PORT);
    expect(got.ok ? null : got.refusal.code).toBe('not-verified');
    expect(calls).toEqual([STATUS, SERVE_STATUS, SERVE_ON, SERVE_STATUS, SERVE_OFF]);
  });

  test('the serve command fails: its first line, and not on', async () => {
    const { way } = fake({
      [STATUS]: ran(status()),
      [SERVE_STATUS]: ran('No serve config'),
      [SERVE_ON]: ran('', 1, { err: 'serve: permission denied\nmore' }),
    });
    const got = await way.on(PORT);
    expect(got.ok ? null : got.refusal.code).toBe('failed');
    expect(got.ok ? '' : got.refusal.words).toContain('serve: permission denied');
  });
});

describe('off() and status()', () => {
  test('ours: the off form runs, nothing else', async () => {
    const { way, calls } = fake({ [SERVE_STATUS]: ran(ours()), [SERVE_OFF]: ran('') });
    expect(await way.off(PORT)).toEqual({ ok: true, value: null });
    expect(calls).toEqual([SERVE_STATUS, SERVE_OFF]);
  });

  test("nothing served, or someone else's: nothing is run", async () => {
    for (const answer of ['{}', ours(3000)]) {
      const { way, calls } = fake({ [SERVE_STATUS]: ran(answer) });
      expect((await way.off(PORT)).ok).toBe(true);
      expect(calls).toEqual([SERVE_STATUS]);
    }
  });

  test('an answer not understood: nothing is run, and the words say how to look', async () => {
    const { way, calls } = fake({ [SERVE_STATUS]: ran('garbled') });
    const got = await way.off(PORT);
    expect(got.ok ? null : got.refusal.code).toBe('unreadable');
    expect(got.ok ? '' : (got.refusal.todo ?? '')).toContain(SERVE_OFF);
    expect(calls).toEqual([SERVE_STATUS]);
  });

  test('ours made public by someone: the off form closes it', async () => {
    const funnel = ours(PORT, { AllowFunnel: { [`${NAME}:443`]: true } });
    const { way, calls } = fake({ [SERVE_STATUS]: ran(funnel), [SERVE_OFF]: ran('') });
    expect((await way.off(PORT)).ok).toBe(true);
    expect(calls).toEqual([SERVE_STATUS, SERVE_OFF]);
  });

  test('the parsers: an answer not understood is never "ours"', () => {
    expect(readServing(ours(), PORT)).toEqual({ state: 'ours', name: NAME });
    expect(readServing('{}', PORT)).toEqual({ state: 'none' });
    expect(readServing('No serve config', PORT)).toEqual({ state: 'none' });
    for (const text of ['', 'on', '[]', 'null', '{"TCP": 3}', '{"Web": {}, "New": 1}']) {
      expect(readServing(text, PORT).state).toBe('unknown');
    }
    expect(readStatus('').ok).toBe(false);
  });

  test('the program: PATH first, else the app binary; null when neither', () => {
    expect(findProgram('/nowhere-a:/nowhere-b', () => false, [])).toBeNull();
    const app = findProgram('/nowhere', (f) => f.endsWith('/Contents/MacOS/Tailscale'), []);
    expect(app).toEndWith('/Tailscale.app/Contents/MacOS/Tailscale');
  });
});

// What the real Tailscale printed on a Mac (1.104.1, every name replaced by an invented one).
describe('the real shapes', () => {
  const REAL = 'mac.tailnet-example.ts.net';
  const realStatus = JSON.stringify({
    AuthURL: '',
    BackendState: 'Running',
    CertDomains: [REAL],
    ClientVersion: { RunningLatest: true },
    CurrentTailnet: {
      MagicDNSEnabled: true,
      MagicDNSSuffix: 'tailnet-example.ts.net',
      Name: 'someone@github',
      StableID: 'T1example',
    },
    ExtraRecords: null,
    HaveNodeKey: true,
    Health: [],
    MagicDNSSuffix: 'tailnet-example.ts.net',
    Peer: {},
    Self: { DNSName: `${REAL}.`, UserID: 123456789, Online: true },
    TUN: false,
    TailscaleIPs: ['100.64.0.1'],
    User: {
      '123456789': {
        DisplayName: 'Someone',
        ID: 123456789,
        LoginName: 'someone@github',
        ProfilePicURL: '',
      },
    },
    Version: '1.104.1-example',
  });
  const served = (port: string, proxy: string) => ({
    TCP: { [port]: { HTTPS: true } },
    Web: { [`${REAL}:${port}`]: { Handlers: { '/': { Proxy: proxy } } } },
  });

  test('status: the name loses its dot to match CertDomains; a GitHub login is kept as it is', () => {
    expect(readStatus(realStatus)).toEqual({
      ok: true,
      value: { name: REAL, login: 'someone@github' },
    });
  });

  test('serve status: {} or the words are nothing; another port is not 443; ours on 443', () => {
    expect(readServing('{}\n', 4799)).toEqual({ state: 'none' });
    expect(readServing('No serve config\n', 4799)).toEqual({ state: 'none' });
    const other = JSON.stringify(served('9443', 'http://127.0.0.1:4799'), null, 2);
    expect(readServing(other, 4799)).toEqual({ state: 'none' });
    const mine = JSON.stringify(served('443', 'http://127.0.0.1:4799'), null, 2);
    expect(readServing(mine, 4799)).toEqual({ state: 'ours', name: REAL });
    expect(readServing(mine, 4747)).toEqual({ state: 'other' });
  });

  test("a serve left running in a terminal (Foreground) on 443 is someone else's", () => {
    const on443 = { Foreground: { 'session-1': served('443', 'http://127.0.0.1:8080') } };
    expect(readServing(JSON.stringify(on443), 4799)).toEqual({ state: 'other' });
    const elsewhere = { Foreground: { 'session-1': served('8443', 'http://127.0.0.1:8080') } };
    expect(readServing(JSON.stringify(elsewhere), 4799)).toEqual({ state: 'none' });
  });
});
