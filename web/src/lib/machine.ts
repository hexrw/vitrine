// This computer's words on the Settings page (docs/machine.md): the read-only line under the
// setting, from GET /api/machine. Plain functions, no DOM.
import { inputAgo } from '@shared/machine-words';
import type { MachineState } from '@shared/types';
import { THIS_COMPUTER as W } from './glossary-settings';

/** What was detected, whatever the setting says. */
const detectedWords = (s: MachineState): string =>
  s.why === 'unread' ? W.undetected : W.detected[s.detected];

/** Whether you are at it now, and by what. */
function presenceWords(s: MachineState): string {
  if (s.word === 'nobody') return W.nobody;
  if (s.word === 'unknown') return W.unknown;
  const parts: string[] = [W[s.word]];
  if (s.word === 'away' && s.lid === 'closed') parts.push(W.lidClosed);
  if (s.word === 'away' && s.locked === true) parts.push(W.locked);
  if (s.idleSeconds !== null) parts.push(W.lastInput(inputAgo(s.idleSeconds)));
  return `${parts.join(', ')}.`;
}

/**
 * The line: "Detected: your own computer. You are here, last input 12 s ago." Set by hand, what the
 * setting says comes first ("Set to a server, so nobody is taken to sit at it. Detected: your own
 * computer."), so the two halves never seem to contradict each other.
 */
export function machineLine(s: MachineState): string {
  if (s.choice === 'auto') return `${detectedWords(s)} ${presenceWords(s)}`;
  const set = `${W.set[s.choice]} ${detectedWords(s)}`;
  // The setting's own words say that nobody is at it.
  return s.word === 'nobody' ? set : `${set} ${presenceWords(s)}`;
}
