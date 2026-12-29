// What a worktree takes on the disk (docs/worktrees.md): one `du` of it, when a person looks at the
// list, with a time limit; the folders a tool makes again are named apart. One at a time, and each
// answer is kept for some minutes: a dozen worktrees hold a million files.
import { basename } from 'node:path';
import type { WorktreeSize } from '../shared/types.ts';
import { runCommand } from './run.ts';
import { BUILT } from './worktrees.ts';

const SIZE_MS = 30_000;
const KEPT_MS = 10 * 60_000;
/** Deep enough for the packages of a repository of several. */
const DEPTH = 3;

/** `du -k -d 3` read: the folder's own line is the last, those of its folders stand before it. */
export function readSizes(text: string, root: string): Omit<WorktreeSize, 'at'> {
  let bytes: number | null = null;
  let builtBytes = 0;
  const built = new Set<string>();
  for (const line of text.split('\n')) {
    const said = /^(\d+)\s+(.+)$/.exec(line);
    if (!said) continue;
    const size = Number(said[1]) * 1024;
    const path = said[2] as string;
    if (path === root) {
      bytes = size;
      continue;
    }
    if (!path.startsWith(`${root}/`)) continue;
    const parts = path.slice(root.length + 1).split('/');
    // The outermost only: what lies in it is counted with it.
    if (!BUILT.has(basename(path)) || parts.slice(0, -1).some((p) => BUILT.has(p))) continue;
    builtBytes += size;
    built.add(basename(path));
  }
  return { bytes, builtBytes, built: [...built].sort() };
}

export class WorktreeSizes {
  readonly #kept = new Map<string, WorktreeSize>();
  #last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly run = (path: string) =>
      runCommand(['du', '-k', '-d', String(DEPTH), path], { timeoutMs: SIZE_MS, stderr: 'ignore' }),
    private readonly now: () => number = Date.now,
  ) {}

  /** What is known already; null when it was not counted lately. */
  known(path: string): WorktreeSize | null {
    const kept = this.#kept.get(path);
    return kept && this.now() - kept.at < KEPT_MS ? kept : null;
  }

  forget(path: string): void {
    this.#kept.delete(path);
  }

  async of(path: string): Promise<WorktreeSize> {
    const counted = this.#last.then(async () => {
      const known = this.known(path);
      if (known) return known;
      const ran = await this.run(path);
      // du ends with 1 for a folder it may not read and says the rest; cut off, it says no total.
      const said = ran.timedOut
        ? { bytes: null, builtBytes: 0, built: [] }
        : readSizes(ran.out, path);
      const size = { ...said, at: this.now() };
      this.#kept.set(path, size);
      return size;
    });
    this.#last = counted.catch(() => {});
    return counted;
  }
}
