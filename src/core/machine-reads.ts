// What the system says of this computer and of its person, read when somebody asks and never
// recorded (docs/machine.md); what it means is machine.ts. Every child runs through runCommand with
// a short limit, and none of these reads needs a permission, so none can raise a prompt:
//   macOS  `ioreg` prints the I/O registry and `pmset -g batt` the power source, which any process
//          may read: no Accessibility, Screen Recording or Full Disk Access. The last input is a
//          number of nanoseconds, never which key or where.
//   Linux  /sys and /proc files every account may read, and `loginctl` reading sessions, which
//          logind answers to anyone without asking for a password.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import type { LidState } from '../shared/types.ts';
import { linuxPower, type PowerSupply, parsePmsetBatt } from './keep-awake.ts';
import {
  type LoginSession,
  lingerLine,
  type MachineReads,
  NOTHING_READ,
  parseClamshell,
  parseConsole,
  parseHidIdle,
  parseInternalBattery,
  parseLidFile,
  parseLinger,
  parseLoginSessions,
  screenSession,
  sessionIdle,
} from './machine.ts';
import { runCommand, systemCommand } from './run.ts';

/** How long one command may take. */
const READ_MS = 3_000;
/** How long the server gives one answer to everybody who asks (MachineReader). */
export const READS_KEPT_MS = 5_000;

const SUPPLIES = '/sys/class/power_supply';
const LIDS = '/proc/acpi/button/lid';

const fileText = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** Linux's power supplies: each one's type, online, status, scope and capacity files. */
export function readSupplies(dir = SUPPLIES): PowerSupply[] {
  return names(dir).flatMap((name) => {
    const text = (file: string) => fileText(join(dir, name, file));
    const type = text('type');
    if (type === null) return [];
    return [
      {
        type,
        online: text('online'),
        status: text('status'),
        scope: text('scope'),
        capacity: text('capacity'),
      },
    ];
  });
}

/** Linux's lid: its state file; none without one. */
function readLid(dir = LIDS): LidState {
  const [name] = names(dir);
  if (name === undefined) return 'none';
  return parseLidFile(fileText(join(dir, name, 'state')) ?? '');
}

const inContainer = (env: Record<string, string | undefined>): boolean =>
  existsSync('/.dockerenv') || existsSync('/run/.containerenv') || Boolean(env.container);

export interface MachineReadOptions {
  platform?: string;
  run?: typeof runCommand;
  now?: () => number;
  env?: Record<string, string | undefined>;
  /** `VITRINE_IOREG_BIN`, for tests' fake; else /usr/sbin/ioreg (a service's PATH has no sbin). */
  ioreg?: string;
  /** `VITRINE_PMSET_BIN`, for tests' fake; else /usr/bin/pmset. */
  pmset?: string;
  supplies?: () => PowerSupply[];
  lid?: () => LidState;
  container?: () => boolean;
  /** The path of xprintidle, or null without one. */
  xprintidle?: string | null;
}

/** Reads this computer once. Never throws: what could not be read is null or unknown. */
export async function readMachine(options: MachineReadOptions = {}): Promise<MachineReads> {
  const platform = options.platform ?? process.platform;
  if (platform === 'darwin') return readMac(options);
  if (platform === 'linux') return readLinux(options);
  return NOTHING_READ;
}

/** A command's output, or null when it failed or took too long. */
async function said(
  run: typeof runCommand,
  argv: string[],
  env?: Record<string, string | undefined>,
): Promise<string | null> {
  const ran = await run(argv, { timeoutMs: READ_MS, ...(env ? { env } : {}) });
  return ran.code === 0 ? ran.out : null;
}

async function readMac({
  run = runCommand,
  env = process.env,
  ioreg = env.VITRINE_IOREG_BIN || '/usr/sbin/ioreg',
  pmset = env.VITRINE_PMSET_BIN || '/usr/bin/pmset',
}: MachineReadOptions): Promise<MachineReads> {
  const [input, lid, root, batt] = await Promise.all([
    said(run, [ioreg, '-r', '-d', '1', '-c', 'IOHIDSystem']),
    said(run, [ioreg, '-r', '-d', '1', '-c', 'IOPMrootDomain']),
    said(run, [ioreg, '-d', '1', '-n', 'Root']),
    said(run, [pmset, '-g', 'batt']),
  ]);
  const internal = batt === null ? null : parseInternalBattery(batt);
  return {
    ...NOTHING_READ,
    battery: internal?.battery ?? null,
    batteryPercent: internal?.percent ?? null,
    power: parsePmsetBatt(batt ?? ''),
    lid: parseClamshell(lid ?? ''),
    ...parseConsole(root ?? ''),
    idleSeconds: parseHidIdle(input ?? ''),
  };
}

