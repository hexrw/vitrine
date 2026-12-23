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

  test('Vitrine beside other services, as Tailscale prints them: only what names its port is a forward', () => {
    const web = (at: number, handlers: Record<string, unknown>) => ({
      [`${NAME}:${at}`]: { Handlers: handlers },
    });
    const shape = (more: Record<string, unknown>, tcp = {}, funnel?: Record<string, boolean>) =>
      JSON.stringify(
        {
          TCP: { '443': { HTTPS: true }, ...tcp },
          Web: { ...web(443, { '/': { Proxy: `http://127.0.0.1:${PORT}` } }), ...more },
          ...(funnel ? { AllowFunnel: funnel } : {}),
        },
        null,
        2,
      );
    const other = web(9443, { '/': { Proxy: 'http://127.0.0.1:4799' } });
    const on9443 = { '9443': { HTTPS: true } };
    const own = { state: 'ours', name: NAME } as const;
    for (const text of [
      shape({}),
      shape(other, on9443),
      shape({ ...other, ...web(8443, { '/': { Path: '/srv/files' }, '/a': { Text: 'hello' } }) }),
      shape({}, { '2222': { TCPForward: '127.0.0.1:22' } }),
      // Another service of this Mac open to the internet, on its own port.
      shape(other, on9443, { [`${NAME}:9443`]: true }),
      shape({}, {}, { [`${NAME}:443`]: false }),
    ]) {
      expect(readServing(text, PORT)).toEqual(own);
    }
    // Its own port 443 written another way is not a forward either.
    for (const target of [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}/`]) {
      const text = JSON.stringify({
        TCP: { '443': { HTTPS: true } },
        Web: web(443, { '/': { Proxy: target } }),
      });
      expect(readServing(text, PORT).forwarded).toBeUndefined();
    }
    // The same entries once they name Vitrine's port.
    const mine = web(9443, { '/': { Proxy: `http://localhost:${PORT}/` } });
    expect(readServing(shape(mine, on9443), PORT).forwarded?.code).toBe('forwarded');
    const opened = readServing(shape(mine, on9443, { [`${NAME}:9443`]: true }), PORT);
    expect(opened.forwarded?.code).toBe('forwarded');
    expect(readServing(shape({}, {}, { [`${NAME}:443`]: true }), PORT).state).toBe('public');
    // Nothing served, an empty answer, and one that cannot be read.
    expect(readServing('{}', PORT)).toEqual({ state: 'none' });
    expect(readServing('', PORT)).toEqual({ state: 'unknown' });
    expect(readServing('{"TCP":', PORT)).toEqual({ state: 'unknown' });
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

  test('the serve command runs out of time after it served: undone, and not on', async () => {
    let served = false;
    const { way, calls } = fake({
      [STATUS]: ran(status()),
      [SERVE_STATUS]: () => ran(served ? ours() : '{}'),
      [SERVE_ON]: () => {
        served = true;
        return ran('', null, { timedOut: true });
      },
      [SERVE_OFF]: () => {
        served = false;
        return ran('');
      },
    });
    const got = await way.on(PORT);
    expect(got.ok ? null : got.refusal.code).toBe('failed');
    expect(calls.at(-1)).toBe(SERVE_OFF);
    expect(served).toBe(false);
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
    // Port 9443 serves another server: nothing to Vitrine. Serving this one, it is a forward here.
    expect(readServing(other, 4747)).toEqual({ state: 'none' });
    const here = readServing(other, 4799);
    expect(here.state).toBe('none');
    expect(here.forwarded?.code).toBe('forwarded');
    expect(here.forwarded?.words).toContain(`https://${REAL}:9443`);
    expect(here.forwarded?.todo).toContain('`tailscale serve --https=9443 off`');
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

describe('something else forwards to this server’s port', () => {
  // A TCP forward's key, TCPForward, follows Tailscale's ServeConfig; it was not read on a real Mac.
  const tcpForward = (port: string, target: unknown, key = 'TCPForward') =>
    JSON.stringify({ TCP: { [port]: { [key]: target } } });

  test('a TCP forward to it: refused by name, with how to remove it; any key naming it counts', () => {
    const got = readServing(tcpForward('8443', `127.0.0.1:${PORT}`), PORT);
    expect(got.state).toBe('none');
    expect(got.forwarded).toEqual({
      code: 'forwarded',
      words: `Tailscale also forwards TCP port 8443 to this server's port ${PORT}, so requests through it would count as made on this Mac; remote access stays off.`,
      // No off command this code cannot vouch for: `tailscale serve status` shows it.
      todo: 'See it with `tailscale serve status` and remove it, then try again.',
    });
    for (const target of [`localhost:${PORT}`, `[::1]:${PORT}`, String(PORT), PORT]) {
      expect(readServing(tcpForward('8443', target), PORT).forwarded?.code).toBe('forwarded');
    }
    const unknownKey = tcpForward('2200', `tcp://127.0.0.1:${PORT}`, 'ForwardTo');
    expect(readServing(unknownKey, PORT).forwarded?.words).toContain('TCP port 2200');
  });

  test('another HTTPS port proxying here, also beside ours on 443: refused, and ours is still ours', () => {
    const beside = JSON.stringify({
      TCP: { '443': { HTTPS: true }, '9443': { HTTPS: true } },
      Web: {
        [`${NAME}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` } } },
        [`${NAME}:9443`]: { Handlers: { '/': { Proxy: `http://localhost:${PORT}/` } } },
      },
    });
    const got = readServing(beside, PORT);
    expect(got).toMatchObject({ state: 'ours', name: NAME });
    expect(got.forwarded?.words).toContain(`https://${NAME}:9443`);
    expect(got.forwarded?.todo).toBe(
      'Remove it with `tailscale serve --https=9443 off`, then try again.',
    );
    // Another HTTP port proxying here: no guessed off form either.
    const http = JSON.stringify({
      TCP: { '8080': { HTTP: true } },
      Web: { [`${NAME}:8080`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` } } } },
    });
    expect(readServing(http, PORT).forwarded).toMatchObject({
      words: expect.stringContaining(`http://${NAME}:8080`),
      todo: 'See it with `tailscale serve status` and remove it, then try again.',
    });
    // A serve left running in a terminal on another port, proxying here.
    const foreground = JSON.stringify({
      Foreground: {
        'session-1': {
          TCP: { '8443': { HTTPS: true } },
          Web: { [`${NAME}:8443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` } } } },
        },
      },
    });
    expect(readServing(foreground, PORT).forwarded?.words).toContain('left running in a terminal');
  });

  test('an unrelated forward: no refusal', () => {
    for (const config of [
      tcpForward('2222', '127.0.0.1:22'),
      tcpForward('8443', `127.0.0.1:${PORT}0`),
      tcpForward('8443', `10.0.0.5:${PORT}`),
      JSON.stringify({
        TCP: { '8443': { HTTPS: true } },
        Web: { [`${NAME}:8443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } },
      }),
    ]) {
      expect(readServing(config, PORT)).toEqual({ state: 'none' });
    }
    expect(readServing(ours(), PORT)).toEqual({ state: 'ours', name: NAME });
  });

  test('On: refused with the forward’s own code, and nothing is run but the reads', async () => {
    const { way, calls } = fake({
      [STATUS]: ran(status()),
      [SERVE_STATUS]: ran(tcpForward('8443', `127.0.0.1:${PORT}`)),
    });
    const got = await way.on(PORT);
    expect(got.ok ? null : got.refusal.code).toBe('forwarded');
    expect(calls).toEqual([STATUS, SERVE_STATUS]);
  });
});
