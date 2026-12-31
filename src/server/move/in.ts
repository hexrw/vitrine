// A session that comes here from a linked computer (docs/computers.md, "Moving a session"): what the
// other computer's steps 5 to 9 ask of this one. Its parts are kept in `<data>/moves/<id>/` (0700)
// until it is over. Each step is in the move's row before it is done, and is done here by itself:
// the other computer asks how far it is, so a broken line stops nothing.
//
// This computer's row decides whether the session arrived. It has when Claude Code's start hook
// reports its id in its new folder (noteStarted, src/core/moves.ts), and then no cancel takes it
// back. Until then a cancel, or anything that fails, ends the move here for good: what was started
// is stopped, what was unpacked goes, and nothing that was here before has changed.
import { existsSync } from 'node:fs';
import { appendFile, mkdir, rename, rm, stat, statfs, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from '../../core/db.ts';
import { getHosted, liveRecordOf, updateHosted, withSdkStatus } from '../../core/hosted.ts';
import { unarchive } from '../../core/lifecycle.ts';
import { claudeWorktree, KEPT } from '../../core/move/conversation.ts';
import {
  keptIn,
  PACK_LIST,
  partsOf,
  placeSession,
  readList,
  settleSession,
  tidySession,
  undoSession,
  unpackSession,
} from '../../core/move/pack.ts';
import { hashFile, MoveError, type Part } from '../../core/move/parts.ts';
import { exportRecords } from '../../core/move/records.ts';
import {
  arrivalOf,
  askedOf,
  getMove,
  insertMove,
  isWhole,
  type MoveRow,
  noteStarted,
  openMoves,
  packOf,
  setMove,
  signpostOf,
} from '../../core/moves.ts';
import { claudeDir, homeDir, realFolder } from '../../core/paths.ts';
import { pidAlive, readLive } from '../../core/sessions.ts';
import { call } from '../../daemon/client.ts';
import type { HostedSession } from '../../shared/types.ts';
import { recordsOf, repositoryHere } from './facts.ts';
import {
  LIST_MAX,
  MOVE_MAX,
  type MoveSaid,
  type OpenAsk,
  PIECE_MAX,
  SPARE_BYTES,
} from './words.ts';

const HOUR = 3_600_000;
/** A move that is not over by then is taken back; one that arrived is tidied without its last word. */
const LEFT_MS = 25 * HOUR;
const LAST_WORD_MS = 7 * 24 * HOUR;
/** How long Claude Code may take to start, besides while it asks the person something. */
const START_MS = 180_000;
/** It runs and says how it is, and no hook reported: the hooks are not installed here. */
const NO_HOOK_MS = 10_000;
const LOOK_MS = 250;

/** What a route answers instead of how far the move is. */
export class MoveRefused extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 | 507,
  ) {
    super(message);
  }
}

export interface MoveInOptions {
  db: Db;
  notify: (sessions?: readonly string[]) => void;
  call?: typeof call;
  startMs?: number;
  noHookMs?: number;
}

export const movesDir = (home = homeDir()): string => join(home, 'moves');
export const moveDir = (id: string): string => join(movesDir(), id);

const wordsOf = (error: unknown): string => {
  if (!(error instanceof MoveError)) console.error('vitrine: a move:', error);
  return error instanceof Error ? error.message : String(error);
};

export class MoveIn {
  readonly #db: Db;
  readonly #options: MoveInOptions;
  readonly #call: typeof call;
  /** One thing at a time for a move. */
  readonly #turns = new Map<string, Promise<void>>();
  readonly #waits = new Map<string, 'trust'>();
  readonly #notes = new Map<string, string[]>();
  #stopped = false;

  constructor(options: MoveInOptions) {
    this.#db = options.db;
    this.#options = options;
    this.#call = options.call ?? call;
  }

