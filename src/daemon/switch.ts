// Moves a hosted session between its two kinds, a terminal and the Agent SDK (the daemon's call
// switchBacking): the same record, the same Claude session, the same conversation, one process at
// a time. daemon.ts gives what it knows of the session and does the steps; the rules and their
// order are here (docs/sessions.md, "Switching between the kinds").
//
// The order is what keeps a record whole: every check, the old process's end, one write of the
// record (the new kind, asleep), the start of the new kind. Whatever fails, or a daemon that is
// killed in between, leaves a session that sleeps as one kind or the other, never one that runs
// as the kind its record does not say.
import { SDK_NO_BYPASS } from '../core/agent/session-options.ts';
import type { Db } from '../core/db.ts';
import { getHosted, HostedError, type HostedRow, updateHosted } from '../core/hosted.ts';
import type { HostedBacking, HostedStartOptions } from '../shared/types.ts';
import type { Calls } from './protocol.ts';
import { wordsOf } from './sdk.ts';
import { within } from './sdk-sessions.ts';

/**
 * The old process has this long to end: longer than either kind's own stop takes with its kill
 * (the Agent SDK's: an interrupt, a close, an abort and a signal, about 14 s).
 */
const END_MS = 20_000;

export const SWITCH_BUSY = 'This session is being switched already.';
export const SWITCH_STOPPING =
  'The session daemon is stopping: switch the session once it runs again.';
export const SWITCH_ARCHIVED = 'This session is archived: bring it back first.';
export const SWITCH_ENDED = 'This session has ended: wake it first, then switch it.';
export const SWITCH_STARTING = 'This session is starting: switch it once Claude is ready.';
export const SWITCH_ENDING = 'This session is being stopped: switch it once it has.';
export const SWITCH_WAITS =
  'Claude waits for your answer in this session: answer it first, then switch.';
export const SWITCH_WORKS = 'Claude works in this session: switch it once the turn is over.';
export const SWITCH_QUEUED =
  'A message is on its way to Claude in this session: switch it once that was answered.';
export const SWITCH_DRAFT =
  'The input box of this session holds text that was not sent: send it or clear it first.';
export const SWITCH_NO_BOX =
  'The input box of this session is not on its screen, so text in it could be lost: open the session and close what covers the box first.';
export const SWITCH_NO_ID =
  'Claude Code has not named this session yet, so nothing could go on without its terminal: send a first prompt, then switch.';
export const switchBackground = (what: string): string =>
  `Something runs in the background of this session and would end with the switch: ${what}`;

/** How a switch that stopped the session, or tried to, and went no further left it. */
export const SWITCH_AS_IT_WAS = 'The session was not switched.';
export const SWITCH_SLEEPS = 'The session was not switched, and sleeps now.';
export const switchNotEnded = (pid: number | null): string =>
  `Claude Code${pid === null ? '' : ` (process ${pid})`} has not ended yet.`;
/** After the write: it has the new kind, and sleeps. */
export const switchNotStarted = (to: HostedBacking, why: string): string =>
  `The session ${to === 'chat' ? 'goes on without a terminal' : 'is back in a terminal'} but ` +
  `could not start, and sleeps now: ${why}`;

/** What the daemon sees of a session, all of it now. */
export interface SwitchFacts {
  /** A wake waits or is under way, or Claude Code has not said it is ready. */
  starting: boolean;
  /** A stop is under way. */
  ending: boolean;
  /** Something waits on the owner: a held request, a dialog on the screen. */
  waits: boolean;
  /** A turn runs. */
  works: boolean;
  /** A message sent to it has not reached Claude. */
  queued: boolean;
  /** A process of its last run that was not seen to end, and lives. */
  left: number | null;
  /** Unsent text in its input box; null: no box can be read; undefined: it has none. */
  draft: string | null | undefined;
}

export interface KindSwitchOptions {
  db: Db;
  stopping(): boolean;
  facts(row: HostedRow): SwitchFacts;
  /** Its start options as a start would read them; throws, in words, what would refuse a start. */
  startOptions(row: HostedRow): HostedStartOptions;
  /** Throws when another process runs this Claude session. */
  refuseDuplicate(claudeSessionId: string, own: string): void;
  /** What a running session does in the background, in a few words; null when nothing is seen. */
  background(row: HostedRow): Promise<string | null>;
  /**
   * Ends its process as a stop does, viewers told; starts doing so before it returns. Answers the
   * pid of a process that was not seen to end, else null.
   */
  end(row: HostedRow): Promise<number | null>;
  /** The record has the new kind: viewers are to hear it. */
  moved(row: HostedRow): void;
  /** Starts it in its turn in the wake queue; one that fails is kept as a failed wake is. */
  start(id: string): Promise<unknown>;
  log(line: string): void;
  endMs?: number;
}

type Answer = Calls['switchBacking']['result'];
const no = (why: string): Answer => ({ ok: false, why });

export class KindSwitch {
  readonly #given: KindSwitchOptions;
  readonly #under = new Map<string, Promise<void>>();

