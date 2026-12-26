// A folder and the programs that run on it, put back to how they began as often as asked: the
// programs are stopped, the folder is thrown away and copied anew from its template, and the
// programs start again. The e2e server (server.ts) resets the seeded store between specs with it.
//
// The folder always stands at the same path: the store, git's worktrees and the fakes hold it.
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { runCommand } from '../../src/core/run.ts';

export interface Program {
  name: string;
  argv: string[];
  env: Record<string, string | undefined>;
}

export interface RestorableOptions {
  /** The folder the programs work in. Not there yet when `start` is called. */
  root: string;
  /** The folder it is copied from each time, on the same volume. */
  template: string;
  /** Started together, in this order. */
  programs: readonly Program[];
  /** Whether everything answers; asked again and again after a start, a throw meaning not yet. */
  answers: () => Promise<boolean>;
  /** Whether what the programs held outside the folder is free again (a port). */
  released?: () => boolean;
  /** Removes what a killed program leaves outside the folder (a socket). */
  tidy?: () => void;
  startMs?: number;
  /** How long a program may take to end after SIGTERM before it is killed. */
  stopMs?: number;
  log?: (line: string) => void;
}

/** What a reset took, in milliseconds. `reused`: nothing had used the first start yet. */
export interface ResetTook {
  reused: boolean;
  stop: number;
  copy: number;
  start: number;
}

/**
 * Copies a folder's content with its modes, times and links: by clones where the file system has
 * them (APFS; on Linux btrfs, XFS), else byte by byte.
 */
export async function copyTree(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  const flags = process.platform === 'darwin' ? ['-cpR'] : ['-a', '--reflink=auto'];
  const ran = await runCommand(['/bin/cp', ...flags, `${from}/.`, to], { timeoutMs: 60_000 });
  if (ran.code !== 0) {
    throw new Error(`copying ${from} failed: ${ran.failed ?? (ran.err.trim() || ran.code)}`);
  }
}

const since = (from: number) => Math.round(performance.now() - from);

export class Restorable {
  readonly #o: RestorableOptions;
  readonly #startMs: number;
  readonly #stopMs: number;
  readonly #log: (line: string) => void;
  #running: { name: string; proc: Bun.Subprocess }[] = [];
  /** One start, reset or close at a time. */
  #turn: Promise<unknown> = Promise.resolve();
  /** The folder thrown away last, still being removed. */
  #removing: Promise<void> = Promise.resolve();
  #thrown = 0;
  #ready = false;
  #untouched = false;
  #closing = false;

  constructor(options: RestorableOptions) {
    this.#o = options;
    this.#startMs = options.startMs ?? 30_000;
    this.#stopMs = options.stopMs ?? 3000;
    this.#log = options.log ?? (() => {});
  }

  /** Whether the programs run and answer. */
  get ready(): boolean {
    return this.#ready;
  }

  /** The first start: nobody has used it until the first reset is asked for. */
  start(): Promise<void> {
    return this.#next(async () => {
      await this.#begin();
      this.#untouched = true;
    });
  }

  /** Back to the template, running and answering. The first one after `start` changes nothing. */
  reset(): Promise<ResetTook> {
    return this.#next(async () => {
      if (this.#untouched && this.#ready) {
        this.#untouched = false;
        return { reused: true, stop: 0, copy: 0, start: 0 };
      }
      this.#untouched = false;
      const from = performance.now();
      await this.#end();
      const stop = since(from);
      return { reused: false, stop, ...(await this.#begin()) };
    });
  }

  /** Ends the programs and removes both folders, whatever is under way. */
  close(): Promise<void> {
    this.#closing = true;
    return this.#next(async () => {
      try {
        await this.#end();
      } finally {
        await this.#removing;
        await this.#remove(this.#o.template);
      }
    });
  }

  #next<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(work);
    this.#turn = turn.catch(() => {});
    return turn;
  }

  async #begin(): Promise<{ copy: number; start: number }> {
    if (this.#closing) throw new Error('the e2e server is stopping');
    const from = performance.now();
    await copyTree(this.#o.template, this.#o.root);
    const copy = since(from);
    const copied = performance.now();
    for (const { name, argv, env } of this.#o.programs) {
      const proc = Bun.spawn(argv, {
        env,
        stdin: 'ignore',
        stdout: 'inherit',
        stderr: 'inherit',
      });
      const running = { name, proc };
      this.#running.push(running);
      void proc.exited.then(() => {
        // Ended by itself: `#end` lets go of a program before it stops it.
        if (this.#running.includes(running)) this.#log(`${name} ended by itself: ${how(proc)}`);
      });
    }
    await this.#answering();
    this.#ready = true;
    return { copy, start: since(copied) };
  }

  async #answering(): Promise<void> {
    const by = performance.now() + this.#startMs;
    for (;;) {
      if (this.#closing) throw new Error('the e2e server is stopping');
      const ended = this.#running.find(({ proc }) => hasEnded(proc));
      if (ended) throw new Error(`${ended.name} ended as it started: ${how(ended.proc)}`);
      if (await this.#o.answers().catch(() => false)) return;
      if (performance.now() > by) throw new Error(`no answer ${this.#startMs} ms after the start`);
      await Bun.sleep(20);
    }
  }

  async #end(): Promise<void> {
    this.#ready = false;
    const ending = this.#running;
    this.#running = [];
    await Promise.all(
      ending.map(async ({ name, proc }) => {
        if (hasEnded(proc)) return;
        proc.kill('SIGTERM');
        const late = setTimeout(() => {
          this.#log(`${name} did not end in ${this.#stopMs} ms: killed`);
          proc.kill('SIGKILL');
        }, this.#stopMs);
        await proc.exited;
        clearTimeout(late);
      }),
    );
    this.#o.tidy?.();
    const by = performance.now() + 5000;
    while (this.#o.released && !this.#o.released()) {
      if (performance.now() > by) throw new Error('what the programs held is not free again');
      await Bun.sleep(20);
    }
    await this.#throwAway();
  }

  /** Out of the way at once by a rename, then removed while the programs start again. */
  async #throwAway(): Promise<void> {
    await this.#removing;
    if (!existsSync(this.#o.root)) return;
    this.#thrown += 1;
    const gone = `${this.#o.root}.gone-${this.#thrown}`;
    await rename(this.#o.root, gone);
    this.#removing = this.#remove(gone);
  }

  /** A terminal's program may still be writing into the folder as it goes: tried again. */
  async #remove(folder: string): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rm(folder, { recursive: true, force: true });
        return;
      } catch (error) {
        if (attempt === 4) this.#log(`could not remove ${folder}: ${error}`);
        else await Bun.sleep(100);
      }
    }
  }
}

const hasEnded = (proc: Bun.Subprocess) => proc.exitCode !== null || proc.signalCode !== null;
const how = (proc: Bun.Subprocess) => proc.signalCode ?? `exit ${proc.exitCode}`;
