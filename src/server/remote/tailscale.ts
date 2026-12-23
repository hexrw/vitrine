// The way in through Tailscale's own proxy, `tailscale serve` (docs/remote.md, "The way in"): the
// only file of Vitrine's code that names Tailscale's command. It runs exactly three commands, each
// through runCommand with a deadline, and never `funnel` or `serve reset`:
//
//   tailscale status --json                                  check(): running, signed in, HTTPS
//   tailscale serve --bg --https=443 http://127.0.0.1:<port> on(), only when 443 serves nothing
//   tailscale serve status --json                            status(), read back after on()
//   tailscale serve --https=443 off                          off(), only when 443 serves us
//
// What `serve status --json` prints is parsed for the shape Tailscale's ServeConfig has (TCP, Web,
// AllowFunnel), and any answer that does not have that shape is "unknown", which never counts as on
// and never lets On take the port. Read on a real Mac (1.104.1): `{}` when nothing is served, and an
// HTTPS port as `TCP["9443"].HTTPS` with `Web["<name>:9443"].Handlers["/"].Proxy`. A TCP forward's
// shape (`TCP["<port>"].TCPForward`) was not read, so any entry that names this server's port on
// loopback counts as a forward to it, whatever its keys.
import { existsSync } from 'node:fs';
import { type Ran, type RunOptions, runCommand } from '../../core/run.ts';
import type { RemoteRefusal } from '../../shared/types.ts';
import { type Outcome, type Ready, refusal, type Serving, type WayIn } from './way-in.ts';

export type Runner = (argv: string[], options: RunOptions) => Promise<Ran>;

/** The port the proxy listens on, on the tailnet. */
const PORT = 443;
/** How long each command may take. Turning on may fetch a certificate's first parts. */
const CHECK_MS = 10_000;
const SERVE_MS = 30_000;
/** Where the Mac app keeps its own binary, which runs as the command too. */
export const APP_BINARIES = [
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  `${process.env.HOME ?? ''}/Applications/Tailscale.app/Contents/MacOS/Tailscale`,
];
/** Folders the command is installed in besides PATH: a service's PATH is short (launchd). */
const EXTRA_PATH = ['/usr/local/bin', '/opt/homebrew/bin'];

/**
 * The `tailscale` program: VITRINE_TAILSCALE_BIN when set, else the one on PATH (on a Mac, the
 * app's two-line script that runs its own binary), else the app's binary itself; null when none.
 */
export function findProgram(
  path = process.env.PATH ?? '',
  exists: (file: string) => boolean = existsSync,
  extra: readonly string[] = EXTRA_PATH,
): string | null {
  // Tests and the e2e server name a fake program, so the real one never runs there.
  const named = process.env.VITRINE_TAILSCALE_BIN;
  if (named) return named;
  const onPath = Bun.which('tailscale', { PATH: [path, ...extra].filter(Boolean).join(':') });
  if (onPath) return onPath;
  return APP_BINARIES.find((file) => file.startsWith('/') && exists(file)) ?? null;
}

const LABEL = 'Tailscale';
export const OFF_BY_HAND = `tailscale serve --https=${PORT} off`;

const WORDS = {
  notInstalled: refusal(
    'not-installed',
    'Tailscale is not installed on this Mac.',
    'Install Tailscale from tailscale.com, sign in, and try again.',
  ),
  notRunning: refusal(
    'not-running',
    'Tailscale is not running or not connected on this Mac.',
    'Open the Tailscale app and connect, then try again.',
  ),
  signedOut: refusal(
    'signed-out',
    'Tailscale is not signed in on this Mac.',
    'Sign in from the Tailscale app, then try again.',
  ),
  noName: refusal(
    'no-name',
    'This Mac has no name on your tailnet: MagicDNS is off.',
    'Turn on MagicDNS in the Tailscale admin console (DNS), then try again.',
  ),
  noHttps: refusal(
    'no-https',
    'HTTPS certificates are not enabled for your tailnet.',
    'Enable HTTPS Certificates in the Tailscale admin console (DNS), then try again.',
  ),
  noLogin: refusal(
    'no-login',
    'Tailscale does not say who is signed in on this Mac; a tagged machine has no owner.',
    'Sign this Mac in to Tailscale as yourself, without tags, then try again.',
  ),
  portTaken: refusal(
    'port-taken',
    "Tailscale already serves something else on this Mac's port 443; Vitrine does not take it over.",
    'See what with `tailscale serve status`; remove it yourself if you no longer need it, then try again.',
  ),
  public: refusal(
    'public',
    "This Mac's port 443 is open to the internet through Tailscale Funnel.",
    `Close it with \`${OFF_BY_HAND}\`, then try again. Vitrine never opens it to the internet.`,
  ),
  unreadable: refusal(
    'unreadable',
    'Vitrine could not read what Tailscale serves on this Mac.',
    'Look with `tailscale serve status`; Vitrine turns remote access on only when it can read it.',
  ),
  unreadableOff: refusal(
    'unreadable',
    'Vitrine could not read what Tailscale serves on this Mac, so it left it as it is.',
    `Look with \`tailscale serve status\`; if it still serves Vitrine, run \`${OFF_BY_HAND}\`.`,
  ),
  notVerified: refusal(
    'not-verified',
    'Tailscale took the command, but what it serves now is not what Vitrine asked for, so Vitrine undid it.',
    'Look with `tailscale serve status`, then try again.',
  ),
};

