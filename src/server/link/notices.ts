// One system notification, on the computer the person is at (docs/computers.md, "One notification").
// A session that stops to ask on a linked computer is told here when the person is here, or nearer
// to this one than to that one: this computer asks how near they are there, one word, and only when
// something new waits. The computer it waits on tells its own person by itself, as ever
// (src/server/notices.ts), and is the one that does whenever the two do not reach each other.
//
// So that it does not tell them too, this computer says on that one's stream that the person is here
// and is told here (`tells`), and that one holds its own back (held-back.ts). Said only while it is
// so, and kept to: what that one may have been silent about is told here, also when it does not
// answer, or the person has moved since.
import { linkedComputers } from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import type { NoticeFacts } from '../../core/notices.ts';
import { getSettings } from '../../core/settings.ts';
import { waitsOnOwner } from '../../shared/late-answer.ts';
import { sessionTitle } from '../../shared/session-title.ts';
import type { LinkMine, MachineKind, PresenceWord, TodoSession } from '../../shared/types.ts';
import type { LinkClient } from './client.ts';
import type { Self } from './self.ts';
import { stillCounts, wordUntil } from './told.ts';
import { NoAnswer, readJson } from './wire.ts';

/** How near the person is to a computer. Not known counts as nearer than away, as in machine.ts. */
const NEAR: Readonly<Record<PresenceWord, number>> = {
  here: 4,
  near: 3,
  unknown: 2,
  away: 1,
  nobody: 0,
};

export interface Presence {
  word: PresenceWord;
  kind: MachineKind;
}

/**
 * Which of two computers tells the person what waits on one of them (`home`): the one they are
 * nearer to; equally near, the person's own before a server; else the one it waits on. Null: that
 * one could not be asked, and each tells its own. Both computers come to the same answer.
 */
export function notifiesOn(home: Presence | null, other: Presence | null): 'home' | 'other' {
  if (home === null || other === null) return 'home';
  const nearer = NEAR[other.word] - NEAR[home.word];
  if (nearer !== 0) return nearer > 0 ? 'other' : 'home';
  return other.kind === 'own' && home.kind === 'server' ? 'other' : 'home';
}

/** A session that stands still until the person answers. */
export interface Ask {
  key: string;
  /** The Claude session's id. */
  session: string;
  title: string;
  /** What it asks, in a line. */
  body: string;
}

/** As the first word of a program's argument: never read as an option of it. */
const titleOf = (session: TodoSession): string =>
  sessionTitle({ ...session, cwd: null }).replace(/^[\s-]+/, '') || 'A session';

const LINE = 140;
const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > LINE ? `${line.slice(0, LINE - 1)}…` : line;
};

/** The dialogs and open questions there; a computer told only the numbers knows none by name. */
export function asksOf({ todo }: Pick<LinkMine, 'todo'>): Ask[] {
  if (todo === null) return [];
  // Told again there, it is news again here.
  const again = (key: string): string => {
    const told = todo.told?.[key] ?? 1;
    return told > 1 ? `~${told}` : '';
  };
  const dialogs = todo.dialogs.map(({ session, kind, asking, tool, action, waitingFor }) => ({
    key: `d:${session.id}:${asking?.callId ?? `${kind} ${tool} ${action} ${waitingFor}`}${again(`d:${session.id}`)}`,
    session: session.id,
    title: titleOf(session),
    body: oneLine(
      asking?.questions[0]?.question ?? waitingFor ?? 'Claude is waiting for an answer',
    ),
  }));
  const questions = todo.items.flatMap(({ record, session }) =>
    record.kind === 'question' && waitsOnOwner(record)
      ? [
          {
            key: `q:${record.id}${again(`q:${record.id}`)}`,
            session: session.id,
            title: titleOf(session),
            body: oneLine(record.text),
          },
        ]
      : [],
  );
  return [...dialogs, ...questions];
}

/** What began to wait between two answers: by name where both say, else how many more. */
export function newAsks(
  before: Pick<LinkMine, 'todo' | 'counts'> | null,
  after: Pick<LinkMine, 'todo' | 'counts'>,
): { asks: Ask[]; count: number } {
  if (before === null) return { asks: [], count: 0 };
  if (before.todo === null || after.todo === null) {
    const waits = ({ counts }: Pick<LinkMine, 'counts'>) => counts.asking + counts.questions;
    return { asks: [], count: Math.max(0, waits(after) - waits(before)) };
  }
  const known = new Set(asksOf(before).map((ask) => ask.key));
  const asks = asksOf(after).filter((ask) => !known.has(ask.key));
  return { asks, count: asks.length };
}

