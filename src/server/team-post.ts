// What types the messages of teams (docs/teams.md, "Messages, tasks and reports"). The command, a
// team's page and `vitrine team blocked|done` write rows (src/core/team-messages.ts); this alone types
// them, on the scheduler's clock and at once after a press on the page:
//
//   - into a session that is idle, with an empty box, in no other terminal and not on its way to
//     another computer; else the message waits, and its row says why;
//   - the owner's messages one by one, as the prompts they are; what sessions wrote as one prompt,
//     since each prompt has the session read its whole context again;
//   - past the one gate of whatever starts with nobody there (src/core/start-gate.ts): a paused team,
//     this machine under load, the plan's share kept for the owner (not for the owner's own message);
//   - into a session that sleeps only when the owner asked for it, or the setting teamWakes is on, and
//     only as far as the numbers of running sessions allow (src/core/session-cap.ts).
//
// A message is claimed before it is typed, so that the prompt hook, which gives what waits with a
// session's own next prompt, and this never both hand it over. The clock and the daemon are injected.
import type { Db } from '../core/db.ts';
import { getHosted, type HostedRow, hasTerminal } from '../core/hosted.ts';
import { withBoardFacts } from '../core/hosted-rows.ts';
import { heldWakes } from '../core/long/keep-store.ts';
import { sendHash } from '../core/master-sends.ts';
import { underWay } from '../core/moves.ts';
import { endRuns, ownerTouch, type RunRow, updateRun } from '../core/schedule-store.ts';
import { capRefusal, runningNow, sessionCaps, starterOf, teamCap } from '../core/session-cap.ts';
import { forgetSend, promptedBySession, recordSend, type Sender } from '../core/session-sends.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { mayStartByItself, type PlanAsk, type StartHold } from '../core/start-gate.ts';
import { tellHeld } from '../core/start-held.ts';
import {
  composeTeam,
  dropStale,
  givable,
  type MessageRow,
  moveMessage,
  noteWaits,
  takeTask,
  tellOfOthers,
  waitingFor,
} from '../core/team-messages.ts';
import {
  beginTeamRun,
  budgetsNow,
  openTeamRuns,
  rollTeamRuns,
  type TotalOf,
  totalOf,
} from '../core/team-money.ts';
import { teamHolds, teamRules } from '../core/teams.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { DaemonError, DaemonUnavailable } from '../daemon/client.ts';
import type { HostedSession } from '../shared/types.ts';
import { storedPlan } from './plan-gate.ts';
import { daemonCalls, type SchedulerDaemon, testClock } from './scheduler.ts';

/** Sessions a tick types into at most, and of these how many it wakes: many never start at once. */
export const TYPED_A_TICK = 3;
export const WOKEN_A_TICK = 1;

export interface TeamPostOptions {
  db: Db;
  /** Tells the pages something changed (the hub). */
  notify: (sessions?: readonly string[]) => void;
  daemon?: SchedulerDaemon;
  now?: () => number;
  live?: typeof readLive;
  plan?: PlanAsk;
  /** A session's whole cost so far; default from its history and its transcript's unread end. */
  spend?: TotalOf;
  /** Has the indexer read a session's transcript now (Indexer.request), page or not. */
  index?: (sessionId: string, cwd: string | null) => void;
  /** How long after a resume the box is looked at again (tests make it short). */
  settleMs?: number;
}

/** So often a message the daemon could not take is tried again. */
const TRIES = 4;
/** Whether nothing was typed: no daemon, or its answer that it cannot now (all before the first key). */
const untyped = (error: unknown): boolean =>
  error instanceof DaemonUnavailable || (error instanceof DaemonError && error.status === 409);

export class TeamPost {
  readonly #db: Db;
  readonly #notify: TeamPostOptions['notify'];
  readonly #daemon: SchedulerDaemon;
  readonly #now: () => number;
  readonly #live: typeof readLive;
  readonly #plan: PlanAsk;
  readonly #settleMs: number;
  readonly #spend: TotalOf;
  readonly #index: (sessionId: string, cwd: string | null) => void;
  /** Prompts being typed now, by hosted session. */
  readonly #inflight = new Map<string, Promise<void>>();
  /** One look at a time: a press while the clock's runs has the next one follow it. */
  #looking: Promise<boolean> | null = null;

