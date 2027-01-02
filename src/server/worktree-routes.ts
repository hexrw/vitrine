// The worktrees of the owner's projects (docs/worktrees.md). The reads run git commands that change
// nothing, and `du`. Having the forge asked which branches were merged uses the owner's login, so it
// is a POST of their page, here or on a paired device. Removing a worktree, making one again and a
// project's setup command are the owner's, on this computer: this server's own page with the terminal
// token, no paired device. No linked computer and no Claude Code session does any of these
// (owner-table.ts, mac-only.ts, computer-may.ts).
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { HostedError } from '../core/hosted.ts';
import { type MergedAsker, mergedByForge } from '../core/worktree-forge.ts';
import { treesOnDisk } from '../core/worktree-git.ts';
import { overlapsNow } from '../core/worktree-overlaps.ts';
import {
  actWithGit,
  type RemoveDeps,
  removeWorktree,
  undoRemoval,
} from '../core/worktree-remove.ts';
import { removedTrees, setSetup, setupOf } from '../core/worktree-setup.ts';
import { WorktreeSizes } from '../core/worktree-size.ts';
import {
  listProjectWorktrees,
  projectCheckouts,
  readerDeps,
  type WorktreeDeps,
} from '../core/worktrees.ts';
import { sameToken, terminalToken } from '../daemon/paths.ts';
import {
  WORKTREE_LOSSES,
  type WorktreeLoss,
  type WorktreeOverlapsResponse,
  type WorktreeRemoveRequest,
  type WorktreeRemoveResponse,
  type WorktreeSetupResponse,
  type WorktreeSize,
  type WorktreesResponse,
  type WorktreeUndoResponse,
} from '../shared/types.ts';
import { callerOf, refusalFor } from './gate.ts';
import { refused } from './skill-routes.ts';

export const WORKTREES_PATH = '/api/worktrees';
/** The list again, once the forge was asked. */
const MERGED_PATH = `${WORKTREES_PATH}/merged`;
const ID = /^[\w-]{1,64}$/;

export interface WorktreeRouteOptions {
  /** The per-install token a change carries. */
  token?: () => string;
  /** What the heavy slot's holders run now, and where. */
  heavy?: WorktreeDeps['heavy'];
  /** Tells open pages after a change. */
  notify: () => void;
  /** git, the forge's tool and `du`; the system's when not given (tests). */
  git?: Partial<Pick<RemoveDeps, 'git' | 'act' | 'sizes'>> & { merged?: MergedAsker };
}

function changeRefused(c: Context, token: () => string): string | null {
  const site = c.req.raw.headers.get('Sec-Fetch-Site');
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    return 'only this board may change worktrees (cross-site request refused)';
  }
  const caller = callerOf(c);
  const may = caller.kind === 'local' || (caller.kind === 'device' && c.req.path === MERGED_PATH);
  if (!may) return refusalFor(caller, 'worktrees are changed only from this computer');
  if (!sameToken(c.req.raw.headers.get('X-Vitrine-Token'), token())) {
    return 'missing or wrong terminal token';
  }
  return null;
}

async function body(c: Context): Promise<Record<string, unknown>> {
  const data: unknown = await c.req.json().catch(() => null);
  return data && typeof data === 'object' && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : {};
}

/** A removal's request, or what is wrong with it. */
function removalOf(b: Record<string, unknown>): WorktreeRemoveRequest | string {
  const { project, path, mark, giveUp = [], deleteBranch = false } = b;
  if (typeof project !== 'string' || !ID.test(project)) return 'project: its id';
  if (typeof path !== 'string' || !path.startsWith('/')) return 'path: the worktree’s folder';
  if (typeof mark !== 'string' || !mark) return 'mark: that of the worktree as it was shown';
  if (typeof deleteBranch !== 'boolean') return 'deleteBranch: true or false';
  const known = (x: unknown): x is WorktreeLoss => WORKTREE_LOSSES.some((loss) => loss === x);
  if (!Array.isArray(giveUp) || !giveUp.every(known)) {
    return `giveUp: a list of ${WORKTREE_LOSSES.join(', ')}`;
  }
  return { project, path, mark, giveUp, deleteBranch };
}