/** What one notification says of all of it. */
export function noticeOf(
  computer: { id: string; name: string },
  { asks, count }: { asks: readonly Ask[]; count: number },
): Omit<NoticeFacts, 'id' | 'at'> {
  const [first] = asks;
  const facts = { kind: 'computer', session: null, computer: computer.name, to: '/todo' } as const;
  if (first && new Set(asks.map((ask) => ask.session)).size === 1) {
    return {
      ...facts,
      title: first.title,
      text: first.body,
      group: `computer:${computer.id}:${first.session}`,
    };
  }
  return {
    ...facts,
    title: count === 1 ? `A session on ${computer.name} needs you` : `${count} things need you`,
    text: asks.map((ask) => ask.title).join(', '),
    group: `computer:${computer.id}`,
  };
}

/** A computer's word, as it came. */
export const readWord = (value: unknown): PresenceWord | null => {
  const word = (value as { word?: unknown } | null)?.word;
  return typeof word === 'string' && Object.hasOwn(NEAR, word) ? (word as PresenceWord) : null;
};

/** Whether a notification shows here at all: on Linux it takes notify-send (notice-sender.ts). */
export const canShow = (): boolean =>
  process.platform !== 'linux' ||
  Boolean(process.env.VITRINE_NOTIFY_LOG) ||
  Bun.which('notify-send', { PATH: `${process.env.PATH ?? ''}:/usr/local/bin:/usr/bin:/bin` }) !==
    null;

const ASK_MS = 5_000;

export interface LinkNoticesOptions {
  db: Db;
  self: Pick<Self, 'presence'>;
  client: Pick<LinkClient, 'request' | 'mayWorkOn' | 'mine'>;
  /** Shows one on the system (src/server/notices.ts). */
  tell: (facts: Omit<NoticeFacts, 'id' | 'at'>) => unknown;
  shows?: () => boolean;
  now?: () => number;
}

export class LinkNotices {
  /** Until when each linked computer was told that the person is told here. */
  readonly #said = new Map<string, number>();
  readonly #now: () => number;

  constructor(private readonly options: LinkNoticesOptions) {
    this.#now = options.now ?? Date.now;
  }

  /**
   * What that computer is told with each sign of life (routes.ts): the person is at this one, and
   * is told here what begins to wait there. Only while this one hears of it by name, over a line
   * that stands, and may show it.
   */
  async tells(id: string): Promise<boolean> {
    const { db, self, client, shows = canShow } = this.options;
    const can =
      client.mayWorkOn(id) &&
      client.mine(id).said !== null &&
      getSettings(db).systemNotifications !== false &&
      shows();
    const on = can && (await self.presence()).word === 'here';
    this.#said.set(id, wordUntil(this.#said.get(id) ?? 0, on, this.#now()));
    return on;
  }

  /** What waits on a linked computer is another list than it was. */
  async heard(id: string, before: LinkMine | null, after: LinkMine): Promise<void> {
    const { db, self, tell } = this.options;
    const news = newAsks(before, after);
    if (news.count === 0 || getSettings(db).systemNotifications === false) return;
    const computer = linkedComputers(db).find((one) => one.id === id);
    if (!computer) return;
    const here = await self.presence();
    // At a server nobody sits: it is never the nearer one.
    if (here.word === 'nobody') return;
    const there = await this.#askThere(id);
    // Whether that one left it to this one: its own word, else by what it was told last.
    const left = there?.quiet ?? stillCounts(this.#said.get(id) ?? 0, this.#now());
    const { kind } = computer;
    if (!left && notifiesOn(there && { word: there.word, kind }, here) !== 'other') return;
    tell(noticeOf(computer, news));
  }

  async #askThere(id: string): Promise<{ word: PresenceWord; quiet: boolean } | null> {
    try {
      const res = await this.options.client.request(id, 'presence', ASK_MS);
      if (res?.ok) {
        const said = await readJson(res, { max: 4096 });
        const word = readWord(said);
        return word && { word, quiet: (said as { quiet?: unknown }).quiet === true };
      }
      await res?.body?.cancel();
      return null;
    } catch (error) {
      if (error instanceof NoAnswer) return null;
      throw error;
    }
  }
}
