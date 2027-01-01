// Carrying on after a plan limit (docs/scheduling.md, "After a plan limit"), driven by the
// scheduler's tick, before it looks at what came due. When a limit refuses a request Claude Code
// writes one API error entry and the session waits; here the end of the transcript of each hosted
// session that runs is looked at, only when the file changed since, and for a session whose own
// switch or the setting limitCarryOn says so, one ordinary wake-up is made for a minute after the
// reset. The scheduler delivers it as any other: the same caps, the same Cancel and Wake now. What
// the stop says of the window goes to the plan's readings either way. A session through the Agent
// SDK is looked at the same way, and what its stream says counts where its transcript shows no
// stop. The rules are src/core/limit-stop.ts, the rows src/core/limit-wake.ts.
import { statSync } from 'node:fs';
import { lastTurn, timeOf } from '../core/after-sleep.ts';
import { transcriptCache } from '../core/cache.ts';
import { readContext } from '../core/compact.ts';
import type { Db } from '../core/db.ts';
import { type HostedRow, hasTerminal, listHosted } from '../core/hosted.ts';
import { raiseNotification } from '../core/inbox.ts';
import { locateTranscript } from '../core/indexer.ts';
import {
  carriesOn,
  decideLimitStop,
  type LimitStop,
  limitStop,
  RESET_FRESH_MS,
} from '../core/limit-stop.ts';
import {
  createLimitWake,
  lastCarried,
  limitSwitches,
  limitWakeId,
  openLimitWakes,
} from '../core/limit-wake.ts';
import { MINUTE, wakeHeldWords } from '../core/schedule.ts';
import { cancelEntry, getSchedule, moveEntry, wakePayload } from '../core/schedule-store.ts';
import { getSettings } from '../core/settings.ts';
import { getSession } from '../core/store.ts';
import { transcriptEnd } from './transcript-end.ts';

export interface LimitCarryOnOptions {
  db: Db;
  /** Where a Claude session's transcript is; default the indexer's lookup. */
  transcript?: (sessionId: string, cwd: string | null) => string | null;
  /** Told of each fresh stop once: the plan's readings learn that the window is spent. */
  stopped?: (stop: LimitStop) => void;
  /**
   * The stop the stream of a session through the Agent SDK told of, by hosted session, for a
   * transcript that does not show it; null when its last turn says otherwise, undefined (the
   * default) when nothing was heard.
   */
  said?: (hostedId: string) => LimitStop | null | undefined;
  /** When the spent window resets, for a stop that does not say; default: not known. */
  resetKnown?: (stop: LimitStop, now: number) => number | null;
}

interface Look {
  sessionId: string;
  path: string | null;
  soughtAt: number;
  size: number;
  mtime: number;
  stop: LimitStop | null;
  /** When its last turn was; null when nothing says. */
  turnAt: number | null;
  /** The stop the readings were told of. */
  told: string | null;
}

/** A transcript not found yet is looked for again after this. */
const SEEK_AGAIN_MS = MINUTE;

export class LimitCarryOn {
  readonly #db: Db;
  readonly #transcript: NonNullable<LimitCarryOnOptions['transcript']>;
  readonly #stopped: NonNullable<LimitCarryOnOptions['stopped']>;
  readonly #said: NonNullable<LimitCarryOnOptions['said']>;
  readonly #resetKnown: NonNullable<LimitCarryOnOptions['resetKnown']>;
  readonly #looks = new Map<string, Look>();

  constructor(o: LimitCarryOnOptions) {
    this.#db = o.db;
    this.#transcript = o.transcript ?? locateTranscript;
    this.#stopped = o.stopped ?? (() => {});
    this.#said = o.said ?? (() => undefined);
    this.#resetKnown = o.resetKnown ?? (() => null);
  }