const failed = (what: string, ran: Ran) =>
  refusal(
    'failed',
    `Tailscale could not ${what}: ${firstLine(ran)}`,
    `Try again; if it keeps failing, run \`${OFF_BY_HAND}\` and look with \`tailscale serve status\`.`,
  );

/**
 * How to remove a forward whose off command this code cannot vouch for: only `--https=<port> off`
 * is a form it runs itself (OFF_BY_HAND); a TCP or HTTP port's off form is left to the status.
 */
const SEE_IT = 'See it with `tailscale serve status` and remove it';

/** Something else forwards to this server's port: what, and how to remove it. */
const forwarded = (what: string, port: number, remove: string) =>
  refusal(
    'forwarded',
    `Tailscale also forwards ${what} to this server's port ${port}, so requests through it would count as made on this Mac; remote access stays off.`,
    `${remove}, then try again.`,
  );

function firstLine(ran: Ran): string {
  if (ran.failed) return ran.failed;
  if (ran.timedOut) return 'it did not answer in time.';
  const line = `${ran.err}\n${ran.out}`
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  return line ? line.slice(0, 200) : `it exited with ${ran.code ?? ran.signal ?? 'no code'}.`;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** A DNS name as the status gives it (`mac.example.ts.net.`): lower case, no trailing dot. */
const bareName = (name: unknown): string | null =>
  typeof name === 'string' && name.replace(/\.$/, '') !== ''
    ? name.replace(/\.$/, '').toLowerCase()
    : null;

/**
 * What `tailscale status --json` says: running, signed in, the Mac's name, HTTPS for it, and the
 * login of the user the Mac belongs to (`User[Self.UserID].LoginName`).
 */
export function readStatus(text: string): Outcome<Ready> {
  const status = parseJson(text);
  if (!status) return { ok: false, refusal: WORDS.notRunning };
  const state = status.BackendState;
  if (state === 'NeedsLogin' || state === 'NeedsMachineAuth') {
    return { ok: false, refusal: WORDS.signedOut };
  }
  if (state !== 'Running') return { ok: false, refusal: WORDS.notRunning };
  const self = isObject(status.Self) ? status.Self : {};
  const name = bareName(self.DNSName);
  if (!name) return { ok: false, refusal: WORDS.noName };
  const domains = Array.isArray(status.CertDomains)
    ? status.CertDomains.map(bareName).filter((d): d is string => d !== null)
    : [];
  if (!domains.includes(name)) return { ok: false, refusal: WORDS.noHttps };
  const tagged = Array.isArray(self.Tags) && self.Tags.length > 0;
  const users = isObject(status.User) ? status.User : {};
  const user = users[String(self.UserID)];
  const login = isObject(user) && typeof user.LoginName === 'string' ? user.LoginName : '';
  if (tagged || !login) return { ok: false, refusal: WORDS.noLogin };
  return { ok: true, value: { name, login } };
}

/**
 * What `tailscale serve status --json` says port 443 serves. Ours is exactly: TCP 443 with HTTPS,
 * one web host `<name>:443` with one handler, `/`, proxying to `http://127.0.0.1:<port>`, and no
 * Funnel on it. An empty config (`{}`, or the words "No serve config") is none. Anything else on
 * 443 is someone else's; anything that does not read as a config is unknown.
 */
export function readServing(text: string, port: number): Serving {
  const trimmed = text.trim();
  if (/^no serve config\.?$/i.test(trimmed)) return { state: 'none' };
  const config = parseJson(trimmed);
  if (!config) return { state: 'unknown' };
  const serving = servingOn443(config, port);
  if (serving.state === 'unknown') return serving;
  const forward = forwardTo(config, port);
  return forward ? { ...serving, forwarded: forward } : serving;
}

function servingOn443(config: Record<string, unknown>, port: number): Serving {
  const known = new Set(['TCP', 'Web', 'AllowFunnel', 'Services', 'Foreground']);
  if (Object.keys(config).some((key) => !known.has(key))) return { state: 'unknown' };
  for (const key of ['TCP', 'Web', 'AllowFunnel', 'Services', 'Foreground']) {
    if (config[key] !== undefined && config[key] !== null && !isObject(config[key])) {
      return { state: 'unknown' };
    }
  }
  // A `tailscale serve` left running in a terminal keeps its config under Foreground, by session:
  // one on port 443 is someone else's.
  const foreground = isObject(config.Foreground) ? Object.values(config.Foreground) : [];
  if (foreground.some((one) => isObject(one) && servesPort(one))) return { state: 'other' };
  const tcp = isObject(config.TCP) ? config.TCP : {};
  const web = isObject(config.Web) ? config.Web : {};
  const funnel = isObject(config.AllowFunnel) ? config.AllowFunnel : {};
  const hosts = Object.keys(web).filter((host) => host.endsWith(`:${PORT}`));
  const onPort = tcp[String(PORT)];
  if (onPort === undefined && hosts.length === 0) return { state: 'none' };
  if (!isObject(onPort) || onPort.HTTPS !== true || onPort.TCPForward) return { state: 'other' };
  if (hosts.length !== 1) return { state: 'other' };
  const host = hosts[0] as string;
  const site = web[host];
  const handlers = isObject(site) && isObject(site.Handlers) ? site.Handlers : null;
  if (!handlers || Object.keys(handlers).length !== 1) return { state: 'other' };
  const root = handlers['/'];
  if (!isObject(root) || root.Proxy !== `http://127.0.0.1:${port}`) return { state: 'other' };
  // Funnel is kept by host and port: one on another port opens that port, not this one.
  const open = Object.entries(funnel).some(
    ([at, on]) => on === true && (at.endsWith(`:${PORT}`) || !/:\d+$/.test(at)),
  );
  if (open) return { state: 'public' };
  const name = bareName(host.slice(0, -`:${PORT}`.length));
  return name ? { state: 'ours', name } : { state: 'unknown' };
}

/** A loopback host as a target names it, or none (`4747` alone means this Mac's port 4747). */
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|0\.0\.0\.0)?$/i;

