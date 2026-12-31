// A session that leaves this computer for a linked one (docs/computers.md, "Moving a session"): the
// steps of a move, done one after the other as src/core/move/plan.ts says and written to the move's
// row before each is done. After a crash the row alone says what is next.
//
// Until the switch the session is this computer's. A step that fails takes back what was done and
// wakes the session here again, if it ran. While the other computer cannot be reached, sending
// waits up to a day; and once it was asked to start the session, only its own word, or the person's
// ("Keep it here"), lets the session wake here.
import { mkdir, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { atomic, type Db } from '../../core/db.ts';
import { hostedIdsOf, withSdkStatus } from '../../core/hosted.ts';
import { raiseQuietly } from '../../core/inbox.ts';
import { markSlept } from '../../core/lifecycle.ts';
import { packConversation } from '../../core/move/conversation.ts';
import { dropMoveRefs } from '../../core/move/git.ts';
import {
  PACK_LIST,
  PACK_VERSION,
  packWork,
  partsOf,
  type SessionPack,
  signpostFor,
  tidySession,
  writeList,
} from '../../core/move/pack.ts';
import { MoveError, type Part, partOf, present } from '../../core/move/parts.ts';
import {
  cancelMove,
  keepHere,
  type MoveRecord,
  MoveStateError,
  newMove,
  nextAct,
  otherSaid,
  planMove,
  startAsked,
  stepDone,
  stepFailed,
  type TargetFacts,
  type UndoAct,
  undoDone,
} from '../../core/move/plan.ts';
import { leaveRecords, packRecords, routinesOf } from '../../core/move/records.ts';
import {
  addAsked,
  askedOf,
  getMove,
  insertMove,
  isWhole,
  type MoveRow,
  movedBefore,
  openMoveOf,
  openMoves,
  owedMoves,
  packOf,
  recordOf,
  saveMove,
  setMove,
  signpostOf,
} from '../../core/moves.ts';
import { claudeDir, homeDir } from '../../core/paths.ts';
import { pauseRoutine } from '../../core/routines.ts';
import { sayHere } from '../../core/say.ts';
import { pidAlive, readLive } from '../../core/sessions.ts';
import { getSession } from '../../core/store.ts';
import { takeOut } from '../../core/teams.ts';
import { call, DaemonUnavailable, hello } from '../../daemon/client.ts';
import { MOVES_FEATURE } from '../../daemon/protocol.ts';
import type { HostedSession, SessionMovePlan } from '../../shared/types.ts';
import { askOf, type FoundHere, recordsOf, sourceFacts, startsWith } from './facts.ts';
import { type Far, FarError } from './far.ts';
import { moveDir, movesDir } from './in.ts';
import { type MoveSaid, PIECE_MAX } from './words.ts';

export const WRAP_UP =
  'Vitrine: this session is about to move to another computer. Finish or stop what you are at, ' +
  'write down what is still open, and end your turn. Start nothing new: running commands, dev ' +
  'servers and background tasks do not go along.';

/** How often a session that still works, or the other computer, is looked at again. */
const LOOK_MS = 500;
/** Between two tries of a computer that cannot be reached: longer each time. */
const AGAIN_MS: readonly number[] = [2_000, 5_000, 15_000, 60_000];
/** How long a step there may be out of reach before it is taken back. */
const SILENT_MS = 3 * 60_000;
/** A prompt that was just sent has not made it busy yet. */
const TAKEN_UP_MS = 4_000;
/** How long an undo waits for the other computer's; it goes on there by itself. */
const UNDO_THERE_MS = 30_000;
/** How long another computer is told that a move is off. */
const OWED_MS = 14 * 24 * 3_600_000;

/** Why a move cannot begin: in words, with the plan when that says it. */
export class CannotMove extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 502,
    readonly plan?: SessionMovePlan,
  ) {
    super(message);
  }
}

