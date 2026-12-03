// Which project a session's folder belongs to: found on disk from the git
// repository around it (its checkout, worktree and origin remote), matched to
// the stored projects by folder first and by remote second, created otherwise.
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { atomic, type Db, newId } from './db.ts';
import { projectFolder } from './derive.ts';
import { parseRemote, type RemoteInfo } from './forge.ts';
import { HOST } from './paths.ts';
import * as t from './schema.ts';

type ProjectRow = typeof t.projects.$inferSelect;

export interface Location {
  /** The repository's main checkout, when the folder is in a git repository. */
  mainRoot: string | null;
  /** The linked worktree the folder is in, when it is in one. */
  worktreeRoot: string | null;
  /** The folder that stands for the project: the main checkout, or the folder itself without git. */
  folder: string;
  remote: RemoteInfo | null;
}

function stat(path: string) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** The origin remote's URL from a git config file, or the first remote's. */
export function remoteFromConfig(config: string): string | null {
  let section: string | null = null;
  const urls: [string, string][] = [];
  for (const raw of config.split('\n')) {
    const line = raw.trim();
    const header = /^\[remote\s+"([^"]+)"\]$/.exec(line);
    if (header) {
      section = header[1] ?? null;
      continue;
    }
    if (line.startsWith('[')) {
      section = null;
      continue;
    }
    const url = /^url\s*=\s*(.+)$/.exec(line)?.[1]?.trim();
    if (section && url) urls.push([section, url.replace(/^"|"$/g, '')]);
  }
  return (urls.find(([name]) => name === 'origin') ?? urls[0])?.[1] ?? null;
}

/** A worktree under .claude/worktrees/ named in the path, even when it is gone from disk. */
const namedWorktree = (path: string) =>
  /^(.*?\/\.claude\/worktrees\/[^/]+)/.exec(path)?.[1] ?? null;

/**
 * Where a folder sits: the git checkout and worktree around it and the origin
 * remote. Never looks at the home folder or above it (a dotfiles repository
 * there would swallow every folder), unless the folder is the home folder.
 */
export function locate(cwd: string, home = homedir()): Location {
  const clean = resolve(cwd.replace(/\/+$/, '') || '/');
  const homeDir = resolve(home);
  const homeOrAbove = (dir: string) =>
    dir === homeDir || homeDir.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
  for (let dir = clean, depth = 0; depth < 64; dir = dirname(dir), depth++) {
    if (dir !== clean && homeOrAbove(dir)) break;
    const git = join(dir, '.git');
    const info = stat(git);
    if (info?.isDirectory()) {
      const worktree = namedWorktree(clean);
      return {
        mainRoot: dir,
        worktreeRoot: worktree?.startsWith(`${dir}/`) ? worktree : null,
        folder: dir,
        remote: parseRemote(remoteFromConfig(read(join(git, 'config')) ?? '')),
      };
    }
    if (info?.isFile()) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(read(git) ?? '')?.[1]?.trim();
      if (pointer) {
        const gitDir = isAbsolute(pointer) ? pointer : resolve(dir, pointer);
        const common = read(join(gitDir, 'commondir'))?.trim();
        // A linked worktree points at <checkout>/.git/worktrees/<name>, whose
        // commondir leads back to <checkout>/.git. A submodule has none.
        const commonDir = common ? resolve(gitDir, common) : null;
        const main = commonDir && basename(commonDir) === '.git' ? dirname(commonDir) : null;
        return {
          mainRoot: main ?? dir,
          worktreeRoot: main ? dir : null,
          folder: main ?? dir,
          remote: parseRemote(remoteFromConfig(read(join(commonDir ?? gitDir, 'config')) ?? '')),
        };
      }
    }
    if (dir === dirname(dir)) break;
  }
  return {
    mainRoot: null,
    worktreeRoot: null,
    folder: projectFolder(clean) ?? clean,
    remote: null,
  };
}

/** The project a folder belongs to on a machine; made, with its roots, when none matches. */
export function projectForFolder(db: Db, cwd: string, host: string = HOST): ProjectRow {
  // Folders on other machines cannot be looked at, only matched by their text.
  const where: Location =
    host === HOST
      ? locate(cwd)
      : {
          mainRoot: null,
          worktreeRoot: null,
          folder: projectFolder(cwd) ?? cwd,
          remote: null,
        };
  return atomic(db, () => {
    const candidates = [where.worktreeRoot, where.mainRoot, where.folder].filter(
      (p): p is string => p !== null,
    );
    const roots = db
      .select({ path: t.projectRoots.path, projectId: t.projectRoots.projectId })
      .from(t.projectRoots)
      .where(and(eq(t.projectRoots.host, host), inArray(t.projectRoots.path, candidates)))
      .all();
    const byRoot = candidates
      .map((path) => roots.find((r) => r.path === path)?.projectId)
      .find((id) => id !== undefined);
    const now = Date.now();
    let project: ProjectRow | undefined;
    if (byRoot) project = db.select().from(t.projects).where(eq(t.projects.id, byRoot)).get();
    // Another machine's folder is only text: its name is the best match there is.
    if (!project && host !== HOST) {
      project = db
        .select()
        .from(t.projects)
        .where(eq(t.projects.name, basename(where.folder) || where.folder))
        .get();
    }
    if (!project && where.remote) {
      project = db
        .select()
        .from(t.projects)
        .where(
          and(
            eq(t.projects.forgeHost, where.remote.host),
            eq(t.projects.repoPath, where.remote.repoPath),
          ),
        )
        .get();
    }
    if (!project) {
      project = db
        .insert(t.projects)
        .values({
          id: newId(),
          name: basename(where.folder) || where.folder,
          forge: where.remote?.forge ?? null,
          forgeHost: where.remote?.host ?? null,
          repoPath: where.remote?.repoPath ?? null,
          remoteUrl: where.remote?.url ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
    } else if (where.remote && project.forgeHost === null) {
      project = db
        .update(t.projects)
        .set({
          forge: where.remote.forge,
          forgeHost: where.remote.host,
          repoPath: where.remote.repoPath,
          remoteUrl: where.remote.url,
          updatedAt: now,
        })
        .where(eq(t.projects.id, project.id))
        .returning()
        .get();
    }
    const id = project.id;
    const add = (path: string, worktree: boolean) =>
      db
        .insert(t.projectRoots)
        .values({ host, path, projectId: id, worktree, createdAt: now })
        .onConflictDoNothing()
        .run();
    add(where.mainRoot ?? where.folder, false);
    if (where.worktreeRoot) add(where.worktreeRoot, true);
    return project;
  });
}

/** The first project with this name, made (without folders) when there is none. */
export function projectNamed(db: Db, name: string): ProjectRow {
  return atomic(db, () => {
    const found = db.select().from(t.projects).where(eq(t.projects.name, name)).get();
    if (found) return found;
    const now = Date.now();
    return db
      .insert(t.projects)
      .values({ id: newId(), name, createdAt: now, updatedAt: now })
      .returning()
      .get();
  });
}
