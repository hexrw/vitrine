// The system notifications (docs/notifications.md): finds what is new, has it described
// (src/core/notices.ts) and sends it by one way (src/core/notice-way.ts). New is a session Vitrine
// runs that asks, one that ends its turn after working a while, an Inbox notification of a kind the
// owner wants told, and what others here hand over: what nobody answered (unanswered.ts), what waits
// on a linked computer (link/notices.ts), a test.
//
//   app       listed in the desktop app's next read of its status (desktop-routes.ts)
//   page      offered to the open pages by their stream; the first to claim it shows it
//   fallback  sent from here (notice-sender.ts), also when no page claimed it in three seconds
//
// The phones with the iPhone app open are told beside that: each reads it and shows its own.
//
// The session daemon's own are silent while this runs (desktop-lease.ts). Its limits hold here: one
// per session in 30 seconds and six a minute; a question they hold back comes at a later look.
// The first look tells nothing: what asked before was told before.
import { and, asc, gt, inArray, isNull } from 'drizzle-orm';
import { type Db, storeVersion } from '../core/db.ts';
import { desktopNow, sessionNames, wholeOfSystem } from '../core/desktop.ts';
import { withSdkStatus } from '../core/hosted.ts';
import { withBoardFacts } from '../core/hosted-rows.ts';
import { aboutOf } from '../core/inbox.ts';
import { type NoticeWay, phonesToo, wayOf } from '../core/notice-way.ts';
import { answerOf, makeNotice, type NoticeFacts, type Offer, offerOf } from '../core/notices.ts';
import { hostedReplies, resultLine } from '../core/replies.ts';
import * as t from '../core/schema.ts';
import { noteWord } from '../core/sent-from.ts';
import { getSettings } from '../core/settings.ts';
import { answerRequest, requestById } from '../core/system-requests.ts';
import { timed } from '../core/timed.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { NOTICE_GROUPS, noticeKindOf, noticeOn } from '../shared/notice-kinds.ts';
import type {
  ChatAnswer,
  ChatAnswerResponse,
  ChatRequest,
  DesktopAsking,
  DesktopNotices,
  HostedSession,
  NoticeKind,
  PhoneNoticeOffer,
  SystemNotice,
} from '../shared/types.ts';
import type { DesktopLease } from './desktop-lease.ts';

const LOOK_MS = 5000;
/** After a change that reached this server. */
const SOON_MS = 1000;
/** How long the open pages have to claim one. */
export const CLAIM_MS = 3000;
/** One notification per session in this long, and so many in all a minute. */
const PER_SESSION_MS = 30_000;
const PER_MINUTE = 6;
/** A turn that took less is no news when it ends. */
const WORKED_MS = 45_000;
/** Somebody who typed in the terminal this lately looks at it. */
const TYPED_MS = 10_000;
/** How long the app has to show one: it reads every 15 seconds at the least. */
const APP_MS = 2 * 60_000;
/** How long a phone has to read one that waits for no answer: its network may just have changed. */
const PHONE_MS = 2 * 60_000;
/** How long what is not followed to its answer counts as open. */
const OPEN_MS = 12 * 3_600_000;

/** What a session asks, from one look to the next. */
interface Asked {
  request: string | null;
  since: number | null;
  /** The notification's id. */
  id: string;
  offer: Offer | null;
  /** It was told, or need not be. */
  over: boolean;
}

/** One that another part of the server found. */
interface Told {
  until: number;
  /** Whether it has been answered since, so that the app takes it back. */
  over: () => boolean;
  /** The session whose dialog it tells again: it has the buttons that dialog's own had. */
  asks: string | null;
}

interface Kept {
  notice: SystemNotice;
  until: number;
}

/** What became of a press: done; gone: what the notification showed is no longer asked. */
export type Pressed = 'done' | 'gone';

/** By which way one went, in the end. */
export type Shown = Exclude<NoticeWay, 'elsewhere' | 'itself'> | 'nothing-here';

