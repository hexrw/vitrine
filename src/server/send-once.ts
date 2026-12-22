// A prompt typed once per press (docs/chat.md, "Sending"). The page sends a one-time id with each
// prompt; a second request with an id already taken for the same session in the last 10 minutes
// types nothing and gets the first one's answer, while the first is still typing or after. A
// failed send forgets its id, so the same press may go again. Kept in memory only (a restart
// forgets), at most SEND_ONCE_MAX ids, the oldest dropped first. No id (an older page): every
// request is sent.

export const SEND_ONCE_MS = 10 * 60_000;
export const SEND_ONCE_MAX = 1000;
/** The longest id taken: the page's is 32 characters. */
export const SEND_ID_MAX = 128;

export class SendOnce<T> {
  readonly #seen = new Map<string, { at: number; answer: Promise<T> }>();
  readonly #now: () => number;
  readonly #max: number;
  readonly #ms: number;

  constructor({
    now = Date.now,
    max = SEND_ONCE_MAX,
    ms = SEND_ONCE_MS,
  }: { now?: () => number; max?: number; ms?: number } = {}) {
    this.#now = now;
    this.#max = max;
    this.#ms = ms;
  }

  /** How many ids are kept now. */
  get size(): number {
    return this.#seen.size;
  }

  /** `send`'s answer, or, for an id this session already took, the answer that send had. */
  run(session: string, id: string | null | undefined, send: () => Promise<T>): Promise<T> {
    if (!id) return send();
    this.#forgetOld();
    const key = `${session}\n${id}`;
    const seen = this.#seen.get(key);
    if (seen) return seen.answer;
    const answer = send();
    this.#seen.set(key, { at: this.#now(), answer });
    answer.catch(() => {
      if (this.#seen.get(key)?.answer === answer) this.#seen.delete(key);
    });
    for (const oldest of this.#seen.keys()) {
      if (this.#seen.size <= this.#max) break;
      this.#seen.delete(oldest);
    }
    return answer;
  }

  /** Ids older than the window: the map is in the order they came, so from its start. */
  #forgetOld(): void {
    const since = this.#now() - this.#ms;
    for (const [key, seen] of this.#seen) {
      if (seen.at >= since) break;
      this.#seen.delete(key);
    }
  }
}