export function worktreeRoutes(
  app: Hono,
  db: Db,
  { token = terminalToken, heavy = () => [], notify, git = {} }: WorktreeRouteOptions,
): void {
  const { merged = mergedByForge(), ...given } = git;
  const deps: RemoveDeps = {
    ...readerDeps(),
    act: actWithGit,
    sizes: new WorktreeSizes(),
    heavy,
    ...given,
  };

  for (const path of [WORKTREES_PATH, `${WORKTREES_PATH}/*`]) {
    app.use(path, async (c, next) => {
      const read = c.req.method === 'GET' || c.req.method === 'HEAD';
      const why = refused(c.req.raw) ?? (read ? null : changeRefused(c, token));
      if (why) return c.json({ error: why }, 403);
      await next();
    });
  }

  /** The lists being read now: the project's page and another tab ask for the same at once. */
  const reading = new Map<string, ReturnType<typeof listProjectWorktrees>>();
  const list = (project: string | undefined, ask: boolean) => {
    const key = `${project ?? ''} ${ask}`;
    const now = reading.get(key);
    if (now) return now;
    const read = listProjectWorktrees(db, { ...deps, merged: ask ? merged : null }, project);
    reading.set(key, read);
    return read.finally(() => reading.delete(key));
  };

  const listed = async (c: Context, project: string | undefined, ask: boolean) => {
    if (project !== undefined && !ID.test(project))
      return c.json({ error: 'no such project' }, 404);
    const checkouts = await list(project, ask);
    const removed = removedTrees(db, deps.now())
      .filter((r) => !project || r.projectId === project)
      .map(({ checkout: _, head: __, ...r }) => r);
    return c.json({
      checkouts,
      removed,
      ...(project ? { setup: setupOf(db, project) } : {}),
      now: deps.now(),
    } satisfies WorktreesResponse);
  };

  app.get(WORKTREES_PATH, (c) => listed(c, c.req.query('project'), false));

  app.post(MERGED_PATH, async (c) => {
    const { project = null } = await body(c);
    if (project !== null && typeof project !== 'string') {
      return c.json({ error: 'expected project: its id, or null for every one' }, 400);
    }
    return listed(c, project ?? undefined, true);
  });

  app.get(`${WORKTREES_PATH}/size`, async (c) => {
    const project = c.req.query('project') ?? '';
    const path = c.req.query('path') ?? '';
    // Only a worktree of a project's: any other folder is not counted for whoever asks.
    const known =
      ID.test(project) &&
      projectCheckouts(db, project).some((x) =>
        treesOnDisk(x.path)
          .slice(1)
          .some((tree) => tree.path === path),
      );
    if (!known) return c.json({ error: 'no such worktree' }, 404);
    return c.json((await deps.sizes.of(path)) satisfies WorktreeSize);
  });

  app.get(`${WORKTREES_PATH}/overlaps`, (c) => {
    const now = overlapsNow();
    return c.json({
      sessions: now?.sessions ?? {},
      at: now?.at ?? null,
    } satisfies WorktreeOverlapsResponse);
  });

  /** Does the owner's change and tells the pages, or says why it was refused. */
  const change = async <T extends object>(c: Context, fn: () => Promise<T> | T) => {
    try {
      const done = await fn();
      notify();
      return c.json(done);
    } catch (error) {
      if (error instanceof HostedError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  app.post(`${WORKTREES_PATH}/remove`, async (c) => {
    const request = removalOf(await body(c));
    if (typeof request === 'string') return c.json({ error: `expected ${request}` }, 400);
    return change<WorktreeRemoveResponse>(c, () =>
      removeWorktree(db, request, { ...deps, merged }),
    );
  });

  app.post(`${WORKTREES_PATH}/undo`, async (c) => {
    const { id } = await body(c);
    if (typeof id !== 'string') return c.json({ error: 'expected id: the removal’s' }, 400);
    return change<WorktreeUndoResponse>(c, () => undoRemoval(db, id, deps));
  });

  app.put(`${WORKTREES_PATH}/setup`, async (c) => {
    const { project, command } = await body(c);
    if (typeof project !== 'string' || !ID.test(project)) {
      return c.json({ error: 'expected project: its id' }, 400);
    }
    if (command !== null && typeof command !== 'string') {
      return c.json({ error: 'expected command: a text, or null' }, 400);
    }
    return change<WorktreeSetupResponse>(c, () => ({ setup: setSetup(db, project, command) }));
  });
}