/**
 * Whether a value in a serve entry names this server's port on this Mac: `127.0.0.1:4747`,
 * `localhost:4747`, `[::1]:4747`, `http://127.0.0.1:4747/`, `4747`, at any depth.
 */
function namesPort(value: unknown, port: number): boolean {
  if (typeof value === 'number') return value === port;
  if (typeof value === 'string') {
    const bare =
      value
        .trim()
        .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
        .split('/')[0] ?? '';
    if (bare === String(port)) return true;
    const at = bare.lastIndexOf(':');
    return at >= 0 && bare.slice(at + 1) === String(port) && LOOPBACK.test(bare.slice(0, at));
  }
  if (Array.isArray(value)) return value.some((one) => namesPort(one, port));
  return isObject(value) && Object.values(value).some((one) => namesPort(one, port));
}

/**
 * Anything besides ours on 443 that forwards to this server's port, as a refusal naming it and how
 * to remove it; null when nothing does. A TCP port's entry and a web host on another port are read
 * by their keys loosely (any value naming the port); a `tailscale serve` left running in a
 * terminal, a service, and any other entry naming the port count too. Port 443's own entries are
 * left to servingOn443, which refuses anything there that is not ours.
 */
function forwardTo(config: Record<string, unknown>, port: number): RemoteRefusal | null {
  const tcp = isObject(config.TCP) ? config.TCP : {};
  for (const [at, entry] of Object.entries(tcp)) {
    if (at === String(PORT) || !namesPort(entry, port)) continue;
    const http = isObject(entry) && entry.HTTP === true;
    const https = isObject(entry) && entry.HTTPS === true;
    if (http || https) {
      return forwarded(
        `this Mac's port ${at}`,
        port,
        https ? `Remove it with \`tailscale serve --https=${at} off\`` : SEE_IT,
      );
    }
    return forwarded(`TCP port ${at}`, port, SEE_IT);
  }
  const web = isObject(config.Web) ? config.Web : {};
  for (const [host, site] of Object.entries(web)) {
    if (host.endsWith(`:${PORT}`) || !namesPort(site, port)) continue;
    const at = host.slice(host.lastIndexOf(':') + 1);
    const entry = tcp[at];
    const flag = isObject(entry) && entry.HTTP === true ? 'http' : 'https';
    return forwarded(
      `${flag}://${host}`,
      port,
      flag === 'https' ? `Remove it with \`tailscale serve --https=${at} off\`` : SEE_IT,
    );
  }
  if (namesPort(config.Foreground, port)) {
    return forwarded(
      'a `tailscale serve` left running in a terminal',
      port,
      'Stop it in that terminal (Ctrl+C)',
    );
  }
  const rest = Object.entries(config).filter(
    ([key]) => !['TCP', 'Web', 'Foreground'].includes(key),
  );
  if (rest.some(([, value]) => namesPort(value, port))) {
    return forwarded(
      'an entry Vitrine does not recognise',
      port,
      'See it with `tailscale serve status` and remove it',
    );
  }
  return null;
}