  constructor(options: KindSwitchOptions) {
    this.#given = options;
  }

  /**
   * Settles once the switch of this session under way is over; null when there is none. What
   * would start, stop or prompt the session waits for it, and then finds one kind or the other.
   */
  under(id: string): Promise<void> | null {
    return this.#under.get(id) ?? null;
  }

  /** Throws for no such session; everything else it answers in words. */
  async to(id: string, to: HostedBacking): Promise<Answer> {
    const row = getHosted(this.#given.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    if (this.#under.has(id)) return no(SWITCH_BUSY);
    if (kindOf(row) === to) return { ok: true };
    let over: () => void = () => {};
    this.#under.set(
      id,
      new Promise<void>((resolve) => {
        over = resolve;
      }),
    );
    try {
      return await this.#move(row, to);
    } catch (error) {
      return no(wordsOf(error));
    } finally {
      this.#under.delete(id);
      over();
    }
  }

  async #move(row: HostedRow, to: HostedBacking): Promise<Answer> {
    const { db, log } = this.#given;
    const { id } = row;
    const why = this.#refusal(row, to);
    if (why) return no(why);
    if (row.state === 'running') {
      const background = await this.#given.background(row);
      if (background) return no(switchBackground(background));
      // That took a while: everything is looked at again, and nothing is awaited from here to the
      // stop, so no prompt can slip in between.
      const now = getHosted(db, id);
      if (!now) return no(`no session ${id}`);
      const since = this.#refusal(now, to);
      if (since) return no(since);
      if (now.state === 'running') {
        const failed = await this.#end(now);
        if (failed) return no(this.#left(id, failed));
        // The daemon's own stop has put it to sleep, as the kind it is.
        if (this.#given.stopping()) return no(SWITCH_STOPPING);
      }
    }
    // One write: from here on it is a sleeping session of the new kind.
    const next = updateHosted(db, id, { backing: to, state: 'sleeping', pid: null });
    if (!next) return no(`no session ${id}`);
    log(`${id} switched to ${to === 'chat' ? 'the Agent SDK' : 'a terminal'}`);
    this.#given.moved(next);
    if (row.state !== 'running') return { ok: true };
    try {
      await this.#given.start(id);
    } catch (error) {
      return no(switchNotStarted(to, wordsOf(error)));
    }
    return { ok: true };
  }

  /** Why it cannot be switched as it is now, or null. */
  #refusal(row: HostedRow, to: HostedBacking): string | null {
    const given = this.#given;
    if (given.stopping()) return SWITCH_STOPPING;
    if (row.archivedAt !== null) return SWITCH_ARCHIVED;
    const now = given.facts(row);
    // A dialog before Claude is ready waits on the owner, and says more than "starting".
    if (now.waits) return SWITCH_WAITS;
    if (now.starting) return SWITCH_STARTING;
    if (now.ending) return SWITCH_ENDING;
    if (now.left !== null) return switchNotEnded(now.left);
    if (row.state !== 'running' && row.state !== 'sleeping') return SWITCH_ENDED;
    if (row.state === 'running') {
      if (now.works) return SWITCH_WORKS;
      if (now.queued) return SWITCH_QUEUED;
      if (now.draft === null) return SWITCH_NO_BOX;
      if (now.draft) return SWITCH_DRAFT;
    }
    if (to === 'chat' && !row.claudeSessionId) return SWITCH_NO_ID;
    try {
      const options = given.startOptions(row);
      if (to === 'chat' && options.permissionMode === 'bypassPermissions') return SDK_NO_BYPASS;
      if (row.claudeSessionId) given.refuseDuplicate(row.claudeSessionId, row.id);
    } catch (error) {
      return wordsOf(error);
    }
    return null;
  }

  /** Ends its process; why it could not, or null once it is gone. */
  async #end(row: HostedRow): Promise<string | null> {
    try {
      const ended = this.#given.end(row).then((left) => ({ left }));
      const done = await within(ended, this.#given.endMs ?? END_MS);
      if (!done) return switchNotEnded(row.pid);
      return done.left === null ? null : switchNotEnded(done.left);
    } catch (error) {
      return `It could not be stopped: ${wordsOf(error)}`;
    }
  }

  /**
   * The words for a stop that failed, with how it left the session: one that no longer runs sleeps
   * as the kind it was, so that opening it brings it back.
   */
  #left(id: string, why: string): string {
    const { db, log } = this.#given;
    log(`${id} was not switched: ${why}`);
    const row = getHosted(db, id);
    if (row?.state === 'exited') {
      const next = updateHosted(db, id, { state: 'sleeping' });
      if (next) this.#given.moved(next);
    }
    return `${why} ${row?.state === 'running' ? SWITCH_AS_IT_WAS : SWITCH_SLEEPS}`;
  }
}

const kindOf = (row: HostedRow): HostedBacking => (row.backing === 'chat' ? 'chat' : 'terminal');
