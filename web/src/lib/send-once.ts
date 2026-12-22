// One press, one prompt (docs/chat.md, "Sending"). A send goes once while it is in flight: a
// second trigger of the same send (Enter and a tap in one gesture, a double tap, a prepared
// prompt's Send now pressed twice) gets the first one's answer and starts nothing. Its answer or
// its failure lets the next one go. Each press carries a one-time id, which the server types
// once for: a request repeated after a lost answer is answered as the first was.

/** A one-time id for one press of Send: 16 random bytes in hex. */
export function newSendId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** What makes two sends of a session's prompt the same: the session and the words. */
export const promptSendKey = (hostedId: string, text: string): string =>
  `${hostedId}\n${text.replace(/\s+/g, ' ').trim()}`;

/** The sends in flight, by key. */
export class InFlight<T> {
  readonly #going = new Map<string, Promise<T>>();

  /** Whether a send of `key` is in flight. */
  going(key: string): boolean {
    return this.#going.has(key);
  }

  /** `send` is the send of `key` in flight until it settles, answered or failed. */
  hold(key: string, send: Promise<T>): void {
    this.#going.set(key, send);
    const done = () => {
      if (this.#going.get(key) === send) this.#going.delete(key);
    };
    send.then(done, done);
  }

  /**
   * Starts the send of `key`, unless one is in flight: then that one's promise, and `start` is
   * not called.
   */
  run(key: string, start: () => Promise<T>): Promise<T> {
    const going = this.#going.get(key);
    if (going) return going;
    const send = start();
    this.hold(key, send);
    return send;
  }
}