/** Whether a serve config has anything on port 443: a TCP entry or a web host `<name>:443`. */
function servesPort(config: Record<string, unknown>): boolean {
  const tcp = isObject(config.TCP) ? config.TCP : {};
  const web = isObject(config.Web) ? config.Web : {};
  return tcp[String(PORT)] !== undefined || Object.keys(web).some((h) => h.endsWith(`:${PORT}`));
}

export interface TailscaleOptions {
  /** Runs a command; tests give a fake (tests/remote.test.ts). */
  run?: Runner;
  /** Finds the program; tests give one that answers a fixed path or null. */
  program?: () => string | null;
}

/** The way in through `tailscale serve` (way-in.ts). */
export function tailscale({
  run = runCommand,
  program = findProgram,
}: TailscaleOptions = {}): WayIn {
  const exec = async (args: string[], timeoutMs: number): Promise<Ran | null> => {
    const bin = program();
    if (!bin) return null;
    return run([bin, ...args], { timeoutMs, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  };

  const check = async (): Promise<Outcome<Ready>> => {
    const ran = await exec(['status', '--json'], CHECK_MS);
    if (!ran) return { ok: false, refusal: WORDS.notInstalled };
    if (ran.failed) return { ok: false, refusal: WORDS.notInstalled };
    // A signed-out client exits non-zero and still prints its state as JSON.
    const read = readStatus(ran.out);
    if (!read.ok || ran.code === 0) return read;
    return { ok: false, refusal: WORDS.notRunning };
  };

  const status = async (port: number): Promise<Serving> => {
    const ran = await exec(['serve', 'status', '--json'], CHECK_MS);
    if (ran?.code !== 0) return { state: 'unknown' };
    return readServing(ran.out, port);
  };

  const offCommand = ['serve', `--https=${PORT}`, 'off'];

  return {
    label: LABEL,
    offByHand: OFF_BY_HAND,
    check,
    status,
    async on(port) {
      const ready = await check();
      if (!ready.ok) return ready;
      const before = await status(port);
      if (before.forwarded) return { ok: false, refusal: before.forwarded };
      if (before.state === 'other') return { ok: false, refusal: WORDS.portTaken };
      if (before.state === 'public') return { ok: false, refusal: WORDS.public };
      if (before.state === 'unknown') return { ok: false, refusal: WORDS.unreadable };
      if (before.state === 'none') {
        const target = `http://127.0.0.1:${port}`;
        const ran = await exec(['serve', '--bg', `--https=${PORT}`, target], SERVE_MS);
        if (ran?.code !== 0) {
          // It may have served this Mac before it failed or ran out of time; nothing was served
          // before, so what is there now is this command's, and is undone.
          const left = await status(port);
          if (left.state === 'ours' || left.state === 'public') await exec(offCommand, SERVE_MS);
          return { ok: false, refusal: failed('serve this Mac', ran ?? notRun) };
        }
      }
      const after = await status(port);
      if (after.state === 'ours' && after.name === ready.value.name) return ready;
      // Port 443 served nothing before, so what is there now came from the command just run.
      if (before.state === 'none' && after.state !== 'other') await exec(offCommand, SERVE_MS);
      return { ok: false, refusal: WORDS.notVerified };
    },
    async off(port) {
      const now = await status(port);
      if (now.state === 'none' || now.state === 'other') return { ok: true, value: null };
      // An answer not understood may be someone else's: left as it is, with how to look. The gate
      // has forgotten the name already, so nothing reaches Vitrine through it either way.
      if (now.state === 'unknown') return { ok: false, refusal: WORDS.unreadableOff };
      // Ours, or ours made public by someone: the off form removes only the port's web handler,
      // never another port's or another service's.
      const ran = await exec(offCommand, SERVE_MS);
      if (ran?.code !== 0) {
        return { ok: false, refusal: failed('stop serving this Mac', ran ?? notRun) };
      }
      return { ok: true, value: null };
    },
  };
}

const notRun: Ran = {
  code: null,
  signal: null,
  out: '',
  err: '',
  stdout: Buffer.alloc(0),
  timedOut: false,
  failed: 'Tailscale is not installed on this Mac.',
};
