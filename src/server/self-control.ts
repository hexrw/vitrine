// What a session asked for itself, done once its turn has ended (docs/sessions.md, "A session ends
// itself"), on the scheduler's tick (src/server/scheduler.ts). Sleep and archive are the ones the
// owner's Stop, the idle rule and Done use (putToSleep and archiveSessions in
// src/daemon/archive.ts), for both kinds of session. The rules are src/core/self-control.ts; the
// daemon, the clock and the two acts are injected, so tests drive it with a fake daemon.
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { openRequest } from '../core/compact-store.ts';
import type { Db } from '../core/db.ts';
import { getHosted, type HostedRow, hasTerminal, liveRecordOf } from '../core/hosted.ts';
import { cancelEntry, getSchedule, moveEntry, type ScheduleRow } from '../core/schedule-store.ts';
import * as t from '../core/schema.ts';
import {
  archiveBlocks,
  askedAnyway,
  openSelf,
  SELF_KIND,
  type SelfFacts,
  selfLeftOpen,
  selfVerdict,
  selfView,
} from '../core/self-control.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { archiveSessions, putToSleep } from '../daemon/archive.ts';
import { DaemonUnavailable } from '../daemon/client.ts';
import type { HostedSession } from '../shared/types.ts';
import { noteSelfArchived } from './inbox-events.ts';
import { daemonCalls, type SchedulerDaemon } from './scheduler.ts';

/** A prompt this soon after a /compact Vitrine typed is that /compact, not a new turn's. */
const COMPACT_SLACK_MS = 10_000;

export interface SelfControlOptions {
  db: Db;
  /** Tells the pages something changed (the hub). */
  notify: (sessions?: readonly string[]) => void;
  daemon?: Pick<SchedulerDaemon, 'list' | 'read'>;
  /** Claude Code's live session files. */
  live?: typeof readLive;
  /** The two acts; default those of src/daemon/archive.ts, over the daemon's socket. */
  sleep?: (hostedId: string) => Promise<void>;
  archive?: (hostedId: string) => Promise<void>;
}

export class SelfControl {
  readonly #db: Db;
  readonly #notify: SelfControlOptions['notify'];
  readonly #daemon: Pick<SchedulerDaemon, 'list' | 'read'>;
  readonly #live: typeof readLive;
  readonly #sleep: (hostedId: string) => Promise<void>;
  readonly #archive: (hostedId: string) => Promise<void>;

  constructor(options: SelfControlOptions) {
    const { db } = options;
    this.#db = db;
    this.#notify = options.notify;
    this.#daemon = options.daemon ?? daemonCalls();
    this.#live = options.live ?? readLive;
    this.#sleep = options.sleep ?? ((id) => putToSleep(db, id, 'asked'));
    this.#archive =
      options.archive ??
      (async (id) => {
        await archiveSessions(db, [id], true, 'self');
      });
  }