export interface NoticesOptions {
  db: Db;
  /** The sessions Vitrine runs, as the daemon lists them. */
  hosted: () => Promise<HostedSession[]>;
  /** The requests held for an answer, and the way an answer takes (chat-live.ts). */
  live: {
    requests(): readonly ChatRequest[];
    respond(id: string, answer: ChatAnswer): Promise<ChatAnswerResponse>;
  };
  lease: Pick<DesktopLease, 'app' | 'toldElsewhere'>;
  /** The open pages: how many, and telling them that there is one to claim. */
  pages: () => number;
  offer: (id: string) => void;
  /** Tells the phones with the iPhone app open of one, and later that it is over. */
  phones?: (one: PhoneNoticeOffer) => void;
  /** The server's own way, with the session it is about; false when this computer has none. */
  send: (notice: SystemNotice, sessionId: string | null) => Promise<boolean>;
  /** Tells open pages which sessions changed. */
  notify?: (sessions?: readonly string[]) => void;
  lastReply?: (db: Db, hostedId: string) => { at: number | null; text: string } | null;
  now?: () => number;
  /** How long the open pages have to claim one (CLAIM_MS). */
  claimMs?: number;
}

/** The request held says it best: the session's own word for it comes later, or is another one. */
const kindOf = (asking: DesktopAsking, request: ChatRequest | undefined): NoticeKind => {
  switch (request?.kind ?? asking.kind) {
    case 'permission':
      return 'permission';
    case 'question':
    case 'elicitation':
      return 'question';
    default:
      return 'waiting';
  }
};

/** In place of the kind's own words, for a dialog that has some. */
const whatOf = (asking: DesktopAsking, request: ChatRequest | undefined): string | undefined =>
  (request?.kind ?? asking.kind) === 'plan' ? 'Has a plan for you' : undefined;

/** It told of a question that is answered by now. */
const isOver = (notice: SystemNotice, open: readonly string[]): boolean =>
  notice.urgent && !open.includes(notice.id);

export class SystemNotices {
  readonly #options: NoticesOptions;
  readonly #now: () => number;
  /** What each session asks, by its id; null until the first look. */
  #asked: Map<string, Asked> | null = null;
  /** Since when each session works. */
  readonly #working = new Map<string, number>();
  /** When those of the last minute went out, and of which group. */
  #sent: { at: number; group: string }[] = [];
  readonly #forApp = new Map<string, Kept>();
  /** What the open phones were told of, by its id. */
  readonly #forPhones = new Map<string, Kept>();
  /** Told by others here: open until then, or until it says that it is over. */
  readonly #open = new Map<string, Told>();
  /** Offered to the pages: what to do once one claims it, or none does. */
  readonly #offered = new Map<string, { notice: SystemNotice; claimed: () => void }>();
  /** The newest Inbox notification looked at. */
  #inboxAt: number;
  /** The last look at the Inbox, and since when each kind the owner chose then is told. */
  #inboxLook: { at: number; from: ReadonlyMap<string, number> };
  #made = 0;
  #looking = false;
  /** All that a look reads, as the last one left it, and whether something still has to be told. */
  #seen = '';
  #owed = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  #soon: ReturnType<typeof setTimeout> | null = null;

  constructor(options: NoticesOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#inboxAt = this.#now();
    this.#inboxLook = { at: this.#inboxAt, from: new Map() };
  }

  start(everyMs = LOOK_MS): void {
    this.#timer ??= setInterval(() => void this.lookNow(), everyMs);
  }

