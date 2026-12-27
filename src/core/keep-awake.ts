// Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): the rules, as plain functions. The
// web server holds the machine's idle sleep off while `decideAwake` says so (src/server/awake/);
// this file decides, reads the power source's words and says the doctor's line. Not a session's
// own Keep awake (docs/sessions.md), which only keeps Vitrine from putting one session to sleep.
import type {
  AppSettings,
  KeepAwakeState,
  KeepAwakeWhy,
  KeepMacAwake,
  PowerSource,
} from '../shared/types.ts';

const CHOICES: readonly KeepMacAwake[] = ['off', 'sessions', 'remote', 'both', 'always'];

/** Nothing held, the setting off: before the first evaluation, and with no keeper. */
export const AWAKE_OFF: KeepAwakeState = {
  choice: 'off',
  onBattery: false,
  holding: false,
  why: 'off',
  working: 0,
  remote: false,
  power: 'unknown',
  problem: null,
  pid: null,
  since: null,
};

/** The setting's value; anything else is off. */
export function keepAwakeChoice(s: Partial<AppSettings>): KeepMacAwake {
  return CHOICES.includes(s.keepMacAwake as KeepMacAwake)
    ? (s.keepMacAwake as KeepMacAwake)
    : 'off';
}

export interface AwakeFacts {
  choice: KeepMacAwake;
  /** The battery switch (keepAwakeOnBattery). */
  onBattery: boolean;
  power: PowerSource;
  /** Hosted sessions working now. */
  working: number;
  /** Remote access is on. */
  remote: boolean;
}

export interface AwakeDecision {
  hold: boolean;
  why: Exclude<KeepAwakeWhy, 'unsupported' | 'failed'>;
}

/**
 * Whether to hold idle sleep off, and why. What the setting waits for comes first (`idle` when it
 * is not so), then the power: on battery, or power not known, it holds only with the switch on.
 */
export function decideAwake(f: AwakeFacts): AwakeDecision {
  if (f.choice === 'off') return { hold: false, why: 'off' };
  const working = f.working > 0;
  let why: AwakeDecision['why'] | null = null;
  if (f.choice === 'always') why = 'always';
  else if ((f.choice === 'sessions' || f.choice === 'both') && working) why = 'working';
  else if ((f.choice === 'remote' || f.choice === 'both') && f.remote) why = 'remote';
  if (why === null) return { hold: false, why: 'idle' };
  if (f.power !== 'mains' && !f.onBattery) return { hold: false, why: 'battery' };
  return { hold: true, why };
}

/** Whether the decision needs the power source read: a setting on and the battery switch off. */
export const needsPower = (choice: KeepMacAwake, onBattery: boolean): boolean =>
  choice !== 'off' && !onBattery;

/**
 * macOS's `pmset -g batt`: its first line says "Now drawing from 'AC Power'" (also a Mac with no
 * battery) or 'Battery Power' or 'UPS Power'. A UPS is counted as battery; anything else unknown.
 */
export function parsePmsetBatt(text: string): PowerSource {
  const from = /drawing from '([^']+)'/.exec(text)?.[1];
  if (from === 'AC Power') return 'mains';
  if (from === 'Battery Power' || from === 'UPS Power') return 'battery';
  return 'unknown';
}

/**
 * One entry of Linux's /sys/class/power_supply: its `type`, `online`, `status`, `scope` (Device for
 * a peripheral's battery) and `capacity` files.
 */
export interface PowerSupply {
  type: string;
  online?: string | null;
  status?: string | null;
  scope?: string | null;
  capacity?: string | null;
}

/**
 * Linux's power supplies: a Mains supply online is mains, Mains supplies all offline battery; with
 * none, a discharging battery is battery, and nothing at all (a desktop) is mains.
 */
export function linuxPower(supplies: readonly PowerSupply[]): PowerSource {
  const mains = supplies.filter((s) => s.type.trim() === 'Mains');
  if (mains.some((s) => s.online?.trim() === '1')) return 'mains';
  if (mains.length > 0) return 'battery';
  const batteries = supplies.filter((s) => s.type.trim() === 'Battery');
  if (batteries.length === 0) return supplies.length === 0 ? 'mains' : 'unknown';
  if (batteries.some((s) => s.status?.trim() === 'Discharging')) return 'battery';
  return 'unknown';
}

const sessions = (n: number) => (n === 1 ? '1 session' : `${n} sessions`);

/** `vitrine doctor`'s line for Keep this Mac awake, from the server's answer. */
export function awakeDoctorLine(s: KeepAwakeState): string {
  if (s.why === 'off') return 'off: nothing is held';
  const battery = s.onBattery ? ', on battery too' : '';
  const held = (what: string) =>
    `holding (${s.choice}${battery}): ${what}${s.pid !== null ? `, child pid ${s.pid}` : ''}`;
  switch (s.why) {
    case 'always':
      return held('always');
    case 'working':
      return held(`${sessions(s.working)} working`);
    case 'remote':
      return held('remote access is on');
    case 'idle':
      return `not holding (${s.choice}): ${idleWords(s.choice)}`;
    case 'battery':
      return `not holding (${s.choice}): ${s.power === 'unknown' ? 'power source not known, counted as battery' : 'on battery'}`;
    case 'unsupported':
    case 'failed':
      return `could not hold (${s.choice}): ${s.problem ?? 'no reason given'}`;
  }
}

/** What the setting waits for, said when it is not so. */
export function idleWords(choice: KeepMacAwake): string {
  if (choice === 'sessions') return 'nothing is working';
  if (choice === 'remote') return 'remote access is off';
  return 'nothing is working and remote access is off';
}