export interface MoveOutOptions {
  db: Db;
  far: Far;
  notify: (sessions?: readonly string[]) => void;
  call?: typeof call;
  hello?: typeof hello;
  /** How often it is tried again; tests make it short. */
  againMs?: readonly number[];
  silentMs?: number;
  /** How long the conversation's file must stand still (packConversation). */
  settleMs?: number;
  pieceBytes?: number;
}

export interface MoveWanted {
  computer: string;
  when: 'now' | 'wrap-up';
  folder: string | null;
  take: readonly string[];
}

/** The move's row was changed by somebody else, a Cancel: what was being done is not written down. */
class Changed extends Error {}

export class MoveOut {
  readonly #db: Db;
  readonly #options: MoveOutOptions;
  readonly #far: Far;
  readonly #call: typeof call;
  readonly #driven = new Map<string, Promise<void>>();
  /** Ends a wait at once: the person cancelled. */
  readonly #nudges = new Map<string, () => void>();
  readonly #waits = new Map<string, MoveSaid['waits']>();
  #stopped = false;

  constructor(options: MoveOutOptions) {
    this.#options = options;
    this.#db = options.db;
    this.#far = options.far;
    this.#call = options.call ?? call;
  }

  /** After a start of the server: every move goes on where its row says it is. */
  resume(): void {
    for (const row of openMoves(this.#db, 'out')) this.#drive(row.id);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    for (const nudge of this.#nudges.values()) nudge();
    await Promise.all(this.#driven.values());
  }

  waits = (id: string): MoveSaid['waits'] => this.#waits.get(id) ?? null;

  // ------------------------------------------------------------------ step 0

  /** What a move would do. Asks both computers and changes nothing. */
  async plan(
    sessionId: string,
    { computer, folder, take }: Omit<MoveWanted, 'when'>,
  ): Promise<{ plan: SessionMovePlan; found: FoundHere }> {
    const db = this.#db;
    if (!getSession(db, sessionId)) throw new CannotMove('No such session.', 404);
    const gone = signpostOf(db, sessionId);
    if (gone) throw new CannotMove(`It is not here: it has moved to ${gone.computerName}.`, 409);
    if (openMoveOf(db, sessionId)) {
      throw new CannotMove('A move of this session is under way already.', 409);
    }
    const { id, name } = this.#link(computer);
    const found = await inWords(() => this.#found(sessionId, take));
    const said = await this.#facts(id, name, sessionId, found, folder);
    const { facts, there } = said;
    const made = planMove(found.facts, there);
    const inTheWay = [...made.inTheWay];
    const unknown = take.filter((path) => !found.facts.work?.env.some((f) => f.path === path));
    if (unknown.length > 0) {
      inTheWay.push({ what: 'take', text: `Not among the files offered: ${unknown.join(', ')}` });
    }
    const daemon = await (this.#options.hello ?? hello)();
    if (daemon && !daemon.features?.includes(MOVES_FEATURE)) {
      inTheWay.push({
        what: 'daemon',
        text: sayHere(
          'The session daemon here is from before an update: restart it first with vitrine session daemon --stop on this Mac (the service starts it again; running sessions go to sleep and resume when opened)',
        ),
      });
    }
    return {
      plan: { ...made, inTheWay, computer: { id, name }, folder: facts ? there.folder.path : null },
      found,
    };
  }

  #link(computer: string) {
    try {
      return this.#far.link(computer);
    } catch (error) {
      if (!(error instanceof FarError)) throw error;
      throw new CannotMove(error.message, error.status === 404 ? 404 : 409);
    }
  }

  async #views(): Promise<HostedSession[]> {
    try {
      return await this.#call('list', {});
    } catch (error) {
      if (error instanceof DaemonUnavailable) return [];
      throw error;
    }
  }

  async #found(sessionId: string, take: readonly string[]): Promise<FoundHere> {
    return sourceFacts(this.#db, sessionId, { take, views: await this.#views() });
  }

  /** The other computer's facts; when it lets nobody ask, what is known: that it does not. */
  async #facts(
    id: string,
    name: string,
    sessionId: string,
    found: FoundHere,
    folder: string | null,
  ): Promise<{ facts: boolean; there: TargetFacts }> {
    try {
      const { facts, copy } = await this.#far.facts(id, askOf(sessionId, found, folder));
      if (facts.conversation === 'beginning' && copy !== null) {
        const begins = await startsWith(found.transcript, copy);
        return {
          facts: true,
          there: { ...facts, conversation: begins ? 'beginning' : 'diverged' },
        };
      }
      return { facts: true, there: facts };
    } catch (error) {
      if (!(error instanceof FarError)) throw error;
      if (error.status !== 403) throw new CannotMove(error.message, error.unreachable ? 502 : 409);
      return {
        facts: false,
        there: {
          name,
          level: 'look',
          claude: found.facts.claude ?? 'not known',
          signedIn: true,
          account: null,
          repository: null,
          folder: { path: found.top, state: 'free' },
          freeBytes: null,
          folds: false,
          conversation: 'none',
          elsewhere: false,
          record: 'none',
          worktreeExists: false,
          defaults: {},
        },
      };
    }
  }

  // ------------------------------------------------------------------ begun, cancelled, kept

  async begin(sessionId: string, wanted: MoveWanted): Promise<MoveRow> {
    const db = this.#db;
    const { plan, found } = await this.plan(sessionId, wanted);
    const [first] = plan.inTheWay;
    if (first || plan.folder === null) {
      throw new CannotMove(first?.text ?? 'The other computer did not answer.', 409, plan);
    }
    const { work } = found.facts;
    const row = atomic(db, () => {
      // Asked again under the lock: two pages, or a page and a command.
      if (openMoveOf(db, sessionId)) return null;
      const move = newMove(
        {
          id: crypto.randomUUID(),
          sessionId,
          computerId: plan.computer.id,
          movedBefore: movedBefore(db, sessionId),
        },
        Date.now(),
      );
      return insertMove(db, move, {
        direction: 'out',
        computerName: plan.computer.name,
        allBytes: plan.bytes,
        asked: {
          when: wanted.when,
          top: plan.folder ?? '',
          cwd: found.cwd,
          origin: work?.kind === 'git' ? work.origin : null,
          take: [...wanted.take],
          leaveFolder: work === null || work.blocked.some((b) => b.code === 'too-big'),
          title: titleOf(db, sessionId),
        },
      });
    });
    if (!row) throw new CannotMove('A move of this session is under way already.', 409);
    this.#tell(row.id);
    this.#drive(row.id);
    return row;
  }

  /** The person cancels; once it has arrived there it is moved back instead. */
  cancel(sessionId: string): MoveRow {
    return this.#change(sessionId, (move, now) => cancelMove(move, now));
  }

  /** The person keeps it here though the other computer does not say whether it arrived. */
  keep(sessionId: string): MoveRow {
    const row = this.#change(sessionId, (move, now) => keepHere(move, now), { owed: 1 });
    if (askedOf(row).ran) void this.#wake(row);
    return row;
  }

  #change(
    sessionId: string,
    change: (move: MoveRecord, now: number) => MoveRecord,
    more: { owed?: number } = {},
  ): MoveRow {
    const db = this.#db;
    const row = openMoveOf(db, sessionId);
    if (row?.direction !== 'out') throw new CannotMove('No move of it is under way here.', 409);
    try {
      atomic(db, () => {
        const now = getMove(db, row.id);
        if (now) saveMove(db, change(recordOf(now), Date.now()), more);
      });
    } catch (error) {
      if (error instanceof MoveStateError) throw new CannotMove(error.message, 409);
      throw error;
    }
    this.#nudges.get(row.id)?.();
    this.#tell(row.id);
    this.#drive(row.id);
    return getMove(db, row.id) ?? row;
  }

  /** Now and then: the computers that still have to hear that a move is off. */
  async sweep(now = Date.now()): Promise<void> {
    for (const row of owedMoves(this.#db)) {
      if (this.#driven.has(row.id)) continue;
      try {
        await this.#far.cancel(row.computerId, row.id, row.count, row.sessionId);
      } catch (error) {
        if (!(error instanceof FarError)) throw error;
        // It never heard of the move, or is linked no more: there is nothing to tell it.
        if (error.unreachable && now - row.at < OWED_MS) continue;
      }
      setMove(this.#db, row.id, { owed: 0 });
    }
  }

  // ------------------------------------------------------------------ the steps

  #tell(id: string): void {
    const row = getMove(this.#db, id);
    this.#options.notify(row ? [row.sessionId] : undefined);
  }

  #drive(id: string): void {
    if (this.#driven.has(id) || this.#stopped) return;
    const driven = this.#run(id)
      .catch((error: unknown) => console.error('vitrine: a move:', error))
      .finally(() => {
        this.#driven.delete(id);
        this.#nudges.delete(id);
        this.#waits.delete(id);
        // Changed just as it ended.
        const row = getMove(this.#db, id);
        if (row && !this.#stopped && nextAct(recordOf(row)).act !== 'nothing') {
          setTimeout(() => this.#drive(id), LOOK_MS);
        }
      });
    this.#driven.set(id, driven);
  }

  /** Waits, unless the person cancels meanwhile or the server stops. */
  async #pause(id: string, ms: number): Promise<void> {
    if (this.#stopped) throw new Changed();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.#nudges.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (this.#stopped) throw new Changed();
  }

  /** The row as it was when the step began, or it was changed. */
  #still(row: MoveRow): MoveRow {
    const now = getMove(this.#db, row.id);
    if (!now || now.state !== row.state || now.step !== row.step) throw new Changed();
    return now;
  }

  async #run(id: string): Promise<void> {
    let tries = 0;
    const again = this.#options.againMs ?? AGAIN_MS;
    while (!this.#stopped) {
      const row = getMove(this.#db, id);
      if (!row) return;
      const move = recordOf(row);
      const act = nextAct(move);
      if (act.act === 'nothing') {
        // Kept here: no step takes the pack back.
        if (row.state === 'kept') await tidySession(moveDir(id));
        this.#ended(row);
        return;
      }
      try {
        if (act.act === 'ask') await this.#ask(row);
        else if (act.act === 'undo') {
          await this.#undo(act.undo, row);
          saveMove(this.#db, undoDone(recordOf(this.#still(row)), Date.now()));
        } else {
          if (act.again) await this.#undo(act.again, row, true);
          await this.#do(row);
          const now = recordOf(this.#still(row));
          // The start there was asked for: what became of it is asked next.
          if (now.step !== 7) saveMove(this.#db, stepDone(now, Date.now()));
        }
        tries = 0;
        this.#tell(id);
      } catch (error) {
        if (error instanceof Changed) continue;
        const now = getMove(this.#db, id);
        if (!now) return;
        const unreachable = error instanceof FarError && error.unreachable;
        if (!(error instanceof FarError || error instanceof MoveError)) {
          console.error('vitrine: a move:', error);
        }
        const why = error instanceof Error ? error.message : String(error);
        const next = stepFailed(recordOf(now), { why, unreachable }, Date.now());
        saveMove(this.#db, next);
        this.#tell(id);
        // The same step again: after a while, a longer one each time.
        if (next.state === now.state && next.step === now.step) {
          const wait = again[Math.min(tries++, again.length - 1)] ?? 1000;
          await this.#pause(id, wait).catch(() => {});
        }
      }
    }
  }

  /** The last word on a move that did not work: the person may have gone meanwhile. */
  #ended(row: MoveRow): void {
    if (row.state !== 'undone' || row.why === 'cancelled') return;
    raiseQuietly(
      this.#db,
      {
        kind: 'remote-access',
        severity: 'notice',
        title: `Not moved to ${row.computerName}: ${askedOf(row).title}`,
        body: `${row.why ?? 'It did not work'}. The session is here as before.`,
        about: { type: 'session', id: row.sessionId },
      },
      {},
      (ids) => this.#options.notify(ids),
    );
  }

  async #do(row: MoveRow): Promise<void> {
    const dir = moveDir(row.id);
    const asked = askedOf(row);
    const pack = packOf(row);
    const { sessionId } = row;
    const keep = (more: Partial<SessionPack>) =>
      setMove(this.#db, row.id, { pack: JSON.stringify({ ...pack, ...more }) });
    switch (row.step) {
      case 1:
        return this.#stopHere(row);
      case 2: {
        await mkdir(movesDir(), { recursive: true, mode: 0o700 });
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const conversation = await packConversation({
          claudeDir: claudeDir(),
          sessionId,
          cwd: asked.cwd,
          dir,
          ...(this.#options.settleMs === undefined ? {} : { settleMs: this.#options.settleMs }),
        });
        keep({ conversation });
        return;
      }
      case 3: {
        const { cwd, take } = asked;
        const work = asked.leaveFolder
          ? null
          : await packWork({ folder: cwd, dir, moveId: row.id, take });
        if (work === null && !asked.leaveFolder) {
          throw new MoveError('git-failed', `The folder ${cwd} has gone`);
        }
        keep({ work });
        return;
      }
      case 4: {
        const records = await packRecords({ db: this.#db, home: homeDir(), sessionId, dir });
        const whole = {
          ...pack,
          version: PACK_VERSION,
          moveId: row.id,
          sessionId,
          count: row.count,
          folder: asked.cwd,
          records,
        } as SessionPack;
        await writeList(dir, whole);
        keep(whole);
        return;
      }
      case 5:
        return this.#send(row);
      case 6: {
        const unpacked = await this.#there(row, () =>
          this.#far.unpack(row.computerId, row.id, sessionId),
        );
        for (let said = unpacked; ; said = await this.#there(row)) {
          if (said.state === 'unpacked') return;
          // It started again there in the middle: what it has is unpacked once more.
          if (said.state === 'receiving') {
            await this.#far.unpack(row.computerId, row.id, sessionId);
          } else if (said.state !== 'unpacking') throw refusedThere(said);
          await this.#pause(row.id, LOOK_MS);
          this.#still(row);
        }
      }
      case 7: {
        saveMove(this.#db, startAsked(recordOf(this.#still(row)), Date.now()));
        this.#tell(row.id);
        await this.#far.start(row.computerId, row.id, sessionId);
        return;
      }
      case 8:
        return this.#switch(row);
      default:
        return this.#tidy(row);
    }
  }

  /** Asks the other computer, through a line that is gone for a moment. */
  async #there(row: MoveRow, ask?: () => Promise<MoveSaid>): Promise<MoveSaid> {
    const { silentMs = SILENT_MS } = this.#options;
    const from = Date.now();
    for (;;) {
      try {
        return await (ask ? ask() : this.#far.said(row.computerId, row.id));
      } catch (error) {
        if (!(error instanceof FarError && error.unreachable)) throw error;
        if (Date.now() - from > silentMs) throw error;
      }
      await this.#pause(row.id, this.#options.againMs?.[0] ?? 2000);
      this.#still(row);
    }
  }

  // ------------------------------------------------------------------ step 1

  /** Until its turn has ended; then the daemon ends its process, as each time it sleeps. */
  async #stopHere(row: MoveRow): Promise<void> {
    const db = this.#db;
    for (;;) {
      const asked = askedOf(this.#still(row));
      const ids = new Set(recordsOf(db, row.sessionId).map((r) => r.id));
      const runs = (await this.#views()).filter((v) => ids.has(v.id) && v.state === 'running');
      const [view] = runs.map(withSdkStatus);
      if (!view) break;
      if (asked.when === 'wrap-up' && asked.wrappedAt === undefined && view.status === 'idle') {
        addAsked(db, row, { wrappedAt: Date.now(), ran: true });
        await this.#call('prompt', { id: view.id, text: WRAP_UP }, { timeoutMs: 120_000 });
      } else if (view.status === 'idle' && Date.now() - (asked.wrappedAt ?? 0) > TAKEN_UP_MS) {
        addAsked(db, row, { ran: true });
        await this.#call('stop', { id: view.id }, { timeoutMs: 30_000 });
        markSlept(db, view.id, 'asked');
        for (let n = 0; view.pid !== null && n < 100 && pidAlive(view.pid); n++) {
          await Bun.sleep(100);
        }
        continue;
      }
      const why = view.status === 'waiting' ? 'It waits for your answer here' : null;
      if (why !== this.#still(row).why) {
        setMove(db, row.id, { why });
        this.#tell(row.id);
      }
      await this.#pause(row.id, LOOK_MS);
    }
    const live = readLive().get(row.sessionId);
    if (live) {
      throw new MoveError(
        'still-written',
        `Another process runs this session (process ${live.pid}): end it there first`,
      );
    }
  }

  // ------------------------------------------------------------------ step 5

  async #send(row: MoveRow): Promise<void> {
    const dir = moveDir(row.id);
    const pack = packOf(row);
    if (!isWhole(pack)) throw new MoveError('damaged', 'the pack is not whole');
    const list = await partOf(dir, PACK_LIST);
    const parts: Part[] = [list, ...partsOf(pack)];
    const all = parts.reduce((sum, part) => sum + part.size, 0);
    setMove(this.#db, row.id, { allBytes: all });
    const { computerId, sessionId, count } = row;
    const { top, origin, title } = askedOf(row);
    let said = await this.#far.open(computerId, {
      id: row.id,
      session: sessionId,
      count,
      title,
      top,
      origin,
      bytes: all,
      list,
    });
    const max = this.#options.pieceBytes ?? PIECE_MAX;
    const buffer = Buffer.alloc(max);
    for (const part of parts) {
      const file = await open(join(dir, part.name), 'r');
      /** A part that comes out as another there is sent once more, not for ever. */
      let turns = 0;
      try {
        for (;;) {
          if (said.state !== 'receiving') throw refusedThere(said);
          const at = said.parts[part.name] ?? 0;
          if (at >= part.size && part.name in said.parts) break;
          if (at === 0 && ++turns > 3) {
            throw new MoveError('damaged', `${part.name} does not arrive as it was sent`);
          }
          const { bytesRead } = await file.read(buffer, 0, Math.min(max, part.size - at), at);
          const bytes = new Uint8Array(buffer.subarray(0, bytesRead)).buffer as ArrayBuffer;
          said = await this.#far.put(computerId, row.id, part.name, at, bytes);
          const done = Object.values(said.parts).reduce((sum, size) => sum + size, 0);
          this.#still(row);
          setMove(this.#db, row.id, { sentBytes: Math.min(done, all), why: null });
          this.#tell(row.id);
        }
      } finally {
        await file.close();
      }
    }
  }

  // ------------------------------------------------------------------ steps 7 to 9

  /** Whether it arrived: the other computer's own word, asked until it gives one. */
  async #ask(row: MoveRow): Promise<void> {
    const undoing = row.state === 'undoing';
    const { computerId, id, count, sessionId } = row;
    const said = undoing
      ? await this.#far.cancel(computerId, id, count, sessionId)
      : await this.#far.said(computerId, id);
    const word =
      said.state === 'arrived'
        ? 'arrived'
        : said.state === 'undoing' || said.state === 'undone'
          ? 'refused'
          : said.state === 'starting'
            ? null
            : 'not-started';
    this.#waits.set(id, said.waits);
    if (word === null) {
      const why = said.waits === 'trust' ? `It asks there whether the folder is trusted` : null;
      if (this.#still(row).why !== why && !undoing) setMove(this.#db, id, { why });
      this.#tell(id);
      return this.#pause(id, LOOK_MS);
    }
    const now = recordOf(this.#still(row));
    const next = otherSaid(now, word, Date.now());
    const why = word === 'refused' && !undoing ? (said.why ?? 'It did not start there') : next.why;
    saveMove(this.#db, { ...next, why });
    if (next.there === 'arrived') {
      saveMove(this.#db, stepDone({ ...next, why: null }, Date.now()));
      // A team is of this computer's sessions (docs/teams.md): its page says where this one went.
      takeOut(this.#db, hostedIdsOf(this.#db, row.sessionId), 'moved');
    }
  }

  /** The signpost, and what was read of the session here gone, in one transaction. */
  async #switch(row: MoveRow): Promise<void> {
    const db = this.#db;
    const pack = packOf(row);
    if (!isWhole(pack)) throw new MoveError('damaged', 'the pack is not whole');
    const now = Date.now();
    const post = signpostFor(pack, { id: row.computerId, name: row.computerName }, now);
    atomic(db, () => {
      setMove(db, row.id, { post: JSON.stringify(post) });
      leaveRecords(db, row.sessionId, now);
      // It cannot go on in a session that is not here.
      for (const { id } of routinesOf(db, row.sessionId)) pauseRoutine(db, id, 'owner', now);
    });
  }

  async #tidy(row: MoveRow): Promise<void> {
    try {
      await this.#far.arrived(row.computerId, row.id, row.sessionId);
    } catch (error) {
      // It tidies by itself after a while.
      if (!(error instanceof FarError)) throw error;
    }
    await tidySession(moveDir(row.id));
  }

  // ------------------------------------------------------------------ taking back

  /** One act, which can be done twice. `again`: before the same step is done once more. */
  async #undo(act: UndoAct, row: MoveRow, again = false): Promise<void> {
    const dir = moveDir(row.id);
    const { cwd, ran } = askedOf(row);
    switch (act) {
      case 'wake':
        if (ran) await this.#wake(row);
        return;
      case 'drop-conversation-pack':
        return rm(dir, { recursive: true, force: true });
      case 'drop-work-pack':
        if (present(cwd)) await dropMoveRefs(cwd, row.id);
        for (const name of ['work.bundle', 'work-taken.tar', 'folder.tar']) {
          await rm(join(dir, name), { force: true });
        }
        return;
      case 'drop-records-pack':
        for (const name of ['records.json', 'record-files.tar', PACK_LIST]) {
          await rm(join(dir, name), { force: true });
        }
        return;
      // What was sent goes on being sent, and an unpack there that was cut off is its own to redo.
      case 'drop-parts':
      case 'undo-unpack':
        return again ? undefined : this.#undoThere(row);
      // The other computer's word is that it did not start, and will not.
      case 'stop-there':
        return;
    }
  }

  /**
   * The other computer takes back what it has. It is not waited for long: the session wakes here
   * meanwhile, and a computer that is asleep is told later (sweep).
   */
  async #undoThere(row: MoveRow): Promise<void> {
    const from = Date.now();
    try {
      let said = await this.#far.cancel(row.computerId, row.id, row.count, row.sessionId);
      while (said.state === 'undoing' && Date.now() - from < UNDO_THERE_MS) {
        await this.#pause(row.id, LOOK_MS);
        said = await this.#far.said(row.computerId, row.id);
      }
    } catch (error) {
      if (!(error instanceof FarError)) throw error;
      if (error.unreachable) setMove(this.#db, row.id, { owed: 1 });
    }
  }

  /** The session runs here again; that it does not is said by its row, not by the move. */
  async #wake(row: MoveRow): Promise<void> {
    const [record] = recordsOf(this.#db, row.sessionId);
    if (!record) return;
    try {
      await this.#call('wake', { id: record.id }, { timeoutMs: 120_000 });
    } catch (error) {
      console.warn(`vitrine: ${record.id} was not woken after its move: ${error}`);
    }
  }
}

const titleOf = (db: Db, sessionId: string): string =>
  recordsOf(db, sessionId)[0]?.title ??
  getSession(db, sessionId)?.name ??
  `session ${sessionId.slice(0, 8)}`;

const refusedThere = (said: MoveSaid): MoveError =>
  new MoveError('damaged', said.why ?? `The other computer says it is ${said.state}`);

/** A MoveError of step 0 as the page's answer. */
async function inWords<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof MoveError) throw new CannotMove(error.message, 409);
    throw error;
  }
}
