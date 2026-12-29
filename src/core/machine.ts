// What this computer is and whether its person is at it now (docs/machine.md): the rules, as plain
// functions, and the words the command prints. What the system says is read in machine-reads.ts,
// when somebody asks (`vitrine presence`, GET /api/machine, the doctor); nothing is recorded, and
// nothing is enforced by it: agents ask, and decide.
import { inputAgo } from '../shared/machine-words.ts';
import type {
  AppSettings,
  LidState,
  MachineKind,
  MachineState,
  MachineWhy,
  PowerSource,
  PresenceWord,
  ThisComputer,
} from '../shared/types.ts';

/** Input this recent: the person is here. */
export const HERE_SECONDS = 2 * 60;
/** Input this recent: near. Longer ago: away. */
export const NEAR_SECONDS = 15 * 60;

/** What the system said; null or 'unknown' where it said nothing. */
export interface MachineReads {
  /** A built-in battery: not a UPS, not a mouse's. */
  battery: boolean | null;
  lid: LidState;
  /** A person is logged in at this computer's own screen, in a graphical session. */
  screen: boolean | null;
  /** Vitrine runs in a container. */
  container: boolean;
  /** Seconds since the last input. */
  idleSeconds: number | null;
  /** Linux: the desktop's own word that the session is idle, when no time is known. */
  idleHint: boolean | null;
  locked: boolean | null;
  power: PowerSource;
  batteryPercent: number | null;
}

export const NOTHING_READ: MachineReads = {
  battery: null,
  lid: 'unknown',
  screen: null,
  container: false,
  idleSeconds: null,
  idleHint: null,
  locked: null,
  power: 'unknown',
  batteryPercent: null,
};

/** The setting's value; anything else is auto. */
export const computerChoice = (s: Partial<AppSettings>): ThisComputer =>
  s.thisComputer === 'own' || s.thisComputer === 'server' ? s.thisComputer : 'auto';

/**
 * What this computer is by what it has: the person's own with a battery, a lid or a person logged
 * in at its screen (so a Mac mini or a desktop PC, which has only the last); a server in a
 * container, or with none of them. What could not be read counts as the person's own: a server
 * taken for one costs an agent some care, the opposite puts windows before a person at work.
 */
export function detectComputer(r: MachineReads): { kind: MachineKind; why: MachineWhy } {
  if (r.container) return { kind: 'server', why: 'container' };
  if (r.battery === true) return { kind: 'own', why: 'battery' };
  if (r.lid === 'open' || r.lid === 'closed') return { kind: 'own', why: 'lid' };
  if (r.screen === true) return { kind: 'own', why: 'screen' };
  if (r.screen === null) return { kind: 'own', why: 'unread' };
  return { kind: 'server', why: 'none' };
}

/**
 * Whether the person is at this computer, in one word: nobody at a server; away with the screen
 * locked, whatever was typed before; else by the last input. Input this recent is a person at work
 * with the lid closed too, at an outside screen and keyboard; a closed lid says away only once the
 * last input is older than that, or not known. Unknown when neither the last input nor the
 * desktop's own word could be read.
 */
export function presenceWord(
  kind: MachineKind,
  r: Pick<MachineReads, 'idleSeconds' | 'idleHint' | 'lid' | 'locked'>,
): PresenceWord {
  if (kind === 'server') return 'nobody';
  if (r.locked === true) return 'away';
  if (r.idleSeconds !== null && r.idleSeconds <= HERE_SECONDS) return 'here';
  if (r.lid === 'closed') return 'away';
  if (r.idleSeconds !== null) return r.idleSeconds <= NEAR_SECONDS ? 'near' : 'away';
  if (r.idleHint === null) return 'unknown';
  return r.idleHint ? 'away' : 'here';
}

/** What each word means for an agent. */
export const ADVICE: Readonly<Record<PresenceWord, string>> = {
  here: 'The person is using this computer: show no window, take no keyboard, make no sound, keep heavy work small.',
  near: 'The person used this computer minutes ago and may be back any moment: show no window and take no keyboard without saying so first, and keep heavy work short.',
  away: 'The person is away: windows and heavy work disturb nobody, but nothing will be seen or answered.',
  nobody: 'A server: no screen and nobody to ask at the machine.',
  unknown: 'Whether the person is at this computer could not be read: act as if they were.',
};