  /** Something changed on this server: a look in a moment, one for all that changes in it. */
  soon(): void {
    if (!this.#timer) return;
    this.#soon ??= setTimeout(() => {
      this.#soon = null;
      void this.lookNow();
    }, SOON_MS);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    if (this.#soon) clearTimeout(this.#soon);
    this.#timer = null;
    for (const { claimed } of this.#offered.values()) claimed();
  }

  /** A look that logs what goes wrong in it: the timer's, and one after something changed. */
  async lookNow(): Promise<void> {
    try {
      await this.look();
    } catch (error) {
      console.error('vitrine: the notifications could not be looked at:', error);
    }
  }

  /** One look: sends what is new. */
  async look(): Promise<void> {
    if (this.#looking) return;
    this.#looking = true;
    try {
      // While the daemon does not answer, nobody knows what its sessions do.
      const list = await this.#options.hosted().catch(() => null);
      if (!list) return;
      const { db } = this.#options;
      const seen = this.#mark(list);
      if (seen === this.#seen && !this.#owed) return;
      this.#owed = false;
      timed('notifications', () => {
        const hosted = withLifecycle(db, list).map(withSdkStatus);
        const asking = this.#askingNow(hosted);
        this.#asks(asking, hosted);
        this.#rests(hosted, new Set(asking.map((a) => a.id)));
        this.#inbox();
        this.#takeBack();
      });
      this.#seen = seen;
    } finally {
      this.#looking = false;
    }
  }

  /** While this stays the same there is nothing new: most looks end here. */
  #mark(hosted: readonly HostedSession[]): string {
    const { db, live } = this.#options;
    return [
      storeVersion(db),
      ...hosted.map((h) => `${h.id} ${h.state} ${h.status} ${h.sdk?.pending} ${h.sdk?.turn}`),
      ...live.requests().map((r) => r.id),
    ].join('\n');
  }

  /** The sessions Vitrine runs that ask; one whose record is not read yet by what the daemon says. */
  #askingNow(hosted: readonly HostedSession[]): DesktopAsking[] {
    const { db, live } = this.#options;
    const runs = new Map(hosted.map((h) => [h.claudeSessionId ?? h.id, h.id]));
    const asking = desktopNow(db, hosted, live.requests(), { anew: false }).asking.flatMap((a) => {
      const hostedId = a.hostedId ?? runs.get(a.id);
      return hostedId ? [{ ...a, hostedId }] : [];
    });
    const known = new Set(asking.map((a) => a.id));
    const more = hosted.filter(
      (h) => h.status === 'waiting' && h.claudeSessionId && !known.has(h.claudeSessionId),
    );
    const nameOf = sessionNames(
      db,
      more.map((h) => h.claudeSessionId ?? ''),
    );
    return [
      ...asking,
      ...more.map((h) => ({
        ...nameOf(h.claudeSessionId ?? ''),
        hostedId: h.id,
        kind: 'input' as const,
        text: h.waitingFor ?? '',
        since: null,
      })),
    ];
  }

  #asks(asking: readonly DesktopAsking[], hosted: readonly HostedSession[]): void {
    const { db, live } = this.#options;
    const before = this.#asked;
    const now = this.#now();
    const settings = getSettings(db);
    const after = new Map<string, Asked>();
    this.#asked = after;
    for (const one of asking) {
      const old = before?.get(one.id);
      const request = one.request?.id ?? null;
      const same =
        old !== undefined &&
        (old.request && request
          ? old.request === request
          : old.since === one.since || one.since === null || old.since === null);
      const asked: Asked = same
        ? { ...old, request: request ?? old.request, since: one.since ?? old.since }
        : {
            request,
            since: one.since,
            id: this.#askId(one, old),
            offer: null,
            over: before === null,
          };
      after.set(one.id, asked);
      if (asked.over) continue;
      // The request comes a moment after the session says that it waits: told with the next look.
      if (!request && !same && one.kind !== 'dialog') {
        this.#owed = true;
        continue;
      }
      const held = live.requests().find((r) => r.id === request);
      const system = request && !held ? requestById(db, request) : undefined;
      const offer = held
        ? offerOf(held, settings)
        : system
          ? this.#systemOffer(wholeOfSystem(system, settings), one.text)
          : null;
      const what = whatOf(one, held);
      const facts: NoticeFacts = {
        kind: kindOf(one, held),
        id: asked.id,
        at: now,
        session: one,
        text: offer?.text ?? one.text,
        ...(offer ? { offer } : {}),
        ...(what ? { what } : {}),
      };
      if (!this.#maySend(`session:${one.id}`, now)) {
        this.#owed = true;
        continue;
      }
      asked.over = true;
      asked.offer = offer;
      const typed = hosted.find((h) => h.id === one.hostedId)?.inputAt ?? 0;
      void this.#send(facts, { itself: true, typing: now - typed < TYPED_MS });
    }
  }

