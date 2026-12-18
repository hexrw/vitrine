// The New routine form's When box read by the small model (docs/scheduling.md, "The When box"):
// whether to ask the server (the form's own reader refused the words, 3 to 200 characters, words
// not asked already), when (1.5 s after the last keystroke, one request at a time and none within
// 5 s of the last answer, the newest words), and which answer the box shows (only one for the
// words in it). Plain data and an injected clock, no DOM. Words: glossary-routines.ts.
import type { RoutineWhenRead } from '@shared/types';

/** Quiet after the last keystroke before asking. */
export const ASK_AFTER_MS = 1500;
/** The least time from one answer to the next request. */
export const ASK_GAP_MS = 5000;
export const ASK_MIN_CHARS = 3;
/** The route's longest text. */
export const ASK_MAX_CHARS = 200;

/** What the model made of the words in `text`, as the box keeps it. */
export type WhenRead =
  | { text: string; state: 'waiting' }
  | { text: string; state: 'understood'; phrase: string }
  | { text: string; state: 'notUnderstood' }
  | { text: string; state: 'unavailable' };

/** Whether words go to the model: the form does not read them itself, 3 to 200 characters. */
export function worthAsking(text: string, settled: boolean): boolean {
  const t = text.trim();
  return !settled && t.length >= ASK_MIN_CHARS && t.length <= ASK_MAX_CHARS;
}

/** When the next request may go: 1.5 s after the last keystroke and 5 s after the last answer. */
export const askAt = (lastKeyAt: number, lastAnswerAt: number | null): number =>
  Math.max(lastKeyAt + ASK_AFTER_MS, lastAnswerAt === null ? 0 : lastAnswerAt + ASK_GAP_MS);

/** The route's answer for the words asked. */
export function readOf(text: string, answer: RoutineWhenRead): WhenRead {
  if ('phrase' in answer) return { text, state: 'understood', phrase: answer.phrase };
  if ('notUnderstood' in answer) return { text, state: 'notUnderstood' };
  return { text, state: 'unavailable' };
}

/** The read when it is for these words; null when it was for others. */
export const readFor = (text: string, read: WhenRead | null | undefined): WhenRead | null =>
  read && read.text === text ? read : null;

export interface AskClock {
  now(): number;
  /** Runs `fn` after `ms`; the function returned cancels it. */
  later(fn: () => void, ms: number): () => void;
}

export interface WhenAskerOptions {
  clock: AskClock;
  /** The route (POST /api/routines/read-when); a failure reads as unavailable. */
  ask: (text: string) => Promise<RoutineWhenRead>;
  /** Whether the form reads the words without a model (its reader takes them, or Edit kept them). */
  settled: (text: string) => boolean;
  /** What the box shows for its words: the model's read, or null for the form's own line. */
  onRead: (read: WhenRead | null) => void;
}

/**
 * Asks the route about the words in the box: 1.5 s after the last keystroke, one request at a
 * time and none within 5 s of the last answer; a change meanwhile waits for the rest, then the
 * newest words go once. An answer for words no longer in the box is not shown; the same words
 * again show the last answer without asking.
 */
export class WhenAsker {
  readonly #o: WhenAskerOptions;
  #text: string | null = null;
  #lastKeyAt = 0;
  #lastAnswerAt: number | null = null;
  #flying: string | null = null;
  #last: WhenRead | null = null;
  #cancel: (() => void) | null = null;

  constructor(o: WhenAskerOptions) {
    this.#o = o;
  }

  /** The words in the box changed. */
  typed(text: string): void {
    this.#text = text;
    this.#lastKeyAt = this.#o.clock.now();
    this.#unschedule();
    if (this.#last && this.#last.text === text) {
      this.#o.onRead(this.#last);
      return;
    }
    if (!worthAsking(text, this.#o.settled(text))) {
      this.#o.onRead(null);
      return;
    }
    this.#o.onRead({ text, state: 'waiting' });
    // While a request is out, the newest words go once its answer is in.
    if (this.#flying === null) this.#schedule();
  }

  /** The form closed: nothing more is asked, and an answer still out is not shown. */
  stop(): void {
    this.#text = null;
    this.#unschedule();
  }

  #unschedule(): void {
    this.#cancel?.();
    this.#cancel = null;
  }

  #schedule(): void {
    const wait = Math.max(0, askAt(this.#lastKeyAt, this.#lastAnswerAt) - this.#o.clock.now());
    this.#cancel = this.#o.clock.later(() => {
      this.#cancel = null;
      this.#fire();
    }, wait);
  }

  #fire(): void {
    const text = this.#text;
    if (text === null || this.#flying !== null || this.#last?.text === text) return;
    if (!worthAsking(text, this.#o.settled(text))) return;
    this.#flying = text;
    this.#o
      .ask(text)
      .then(
        (answer) => readOf(text, answer),
        (): WhenRead => ({ text, state: 'unavailable' }),
      )
      .then((read) => {
        this.#flying = null;
        this.#lastAnswerAt = this.#o.clock.now();
        this.#last = read;
        const now = this.#text;
        if (now === text) this.#o.onRead(read);
        else if (now !== null && worthAsking(now, this.#o.settled(now))) this.#schedule();
      });
  }
}
