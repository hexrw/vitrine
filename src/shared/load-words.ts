// This machine's load in words, the same in the Inbox, for a session, in the command and on the
// page (docs/machine.md, "Its load").
import type { LoadLevel, LoadProcess, MachineLoad } from './types.ts';

/** What the words need of a reading. */
export type LoadFacts = Pick<MachineLoad, 'load1' | 'memory' | 'swapGrewMb' | 'reasons'>;

/** 31, 9.4: a load of ten and more as a whole number. */
export const loadNumber = (load: number): string =>
  load >= 10 ? String(Math.round(load)) : String(Math.round(load * 10) / 10);

/** "load 31, memory critical", "load 9.4, swap up 1.4 GB in 5 min". */
export function loadWords(l: LoadFacts): string {
  const parts: string[] = [];
  if (l.load1 !== null) parts.push(`load ${loadNumber(l.load1)}`);
  if (l.memory === 'critical') parts.push('memory critical');
  else if (l.memory === 'warn') parts.push('memory short');
  if (l.reasons.includes('swap') && l.swapGrewMb !== null) {
    parts.push(`swap up ${(l.swapGrewMb / 1024).toFixed(1)} GB in 5 min`);
  }
  return parts.join(', ');
}

/** The sentence every hold begins with. */
export const underLoad = (words: string): string =>
  `this machine is under load${words ? ` (${words})` : ''}`;

/** The levels as a word. */
export const LEVEL_WORD: Record<LoadLevel, string> = {
  fine: 'fine',
  strained: 'strained',
  critical: 'critical',
};

/** What a session is told beside the heavy slot while the machine is not fine; '' when it is. */
export function strainAdvice(load: MachineLoad | null): string {
  if (!load?.level || load.level === 'fine') return '';
  return `The machine is ${LEVEL_WORD[load.level]} (${loadWords(load)}): run one test file, wait before starting agents.`;
}

/**
 * The numbers in one line: "load 14 over 1 min, 11 over 5 min (strained from 8, critical from 16 on
 * 4 performance cores), memory ok, 4.2 GB of swap in use".
 */
export function loadNumbers(l: MachineLoad): string {
  const parts: string[] = [];
  if (l.load1 !== null) {
    const five = l.load5 === null ? '' : `, ${loadNumber(l.load5)} over 5 min`;
    const cores = `${l.cores} performance ${l.cores === 1 ? 'core' : 'cores'}`;
    parts.push(
      `load ${loadNumber(l.load1)} over 1 min${five} (strained from ${loadNumber(l.strainedAt)}, critical from ${loadNumber(l.criticalAt)} on ${cores})`,
    );
  }
  if (l.memory !== null) {
    parts.push(`memory ${{ ok: 'ok', warn: 'short', critical: 'critical' }[l.memory]}`);
  }
  if (l.swapUsedMb !== null && l.swapUsedMb >= 100) {
    parts.push(`${(l.swapUsedMb / 1024).toFixed(1)} GB of swap in use`);
  }
  return parts.join(', ');
}

/** "bun 115 % (Checkout), node 13 % (Search)": the busiest processes sessions started. */
export const processWords = (top: readonly LoadProcess[]): string =>
  top.map((p) => `${p.command} ${Math.round(p.cpu)} % (${p.name})`).join(', ');
