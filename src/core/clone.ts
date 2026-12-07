// Cloning a repository for a new session: what a repository typed reads as, where it may go, where
// it is already, and the clone itself.
//
// A repository typed (owner/name, host/owner/name, an https or ssh URL, .git optional) is read as
// host + owner + name and matched against strict patterns before anything runs; anything with
// whitespace, a leading dash, `..` or a character a shell would read is refused, and the host must
// be one the forge's tool is logged in to.
//
// A destination is typed as an absolute path or one under ~/. What counts is the real path of its
// parent (links resolved), and the destination itself must not be a link. It is refused when it
// exists and is not an empty folder, when it is inside another git repository (git is never asked:
// the folders above it are looked at, up to the home folder, whose own repository does not count),
// or when it is in a temporary folder. A missing parent is made, one level only, and said so.
//
// A clone runs the forge's tool (`gh repo clone`, see forge-cli.ts) into a hidden folder beside the
// destination (.<name>.vitrine-clone-<id>), renamed to the destination only once it finished: a
// failed, cancelled or timed-out clone leaves nothing there, and its hidden folder (and the parent
// made for it) is removed. Each clone is noted in <data>/clones until it is over, so the server's
// next start removes what one it stopped mid-way left (and stops its process, when that still runs).
// One clone at a time per destination.
import { randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import type {
  HostedCloneDestination,
  HostedCloneEvent,
  HostedCloneHere,
  HostedRepositoryRef,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { type CloneTool, type CommandRunner, spawnCommand, toolEnv } from './forge-cli.ts';
import { HOST, homeDir } from './paths.ts';
import { locate, throwawayFolder } from './projects.ts';
import { toProjectRef } from './refs.ts';
import { runCommand } from './run.ts';
import * as t from './schema.ts';

/** A refusal the clone endpoints answer with its status. */
export class CloneError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 503 = 400,
  ) {
    super(message);
  }
}

// ----------------------------------------------------------- repositories

/** A GitHub account or organisation name (GitHub Enterprise's managed users carry _suffix). */
const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
/** A repository name: GitHub's characters, `.github` and the like included. */
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** Everything a repository typed may hold: no whitespace, no character a shell reads. */
const TYPED = /^[A-Za-z0-9._/:@-]+$/;

const READS_AS = 'Type owner/name, or paste the repository’s URL.';

/**
 * A repository typed, as host + owner + name; or why it reads as none. `hosts` are those the
 * forge's tool is logged in to: owner/name goes to github.com (or the one host when github.com is
 * not among them), and any other host must be one of them.
 */
export function parseRepository(
  input: string,
  hosts: readonly string[],
): { repository: HostedRepositoryRef | null; problem: string | null } {
  const none = (problem: string) => ({ repository: null, problem });
  const text = input.trim();
  if (!text) return none(READS_AS);
  if (text.length > 300) return none('That is too long for a repository.');
  if (/\s/.test(text)) return none('A repository has no spaces in it.');
  if (text.startsWith('-')) return none('A repository does not start with a dash.');
  if (text.includes('..')) return none('A repository has no “..” in it.');
  if (!TYPED.test(text)) {
    return none('A repository has only letters, digits and . _ - / : @ in it.');
  }

  let host: string | null = null;
  let path: string;
  const web = /^https?:\/\/([^/@]+)\/(.+)$/i.exec(text);
  const ssh = /^ssh:\/\/[A-Za-z0-9_.-]+@([^/:@]+)(?::\d{1,5})?\/(.+)$/i.exec(text);
  const scp = /^[A-Za-z0-9_.-]+@([^/:@]+):(.+)$/.exec(text);
  if (web?.[1] && web[2]) {
    host = web[1].toLowerCase();
    // A page of the repository on the web (…/tree/main) names it too: its first two parts.
    path = web[2].split('/').slice(0, 2).join('/');
  } else if (ssh?.[1] && ssh[2]) {
    host = ssh[1].toLowerCase();
    path = ssh[2];
  } else if (scp?.[1] && scp[2]) {
    host = scp[1].toLowerCase();
    path = scp[2];
  } else if (text.includes(':') || text.includes('@')) {
    return none(READS_AS);
  } else {
    const parts = text.split('/');
    if (parts.length === 3 && parts[0]?.includes('.')) {
      host = parts[0].toLowerCase();
      path = parts.slice(1).join('/');
    } else path = text;
  }
  if (host === 'www.github.com') host = 'github.com';

  const parts = path.replace(/\/+$/, '').split('/');
  if (parts.length !== 2) return none(READS_AS);
  const owner = parts[0] ?? '';
  const name = (parts[1] ?? '').replace(/\.git$/i, '');
  if (!OWNER.test(owner)) return none(`Not an account or organisation name: ${owner || '(none)'}`);
  if (!NAME.test(name) || name === '.' || name.startsWith('-')) {
    return none(`Not a repository name: ${name || '(none)'}`);
  }
  const lower = hosts.map((h) => h.toLowerCase());
  if (host === null)
    host =
      lower.includes('github.com') || lower.length === 0
        ? 'github.com'
        : (lower[0] ?? 'github.com');
  if (!HOSTNAME.test(host)) return none(`Not a host name: ${host}`);
  if (!lower.includes(host)) {
    return none(
      host === 'github.com'
        ? 'gh is not logged in to github.com: run gh auth login.'
        : `gh is not logged in to ${host}: run gh auth login --hostname ${host}.`,
    );
  }
  return { repository: { forge: 'github', host, owner, name }, problem: null };
}