  constructor(options: TeamPostOptions) {
    this.#db = options.db;
    this.#notify = options.notify;
    this.#daemon = options.daemon ?? daemonCalls();
    this.#now = options.now ?? testClock();
    this.#live = options.live ?? readLive;
    this.#plan = options.plan ?? storedPlan(options.db);
    this.#settleMs = options.settleMs ?? 1000;
    this.#spend = options.spend ?? ((sid) => totalOf(options.db, this.#now())(sid));
    this.#index = options.index ?? (() => {});
  }

  /** Waits for the prompts being typed now (tests, and stopping). */
  async settle(): Promise<void> {
    await this.#looking?.catch(() => undefined);
    await Promise.allSettled([...this.#inflight.values()]);
  }

  /** One tick of the scheduler's clock. Returns whether anything changed. */
  async tick(now: number, settled: boolean): Promise<boolean> {
    if (this.#looking) return false;
    const look = this.#look(now, settled).finally(() => {
      this.#looking = null;
    });
    this.#looking = look;
    return look;
  }

  /** Right after the owner wrote: what can be typed now does not wait for the clock. */
  async press(): Promise<void> {
    await this.#looking?.catch(() => undefined);
    if (await this.tick(this.#now(), true)) this.#notify();
  }

  async #look(now: number, settled: boolean): Promise<boolean> {
    const db = this.#db;
    let changed = dropStale(db, now);
    const runs = openTeamRuns(db);
    let listed: HostedSession[] | null = null;
    if (runs.length > 0 || waitingFor(db).length > 0) {
      try {
        listed = withLifecycle(db, await this.#daemon.list());
      } catch (error) {
        if (!(error instanceof DaemonUnavailable)) throw error;
      }
    }
    if (listed && this.#touched(runs, listed)) changed = true;
    rollTeamRuns(db, openTeamRuns(db), this.#total, now);
    // Switched off, nothing is typed and nothing paused; what waits is there when it is on again.
    if (teamRules(getSettings(db)).teams === 'off') return changed;
    // Before anything is typed: a budget that is used pauses its team, the next day lifts that.
    if (budgetsNow(db, this.#total, now)) changed = true;
    const waiting = waitingFor(db);
    // As with a wake-up, nothing is typed on the tick that saw the clock jump.
    if (waiting.length === 0 || !settled || !listed) return changed;
    const wanted = new Set(waiting.map((m) => m.toHostedId));
    const views = new Map(
      withBoardFacts(
        db,
        listed.filter((v) => wanted.has(v.id)),
        now,
        this.#live,
      ).map((v) => [v.id, v]),
    );
    const paused = teamHolds(db);
    const resting = heldWakes(db, now);
    const moving = underWay(db);
    let typed = 0;
    let woken = 0;
    const wait = (rows: readonly MessageRow[], why: string) => {
      for (const row of rows) changed = noteWaits(db, row, why, now) || changed;
    };
    for (const id of wanted) {
      if (this.#inflight.has(id)) continue;
      const row = getHosted(db, id);
      const all = waiting.filter((m) => m.toHostedId === id);
      if (!row) continue;
      // The owner's own come first, one prompt each; what is only for the next prompt is not typed.
      // A task that waits for the one before it holds nothing else back.
      const [own] = givable(
        db,
        all.filter((m) => m.fromBy === 'owner'),
      );
      const loud = all.filter((m) => m.fromBy !== 'owner' && m.quiet === 0);
      const rows = own ? [own] : givable(db, loud);
      for (const m of all) {
        if (!rows.includes(m)) wait([m], m.quiet === 1 ? 'next-prompt' : 'behind');
      }
      if (rows.length === 0) continue;
      const view = views.get(id);
      const sid = view?.claudeSessionId ?? row.claudeSessionId;
      if (sid && moving.has(sid)) {
        wait(rows, 'moving');
        continue;
      }
      // One the owner paused by itself, or its quiet hours: its own wake-ups are held as well.
      if (!own && resting.has(id)) {
        wait(rows, 'session-paused');
        continue;
      }
      const hold = mayStartByItself(own ? 'team-owner' : 'team', now, this.#plan, paused.get(id));
      if (hold) {
        this.#tellHeld(hold, row, now);
        wait(rows, hold.why);
        continue;
      }
      const why = await this.#cannot(row, view);
      if (why === 'asleep') {
        const refused = woken >= WOKEN_A_TICK ? 'turn' : this.#mayWake(rows, listed);
        if (refused) {
          wait(rows, refused);
          continue;
        }
      } else if (why) {
        wait(rows, why);
        continue;
      }
      if (typed >= TYPED_A_TICK) {
        wait(rows, 'turn');
        continue;
      }
      const claimed = rows.filter((m) => moveMessage(db, m.id, 'waits', 'typing', {}, now));
      if (claimed.length === 0) continue;
      typed++;
      if (why === 'asleep') woken++;
      changed = true;
      this.#type(row, claimed, now);
    }
    return changed;
  }

  /** How often a message was tried and refused before a key was pressed. */
  readonly #tries = new Map<string, number>();

  readonly #total: TotalOf = (sessionId) => {
    try {
      return this.#spend(sessionId);
    } catch {
      return null;
    }
  };

  /** The owner came to a session: what it spends from here on is theirs, as after a wake-up. */
  #touched(runs: readonly RunRow[], listed: readonly HostedSession[]): boolean {
    const db = this.#db;
    let changed = false;
    for (const run of runs) {
      const row = run.hostedId ? getHosted(db, run.hostedId) : null;
      if (!row || run.startedAt === null) {
        updateRun(db, run.id, { endedAt: this.#now(), why: 'gone' });
        changed = true;
        continue;
      }
      const sid = row.claudeSessionId;
      if (sid) this.#index(sid, row.cwd);
      // Started before Claude Code gave it a conversation: known from now on.
      if (sid && !run.sessionId) updateRun(db, run.id, { sessionId: sid });
      const typed = listed.find((v) => v.id === row.id)?.inputAt ?? 0;
      const theirs = promptedBySession(db, row) ? { ...row, promptedAt: null } : row;
      const at = ownerTouch(db, theirs, run.startedAt, typed);
      if (at === null) continue;
      const counted = run.sessionId ?? sid;
      endRuns(db, row.id, at, 'owner', counted ? this.#total(counted) : null);
      changed = true;
    }
    return changed;
  }

  /** Why nothing can be typed into it now; `asleep` when it would have to be woken. */
  async #cannot(row: HostedRow, view: HostedSession | undefined): Promise<string | null> {
    if (!view) return 'starting';
    if (view.liveElsewhere === true) return 'elsewhere';
    if (view.state !== 'running') return 'asleep';
    if (view.status === 'waiting') return 'waits-on-you';
    if (view.status !== 'idle') return view.status === null ? 'starting' : 'working';
    if (!hasTerminal(row)) return null;
    const read = await this.#daemon.read(row.id).catch(() => null);
    // A box that cannot be read may hold something.
    return read === null || read.draft ? 'draft' : null;
  }

  /** Why these do not wake their session now; null when they may. */
  #mayWake(rows: readonly MessageRow[], listed: readonly HostedSession[]): string | null {
    const [first] = rows;
    if (!first) return 'asleep';
    const settings = getSettings(this.#db);
    const byOwner = first.fromBy === 'owner';
    if (byOwner ? first.wake === 0 : settings.teamWakes !== true) return 'asleep';
    const starter = byOwner
      ? ('owner' as const)
      : starterOf({ by: 'session', hostedId: first.fromHostedId, sessionId: null });
    const running = runningNow(this.#db, listed);
    const team = teamCap(this.#db, running, starter);
    const refused = capRefusal(sessionCaps(settings), running, starter, team);
    return refused ? 'cap' : null;
  }

  #tellHeld(hold: StartHold, row: HostedRow, now: number): void {
    // The plan's share and a pause stand on the team's page; a load holds everything, and is told once.
    if (hold.why === 'load') {
      tellHeld(this.#db, hold, `a team’s message for “${row.title || 'a session'}”`, now);
    }
  }

  #type(row: HostedRow, rows: readonly MessageRow[], now: number): void {
    const db = this.#db;
    const [first] = rows;
    if (!first) return;
    const byOwner = first.fromBy === 'owner';
    const text = byOwner ? first.text : composeTeam(db, rows);
    const textHash = sendHash(text);
    const from = first.fromHostedId ? getHosted(db, first.fromHostedId) : null;
    const sender: Sender = byOwner
      ? { by: 'owner', sessionId: null, hostedId: null, title: null }
      : {
          by: 'session',
          sessionId: from?.claudeSessionId ?? null,
          hostedId: first.fromHostedId,
          title: first.fromTitle,
        };
    // Before it is typed: the hook and the chat know whose it is with their first look.
    for (const m of rows) moveMessage(db, m.id, 'typing', 'typing', { textHash }, now);
    const send = recordSend(db, row, sender, { via: 'prompt', text }, now);
    // The owner's message is a prompt of theirs; a teammate's begins a turn that they did not start.
    const sid = row.claudeSessionId;
    const run = byOwner
      ? null
      : beginTeamRun(
          db,
          {
            key: `message:${first.id}`,
            teamId: first.teamId,
            hostedId: row.id,
            sessionId: sid,
            note: first.kind,
            base: sid ? this.#total(sid) : null,
            startedAt: null,
          },
          now,
        );
    const typing = (async () => {
      try {
        await this.#daemon.prompt(row.id, text);
        if (hasTerminal(row)) await this.#submitted(row.id, text);
        const at = this.#now();
        if (run) updateRun(db, run.id, { startedAt: at });
        for (const m of rows) moveMessage(db, m.id, 'typing', 'typed', { typedAt: at }, at);
        takeTask(db, rows, at);
        tellOfOthers(db, row, rows, at);
        for (const m of rows) this.#tries.delete(m.id);
      } catch (error) {
        const failed = (error instanceof Error ? error.message : String(error)).slice(0, 300);
        forgetSend(db, send);
        if (run) updateRun(db, run.id, { outcome: 'failed', why: failed, endedAt: this.#now() });
        // Refused before a key was pressed: it waits, and is tried again a few times.
        if (untyped(error) && rows.every((m) => (this.#tries.get(m.id) ?? 0) < TRIES)) {
          for (const m of rows) {
            this.#tries.set(m.id, (this.#tries.get(m.id) ?? 0) + 1);
            moveMessage(db, m.id, 'typing', 'waits', { textHash: null }, this.#now());
          }
          return;
        }
        // It never reached the session: nothing was typed, and its page says why.
        for (const m of rows) {
          moveMessage(db, m.id, 'typing', 'refused', { why: failed, textHash: null }, this.#now());
        }
      }
    })()
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        this.#inflight.delete(row.id);
        this.#notify(row.claudeSessionId ? [row.claudeSessionId] : undefined);
      });
    this.#inflight.set(row.id, typing);
  }

  /**
   * Right after a resume Claude Code may take a prompt's Enter as part of the text: when the box still
   * holds this prompt a moment later, Enter is pressed once. Several lines show as one mark there.
   */
  async #submitted(id: string, text: string): Promise<void> {
    const start = text.slice(0, 40).split('\n')[0] ?? '';
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(this.#settleMs);
      const draft = (await this.#daemon.read(id).catch(() => ({ draft: null }))).draft;
      if (!draft?.includes(start) && !/^\[Pasted text\b/.test(draft ?? '')) return;
      if (i === 1) await this.#daemon.send(id, '\r').catch(() => undefined);
    }
  }
}
