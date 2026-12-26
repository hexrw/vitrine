// Up to when the owner looked at each session, as a page holds it (docs/remote.md, "What follows
// you"): the server keeps one mark a session for the person, on every device, and sends them with the
// Sessions list; what this page looked at since, and what another open page tells, is laid over them.
// Pure: api/read-marks.ts runs it in the browser.
// The page's shell loads it (api/live.ts): it imports nothing of the pages.
import type { ReadMarks, ReadMarksEvent, ReadMarksInput } from '@shared/types';

/** What a page knows beyond the list's answer: marks alone, no beginning. */
export type Marks = Pick<ReadMarks, 'sessions' | 'home'>;

export const NO_MARKS: Marks = { sessions: {}, home: null };

const later = (a: number | null, b: number | null): number | null =>
  a === null ? b : b === null ? a : Math.max(a, b);

/** Two sets of marks as one: the later look wins. The same object when `more` adds nothing. */
export function mergeMarks<T extends Marks>(marks: T, more: Marks): T {
  const news = Object.entries(more.sessions).filter(([id, at]) => at > (marks.sessions[id] ?? 0));
  const home = later(marks.home, more.home);
  if (news.length === 0 && home === marks.home) return marks;
  return { ...marks, sessions: { ...marks.sessions, ...Object.fromEntries(news) }, home };
}

/** Marks by session as they were written; what is no moment is left out. */
export function parseMarks(raw: string | null): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const marks: Record<string, number> = {};
    for (const [id, at] of Object.entries(parsed)) {
      if (typeof at === 'number' && Number.isFinite(at)) marks[id] = at;
    }
    return marks;
  } catch {
    return {};
  }
}

/** One stored moment, read: no later than now; null when never set or unreadable. */
export function parseMoment(raw: string | null, now: number): number | null {
  if (!raw) return null;
  const at = Number(raw);
  return Number.isFinite(at) && at > 0 ? Math.min(at, now) : null;
}

/** The data of a `read` event; what cannot be read is no mark. */
export function parseReadEvent(data: string): Marks {
  let event: Partial<ReadMarksEvent> | null = null;
  try {
    event = JSON.parse(data) as Partial<ReadMarksEvent> | null;
  } catch {
    return NO_MARKS;
  }
  return {
    sessions: parseMarks(JSON.stringify(event?.sessions ?? {})),
    home: typeof event?.home === 'number' ? event.home : null,
  };
}

/** What a browser kept before the server did, under these keys (local storage). */
export const OLD_KEYS = {
  sessions: 'vitrine.terminals.seen',
  since: 'vitrine.terminals.seenSince',
  home: 'vitrine.home.seen',
} as const;

/**
 * The marks a browser kept by itself, to send up once: the later mark wins at the server, and the
 * keys go once it has them. Null when it kept none.
 */
export function oldMarks(
  read: (key: string) => string | null,
  now: number,
): Omit<ReadMarksInput, 'now'> | null {
  const sessions = parseMarks(read(OLD_KEYS.sessions));
  const home = parseMoment(read(OLD_KEYS.home), now);
  const since = parseMoment(read(OLD_KEYS.since), now);
  if (Object.keys(sessions).length === 0 && home === null && since === null) return null;
  return {
    sessions,
    ...(home === null ? {} : { home }),
    ...(since === null ? {} : { since }),
  };
}

/** Marks are sent at most this often: a session on screen is marked at each thing it does. */
export const SEND_EVERY_MS = 5000;
/** Marks made together (one session left, another opened) go together. */
const GATHER_MS = 50;

export interface MarkOutboxOptions {
  /** Sends marks to the server; rejects when it did not take them. */
  send(marks: Marks): Promise<void>;
  now(): number;
  /** Runs `then` after `ms`; the returned function calls it off. */
  after(ms: number, then: () => void): () => void;
}

/**
 * The marks on their way to the server: the first goes at once, the next ones together every
 * SEND_EVERY_MS at most, so a session is written once in that time however much it does. Marks the
 * server did not take wait for the next one or for flush().
 */
export class MarkOutbox {
  private waiting: Marks = NO_MARKS;
  private callOff: (() => void) | null = null;
  private sentAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: MarkOutboxOptions) {}

  add(marks: Marks): void {
    this.waiting = mergeMarks(this.waiting, marks);
    if (this.callOff) return;
    const wait = Math.max(GATHER_MS, this.sentAt + SEND_EVERY_MS - this.options.now());
    this.callOff = this.options.after(wait, () => this.flush());
  }

  /** Sends what waits now: the page is going away. */
  flush(): void {
    this.callOff?.();
    this.callOff = null;
    const marks = this.waiting;
    if (marks === NO_MARKS) return;
    this.waiting = NO_MARKS;
    this.sentAt = this.options.now();
    this.options.send(marks).catch(() => {
      this.waiting = mergeMarks(marks, this.waiting);
    });
  }
}

/**
 * What this page holds once the server answered its marks: their moments by the server's clock in
 * place of this device's own, unless it looked again meanwhile.
 */
export function settleMarks(mine: Marks, sent: Marks, kept: Marks): Marks {
  const sessions = { ...mine.sessions };
  for (const [id, at] of Object.entries(sent.sessions)) {
    const stands = kept.sessions[id];
    if (sessions[id] === at && stands !== undefined) sessions[id] = stands;
  }
  const home = mine.home === sent.home && kept.home !== null ? kept.home : mine.home;
  return { sessions, home };
}
