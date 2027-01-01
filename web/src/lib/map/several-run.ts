// One text on its way to several sessions (docs/map.md, "Several at once"). It outlives the dialog it was
// written in: closed and opened again while some are still to get it, the dialog shows this same
// sending and cannot start a second one beside it.
import { newSendId, promptSendKey } from '../send-once';

/** What became of one of them. */
export type Sent = { state: 'sending' | 'sent' } | { state: 'failed'; why: string };

export interface RunNow {
  text: string;
  /** By hosted session. */
  became: ReadonlyMap<string, Sent>;
  sending: boolean;
}

export class SeveralRun {
  #now: RunNow = { text: '', became: new Map(), sending: false };
  /** The same text to the same session is one message until it arrived, however often it is sent. */
  readonly #ids = new Map<string, string>();
  readonly #listeners = new Set<() => void>();

  readonly follow = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };
  readonly get = (): RunNow => this.#now;

  /** The dialog was opened: what became of an earlier one is over, unless it still goes on. */
  opened(): void {
    if (!this.#now.sending) this.#put({ became: new Map() });
  }

  /** One text for all of them: changed halfway, some would have had another. */
  type(text: string): void {
    if (!this.#now.sending) this.#put({ text });
  }

  /**
   * Sends it to each in this order, one at a time: one that sleeps is answered only once it woke, and
   * a browser has six connections for everything. Null while another one goes on; else how many got
   * it and how many did not.
   */
  async send(
    to: readonly string[],
    post: (session: string, text: string, sendId: string) => Promise<unknown>,
    onSent: (session: string) => void,
  ): Promise<{ sent: number; missed: number } | null> {
    if (this.#now.sending) return null;
    const { text } = this.#now;
    // One left out now that missed it before is no part of this any more.
    const became = new Map([...this.#now.became].filter(([, b]) => b.state !== 'failed'));
    for (const id of to) became.set(id, { state: 'sending' });
    this.#put({ became, sending: true });
    let missed = 0;
    for (const session of to) {
      const key = promptSendKey(session, text);
      const id = this.#ids.get(key) ?? newSendId();
      this.#ids.set(key, id);
      try {
        await post(session, text, id);
        this.#ids.delete(key);
        this.#became(session, { state: 'sent' });
        onSent(session);
      } catch (error) {
        missed += 1;
        const why = error instanceof Error ? error.message : String(error);
        this.#became(session, { state: 'failed', why });
      }
    }
    this.#put(missed === 0 ? { sending: false, text: '' } : { sending: false });
    return { sent: to.length - missed, missed };
  }

  #became(session: string, what: Sent): void {
    this.#put({ became: new Map(this.#now.became).set(session, what) });
  }

  #put(change: Partial<RunNow>): void {
    this.#now = { ...this.#now, ...change };
    for (const fn of this.#listeners) fn();
  }
}
