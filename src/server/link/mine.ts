// GET /api/link/mine: what waits for the person on this computer, for a linked one to show beside
// its own (docs/computers.md, "What waits for you, everywhere"): To do's open view with the dialogs
// sessions stand still at, the reminders that came due, and the Inbox's unread notifications, from
// the same functions the pages here are answered by. A computer that may only look gets the numbers
// and no word. Improvements stay here: no computer acts on them from afar.
import type { Context } from 'hono';
import { type Db, storeVersion } from '../../core/db.ts';
import { desktopNow } from '../../core/desktop.ts';
import { waitingDialogs } from '../../core/dialogs.ts';
import { listHosted, toHosted } from '../../core/hosted.ts';
import { listInbox } from '../../core/inbox.ts';
import { liveSignature } from '../../core/sessions.ts';
import { inParts, part } from '../../core/timed.ts';
import { listTodo } from '../../core/todo.ts';
import { tellings } from '../../core/unanswered.ts';
import { waitsOnOwner } from '../../shared/late-answer.ts';
import type {
  ComputerLevel,
  HostedSession,
  InboxNotification,
  LinkMine as LinkMineAnswer,
  MineCounts,
  MineTodo,
} from '../../shared/types.ts';
import { KeptAnswer } from '../kept-answer.ts';
import { daemonList } from './board.ts';
import type { Self } from './self.ts';
import { waitsKey } from './waits.ts';

/** The most of one list that is sent, the latest first. */
export const LIST_MAX = 500;

export interface Mine {
  counts: MineCounts;
  todo: MineTodo;
  inbox: InboxNotification[];
}

/** `hosted`: the sessions Vitrine runs, as the daemon lists them. */
export function mineNow(db: Db, hosted: readonly HostedSession[], now = Date.now()): Mine {
  const open = listTodo(db, 'open', now);
  const dialogs = part('dialogs', () => waitingDialogs(db));
  const inbox = listInbox(db, null, now);
  const { count, asking } = part('needs you', () => desktopNow(db, hosted));
  const { items, waiting = [], waitingGone = [], reminders = [] } = open;
  const questions = items.filter(
    (i) => i.record.kind === 'question' && waitsOnOwner(i.record),
  ).length;
  const actions = items.filter((i) => i.record.kind === 'action').length;
  // A dialog by its session alone: the other computer names it so.
  const told = [...tellings(db)].map(([key, n]) => [key.replace(/^(d:.*):\d+$/, '$1'), n]);
  return {
    counts: {
      needs: count,
      asking: asking.length,
      questions,
      actions,
      reminders: reminders.length,
      unread: inbox.unread,
    },
    todo: {
      items: items.slice(0, LIST_MAX),
      waiting: waiting.slice(0, LIST_MAX),
      waitingGone: waitingGone.slice(0, LIST_MAX),
      dialogs: dialogs.slice(0, LIST_MAX),
      reminders: reminders.slice(0, LIST_MAX),
      expiryDays: open.expiryDays,
      retentionDays: open.retentionDays,
      ...(told.length > 0 ? { told: Object.fromEntries(told) } : {}),
    },
    inbox: inbox.notifications.filter((n) => n.readAt === null),
  };
}

export interface LinkMineOptions {
  db: Db;
  self: Pick<Self, 'computer'>;
  /** The session daemon's list; tests hand their own. Null: it is not running. */
  list?: () => Promise<HostedSession[] | null>;
}

export class LinkMine {
  readonly #options: LinkMineOptions;
  /** One answer for those that may only look, one for the others. */
  readonly #kept = { look: new KeptAnswer(), more: new KeptAnswer() };

  constructor(options: LinkMineOptions) {
    this.#options = options;
  }

  /** What waits here now, as a key that changes when an entry does (waits.ts). */
  async key(): Promise<string> {
    const { db, list = daemonList } = this.#options;
    const given = await list();
    return inParts('link waits', () => waitsKey(mineNow(db, this.#hosted(given))));
  }

  #hosted(given: HostedSession[] | null): HostedSession[] {
    return given ?? listHosted(this.#options.db).map((row) => toHosted(row));
  }

  async respond(c: Context, level: ComputerLevel): Promise<Response> {
    const { db, self, list = daemonList } = this.#options;
    const [{ id, name }, given] = await Promise.all([self.computer(), list()]);
    const looks = level === 'look';
    return inParts('link mine', () =>
      this.#kept[looks ? 'look' : 'more'].respond(c, {
        key: [
          storeVersion(db),
          part('live files looked at', liveSignature),
          given ? JSON.stringify(given) : 'no daemon',
          id,
          name,
        ].join('\n'),
        clock: true,
        build: () => {
          const { counts, todo, inbox } = mineNow(db, this.#hosted(given));
          return {
            answer: {
              computer: { id, name },
              counts,
              todo: looks ? null : todo,
              inbox: looks ? null : inbox,
            } satisfies Omit<LinkMineAnswer, 'now'>,
          };
        },
      }),
    );
  }
}
