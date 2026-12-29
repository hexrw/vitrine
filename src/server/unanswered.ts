// Tells the owner again of what nobody answered (src/core/unanswered.ts has the rules; docs/inbox.md,
// "Told again"): a look every half minute. Each goes to the Inbox, one row per question, and all that
// is due at one look is one notification, by the way the first one came: the desktop app while it
// notifies, a linked computer while the person is told there, else this server, as the session daemon
// would. A question answered, dropped or expired is no longer among what waits, so nothing has to be
// called off.
import type { Db } from '../core/db.ts';
import { sessionNames } from '../core/desktop.ts';
import { lookedAt, raiseNotification } from '../core/inbox.ts';
import { localUrl } from '../core/paths.ts';
import { clip, redact } from '../core/redact.ts';
import { getSettings } from '../core/settings.ts';
import {
  asked,
  type Due,
  lookAtWaiting,
  passStep,
  stepsOf,
  toldLine,
  waitingNow,
} from '../core/unanswered.ts';
import type { Notifier } from '../daemon/notify.ts';
import type { PresenceWord } from '../shared/types.ts';
import type { DesktopLease } from './desktop-lease.ts';

const LOOK_MS = 30_000;
/** After this long without a look the computer slept: the answer given on the phone comes first. */
const SLEPT_MS = 3 * LOOK_MS;
const AFTER_SLEEP_MS = 2 * 60_000;
/** A session whose page was read this recently is on the screen. */
const ON_SCREEN_MS = 2 * 60_000;

export interface UnansweredOptions {
  db: Db;
  /** How near the person is, read only when something is due. */
  presence: () => Promise<{ word: PresenceWord }>;
  /** Whether a page shows the session's chat now. */
  watched: (sessionId: string) => boolean;
  lease: Pick<DesktopLease, 'held' | 'toldElsewhere'>;
  notifier: Pick<Notifier, 'notify'>;
  notify: (sessions?: readonly string[]) => void;
  now?: () => number;
}

export class Unanswered {
  readonly #options: UnansweredOptions;
  readonly #now: () => number;
  #timer: ReturnType<typeof setInterval> | null = null;
  #lookedAt: number;
  #quietUntil: number;
  #looking = false;

  constructor(options: UnansweredOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#lookedAt = this.#now();
    // What came due while no server ran is told as after a sleep.
    this.#quietUntil = this.#now() + AFTER_SLEEP_MS;
  }

  start(everyMs = LOOK_MS): void {
    this.#timer ??= setInterval(() => {
      this.look().catch((error: unknown) =>
        console.error('vitrine: what nobody answered could not be told again:', error),
      );
    }, everyMs);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** One look; returns the keys of what was told. */
  async look(): Promise<string[]> {
    const now = this.#now();
    if (now - this.#lookedAt > SLEPT_MS) this.#quietUntil = now + AFTER_SLEEP_MS;
    this.#lookedAt = now;
    const { db } = this.#options;
    const steps = stepsOf(getSettings(db));
    if (this.#looking || now < this.#quietUntil || steps.length === 0) return [];
    this.#looking = true;
    try {
      const due = lookAtWaiting(db, waitingNow(db, now), steps, now);
      if (due.length === 0) return [];
      const here = (await this.#options.presence()).word === 'here';
      const heard = due.filter((w) => !(here && this.#onScreen(w, now)));
      const keys = heard.map((w) => w.key);
      passStep(
        db,
        due.map((w) => w.key),
        keys,
        steps,
        now,
      );
      if (heard.length > 0) this.#tell(heard, now);
      return keys;
    } finally {
      this.#looking = false;
    }
  }

  #onScreen({ sessionId }: Due, now: number): boolean {
    const { db, watched } = this.#options;
    return watched(sessionId) || now - lookedAt(db, sessionId) < ON_SCREEN_MS;
  }

  #tell(due: readonly Due[], now: number): void {
    const { db, lease, notifier, notify } = this.#options;
    const texts = asked(db, due);
    const nameOf = sessionNames(
      db,
      due.map((w) => w.sessionId),
    );
    const said = due.map((w) => ({
      ...w,
      title: clip(nameOf(w.sessionId).title, 80),
      text: clip(redact(texts.get(w.key) ?? ''), 300),
      line: toldLine(now - w.from, w.told + 1),
    }));
    for (const w of said) {
      try {
        raiseNotification(
          db,
          {
            kind: 'unanswered',
            title: `${w.title} still waits for you`,
            body: `${w.text}\n${w.line}`,
            about: { type: 'session', id: w.sessionId },
            key: `unanswered:${w.key}`,
          },
          { now },
        );
      } catch (error) {
        console.error('vitrine: a notification could not be raised:', error);
      }
    }
    notify([...new Set(due.map((w) => w.sessionId))]);
    const { systemNotifications, desktopNotifications, notificationsHide } = getSettings(db);
    // The linked computer the person is at hears of it over the link (link/notices.ts).
    if (systemNotifications === false || lease.toldElsewhere()) return;
    // The app takes a dialog told again for a new one (src/core/desktop.ts); it knows no questions.
    const app = lease.held() && desktopNotifications !== false;
    const ours = said.filter((w) => !(app && w.kind === 'dialog'));
    const [first] = ours;
    if (!first) return;
    const alone = ours.length === 1;
    notifier.notify({
      session: 'unanswered',
      title: alone
        ? `${first.title} still waits for you`
        : `${ours.length} questions still wait for you`,
      body:
        notificationsHide === true
          ? ''
          : alone
            ? `${clip(first.text, 140)} ${first.line}`
            : clip(ours.map((w) => w.title).join(', '), 140),
      url: alone ? `${localUrl()}/s/${first.sessionId}` : `${localUrl()}/todo`,
    });
  }
}
