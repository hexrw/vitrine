// Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): the rules, as plain functions. The
// web server holds the machine's idle sleep off while `decideAwake` says so (src/server/awake/);
// this file decides, reads the power source's words and says the doctor's line. Not a session's
// own Keep awake (docs/sessions.md), which only keeps Vitrine from putting one session to sleep.
import { AWAKE_LINGER_MS, awakeSays } from '../shared/keep-awake.ts';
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
  // Each of these absent: not so.
  /** Routines' runs going now. */
  routines?: number;
  /** The next wake-up or routine, when it is due within minutes. */
  dueAt?: number | null;
  /** Long-living sessions about to go on by themselves, when the setting counts them. */
  longWaiting?: number;
  /** When something of the above was last so. */
  workedAt?: number | null;
  /** When it ends (keepAwakeUntil). */
  until?: number | null;
  /** The battery's share of charge, and the floor it is let go under (0: none). */
  battery?: number | null;
  floor?: number;
  now?: number;
}

export interface AwakeDecision {
  hold: boolean;
  why: Exclude<KeepAwakeWhy, 'unsupported' | 'failed'>;
}

/** A wake-up or a routine counts from this long before it is due, and as long after. */
export const AWAKE_AHEAD_MS = 5 * 60_000;

/** Whether sessions decide: then working sessions, routines and wake-ups are looked at. */
export const countsSessions = (choice: KeepMacAwake): boolean =>
  choice === 'sessions' || choice === 'both';

/** What works now, or is about to, the first that holds; null for nothing. */
export function workWhy(
  f: Pick<AwakeFacts, 'working' | 'routines' | 'dueAt' | 'longWaiting'>,
): 'working' | 'routine' | 'wake-up' | 'long' | null {
  if (f.working > 0) return 'working';
  if ((f.routines ?? 0) > 0) return 'routine';
  if (f.dueAt != null) return 'wake-up';
  return (f.longWaiting ?? 0) > 0 ? 'long' : null;
}

/** What the setting waits for, or null while it is not so. */
function reason(f: AwakeFacts, now: number): AwakeDecision['why'] | null {
  if (f.choice === 'always') return 'always';
  const sessions = countsSessions(f.choice);
  const work = sessions ? workWhy(f) : null;
  if (work) return work;
  if ((f.choice === 'remote' || f.choice === 'both') && f.remote) return 'remote';
  const rested = sessions && f.workedAt != null && now - f.workedAt < AWAKE_LINGER_MS;
  return rested ? 'resting' : null;
}

/**
 * Whether to hold idle sleep off, and why. The time it ends comes first, then what the setting
 * waits for (`idle` when it is not so), then the power: on battery, or power not known, it holds
 * only with the switch on, and then not under the floor.
 */
export function decideAwake(f: AwakeFacts): AwakeDecision {
  const now = f.now ?? Date.now();
  if (f.choice === 'off') return { hold: false, why: 'off' };
  if (f.until != null && now >= f.until) return { hold: false, why: 'ended' };
  const why = reason(f, now);
  if (why === null) return { hold: false, why: 'idle' };
  if (f.power !== 'mains') {
    if (!f.onBattery) return { hold: false, why: 'battery' };
    if (f.battery != null && f.battery < (f.floor ?? 0)) return { hold: false, why: 'low-battery' };
  }
  return { hold: true, why };
}

/** Whether the decision needs the power source read: a setting on, and a condition on the power. */
export const needsPower = (choice: KeepMacAwake, onBattery: boolean, floor = 0): boolean =>
  choice !== 'off' && (!onBattery || floor > 0);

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

/** `vitrine doctor`'s line for Keep this Mac awake, from the server's answer. */
export function awakeDoctorLine(s: KeepAwakeState, when: (at: number) => string): string {
  const { word, why } = awakeSays(s, when);
  if (word === 'off') return 'off: nothing is held';
  const set = `${s.choice}${s.onBattery ? ', on battery too' : ''}`;
  return `${word}: ${why} (set to ${set}${s.pid !== null ? `; child pid ${s.pid}` : ''})`;
}