  /** One tick; nothing on the one that saw a gap. Returns whether anything changed. */
  tick(now: number, settled: boolean): boolean {
    if (!settled) return false;
    const open = openLimitWakes(this.#db);
    const waited = new Set(open.map((e) => e.targetId));
    const rows = listHosted(this.#db).filter(
      (r) =>
        r.archivedAt === null && r.claudeSessionId && (r.state === 'running' || waited.has(r.id)),
    );
    const known = new Set(rows.map((r) => r.id));
    for (const id of this.#looks.keys()) if (!known.has(id)) this.#looks.delete(id);
    const setting = getSettings(this.#db).limitCarryOn === true;
    const switches = limitSwitches(this.#db);
    let changed = false;
    for (const row of rows) {
      const look = this.#look(row, now);
      const on = carriesOn(switches[row.id] ?? null, setting);
      // The transcript first: both name a stop by the same message.
      const said = hasTerminal(row) ? null : this.#said(row.id);
      const stop = look.stop ?? said;
      changed = this.#tidy(row, look, stop, on, open, now) || changed;
      if (stop && row.state === 'running') {
        changed = this.#stop(row, look, stop, on, now) || changed;
      }
    }
    return changed;
  }

  /** A wake-up whose session went on since, or whose switch was turned off, is dropped. */
  #tidy(
    row: HostedRow,
    look: Look,
    stop: LimitStop | null | undefined,
    on: boolean,
    open: ReturnType<typeof openLimitWakes>,
    now: number,
  ): boolean {
    let changed = false;
    for (const entry of open) {
      if (entry.targetId !== row.id) continue;
      const read = look.path !== null && look.size >= 0;
      const limit = wakePayload(entry).limit;
      // Nothing heard of it (asleep, this server just started), and the stop may have been its
      // stream's alone: only a later turn says that it went on.
      const unsaid = stop === undefined && (look.turnAt ?? 0) <= (limit?.at ?? 0);
      if (read && !unsaid && stop?.key !== limit?.key) {
        changed = cancelEntry(this.#db, entry.id, 'owner', 'prompted', now) || changed;
      } else if (!on && entry.state !== 'held') {
        changed = cancelEntry(this.#db, entry.id, 'owner', 'off', now) || changed;
      }
    }
    return changed;
  }

  #stop(row: HostedRow, look: Look, stop: LimitStop, on: boolean, now: number): boolean {
    if (look.told !== stop.key) {
      look.told = stop.key;
      if (now - stop.at < RESET_FRESH_MS) this.#stopped(stop);
    }
    const id = limitWakeId(row.id, stop.key);
    const had = getSchedule(this.#db, id);
    // One it has, whatever became of it, is the only one; but a switch turned off and on again
    // before the reset puts back the one it dropped.
    const dropped = had?.state === 'cancelled' && had.why === 'off';
    if (had && !dropped) return false;
    const verdict = decideLimitStop({
      stop: { ...stop, resetsAt: stop.resetsAt ?? this.#resetKnown(stop, now) },
      on,
      now,
      carriedAt: lastCarried(this.#db, row.id),
    });
    if (verdict.do === 'none') return false;
    if (dropped) {
      if (verdict.do !== 'wake') return false;
      const back = { nextAt: verdict.at, why: null, cancelledAt: null, cancelledBy: null };
      return moveEntry(this.#db, id, ['cancelled'], 'active', back, now);
    }
    const context = readContext(look.path);
    const entry = createLimitWake(
      this.#db,
      {
        hostedId: row.id,
        sessionId: row.claudeSessionId,
        stop,
        at: verdict.do === 'wake' ? verdict.at : null,
        why: verdict.do === 'hold' ? verdict.why : null,
        tokens: context?.tokens ?? null,
        model: context?.model ?? null,
        lifetimeMs: transcriptCache(look.path)?.lifetimeMs ?? null,
      },
      now,
    );
    if (entry && verdict.do === 'hold') this.#raise(row, id, verdict.why);
    return entry !== null;
  }

  #raise(row: HostedRow, id: string, why: string): void {
    const sid = row.claudeSessionId;
    try {
      raiseNotification(this.#db, {
        kind: 'plan-held',
        title: `Not carried on after the plan limit: ${row.title ?? 'a session'}`,
        body: `${wakeHeldWords(why)}\n\nWake now, in the session’s menu, tells it to go on.`,
        key: `plan-held:${id}`,
        about: sid && getSession(this.#db, sid) ? { type: 'session', id: sid } : null,
      });
    } catch (error) {
      console.error(error);
    }
  }

  /** The stop the session's transcript ends with, read again only when the file changed. */
  #look(row: HostedRow, now: number): Look {
    const sid = row.claudeSessionId ?? '';
    let look = this.#looks.get(row.id);
    if (!look || look.sessionId !== sid) {
      look = {
        sessionId: sid,
        path: null,
        soughtAt: 0,
        size: -1,
        mtime: -1,
        stop: null,
        turnAt: null,
        told: null,
      };
      this.#looks.set(row.id, look);
    }
    if (!look.path && now - look.soughtAt >= SEEK_AGAIN_MS) {
      look.soughtAt = now;
      try {
        look.path = this.#transcript(sid, row.cwd);
      } catch {
        look.path = null;
      }
    }
    if (!look.path) return look;
    try {
      const { size, mtimeMs } = statSync(look.path);
      if (size === look.size && mtimeMs === look.mtime) return look;
      look.size = size;
      look.mtime = mtimeMs;
      const end = transcriptEnd(look.path);
      const last = lastTurn(end);
      look.stop = limitStop(end);
      look.turnAt = last && timeOf(last);
    } catch {
      Object.assign(look, { path: null, size: -1, mtime: -1, stop: null, turnAt: null });
    }
    return look;
  }
}
