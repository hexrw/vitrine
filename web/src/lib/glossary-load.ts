// The words of this machine's load (docs/machine.md, "Its load"): the rail's mark, Storage and
// backup, the New session dialog. Loaded with those, never with the shell.
import type { LoadLevel } from '@shared/types';

const LEVEL: Record<LoadLevel, string> = {
  fine: 'Fine',
  strained: 'Strained',
  critical: 'Critical',
};

export const LOAD = {
  title: 'This machine’s load',
  level: LEVEL,
  unknown: 'Not known yet: Vitrine reads it every 15 seconds.',
  /** The mark's name: "This machine is critical: load 31, memory critical". */
  mark: (level: LoadLevel, words: string) =>
    `This machine is ${LEVEL[level].toLowerCase()}${words ? `: ${words}` : ''}`,
  since: (level: LoadLevel, time: string) => `${LEVEL[level]} since ${time}`,
  held: (time: string) =>
    `Nothing starts by itself since ${time}. It goes on a minute after the machine has room; what you start yourself is never held.`,
  busiest: 'Busiest of what sessions started',
  noneBusy: 'Nothing that a session started is busy.',
  notRead: 'The processes could not be read.',
  hour: 'Last hour',
  hourFine: (peak: string, time: string) => `fine; highest load ${peak} at ${time}`,
  hourSpent: (level: LoadLevel, minutes: number) =>
    `${LEVEL[level].toLowerCase()} for ${minutes} min`,
  hourPeak: (peak: string, time: string) => `highest load ${peak} at ${time}`,
  hourEmpty: 'nothing read yet',
  settings: 'When it counts as strained, and what waits then',
  failed: 'This machine’s load could not be read',
  /** New session, under the button. */
  startAnyway: (words: string) =>
    `This machine is under load${words ? ` (${words})` : ''}: start anyway?`,
};