const SESSION_PROPERTIES = [
  'Class',
  'Type',
  'Remote',
  'Active',
  'IdleHint',
  'IdleSinceHint',
  'LockedHint',
] as const;

/** Every login session logind knows; null without logind. */
async function loginSessions(run: typeof runCommand): Promise<LoginSession[] | null> {
  const loginctl = systemCommand('loginctl');
  const listed = await said(run, [loginctl, 'list-sessions', '--no-legend']);
  if (listed === null) return null;
  const ids = listed
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0] ?? '')
    .filter((id) => /^\w+$/.test(id));
  if (ids.length === 0) return [];
  const shown = await said(run, [
    loginctl,
    'show-session',
    ...ids,
    ...SESSION_PROPERTIES.flatMap((name) => ['-p', name]),
  ]);
  return shown === null ? null : parseLoginSessions(shown);
}

/**
 * This account's name, or its number, which loginctl takes as well: where the system has no name
 * for it (some containers), and where `USER` is not set, which is all Bun reads the name from; it
 * says `unknown` then.
 */
export function accountName(read: () => { username: string; uid: number } = userInfo): string {
  try {
    const { username, uid } = read();
    return username === '' || username === 'unknown' ? String(uid) : username;
  } catch {
    return String(process.getuid?.() ?? '');
  }
}

/**
 * Linux: the doctor's line on lingering (`loginctl enable-linger`), without which systemd stops an
 * account's services when it logs out; null elsewhere and where logind does not say.
 */
export async function readLinger({
  run = runCommand,
  platform = process.platform,
  user = accountName(),
}: {
  run?: typeof runCommand;
  platform?: string;
  user?: string;
} = {}): Promise<string | null> {
  if (platform !== 'linux') return null;
  const ran = await run([systemCommand('loginctl'), 'show-user', user, '-p', 'Linger'], {
    timeoutMs: READ_MS,
  });
  return lingerLine(parseLinger(`${ran.out}\n${ran.err}`), user);
}

/** The built-in battery's share of charge in %; null without one. A peripheral's does not count. */
export function linuxPercent(supplies: readonly PowerSupply[]): number | null {
  const battery = supplies.find((s) => s.type.trim() === 'Battery' && s.scope?.trim() !== 'Device');
  const percent = Number.parseInt(battery?.capacity ?? '', 10);
  return Number.isNaN(percent) ? null : percent;
}

async function readLinux({
  run = runCommand,
  now = Date.now,
  env = process.env,
  supplies = readSupplies,
  lid = readLid,
  container = () => inContainer(env),
  xprintidle = Bun.which('xprintidle'),
}: MachineReadOptions): Promise<MachineReads> {
  // A wireless mouse's or a headset's battery is a supply of its own, with the scope Device.
  const own = supplies().filter((s) => s.scope?.trim() !== 'Device');
  const battery = own.find((s) => s.type.trim() === 'Battery');
  const sessions = await loginSessions(run);
  const session = sessions === null ? null : screenSession(sessions);
  const reads: MachineReads = {
    ...NOTHING_READ,
    container: container(),
    battery: battery !== undefined,
    batteryPercent: linuxPercent(own),
    power: linuxPower(own),
    lid: lid(),
    screen: sessions === null ? null : session !== null,
    ...(session ? sessionIdle(session, now()) : {}),
  };
  // X11 alone knows the last input by itself; under Wayland xprintidle sees X programs only.
  if (session?.Type === 'x11' && xprintidle && env.DISPLAY && !env.SSH_CONNECTION) {
    const ms = Number.parseInt((await said(run, [xprintidle], env)) ?? '', 10);
    if (!Number.isNaN(ms)) return { ...reads, idleSeconds: Math.floor(ms / 1000) };
  }
  return reads;
}

/**
 * The server's reader: however many pages ask at once, this computer is read once, and that answer
 * serves everybody for five seconds. Held in memory only.
 */
export class MachineReader {
  readonly #read: () => Promise<MachineReads>;
  readonly #now: () => number;
  #kept: { at: number; reads: MachineReads } | null = null;
  #reading: Promise<{ at: number; reads: MachineReads }> | null = null;

  constructor(read: () => Promise<MachineReads> = () => readMachine(), now = Date.now) {
    this.#read = read;
    this.#now = now;
  }

  read(): Promise<{ at: number; reads: MachineReads }> {
    const kept = this.#kept;
    if (kept && this.#now() - kept.at < READS_KEPT_MS) return Promise.resolve(kept);
    this.#reading ??= this.#read()
      .catch(() => NOTHING_READ)
      .then((reads) => {
        this.#kept = { at: this.#now(), reads };
        this.#reading = null;
        return this.#kept;
      });
    return this.#reading;
  }
}