/** Everything a caller is told, from the setting and what was read. */
export function machineState(
  choice: ThisComputer,
  reads: MachineReads,
  { keptAwake, at }: { keptAwake: boolean | null; at: number },
): MachineState {
  const { kind: detected, why } = detectComputer(reads);
  const kind = choice === 'auto' ? detected : choice;
  const word = presenceWord(kind, reads);
  return {
    choice,
    kind,
    detected,
    why,
    word,
    idleSeconds: reads.idleSeconds,
    lid: reads.lid,
    locked: reads.locked,
    power: reads.power,
    batteryPercent: reads.batteryPercent,
    keptAwake,
    advice: ADVICE[word],
    at,
  };
}

// ------------------------------------------------------------------- wording

const WHY: Readonly<Record<MachineWhy, string>> = {
  battery: 'it has a battery',
  lid: 'it has a lid',
  screen: 'a person is logged in at its screen',
  container: 'Vitrine runs in a container',
  none: 'no battery, no lid and nobody logged in at a screen',
  unread: 'what it has could not be read, so it counts as one',
};

const KIND: Readonly<Record<MachineKind, string>> = {
  own: "the person's own",
  server: 'a server',
};

/** What this computer is and how that is known. */
export function computerText(s: MachineState): string {
  return s.choice === 'auto'
    ? `${KIND[s.kind]}, detected: ${WHY[s.why]}`
    : `${KIND[s.kind]}, set in Settings`;
}

/** The word, and since when: the last input. */
export function presenceText(s: MachineState): string {
  if (s.word === 'nobody') return s.word;
  return s.idleSeconds === null ? s.word : `${s.word}, last input ${inputAgo(s.idleSeconds)}`;
}

/** The lid, the screen and the power, each only where it is known; empty when nothing is. */
export function machineText(s: MachineState): string {
  const parts: string[] = [];
  if (s.lid === 'open' || s.lid === 'closed') parts.push(`lid ${s.lid}`);
  if (s.locked !== null) parts.push(s.locked ? 'screen locked' : 'screen not locked');
  if (s.power === 'mains') parts.push('on power');
  if (s.power === 'battery') parts.push('on battery');
  if (s.batteryPercent !== null) parts.push(`battery ${s.batteryPercent}%`);
  if (s.keptAwake === true) parts.push('kept awake by Vitrine');
  if (s.keptAwake === false) parts.push('not kept awake by Vitrine');
  return parts.join(', ');
}

/** `vitrine presence`: three or four lines. */
export function presenceLines(s: MachineState): string[] {
  const machine = machineText(s);
  return [
    `This computer: ${computerText(s)}`,
    `The person: ${presenceText(s)}`,
    ...(machine ? [`The machine: ${machine}`] : []),
    s.advice,
  ];
}

/** `vitrine doctor`'s one line. */
export function machineDoctorLine(s: MachineState): string {
  return [computerText(s), presenceText(s), machineText(s)].filter(Boolean).join('; ');
}

// ----------------------------------------------- what the system's tools print

/** macOS: `"HIDIdleTime" = <nanoseconds>` of `ioreg -c IOHIDSystem`, in whole seconds. */
export function parseHidIdle(text: string): number | null {
  const ns = /"HIDIdleTime"\s*=\s*(\d+)/.exec(text)?.[1];
  return ns === undefined ? null : Math.floor(Number(ns) / 1e9);
}

/** macOS: `"AppleClamshellState" = Yes|No` of `ioreg -c IOPMrootDomain`; a Mac with no lid has none. */
export function parseClamshell(text: string): LidState {
  if (!text.includes('IOPMrootDomain')) return 'unknown';
  const closed = /"AppleClamshellState"\s*=\s*(Yes|No)/.exec(text)?.[1];
  if (closed === undefined) return 'none';
  return closed === 'Yes' ? 'closed' : 'open';
}

/**
 * macOS: who is at the screen, of `ioreg -n Root`: `IOConsoleUsers`, one `{…}` per login session
 * (kCGSSessionOnConsoleKey the one on the screen, kCGSessionLoginDoneKey past the login window,
 * CGSSessionScreenIsLocked there only while its screen is locked), and `IOConsoleLocked`. Only the
 * yes and no of these keys are taken, never a name.
 */
