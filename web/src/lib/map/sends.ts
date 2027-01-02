// The messages written on the map's cards (docs/map.md, "Sending and answering"). They outlive the box
// they were typed in, which goes as soon as another card has the focus: what is on its way, the
// one-time id a text keeps until it has arrived, and what went last, for an interrupt that puts it
// back into Claude Code's own input.
import type { SentPrompt } from '../conversation';
import { InFlight, newSendId, promptSendKey } from '../send-once';

/** As the chat has it: an interrupt puts back what went lately, and no more than a few of them. */
const LATELY_MS = 15 * 60_000;
const LATELY_MAX = 10;

export class CardSends {
  /** Of texts that have not arrived, as far as this page heard. */
  readonly #ids = new Map<string, string>();
  readonly #flights = new InFlight<Error | null>();
  readonly #going = new Map<string, number>();
  readonly #went = new Map<string, readonly SentPrompt[]>();
  readonly #listeners = new Set<() => void>();
  #last = 0;

  readonly follow = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  /** A message to this session is on its way. */
  readonly going = (session: string): boolean => (this.#going.get(session) ?? 0) > 0;

  /**
   * Sends a text once, however often it is asked for while it is on its way; null, or why it did not
   * arrive. Sent again after that it has the same id: where only the answer was lost, the server
   * types nothing a second time.
   */
  send(
    session: string,
    text: string,
    post: (sendId: string) => Promise<unknown>,
    now: () => number = Date.now,
  ): Promise<Error | null> {
    const key = promptSendKey(session, text);
    return this.#flights.run(key, async () => {
      const id = this.#ids.get(key) ?? newSendId();
      this.#ids.set(key, id);
      this.#move(session, 1);
      const at = now();
      try {
        await post(id);
        this.#ids.delete(key);
        this.#last += 1;
        const entry: SentPrompt = { id: this.#last, text, at, queued: false, state: 'sent' };
        this.#went.set(session, [...(this.#went.get(session) ?? []), entry].slice(-LATELY_MAX));
        return null;
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      } finally {
        this.#move(session, -1);
      }
    });
  }

  /** What went to this session from here lately, the oldest first. */
  lately(session: string, now = Date.now()): SentPrompt[] {
    return (this.#went.get(session) ?? []).filter((s) => s.at > now - LATELY_MS);
  }

  /** These came back from Claude Code's input: they are not there a second time. */
  cameBack(session: string, back: readonly SentPrompt[]): void {
    const gone = new Set(back.map((s) => s.id));
    this.#went.set(
      session,
      (this.#went.get(session) ?? []).filter((s) => !gone.has(s.id)),
    );
  }

  #move(session: string, by: 1 | -1): void {
    const n = (this.#going.get(session) ?? 0) + by;
    if (n > 0) this.#going.set(session, n);
    else this.#going.delete(session);
    for (const fn of this.#listeners) fn();
  }
}