  /** The same after a restart of the server, so that an app takes nothing back that still waits. */
  #askId(one: DesktopAsking, old: Asked | undefined): string {
    const id = `ask:${one.id}:${one.since ?? one.request?.id ?? ''}`;
    return old?.id === id ? `${id}~${++this.#made}` : id;
  }

  /** What a session asks the desktop app to do: answered like a permission, for this once. */
  #systemOffer(whole: string | null, text: string): Offer {
    return {
      actions:
        whole === null
          ? []
          : [
              { id: 'allow', label: 'Allow once' },
              { id: 'deny', label: 'Deny' },
            ],
      text,
      whole,
    };
  }

  /** Who ended a turn that took a while. */
  #rests(hosted: readonly HostedSession[], asking: ReadonlySet<string>): void {
    const { db } = this.#options;
    const now = this.#now();
    const ran = hosted.flatMap((h) =>
      h.state === 'running' && h.claudeSessionId ? [{ ...h, sid: h.claudeSessionId }] : [],
    );
    const here = new Set(ran.map((h) => h.sid));
    for (const id of this.#working.keys()) if (!here.has(id)) this.#working.delete(id);
    for (const h of ran) {
      const since = this.#working.get(h.sid);
      if (h.status === 'busy') {
        if (since === undefined) this.#working.set(h.sid, this.#busySince(h.sid) ?? now);
        continue;
      }
      this.#working.delete(h.sid);
      if (since === undefined || h.status !== 'idle' || asking.has(h.sid)) continue;
      if (now - since < WORKED_MS || !this.#maySend(`session:${h.sid}`, now)) continue;
      const facts: NoticeFacts = {
        kind: 'finished',
        id: `finished:${h.sid}:${now}`,
        at: now,
        session: { ...sessionNames(db, [h.sid])(h.sid), hostedId: h.id },
        workedMs: now - since,
        text: this.#lastWords(h.id, since),
        early: Boolean(withBoardFacts(db, [h], now)[0]?.stoppedEarly),
      };
      void this.#send(facts, { itself: true, typing: now - (h.inputAt ?? 0) < TYPED_MS });
    }
  }

  #busySince(sessionId: string): number | null {
    const row = this.#options.db
      .select({ status: t.sessions.status, at: t.sessions.statusAt })
      .from(t.sessions)
      .where(inArray(t.sessions.id, [sessionId]))
      .get();
    return row?.status === 'busy' && row.at !== null && row.at <= this.#now() ? row.at : null;
  }

  /** The line that sums up the turn's last message; null when it left none. */
  #lastWords(hostedId: string, since: number): string | null {
    const { db, lastReply = (d, id) => hostedReplies(d, id, 1).replies[0] ?? null } = this.#options;
    try {
      const reply = lastReply(db, hostedId);
      return reply && (reply.at ?? 0) >= since ? resultLine(reply.text) : null;
    } catch {
      // No transcript to read: the notification says that it finished.
      return null;
    }
  }

  /** What came into the Inbox of a kind the owner wants told, and did not arrive read. */
  #inbox(): void {
    const { db } = this.#options;
    const chosen = getSettings(db).notifyKinds;
    const kinds = NOTICE_GROUPS.filter((g) => noticeOn(g.id, chosen)).flatMap((g) => g.inbox ?? []);
    const now = this.#now();
    // A kind turned on since the last look is told from that look on, not what came before.
    const { at: last, from } = this.#inboxLook;
    const since = new Map(kinds.map((kind) => [kind, from.get(kind) ?? last]));
    this.#inboxLook = { at: now, from: since };
    if (kinds.length === 0) {
      this.#inboxAt = now;
      return;
    }
    const n = t.notifications;
    const rows = db
      .select()
      .from(n)
      .where(
        and(
          gt(n.latestAt, this.#inboxAt),
          inArray(n.kind, kinds),
          isNull(n.readAt),
          isNull(n.dismissedAt),
        ),
      )
      .orderBy(asc(n.latestAt))
      .limit(PER_MINUTE)
      .all();
    for (const row of rows) {
      if (row.latestAt <= (since.get(row.kind) ?? 0)) {
        this.#inboxAt = row.latestAt;
        continue;
      }
      const kind = noticeKindOf(row.kind);
      const session = row.sessionId ? sessionNames(db, [row.sessionId])(row.sessionId) : null;
      // Each stands for itself: only the same one, raised again, takes its place.
      const group = session ? `session:${session.id}` : `inbox:${row.id}`;
      // Those that do not fit now come with a later look.
      if (!this.#maySend(session ? group : null, now)) {
        this.#owed = true;
        return;
      }
      this.#inboxAt = row.latestAt;
      if (!kind) continue;
      const path = aboutOf(db, row.aboutType, row.aboutId)?.path;
      void this.#send({
        kind,
        id: `inbox:${row.id}:${row.latestAt}`,
        at: now,
        session,
        ...(session ? {} : { title: row.title, to: path ?? '/inbox' }),
        text: session ? [row.title, row.body].filter(Boolean).join(': ') : row.body,
        group,
      });
    }
  }

  #maySend(group: string | null, now: number): boolean {
    this.#sent = this.#sent.filter((s) => now - s.at < 60_000);
    if (this.#sent.length >= PER_MINUTE) return false;
    return !this.#sent.some((s) => s.group === group && now - s.at < PER_SESSION_MS);
  }

  /**
   * One that another part of the server found: by the same way, past the limits. `over` and `asks`:
   * Told.
   */
  tell(
    facts: Omit<NoticeFacts, 'id' | 'at'>,
    { over = () => false, asks = null }: Partial<Pick<Told, 'over' | 'asks'>> = {},
  ): Promise<Shown> {
    const now = this.#now();
    const id = `${facts.kind}:${now}-${++this.#made}`;
    this.#open.set(id, { until: now + OPEN_MS, over, asks });
    // It shows what it may answer, whole.
    const offer = asks === null ? null : this.#asked?.get(asks)?.offer;
    const again = offer?.whole ? { offer, text: offer.text } : {};
    return this.#send({ ...facts, ...again, id, at: now });
  }

  async #send(
    facts: NoticeFacts,
    { itself = false, typing = false }: { itself?: boolean; typing?: boolean } = {},
  ): Promise<Shown> {
    const { db, lease, pages, send } = this.#options;
    const settings = getSettings(db);
    const on = settings.systemNotifications !== false && noticeOn(facts.kind, settings.notifyKinds);
    const way = (open: number): NoticeWay =>
      wayOf({
        on,
        // What waits on another computer is told here because the person is here.
        elsewhere: facts.kind !== 'computer' && facts.kind !== 'test' && lease.toldElsewhere(),
        app: settings.desktopNotifications === false ? null : lease.app(),
        itself,
        pages: open,
        typing,
      });
    const notice = this.#asSet(facts);
    const first = way(pages());
    const here = first !== 'none' && first !== 'elsewhere' && first !== 'itself';
    // A test says by which way they come here.
    const phones = facts.kind !== 'test' && phonesToo({ on, typing, pages: pages() });
    if (here || phones) this.#sent.push({ at: facts.at, group: notice.group });
    if (phones) this.#tellPhones(notice);
    if (!here) return 'none';
    if (first === 'app') {
      this.#forApp.set(notice.id, { notice, until: facts.at + APP_MS });
      return 'app';
    }
    if (first === 'page' && (await this.#claimed(notice))) return 'page';
    return (await send(notice, facts.session?.id ?? null)) ? 'fallback' : 'nothing-here';
  }

  /** The notification, saying as much as the owner's settings let it. */
  #asSet(facts: NoticeFacts): SystemNotice {
    const settings = getSettings(this.#options.db);
    return makeNotice(facts, {
      text: settings.notificationsHide !== true,
      sound: settings.notificationSound === true,
    });
  }

  /** One that is sent to nobody: a phone's test. */
  describe(facts: Omit<NoticeFacts, 'id' | 'at'>): SystemNotice {
    const now = this.#now();
    return this.#asSet({ ...facts, id: `${facts.kind}:${now}-${++this.#made}`, at: now });
  }

  #tellPhones(notice: SystemNotice): void {
    const until = notice.at + (notice.urgent ? OPEN_MS : PHONE_MS);
    this.#forPhones.set(notice.id, { notice, until });
    this.#options.phones?.({ id: notice.id });
  }

  /** What a phone shows; null once it is over, or too long ago. */
  forPhone(id: string): SystemNotice | null {
    const kept = this.#forPhones.get(id);
    if (!kept || kept.until <= this.#now()) return null;
    return isOver(kept.notice, this.#openNow()) ? null : kept.notice;
  }

  /** Tells the phones which of those they were told of wait for no answer any more. */
  #takeBack(): void {
    const open = this.#openNow();
    for (const [id, { notice, until }] of this.#forPhones) {
      const over = isOver(notice, open);
      if (!over && until > this.#now()) continue;
      this.#forPhones.delete(id);
      if (over) this.#options.phones?.({ id, over: true });
    }
  }

  /** The ids of all that still wait for an answer. */
  #openNow(): string[] {
    const now = this.#now();
    for (const [id, { until, over }] of this.#open) {
      if (until <= now || over()) this.#open.delete(id);
    }
    return [...[...(this.#asked?.values() ?? [])].map((a) => a.id), ...this.#open.keys()];
  }

  /** Offers it to the open pages; whether one took it. */
  #claimed(notice: SystemNotice): Promise<boolean> {
    return new Promise((done) => {
      const end = (taken: boolean) => {
        clearTimeout(timer);
        this.#offered.delete(notice.id);
        done(taken);
      };
      const timer = setTimeout(() => end(false), this.#options.claimMs ?? CLAIM_MS);
      this.#offered.set(notice.id, { notice, claimed: () => end(true) });
      this.#options.offer(notice.id);
    });
  }

  /** A page takes it: the first one only. Null for the others, and once it went another way. */
  claim(id: string): SystemNotice | null {
    const offered = this.#offered.get(id);
    offered?.claimed();
    return offered?.notice ?? null;
  }

  /** What the desktop app shows; `open` is null until the first look, when nobody knows yet. */
  forApp(): DesktopNotices {
    const now = this.#now();
    for (const [id, { until }] of this.#forApp) if (until <= now) this.#forApp.delete(id);
    const open = this.#openNow();
    return {
      // One answered before the app read it is no news.
      show: [...this.#forApp.values()]
        .map((one) => one.notice)
        .filter((notice) => !isOver(notice, open)),
      open: this.#asked && open,
    };
  }

  /**
   * A button pressed in the desktop app: answers by the way an answer on the card takes, and only
   * while the very thing the notification showed is asked.
   */
  async press(id: string, action: string, text: string | null): Promise<Pressed> {
    const { db, live, notify } = this.#options;
    const asks = this.#open.get(id)?.asks;
    const asked = asks
      ? this.#asked?.get(asks)
      : [...(this.#asked?.values() ?? [])].find((a) => a.id === id);
    const { request, offer } = asked ?? {};
    if (!request || !offer) return 'gone';
    const held = live.requests().find((r) => r.id === request);
    if (held) {
      // The settings as they are now: buttons turned off since answer nothing.
      if (offerOf(held, getSettings(db)).whole !== offer.whole) return 'gone';
      const answer = answerOf(held, offer, action, text);
      if (!answer || (await live.respond(held.id, answer)).outcome !== 'answered') return 'gone';
      noteWord(db, held.sessionId, { kind: 'desktop' });
      return 'done';
    }
    const system = requestById(db, request);
    if (!system || offer.whole === null || !offer.actions.some((a) => a.id === action)) {
      return 'gone';
    }
    if (wholeOfSystem(system, getSettings(db)) !== offer.whole) return 'gone';
    const done = answerRequest(db, request, { allow: action === 'allow' });
    if (typeof done === 'string') return 'gone';
    notify?.([done.sessionId]);
    return 'done';
  }
}
