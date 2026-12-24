// Which project a session's folder belongs to: found on disk from the git
// repository around it (its checkout, worktree and origin remote), matched to
// the stored projects by folder first and by remote second, created otherwise.
// A folder in a temporary directory is throwaway and belongs to none.
import { readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { atomic, type Db, newId } from './db.ts';
import { deriveProject, projectFolder } from './derive.ts';
import { parseRemote, type RemoteInfo } from './forge.ts';
import { HOST, homeDir as storeHome } from './paths.ts';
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

/** macOS's /tmp and /var are links into /private: one spelling for both. */
const unprivate = (path: string) => path.replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');

/** macOS's per-user temporary directories ($TMPDIR), whichever one the process was given. */
const MAC_USER_TEMP = /^\/var\/folders\/[^/]+\/[^/]+\/T(?=\/|$)/;

/**
 * Whether a folder is throwaway: in /tmp (/private/tmp) or the system's temporary directory
 * (os.tmpdir(), and on macOS any per-user one under /var/folders). A Vitrine whose own store is
 * in a temporary directory (a test's) counts the folder its store was made in as its own.
 */
export function throwawayFolder(cwd: string, home = storeHome(), temp = tmpdir()): boolean {
  if (!cwd.startsWith('/')) return false;
  const path = unprivate(resolve(cwd));
  const under = (root: string) => path === root || path.startsWith(`${root}/`);
  const root =
    ['/tmp', unprivate(resolve(temp))].find((r) => r !== '/' && under(r)) ??
    MAC_USER_TEMP.exec(path)?.[0];
  if (!root) return false;
  const store = unprivate(resolve(home));
  if (store.startsWith(`${root}/`)) {
    const own = `${root}/${store.slice(root.length + 1).split('/')[0]}`;
    if (under(own)) return false;
  }
  return true;
}

/**
 * Removes the projects all of whose folders are throwaway (see throwawayFolder): their sessions,
 * work items and pull requests stay, without a project (a session keeps its folder's name as its
 * project text, so nothing makes the project again). A project with no folders, or with one
 * folder that is not throwaway, stays. Returns the ids removed.
 */
export function forgetThrowawayProjects(db: Db, home = storeHome(), temp = tmpdir()): string[] {
  const { sqlite } = db;
  const roots = sqlite.query('SELECT project_id AS id, path FROM project_roots').all() as {
    id: string;
    path: string;
  }[];
  const byProject = new Map<string, string[]>();
  for (const r of roots) byProject.set(r.id, [...(byProject.get(r.id) ?? []), r.path]);
  const gone = [...byProject]
    .filter(([, paths]) => paths.every((p) => throwawayFolder(p, home, temp)))
    .map(([id]) => id);
  const sessions = sqlite.query('SELECT id, cwd FROM sessions WHERE project_id = ?');
  const setSession = sqlite.query(
    'UPDATE sessions SET project_id = NULL, project = ? WHERE id = ?',
  );
  for (const id of gone) {
    for (const s of sessions.all(id) as { id: string; cwd: string | null }[]) {
      setSession.run(deriveProject(s.cwd), s.id);
    }
    sqlite.query('UPDATE work_items SET project_id = NULL WHERE project_id = ?').run(id);
    sqlite.query('UPDATE pull_requests SET project_id = NULL WHERE project_id = ?').run(id);
    sqlite.query('DELETE FROM project_roots WHERE project_id = ?').run(id);
    sqlite.query('DELETE FROM projects WHERE id = ?').run(id);
  }
  return gone;
}

/** What keeps an emptied project listed: something set on it, kept for it or naming it. */
const PROJECT_USES = [
  'SELECT 1 FROM sessions WHERE project_id = p.id',
  'SELECT 1 FROM work_items WHERE project_id = p.id',
  'SELECT 1 FROM pull_requests WHERE project_id = p.id',
  'SELECT 1 FROM project_ticket_sources WHERE project_id = p.id',
  // Its own folder in the data folder: its sections and what else is kept there.
  'SELECT 1 FROM project_folders WHERE project_id = p.id',
  "SELECT 1 FROM session_groups WHERE project_key = 'p:' || p.id",
  'SELECT 1 FROM reminders WHERE link_project_id = p.id',
  'SELECT 1 FROM routines WHERE project_id = p.id',
  'SELECT 1 FROM saved_prompts WHERE scope = p.id',
  'SELECT 1 FROM suggestions WHERE project_id = p.id',
  "SELECT 1 FROM master_memories WHERE scope = 'project' AND scope_id = p.id",
  "SELECT 1 FROM composio_apps WHERE instr(project_ids, '\"' || p.id || '\"') > 0",
  // A session Vitrine runs in one of its folders that the board has not seen yet.
  `SELECT 1 FROM hosted_sessions h JOIN project_roots r ON r.project_id = p.id
   WHERE h.cwd = r.path OR substr(h.cwd, 1, length(r.path) + 1) = r.path || '/'`,
];

/**
 * The projects only sessions removed for good ever ran in, with nothing set on them by the owner
 * and nothing that names them: the lists leave them out. The rows stay (the kept usage counts
 * under them, a link to one opens), so a session in the folder again lists its project again. One
 * no session was ever removed from, as after cloning a repository, is not emptied but new.
 */
export function emptiedProjects(db: Db): Set<string> {
  const rows = db.sqlite
    .query(
      `SELECT p.id AS id FROM projects p
       WHERE p.icon IS NULL
         AND NOT (p.issue_key_prefix IS NOT NULL AND p.issue_key_by IS 'owner')
         AND EXISTS (SELECT 1 FROM removed_sessions WHERE project_id = p.id)
         ${PROJECT_USES.map((use) => `AND NOT EXISTS (${use})`).join('\n         ')}`,
    )
    .all() as { id: string }[];
  return new Set(rows.map((r) => r.id));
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
