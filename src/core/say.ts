// The word for the computer this process runs on ("Mac", or "computer" on anything else), read once,
// and Vitrine's own sentences said with it as they are printed, answered or kept (docs/web.md, "The
// word for this computer"). Never for what a person or a session wrote.
import { type ComputerWord, computerWord, sayComputer } from '../shared/computer-word.ts';

export const COMPUTER_WORD: ComputerWord = computerWord(process.env, process.platform);

/** One of Vitrine's own sentences, as this computer says it: on a Mac, the same text. */
export const sayHere = (text: string, word: ComputerWord = COMPUTER_WORD): string =>
  word === 'Mac' ? text : sayComputer(text);

/**
 * From here on, what this process prints is said for this computer. For a command whose output is
 * Vitrine's own words alone: never one that prints a value, a file, a mail or what a session wrote.
 */
export function sayOutput(
  word: ComputerWord = COMPUTER_WORD,
  out: Pick<Console, 'log' | 'error'> = console,
): void {
  if (word === 'Mac') return;
  for (const name of ['log', 'error'] as const) {
    const print = out[name].bind(out);
    out[name] = (...args: unknown[]) =>
      print(...args.map((arg) => (typeof arg === 'string' ? sayComputer(arg) : arg)));
  }
}

/** What the helper's and the master's prompts gain where Vitrine runs on no Mac; none on one. */
export const computerRule = (word: ComputerWord = COMPUTER_WORD): string[] =>
  word === 'Mac'
    ? []
    : [
        '- This Vitrine runs on a Linux computer: say computer, never Mac, for the machine it runs on, also where a tool’s answer says Mac (the owner’s pages say computer there).',
      ];
