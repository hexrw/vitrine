// Who else is changing the same files, kept up to date (docs/worktrees.md): read again every few
// minutes and soon after a session's turn ends. It costs a look at a few folders while no project
// has two worktrees with a live session, and git runs only then. What is found goes to the
// sessions' rows and cards, and into the small file the hook reads after an edit.
import { existsSync } from 'node:fs';
import type { Db } from '../core/db.ts';
import { type GitReader, readWithGit } from '../core/worktree-git.ts';
import {
  type Changing,
  changingFile,
  keepOverlaps,
  overlapsNow,
  overlapsOf,
  readChanging,
  writeChanging,
} from '../core/worktree-overlaps.ts';

const EVERY_MS = 4 * 60_000;
/** After a turn ends: its last files are written by then, and several ends are one look. */
const AFTER_TURN_MS = 5000;
/** Never oftener than this, however many turns end. */
const APART_MS = 45_000;

export class OverlapWatch {
  #timer: ReturnType<typeof setInterval> | null = null;
  #soon: ReturnType<typeof setTimeout> | null = null;
  #busy = new Set<string>();
  #lookedAt = 0;
  #looking = false;
  /** The hook's file holds something: it is emptied once, not at every look. */
  #written = existsSync(changingFile());

  constructor(
    private readonly db: Db,
    private readonly notify: () => void,
    private readonly git: GitReader = readWithGit,
  ) {}

  start(): void {
    this.#timer = setInterval(() => void this.look(), EVERY_MS);
    this.#timer.unref?.();
    this.#later(AFTER_TURN_MS);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    if (this.#soon) clearTimeout(this.#soon);
    this.#timer = null;
    this.#soon = null;
  }

  /** A session's state changed: one that worked and works no more has ended its turn. */
  sessionsChanged(): void {
    if (!this.#timer) return;
    const rows = this.db.sqlite.query(`SELECT id FROM sessions WHERE status = 'busy'`).all() as {
      id: string;
    }[];
    const now = new Set(rows.map((r) => r.id));
    const ended = [...this.#busy].some((id) => !now.has(id));
    this.#busy = now;
    if (ended) this.#later(Math.max(AFTER_TURN_MS, this.#lookedAt + APART_MS - Date.now()));
  }

  #later(ms: number): void {
    if (this.#soon) return;
    this.#soon = setTimeout(() => {
      this.#soon = null;
      void this.look();
    }, ms);
    this.#soon.unref?.();
  }

  async look(): Promise<void> {
    if (this.#looking) return;
    this.#looking = true;
    this.#lookedAt = Date.now();
    try {
      this.#keep(await readChanging(this.db, this.git));
    } catch (error) {
      console.error('vitrine: the worktrees could not be compared:', error);
    } finally {
      this.#looking = false;
    }
  }

  #keep(changing: Changing): void {
    if (changing.checkouts.length > 0 || this.#written) {
      writeChanging(changing);
      this.#written = changing.checkouts.length > 0;
    }
    const before = JSON.stringify(overlapsNow()?.sessions ?? {});
    const sessions = overlapsOf(changing);
    keepOverlaps({ at: changing.at, sessions });
    if (JSON.stringify(sessions) !== before) this.notify();
  }
}