  /** After a start of the server: what was cut off in the middle goes on, or is taken back. */
  resume(): void {
    for (const row of openMoves(this.#db, 'in')) {
      if (row.state === 'undoing') this.#next(row.id, () => this.#undo(row.id));
      // Cut off while it unpacked: taken out again, and unpacked anew when it is asked for.
      else if (row.step === 6) this.#next(row.id, () => this.#again(row.id));
      else if (row.step === 7 && row.there === null) this.#next(row.id, () => this.#watch(row.id));
      else if (row.there === 'arrived' && row.step === 7)
        this.#next(row.id, () => this.#settle(row.id));
    }
  }

  stop(): void {
    this.#stopped = true;
  }

  /** What is under way, done. For tests and for a stop. */
  async settled(): Promise<void> {
    await Promise.all(this.#turns.values());
  }

  waits = (id: string): 'trust' | null => this.#waits.get(id) ?? null;

  // ------------------------------------------------------------------ the routes

  async open(computer: { id: string; name: string }, ask: OpenAsk): Promise<MoveSaid> {
    const known = getMove(this.#db, ask.id);
    // Asked twice: the answer was lost on the way.
    if (known) return this.said(computer.id, ask.id);
    if (ask.bytes > MOVE_MAX || ask.list.size > LIST_MAX || ask.list.name !== PACK_LIST) {
      throw new MoveRefused('That is more than one move may bring.', 413);
    }
    const busy = openMoves(this.#db).find((row) => row.sessionId === ask.session);
    if (busy) throw new MoveRefused('A move of this session is under way here already.', 409);
    await this.#room(ask.bytes);
    const dir = moveDir(ask.id);
    await mkdir(movesDir(), { recursive: true, mode: 0o700 });
    await mkdir(dir, { mode: 0o700 });
    const now = Date.now();
    insertMove(
      this.#db,
      {
        id: ask.id,
        sessionId: ask.session,
        computerId: computer.id,
        count: ask.count,
        state: 'going',
        step: 5,
        there: 'not-started',
        why: null,
        startedAt: now,
        at: now,
      },
      {
        direction: 'in',
        computerName: computer.name,
        allBytes: ask.bytes,
        asked: {
          when: 'now',
          top: ask.top,
          cwd: '',
          origin: ask.origin,
          take: [],
          leaveFolder: false,
          title: ask.title,
          list: ask.list,
        },
      },
    );
    return this.said(computer.id, ask.id);
  }

  /** Room for what comes, and for it once more unpacked. */
  async #room(bytes: number): Promise<void> {
    const disk = await statfs(homeDir()).catch(() => null);
    if (disk === null) return;
    if (Number(disk.bavail) * Number(disk.bsize) < 2 * bytes + SPARE_BYTES) {
      throw new MoveRefused('The disk there has too little room for it.', 507);
    }
  }

  #row(computer: string, id: string): MoveRow {
    const row = getMove(this.#db, id);
    // Another computer's move is none of this one's.
    if (row?.direction !== 'in' || row.computerId !== computer) {
      throw new MoveRefused('No such move here.', 404);
    }
    return row;
  }

  async said(computer: string, id: string): Promise<MoveSaid> {
    const row = this.#row(computer, id);
    const parts: Record<string, number> = {};
    if (row.state === 'going' && row.step === 5) {
      for (const { name } of this.#expected(row)) {
        const size = (await stat(join(moveDir(id), name)).catch(() => null))?.size;
        if (size !== undefined) parts[name] = size;
      }
    }
    return {
      state: stateOf(row),
      parts,
      why: row.why,
      waits: this.waits(id),
      notes: this.#notes.get(id) ?? [],
    };
  }

  /** The files that may come: the list, and once that is here what it names. */
  #expected(row: MoveRow): Part[] {
    const { list } = askedOf(row);
    if (!list) return [];
    const pack = packOf(row);
    return isWhole(pack) ? [list, ...partsOf(pack)] : [list];
  }

  /**
   * One piece of a part, put after what is there. A piece that does not begin there changes
   * nothing: the answer says how much there is, and the other computer goes on from that. A part
   * is checked against its SHA-256 as soon as it is whole, and begun anew when it is another.
   */
  async put(
    computer: string,
    id: string,
    name: string,
    at: number,
    bytes: Uint8Array,
  ): Promise<MoveSaid> {
    await this.#next(id, async () => {
      const row = this.#row(computer, id);
      if (row.state !== 'going' || row.step !== 5) return;
      const part = this.#expected(row).find((p) => p.name === name);
      if (!part) throw new MoveRefused('No such part of this move.', 404);
      if (bytes.byteLength > PIECE_MAX) throw new MoveRefused('That piece is too large.', 413);
      const file = join(moveDir(id), name);
      const size = (await stat(file).catch(() => null))?.size ?? 0;
      if (at !== size) return;
      if (size + bytes.byteLength > part.size) {
        throw new MoveRefused(`${name} is larger than was said.`, 409);
      }
      if (size === 0) await writeFile(file, bytes, { mode: 0o600 });
      else {
        try {
          await appendFile(file, bytes);
        } catch (error) {
          // Half a piece: the next one begins where this one did.
          await truncate(file, size).catch(() => {});
          throw error;
        }
      }
      setMove(this.#db, id, { sentBytes: row.sentBytes + bytes.byteLength });
      if (size + bytes.byteLength < part.size) return;
      if ((await hashFile(file)).sha256 !== part.sha256) {
        await rm(file, { force: true });
        setMove(this.#db, id, { sentBytes: Math.max(0, row.sentBytes - size) });
        return;
      }
      if (name === PACK_LIST) this.#listed(row);
    });
    return this.said(computer, id);
  }

  /** The list is here: it names the parts, and must be of the move that was opened. */
  #listed(row: MoveRow): void {
    const pack = readList(moveDir(row.id));
    const all = partsOf(pack).reduce((sum, part) => sum + part.size, 0);
    if (
      pack.moveId !== row.id ||
      pack.sessionId !== row.sessionId ||
      pack.count !== row.count ||
      partsOf(pack).some((part) => part.name === PACK_LIST || !/^[\w-][\w.-]*$/.test(part.name))
    ) {
      throw new MoveRefused('The list is not of this move.', 409);
    }
    if (all > row.allBytes) throw new MoveRefused('It is more than was said.', 413);
    setMove(this.#db, row.id, { pack: JSON.stringify(pack) });
  }

  async unpack(computer: string, id: string): Promise<MoveSaid> {
    const row = this.#row(computer, id);
    if (setMove(this.#db, id, { step: 6, at: Date.now() }, { state: 'going', step: 5 })) {
      void this.#next(row.id, () => this.#unpack(id));
    }
    return this.said(computer, id);
  }

  async start(computer: string, id: string): Promise<MoveSaid> {
    this.#row(computer, id);
    const ready = { state: 'going', step: 7, there: 'not-started' };
    // Written first: from here on this row alone says whether it arrived.
    if (setMove(this.#db, id, { there: null, at: Date.now() }, ready)) {
      void this.#next(id, () => this.#start(id));
    }
    return this.said(computer, id);
  }

  /** The other computer has written the way here: what came is not needed any more. */
  async arrived(computer: string, id: string): Promise<MoveSaid> {
    const row = this.#row(computer, id);
    if (row.there === 'arrived') void this.#next(id, () => this.#over(id));
    return this.said(computer, id);
  }

  /**
   * It is off. One that arrived stays, unless the other computer kept the session for itself
   * without knowing so (its count is then past this one's): that copy is the true one.
   */
  async cancel(computer: string, id: string, count: number): Promise<MoveSaid> {
    const row = this.#row(computer, id);
    if (row.there === 'arrived') {
      if (count > row.count && row.state === 'going') {
        setMove(this.#db, id, { state: 'undoing', why: 'kept there', at: Date.now() });
        void this.#next(id, () => this.#undo(id));
      }
    } else if (row.state === 'going') {
      const off = { state: 'undoing', there: 'refused', why: 'cancelled', at: Date.now() };
      // Unless the hook wrote just now that it has arrived.
      if (setMove(this.#db, id, off, { state: 'going', there: row.there })) {
        void this.#next(id, () => this.#undo(id));
      }
    }
    return this.said(computer, id);
  }

  /** Now and then: what nobody finished is taken back, what arrived long ago is tidied. */
  sweep(now = Date.now()): void {
    for (const row of openMoves(this.#db, 'in')) {
      if (row.there === 'arrived') {
        if (now - row.at > LAST_WORD_MS) void this.#next(row.id, () => this.#over(row.id));
      } else if (row.state === 'going' && now - row.at > LEFT_MS) {
        this.#fail(row.id, 'It was not finished within a day');
      }
    }
  }

  // ------------------------------------------------------------------ what is done

  #next(id: string, fn: () => Promise<void>): Promise<void> {
    const turn = (this.#turns.get(id) ?? Promise.resolve()).catch(() => {}).then(fn);
    const kept = turn.catch(() => {});
    this.#turns.set(id, kept);
    void kept.then(() => {
      if (this.#turns.get(id) === kept) this.#turns.delete(id);
    });
    return turn;
  }

  #tell(id: string): void {
    const row = getMove(this.#db, id);
    this.#options.notify(row ? [row.sessionId] : undefined);
  }

  /** It did not work, and will not: written down, then taken back. */
  #fail(id: string, why: string): void {
    const row = getMove(this.#db, id);
    if (row?.state !== 'going' || row.there === 'arrived') return;
    const off = { state: 'undoing', there: 'refused', why, at: Date.now() };
    if (setMove(this.#db, id, off, { state: 'going', there: row.there })) {
      void this.#next(id, () => this.#undo(id));
    }
  }

  async #unpack(id: string): Promise<void> {
    const db = this.#db;
    const row = getMove(db, id);
    if (row?.state !== 'going' || row.step !== 6) return;
    const dir = moveDir(id);
    try {
      const pack = packOf(row);
      if (!isWhole(pack)) throw new MoveError('damaged', 'its list has not arrived');
      const asked = askedOf(row);
      const origin = pack.work?.kind === 'git' ? pack.work.origin : null;
      const repo = origin === null ? null : repositoryHere(db, origin, [asked.top]);
      if (origin !== null && repo === null) {
        throw new MoveError('git-failed', `There is no clone of ${origin} here`);
      }
      const bound = await claudeWorktree(join(dir, pack.conversation.transcript.name));
      if (bound && existsSync(bound.path) && realFolder(bound.path) !== realFolder(asked.top)) {
        throw new MoveError(
          'exists',
          `Claude Code made the worktree ${bound.path} for this session, and that path exists here too: it would go on there`,
        );
      }
      const post = signpostOf(db, row.sessionId);
      if (post !== null && post.count >= row.count) {
        throw new MoveError('diverged', 'The copy that comes is older than the one that left here');
      }
      const arrival = await placeSession({
        db,
        home: homeDir(),
        claudeDir: claudeDir(),
        dir,
        pack,
        top: asked.top,
        repo,
        post,
      });
      setMove(db, id, { arrival: JSON.stringify(arrival) });
      const done = await unpackSession({ db, dir, pack, arrival });
      const notes = [
        ...done.differs.slice(0, 20).map((line) => `Not the same in git status: ${line}`),
        ...done.dropped.map((what) => `Had nothing to go to: ${what}`),
        ...(done.options.some((o) => o.stricter)
          ? ['It starts with this computer’s own start options, which ask more']
          : []),
      ];
      this.#notes.set(id, notes);
      setMove(db, id, { step: 7, at: Date.now() }, { state: 'going', step: 6 });
      this.#tell(id);
    } catch (error) {
      this.#fail(id, wordsOf(error));
    }
  }

  /** Taken out again after a stop in the middle, and ready to be unpacked anew. */
  async #again(id: string): Promise<void> {
    try {
      await this.#takeOut(id);
      setMove(this.#db, id, { step: 5, arrival: null }, { state: 'going', step: 6 });
    } catch (error) {
      this.#fail(id, wordsOf(error));
    }
  }

  async #takeOut(id: string): Promise<string[]> {
    const row = getMove(this.#db, id);
    const pack = row ? packOf(row) : {};
    const arrival = row ? arrivalOf(row) : null;
    if (!arrival || !isWhole(pack)) return [];
    return (await undoSession(this.#db, pack, arrival)).kept;
  }

  async #start(id: string): Promise<void> {
    const row = getMove(this.#db, id);
    const arrival = row && arrivalOf(row);
    if (row?.state !== 'going' || !arrival) return;
    try {
      const [record] = recordsOf(this.#db, row.sessionId);
      if (record) await this.#call('wake', { id: record.id }, { timeoutMs: 120_000 });
      else {
        // It ran in no terminal of Vitrine's there: here it gets one.
        await this.#call(
          'create',
          { cwd: arrival.folder, resume: row.sessionId, title: askedOf(row).title },
          { timeoutMs: 120_000 },
        );
      }
    } catch (error) {
      return this.#fail(id, `It could not be started: ${wordsOf(error)}`);
    }
    this.#tell(id);
    await this.#watch(id);
  }

  /** Until the hook says it runs, it ends, or its time is up. */
  async #watch(id: string): Promise<void> {
    const db = this.#db;
    const { startMs = START_MS, noHookMs = NO_HOOK_MS } = this.#options;
    let until = Date.now() + startMs;
    let runsSince: number | null = null;
    while (!this.#stopped) {
      const row = getMove(db, id);
      if (!row) return;
      if (row.there === 'arrived') return this.#settle(id);
      // Cancelled, or the hook reported another folder: taken back in its turn.
      if (row.state === 'undoing') return void this.#next(id, () => this.#undo(id));
      if (row.state !== 'going') return;
      const pack = packOf(row);
      const [own] = isWhole(pack) ? pack.records.hosted : [];
      const record = recordsOf(db, row.sessionId)[0] ?? (own ? getHosted(db, own) : null);
      const view = record ? await this.#view(record.id) : null;
      if (view && view.claudeSessionId !== null && view.claudeSessionId !== row.sessionId) {
        return this.#fail(id, 'Claude Code began another session there instead of this one');
      }
      if (record && view?.state === 'exited') {
        const code = view.exitCode === null ? '' : ` with ${view.exitCode}`;
        const last = await this.#lastWords(record.id);
        return this.#fail(id, `Claude Code ended there${code}${last ? `: ${last}` : ''}`);
      }
      const asks = view?.dialog === 'trust';
      if (asks !== this.#waits.has(id)) {
        if (asks) this.#waits.set(id, 'trust');
        else this.#waits.delete(id);
        this.#tell(id);
      }
      if (asks) until = Date.now() + startMs;
      const status = view?.state === 'running' ? withSdkStatus(view).status : null;
      if (status === null) runsSince = null;
      else runsSince ??= Date.now();
      if (runsSince !== null && Date.now() - runsSince > noHookMs && record) {
        const live = liveRecordOf(record, readLive());
        noteStarted(db, row.sessionId, live?.cwd ?? record.cwd);
        continue;
      }
      if (Date.now() > until) return this.#fail(id, 'Claude Code did not start there in time');
      await Bun.sleep(LOOK_MS);
    }
  }

  async #view(id: string): Promise<HostedSession | null> {
    // No answer: the daemon starts again, and is asked in the next round.
    return this.#call('get', { id }).catch(() => null);
  }

  async #lastWords(id: string): Promise<string | null> {
    const read = await this.#call('read', { id, lines: 20 }).catch(() => null);
    const lines = (read?.text ?? '').split('\n').map((line) => line.trim());
    return lines.filter(Boolean).at(-1)?.slice(0, 200) ?? null;
  }

  /** It runs here: its records are its own, and it is on the lists. */
  async #settle(id: string): Promise<void> {
    const db = this.#db;
    const row = getMove(db, id);
    if (row?.there !== 'arrived' || row.state !== 'going' || row.step !== 7) return;
    const pack = packOf(row);
    this.#waits.delete(id);
    try {
      if (isWhole(pack)) await settleSession(db, moveDir(id), pack);
      unarchive(db, [...recordsOf(db, row.sessionId).map((r) => r.id), row.sessionId]);
    } catch (error) {
      // It runs, and that stands: its wake-ups stay held, and the log says why.
      console.error('vitrine: a session that arrived was not settled:', error);
    }
    setMove(db, id, { step: 8, at: Date.now() });
    this.#tell(id);
  }

  async #over(id: string): Promise<void> {
    const row = getMove(this.#db, id);
    if (row?.there !== 'arrived' || row.state !== 'going') return;
    if (row.step === 7) await this.#settle(id);
    await tidySession(moveDir(id), arrivalOf(row));
    this.#notes.delete(id);
    setMove(this.#db, id, { state: 'over', step: 9, at: Date.now() });
  }

  /** What was started is stopped, what came goes, and what lay here before is as it was. */
  async #undo(id: string): Promise<void> {
    const db = this.#db;
    const row = getMove(db, id);
    if (row?.state !== 'undoing') return;
    this.#waits.delete(id);
    const pack = packOf(row);
    const arrival = arrivalOf(row);
    try {
      const kept: string[] = [];
      const own = isWhole(pack) ? pack.records.hosted : [];
      const records = new Set([...own, ...recordsOf(db, row.sessionId).map((r) => r.id)]);
      if (arrival) {
        for (const record of records) await this.#end(record, row.sessionId);
        if (row.there === 'arrived') await this.#keepRecords(id, row.sessionId);
        // The daemon lets go of what it holds of it, its screen and its terminal; a record that was
        // here before stays its own.
        for (const record of arrival.records.before === null ? records : []) {
          await this.#call('remove', { id: record }).catch(() => {});
        }
        const taken = await this.#takeOut(id);
        // With what an undo before this one had kept when it was cut off.
        kept.push(...new Set([...(await keptIn(moveDir(id))), ...taken]));
      }
      // The parts go; what is nowhere else stays, by its name (isKept).
      await tidySession(moveDir(id), arrival);
      setMove(db, id, {
        state: 'undone',
        at: Date.now(),
        kept: kept.length > 0 ? JSON.stringify(kept) : null,
      });
    } catch (error) {
      // Tried again when the server next starts; until then nothing of it may start here.
      setMove(db, id, { why: `${row.why ?? ''} (not taken back yet: ${wordsOf(error)})`.trim() });
    }
    this.#notes.delete(id);
    this.#tell(id);
  }

  /**
   * It ran here for a while: what its page gained is kept beside its conversation. Written once and
   * whole: after an undo that was cut off, the store has it no more, or has what was here before.
   */
  async #keepRecords(id: string, sessionId: string): Promise<void> {
    const aside = join(moveDir(id), 'before');
    const file = join(aside, `${KEPT}records.json`);
    if (existsSync(file)) return;
    const said = exportRecords(this.#db, sessionId, { exact: true });
    await mkdir(aside, { recursive: true, mode: 0o700 });
    const part = join(aside, 'records-kept.part');
    await writeFile(part, JSON.stringify(said), { mode: 0o600 });
    await rename(part, file);
  }

  /** Stops a session that was started here, and waits until its process has gone. */
  async #end(record: string, sessionId: string): Promise<void> {
    const row = getHosted(this.#db, record);
    if (!row) return;
    const pid = row.state === 'running' ? row.pid : null;
    if (pid !== null) await this.#call('stop', { id: record }, { timeoutMs: 30_000 });
    for (let n = 0; pid !== null && n < 100 && pidAlive(pid); n++) await Bun.sleep(100);
    // It may have been given another id meanwhile: the undo finds it by the one it came with.
    if (row.claudeSessionId !== sessionId) {
      updateHosted(this.#db, record, { claudeSessionId: sessionId });
    }
  }
}

function stateOf(row: MoveRow): MoveSaid['state'] {
  if (row.state === 'undoing') return 'undoing';
  if (row.state === 'undone') return 'undone';
  if (row.there === 'arrived') return 'arrived';
  if (row.step <= 5) return 'receiving';
  if (row.step === 6) return 'unpacking';
  return row.there === null ? 'starting' : 'unpacked';
}