// ---------------------------------------------------------------- folders

const homeFolder = () => {
  const home = resolve(process.env.HOME || homedir());
  try {
    return realpathSync(home);
  } catch {
    return home;
  }
};

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function lstat(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** ~ and ~/x in the home folder. */
function expand(path: string): string {
  const home = resolve(process.env.HOME || homedir()).replace(/\/+$/, '');
  if (path === '~') return home;
  return path.startsWith('~/') ? `${home}/${path.slice(2)}` : path;
}

/**
 * The git repository a folder is in: the nearest folder holding .git, from the folder up to (not
 * including) the home folder, whose own repository (a dotfiles one) does not count; null when none.
 */
export function enclosingRepository(folder: string): string | null {
  const home = homeFolder();
  for (let dir = folder; ; dir = dirname(dir)) {
    if (dir === home || home.startsWith(dir === '/' ? '/' : `${dir}/`)) return null;
    if (lstat(join(dir, '.git'))) return dir;
    if (dir === dirname(dir)) return null;
  }
}

/** Where a repository typed to be cloned into `typed` would land, or why it may not. */
export function checkDestination(typed: string): HostedCloneDestination {
  const refuse = (problem: string, path: string | null = null): HostedCloneDestination => ({
    path,
    makes: null,
    empty: false,
    problem,
  });
  const text = typed.trim();
  if (!text) return refuse('Type the folder to clone into.');
  if (/[\0\r\n]/.test(text)) return refuse('A folder has no line breaks in it.');
  const expanded = expand(text);
  if (!isAbsolute(expanded)) return refuse('Type an absolute path, or one starting with ~/.');
  const wanted = resolve(expanded);
  const name = basename(wanted);
  if (wanted === '/' || !name) return refuse('Choose a folder to clone into.');
  if (name.startsWith('-')) return refuse('A folder to clone into does not start with a dash.');

  const parent = dirname(wanted);
  let realParent: string;
  let makes: string | null = null;
  if (isDir(parent)) realParent = realpathSync(parent);
  else if (lstat(parent)) return refuse(`${parent} is not a folder.`);
  else {
    const above = dirname(parent);
    if (!isDir(above)) {
      return refuse(`${above} does not exist: only one missing folder is made.`);
    }
    realParent = join(realpathSync(above), basename(parent));
    makes = realParent;
  }
  const path = join(realParent, name);
  if (throwawayFolder(path)) {
    return refuse(`${path} is in a temporary folder: repositories are not cloned there.`, path);
  }
  const repository = enclosingRepository(makes ? dirname(realParent) : realParent);
  if (repository) {
    return refuse(`${path} would be inside the git repository at ${repository}.`, path);
  }
  const there = lstat(path);
  if (!there) return { path, makes, empty: false, problem: null };
  if (there.isSymbolicLink()) return refuse(`${path} is a symbolic link.`, path);
  if (!there.isDirectory()) return refuse(`${path} is a file.`, path);
  let entries: string[];
  try {
    entries = readdirSync(path);
  } catch {
    return refuse(`${path} cannot be read.`, path);
  }
  if (entries.length > 0) return refuse(`${path} already exists and is not empty.`, path);
  return { path, makes: null, empty: true, problem: null };
}

/** A folder to clone into: `path` when it is not there (or empty), else path-2, path-3 and on. */
export function freeFolder(path: string): string {
  const free = (p: string) => {
    const there = lstat(p);
    if (!there) return true;
    try {
      return there.isDirectory() && readdirSync(p).length === 0;
    } catch {
      return false;
    }
  };
  if (free(path)) return path;
  for (let n = 2; n < 100; n++) if (free(`${path}-${n}`)) return `${path}-${n}`;
  return path;
}

/**
 * Where repositories are cloned by default: the folder most of the known projects' folders on
 * this machine are in (ties by name), leaving out temporary ones and any inside a repository;
 * the home folder when there is none.
 */
export function usualParent(db: Db): string {
  const rows = db.sqlite
    .query('SELECT path FROM project_roots WHERE host = ? AND worktree = 0')
    .all(HOST) as { path: string }[];
  const counts = new Map<string, number>();
  for (const { path } of rows) {
    if (!isAbsolute(path) || throwawayFolder(path)) continue;
    const parent = dirname(path.replace(/(.)\/+$/, '$1'));
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const ranked = [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([parent]) => parent);
  return (
    ranked.find((p) => p !== '/' && isDir(p) && !enclosingRepository(p)) ??
    resolve(process.env.HOME || homedir())
  );
}

/**
 * The folders on this machine holding a repository already: the known projects' folders whose
 * repository it is, and `destination` when it is a checkout whose origin is that repository.
 */
export function clonesHere(
  db: Db,
  repository: HostedRepositoryRef,
  destination: string | null,
): HostedCloneHere[] {
  const host = repository.host.toLowerCase();
  const full = `${repository.owner}/${repository.name}`.toLowerCase();
  const found: HostedCloneHere[] = [];
  const projects = db
    .select()
    .from(t.projects)
    .all()
    .filter((p) => p.forgeHost?.toLowerCase() === host && p.repoPath?.toLowerCase() === full);
  for (const project of projects) {
    const roots = db
      .select()
      .from(t.projectRoots)
      .where(eq(t.projectRoots.projectId, project.id))
      .all()
      .filter((r) => r.host === HOST && !r.worktree && isDir(r.path) && !throwawayFolder(r.path))
      .sort((a, b) => a.path.localeCompare(b.path));
    for (const root of roots) found.push({ path: root.path, project: toProjectRef(project) });
  }
  if (
    destination &&
    !found.some((f) => f.path === destination) &&
    isDir(join(destination, '.git'))
  ) {
    const remote = locate(destination).remote;
    if (remote?.host === host && remote.repoPath.toLowerCase() === full) {
      found.push({ path: destination, project: null });
    }
  }
  return found;
}

// ------------------------------------------------------------- progress

/** git's progress line as a phase and its percent: "Receiving objects:  45% (9/20)". */
export function progressOf(line: string): { phase: string; percent: number | null } | null {
  const text = line.replace(/^remote:\s*/, '').trim();
  if (/^Cloning into /.test(text)) return { phase: 'Cloning', percent: null };
  const step = /^([A-Z][A-Za-z ]{2,40}?):\s+(\d{1,3})%/.exec(text);
  if (step?.[1] && step[2]) return { phase: step[1], percent: Math.min(100, Number(step[2])) };
  const counted = /^(Enumerating objects|Counting objects|Compressing objects):\s+\d+/.exec(text);
  if (counted?.[1]) return { phase: counted[1], percent: null };
  return null;
}

/** Tokens and credentials taken out of what a tool printed, before anyone sees it. */
export function scrub(text: string): string {
  return text
    .replace(/\b(?:gh[pousr]_|github_pat_|glpat-)[A-Za-z0-9_-]{8,}/g, '[token]')
    .replace(/(\/\/)[^/\s@]+@/g, '$1')
    .replace(/(authorization:\s*)\S.*$/gim, '$1[token]');
}

/** Why a clone failed, from the last lines the tool printed. */
export function failureOf(lines: readonly string[], code: number, host: string): string {
  const said = lines.map((l) => l.trim()).filter((l) => l && !progressOf(l));
  if (said.some((l) => /gh auth login/.test(l))) {
    return host === 'github.com'
      ? 'gh is not logged in to github.com: run gh auth login.'
      : `gh is not logged in to ${host}: run gh auth login --hostname ${host}.`;
  }
  const fatal = [...said].reverse().find((l) => /^(fatal|error):\s/i.test(l));
  const last = fatal ?? said.at(-1);
  if (!last) return `gh exited with code ${code}.`;
  const why = last.replace(/^(fatal|error):\s*/i, '');
  const text = why.length > 300 ? `${why.slice(0, 299)}…` : why;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ----------------------------------------------------------------- clones

/** The hidden folder a clone into `path` goes to first. */
const tempFor = (path: string, id: string) =>
  join(dirname(path), `.${basename(path)}.vitrine-clone-${id}`);
const TEMP_NAME = /^\..+\.vitrine-clone-[a-f0-9]{12}$/;

interface Note {
  id: string;
  path: string;
  temp: string;
  makes: string | null;
  pid: number | null;
}

interface Job extends Note {
  proc: { kill(signal?: 'SIGTERM' | 'SIGKILL'): void; exited: Promise<number> } | null;
  /** Why it is being stopped: asked to, or it took too long (and how). */
  stop: 'cancel' | 'timeout' | 'quiet' | null;
}

export interface ClonesOptions {
  run?: CommandRunner;
  /** Where running clones are noted (<data>/clones). */
  stateDir?: string;
  /** A clone stops after this long (an hour). */
  timeoutMs?: number;
  /** ...or after this long with nothing printed (ten minutes). */
  quietMs?: number;
}

const encoder = new TextEncoder();
/** A length of time in words: "10 minutes", "1 second". */
const duration = (ms: number) => {
  const [n, unit] =
    ms >= 60_000
      ? [Math.round(ms / 60_000), 'minute']
      : [Math.max(1, Math.round(ms / 1000)), 'second'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
};

/** Removes a folder for good, trying again while a process that was stopped lets go of it. */
async function remove(path: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(path, { recursive: true, force: true });
      if (!lstat(path)) return;
    } catch {
      // still being written to
    }
    await Bun.sleep(100);
  }
}

/** Removes a folder made for a clone when nothing is in it. */
function removeEmpty(path: string | null): void {
  if (!path) return;
  try {
    if (readdirSync(path).length === 0) rmdirSync(path);
  } catch {
    // gone, or not empty
  }
}

export class Clones {
  readonly #run: CommandRunner;
  readonly #stateDir: string;
  readonly #timeoutMs: number;
  readonly #quietMs: number;
  readonly #jobs = new Map<string, Job>();

  constructor(options: ClonesOptions = {}) {
    this.#run = options.run ?? spawnCommand;
    this.#stateDir = options.stateDir ?? join(homeDir(), 'clones');
    this.#timeoutMs = options.timeoutMs ?? 60 * 60_000;
    this.#quietMs = options.quietMs ?? 10 * 60_000;
  }

  /** Whether a clone into that folder runs now. */
  busy(path: string): boolean {
    return [...this.#jobs.values()].some((j) => j.path === path);
  }

  get running(): number {
    return this.#jobs.size;
  }

  /**
   * Removes what clones a stopped server left behind: their hidden folders (stopping their tool
   * when it still runs, recognised by the hidden folder in its arguments) and the parents made for
   * them, when empty. Resolves to how many it cleaned up.
   */
  async sweep(): Promise<number> {
    let files: string[];
    try {
      files = readdirSync(this.#stateDir).filter((f) => f.endsWith('.json'));
    } catch {
      return 0;
    }
    let cleaned = 0;
    for (const file of files) {
      const at = join(this.#stateDir, file);
      let note: Partial<Note> = {};
      try {
        note = JSON.parse(readFileSync(at, 'utf8')) as Partial<Note>;
      } catch {
        // unreadable: dropped below
      }
      const { temp, path } = note;
      if (
        typeof temp === 'string' &&
        typeof path === 'string' &&
        isAbsolute(temp) &&
        TEMP_NAME.test(basename(temp)) &&
        dirname(temp) === dirname(path) &&
        !this.busy(path)
      ) {
        if (typeof note.pid === 'number' && note.pid > 1) await stopLeftover(note.pid, temp);
        try {
          rmSync(temp, { recursive: true, force: true });
        } catch {
          // left for the next start
        }
        removeEmpty(typeof note.makes === 'string' ? note.makes : null);
        cleaned++;
      }
      try {
        unlinkSync(at);
      } catch {
        // gone
      }
    }
    return cleaned;
  }

  /**
   * Starts cloning, refused when a clone into the same folder runs. The answer is the stream of
   * HostedCloneEvent lines; closing it, or `signal` aborting, cancels the clone.
   */
  start(
    input: {
      tool: CloneTool;
      /** The tool's executable. */
      command: string;
      repository: HostedRepositoryRef;
      destination: { path: string; makes: string | null };
    },
    signal?: AbortSignal,
  ): ReadableStream<Uint8Array> {
    const { path, makes } = input.destination;
    if (this.busy(path)) throw new CloneError(`A clone into ${path} is already running.`, 409);
    const id = randomUUID().replace(/-/g, '').slice(0, 12);
    const job: Job = {
      id,
      path,
      temp: tempFor(path, id),
      makes,
      pid: null,
      proc: null,
      stop: null,
    };
    this.#jobs.set(id, job);
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    const stream = new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c;
      },
      cancel: () => {
        controller = null;
        this.cancel(id);
      },
    });
    const send = (event: HostedCloneEvent) => {
      try {
        controller?.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      } catch {
        controller = null;
      }
    };
    signal?.addEventListener('abort', () => this.cancel(id), { once: true });
    void this.#clone(job, input, send).finally(() => {
      this.#jobs.delete(id);
      try {
        controller?.close();
      } catch {
        // closed by the reader
      }
    });
    return stream;
  }

  /** Stops a clone; false when none runs by that id. */
  cancel(id: string): boolean {
    const job = this.#jobs.get(id);
    if (!job) return false;
    this.#stop(job, 'cancel');
    return true;
  }

  /** Stops every clone (the server is stopping). */
  cancelAll(): void {
    for (const job of this.#jobs.values()) this.#stop(job, 'cancel');
  }

  #stop(job: Job, why: 'cancel' | 'timeout' | 'quiet'): void {
    job.stop ??= why;
    const proc = job.proc;
    if (!proc) return;
    proc.kill('SIGTERM');
    const hard = setTimeout(() => proc.kill('SIGKILL'), 3000);
    void proc.exited.finally(() => clearTimeout(hard));
  }

  #note(job: Job): void {
    mkdirSync(this.#stateDir, { recursive: true });
    const note: Note = {
      id: job.id,
      path: job.path,
      temp: job.temp,
      makes: job.makes,
      pid: job.pid,
    };
    writeFileSync(join(this.#stateDir, `${job.id}.json`), JSON.stringify(note));
  }

  #forget(job: Job): void {
    try {
      unlinkSync(join(this.#stateDir, `${job.id}.json`));
    } catch {
      // never noted
    }
  }

  async #clone(
    job: Job,
    input: { tool: CloneTool; command: string; repository: HostedRepositoryRef },
    send: (event: HostedCloneEvent) => void,
  ): Promise<void> {
    let made: string | null = null;
    const tail: string[] = [];
    try {
      if (job.makes) {
        mkdirSync(job.makes);
        made = job.makes;
      }
      this.#note(job);
      send({ t: 'started', id: job.id, path: job.path, makes: job.makes });
      if (job.stop) {
        send({ t: 'cancelled' });
        return;
      }
      const proc = this.#run([input.command, ...input.tool.cloneArgs(input.repository, job.temp)], {
        cwd: dirname(job.path),
        env: toolEnv(),
      });
      job.proc = proc;
      job.pid = proc.pid;
      this.#note(job);
      if (job.stop) this.#stop(job, job.stop);

      const overall = setTimeout(() => this.#stop(job, 'timeout'), this.#timeoutMs);
      let quiet = setTimeout(() => this.#stop(job, 'quiet'), this.#quietMs);
      let last = { phase: '', percent: null as number | null, at: 0 };
      const heard = (line: string) => {
        clearTimeout(quiet);
        quiet = setTimeout(() => this.#stop(job, 'quiet'), this.#quietMs);
        const clean = scrub(line).split(job.temp).join(job.path).trim();
        if (!clean) return;
        const step = progressOf(clean);
        if (!step) {
          tail.push(clean);
          if (tail.length > 20) tail.shift();
          return;
        }
        const now = Date.now();
        const changed = step.phase !== last.phase;
        if (!changed && step.percent === last.percent) return;
        if (!changed && step.percent !== 100 && now - last.at < 80) return;
        last = { ...step, at: now };
        send({ t: 'progress', ...step });
      };
      const read = async (stream: ReadableStream<Uint8Array>) => {
        const decoder = new TextDecoder();
        let rest = '';
        for await (const chunk of stream) {
          const parts = (rest + decoder.decode(chunk, { stream: true })).split(/\r\n|\r|\n/);
          rest = parts.pop() ?? '';
          for (const part of parts) heard(part);
        }
        if (rest) heard(rest);
      };
      const reading = Promise.all([read(proc.stderr), read(proc.stdout)]);
      const code = await proc.exited;
      // What it printed last; not waited on for long once it has ended (a child holding a pipe).
      await Promise.race([reading, Bun.sleep(job.stop ? 1000 : 5000)]);
      clearTimeout(overall);
      clearTimeout(quiet);

      if (job.stop === 'cancel') {
        await remove(job.temp);
        send({ t: 'cancelled' });
        return;
      }
      if (job.stop) {
        await remove(job.temp);
        send({
          t: 'failed',
          error:
            job.stop === 'timeout'
              ? `The clone took longer than ${duration(this.#timeoutMs)} and was stopped. Nothing was left at ${job.path}.`
              : `Nothing came from the clone for ${duration(this.#quietMs)}, so it was stopped. Nothing was left at ${job.path}.`,
        });
        return;
      }
      if (code !== 0) {
        await remove(job.temp);
        send({ t: 'failed', error: failureOf(tail, code, input.repository.host) });
        return;
      }
      if (!isDir(join(job.temp, '.git'))) {
        await remove(job.temp);
        send({ t: 'failed', error: 'The clone finished without a repository in the folder.' });
        return;
      }
      // The destination may have changed while the clone ran: only an empty folder gives way.
      const there = lstat(job.path);
      if (there) {
        let empty = false;
        try {
          empty = there.isDirectory() && readdirSync(job.path).length === 0;
        } catch {
          empty = false;
        }
        if (!empty) {
          await remove(job.temp);
          send({
            t: 'failed',
            error: `${job.path} was made while the clone ran: it is left as it is.`,
          });
          return;
        }
        rmdirSync(job.path);
      }
      renameSync(job.temp, job.path);
      made = null;
      send({ t: 'done', path: job.path });
    } catch (error) {
      await remove(job.temp);
      const why = error instanceof Error ? error.message : String(error);
      send({ t: 'failed', error: scrub(why).split(job.temp).join(job.path) });
    } finally {
      this.#forget(job);
      removeEmpty(made);
    }
  }
}

/** Stops a clone a stopped server left running, when the process still is that clone. */
async function stopLeftover(pid: number, temp: string): Promise<void> {
  const ps = await runCommand(['ps', '-o', 'command=', '-p', String(pid)], {
    timeoutMs: 2000,
    stderr: 'ignore',
  });
  if (!ps.out.includes(temp)) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // not running
  }
}