export function parseConsole(text: string): { screen: boolean | null; locked: boolean | null } {
  if (text.trim() === '') return { screen: null, locked: null };
  const yes = (session: string, key: string) => new RegExp(`"${key}"\\s*=\\s*Yes`).test(session);
  const users = /"IOConsoleUsers"\s*=\s*\((.*)\)/.exec(text)?.[1] ?? '';
  const atScreen = users
    .split(/\}\s*,\s*\{/)
    .find((s) => yes(s, 'kCGSSessionOnConsoleKey') && yes(s, 'kCGSessionLoginDoneKey'));
  const console = /"IOConsoleLocked"\s*=\s*(Yes|No)/.exec(text)?.[1];
  let locked = console === undefined ? null : console === 'Yes';
  if (atScreen !== undefined) locked = locked === true || yes(atScreen, 'CGSSessionScreenIsLocked');
  return { screen: atScreen !== undefined, locked };
}

/** macOS: the built-in battery's line of `pmset -g batt`; a UPS has another name. */
export function parseInternalBattery(text: string): { battery: boolean; percent: number | null } {
  const line = text.split('\n').find((l) => l.includes('InternalBattery'));
  if (line === undefined || /present:\s*false/.test(line)) return { battery: false, percent: null };
  const percent = /(\d{1,3})%/.exec(line)?.[1];
  return { battery: true, percent: percent === undefined ? null : Number(percent) };
}

/** Linux: the state file of a lid, `state:      open`. */
export function parseLidFile(text: string): LidState {
  const state = /state:\s*(\w+)/.exec(text)?.[1];
  return state === 'open' || state === 'closed' ? state : 'unknown';
}

/** One login session of `loginctl show-session`, its properties by name. */
export type LoginSession = Readonly<Record<string, string>>;

/** `loginctl show-session ID... -p ...`: `Name=value` lines, an empty line between sessions. */
export function parseLoginSessions(text: string): LoginSession[] {
  return text
    .split(/\n\s*\n/)
    .map((block) =>
      Object.fromEntries(
        block
          .split('\n')
          .filter((line) => line.includes('='))
          .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
      ),
    )
    .filter((session) => Object.keys(session).length > 0);
}

/** The person's graphical session at this computer's own screen: not a greeter, not a remote one. */
export function screenSession(sessions: readonly LoginSession[]): LoginSession | null {
  const theirs = sessions.filter(
    (s) =>
      s.Class === 'user' && s.Remote === 'no' && ['x11', 'wayland', 'mir'].includes(s.Type ?? ''),
  );
  return theirs.find((s) => s.Active === 'yes') ?? theirs[0] ?? null;
}

/**
 * Linux: whether lingering is on for the account asked for, from what
 * `loginctl show-user <name> -p Linger` printed on either stream; null when it does not say. An
 * account with no login session is only known to logind while it lingers.
 */
export function parseLinger(text: string): boolean | null {
  const said = /^Linger=(yes|no)$/m.exec(text)?.[1];
  if (said) return said === 'yes';
  return /not logged in|known or logged in/.test(text) ? false : null;
}

/** `vitrine doctor`'s line on lingering; none when it could not be read. */
export function lingerLine(on: boolean | null, user: string): string | null {
  if (on === null) return null;
  return on
    ? `on: the services of ${user} keep running with nobody logged in, and start with the computer`
    : `off: the services of ${user} stop at the last logout and start at the next login. ` +
        `To keep them running: sudo loginctl enable-linger ${user}`;
}

/**
 * Linux: what the desktop says of its session. `IdleSinceHint` is when it last changed its mind, in
 * microseconds since the epoch, so while it says idle the last input is at least that long ago;
 * while it does not, no time is known, only that it does not count the session as idle.
 */
export function sessionIdle(
  session: LoginSession,
  now: number,
): Pick<MachineReads, 'idleSeconds' | 'idleHint' | 'locked'> {
  const locked = session.LockedHint === 'yes' ? true : session.LockedHint === 'no' ? false : null;
  const idleHint = session.IdleHint === 'yes' ? true : session.IdleHint === 'no' ? false : null;
  const since = Number(session.IdleSinceHint ?? 0);
  const idleSeconds =
    idleHint === true && since > 0 ? Math.max(0, Math.floor((now - since / 1000) / 1000)) : null;
  return { idleSeconds, idleHint, locked };
}