  /** One look at each session that asked; whether anything changed. */
  async tick(now: number): Promise<boolean> {
    const open = openSelf(this.#db, null);
    if (open.length === 0) return false;
    let views: Map<string, HostedSession>;
    try {
      views = new Map((await this.#daemon.list()).map((v) => [v.id, v]));
    } catch (error) {
      // No daemon now: looked at again when it answers.
      if (error instanceof DaemonUnavailable) return false;
      throw error;
    }
    const on = getSettings(this.#db).sessionSelfControl !== false;
    let changed = false;
    for (const entry of open) {
      const row = entry.targetId ? getHosted(this.#db, entry.targetId) : null;
      // Removed, or its terminal runs another Claude session now (/clear, another resume).
      if (!row || (row.claudeSessionId && row.claudeSessionId !== entry.sessionId)) {
        changed = cancelEntry(this.#db, entry.id, 'vitrine', 'gone', now) || changed;
        continue;
      }
      if (!on) {
        changed = cancelEntry(this.#db, entry.id, 'vitrine', 'off', now) || changed;
        continue;
      }
      try {
        changed = (await this.#look(entry, row, views.get(row.id), now)) || changed;
      } catch (error) {
        console.error(`vitrine: ${row.id} could not ${entry.action} itself:`, error);
      }
    }
    return changed;
  }

  async #look(
    entry: ScheduleRow,
    row: HostedRow,
    view: HostedSession | undefined,
    now: number,
  ): Promise<boolean> {
    const facts = this.#facts(entry, row, view);
    let verdict = selfVerdict(facts, now);
    if (verdict === 'read') {
      // One without a terminal has no box to type in.
      const read = hasTerminal(row) ? await this.#daemon.read(row.id).catch(() => null) : null;
      verdict = selfVerdict({ ...facts, draft: read?.draft ?? null }, now);
    }
    if (verdict === 'wait' || verdict === 'read') return false;
    if (verdict === 'drop') {
      return cancelEntry(this.#db, entry.id, 'vitrine', 'prompted', now);
    }
    if (verdict === 'late') return cancelEntry(this.#db, entry.id, 'vitrine', 'late', now);
    if (verdict === 'done') {
      return moveEntry(this.#db, entry.id, ['active'], 'done', { lastAt: now }, now);
    }
    const sid = entry.sessionId ?? '';
    if (facts.action === 'archive') {
      // A question or a wake-up since it asked: it stays, with what it still waits for.
      const left = selfLeftOpen(this.#db, sid, row.id);
      if (archiveBlocks(left, askedAnyway(entry)).length > 0) {
        return cancelEntry(this.#db, entry.id, 'vitrine', 'left-open', now);
      }
    }
    // Taken first, so a Cancel pressed meanwhile and this never both win.
    if (!moveEntry(this.#db, entry.id, ['active'], 'done', { lastAt: now }, now)) return false;
    try {
      if (facts.action === 'archive') await this.#archive(row.id);
      else await this.#sleep(row.id);
    } catch (error) {
      const archived = getHosted(this.#db, row.id)?.archivedAt != null;
      if (!archived) {
        // Tried again at the next tick.
        moveEntry(this.#db, entry.id, ['done'], 'active', { lastAt: null }, now);
        throw error;
      }
      console.error(error);
    }
    if (facts.action === 'archive') noteSelfArchived(this.#db, row.id, sid, entry.note, now);
    this.#notify([sid]);
    return true;
  }

  #facts(entry: ScheduleRow, row: HostedRow, view: HostedSession | undefined): SelfFacts {
    const sid = entry.sessionId ?? '';
    const state = view?.state ?? row.state;
    return {
      action: selfView(entry).action,
      askedAt: entry.createdAt,
      running: state === 'running',
      archived: row.archivedAt !== null,
      status: view?.status ?? null,
      statusAt: liveRecordOf(row, this.#live())?.statusAt ?? null,
      promptedAt: this.#prompted(row.promptedAt, sid),
      inputAt: view?.inputAt ?? null,
      compacting: openRequest(this.#db, sid) !== null,
      draft: undefined,
    };
  }

  /** The last prompt through the daemon, unless it was the /compact Vitrine typed. */
  #prompted(at: number | null, sessionId: string): number | null {
    if (at === null) return null;
    const sent = this.#db
      .select({ sentAt: t.compactRequests.sentAt })
      .from(t.compactRequests)
      .where(and(eq(t.compactRequests.sessionId, sessionId), isNotNull(t.compactRequests.sentAt)))
      .orderBy(desc(t.compactRequests.sentAt))
      .get()?.sentAt;
    return sent && Math.abs(at - sent) < COMPACT_SLACK_MS ? null : at;
  }

  /** The owner's Cancel; null when there is no such entry waiting. */
  cancel(id: string): ScheduleRow | null {
    const entry = getSchedule(this.#db, id);
    if (entry?.kind !== SELF_KIND || !cancelEntry(this.#db, id, 'owner', 'owner')) return null;
    this.#notify(entry.sessionId ? [entry.sessionId] : undefined);
    return entry;
  }
}
