// Archives the sessions of a routine's runs past the last `keepRuns` (docs/scheduling.md, "Old
// runs' sessions"), after one of its runs ended: the same archive as the life cycle's, which
// removes nothing. A session somebody may still need is left and looked at again at the next run's
// end; one that was archived here once and brought back is the person's, and never looked at again.
import { dirname } from 'node:path';
import type { Db } from '../core/db.ts';
import { gitRead, gitReadEnv } from '../core/git.ts';
import { getHosted, type HostedRow, hasTerminal } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { keptDraft } from '../core/kept-drafts.ts';
import {
  archive,
  backgroundCommand,
  HOUR_MS,
  markSlept,
  type ProcessLine,
  uncommitted,
  withOpenItems,
} from '../core/lifecycle.ts';
import { openedAt } from '../core/read-marks.ts';
import {
  isRunPrompt,
  noteTidied,
  type RoutineRow,
  type RoutineRunRow,
  runsPastKeep,
} from '../core/routines.ts';
import { runCommand } from '../core/run.ts';
import { openWakes } from '../core/schedule-store.ts';
import { defaultBase } from '../core/start.ts';
import { getSession } from '../core/store.ts';
import { parseLine } from '../core/transcript.ts';
import type { HostedSession } from '../shared/types.ts';
import { allProcesses, stateBackground } from './lifecycle.ts';
import type { SchedulerDaemon } from './scheduler.ts';

/** A transcript larger than this is not read for a person's prompts: its session is left. */
const TRANSCRIPT_MAX = 32 << 20;

export interface Tidying {
  db: Db;
  daemon: Pick<SchedulerDaemon, 'read' | 'stop'>;
  /** What the daemon says of every hosted session. */
  byId: ReadonlyMap<string, HostedSession>;
  now: number;
}

/**
 * Archives what the routine's keepRuns leaves behind, except what `needed` says; whether anything
 * was archived.
 */
export async function tidyRuns(o: Tidying, r: RoutineRow): Promise<boolean> {
  const past = runsPastKeep(o.db, r);
  const newest = past.at(-1);
  if (!newest) return false;
  const left = new Set<string>();
  let archived = false;
  for (const run of past) {
    const row = run.hostedId ? getHosted(o.db, run.hostedId) : null;
    if (!row || row.archivedAt !== null || left.has(row.id)) continue;
    try {
      if (await needed(o, r, run, row)) {
        left.add(row.id);
        continue;
      }
      const done = archive(o.db, [row.id], 'routine', o.now);
      archived = true;
      for (const id of done.running) {
        await o.daemon.stop(id);
        markSlept(o.db, id, 'archived', o.now);
      }
    } catch (error) {
      console.error(error);
      if (getHosted(o.db, row.id)?.archivedAt === null) left.add(row.id);
    }
  }
  noteTidied(o.db, r.id, newest.dueAt, [...left]);
  return archived;
}

/** Whether somebody may still need a run's session; what costs most to know is asked last. */
async function needed(
  o: Tidying,
  r: RoutineRow,
  run: RoutineRunRow,
  row: HostedRow,
): Promise<boolean> {
  const { db, now } = o;
  const view = o.byId.get(row.id);
  const sid = row.claudeSessionId;
  const session = sid ? getSession(db, sid) : null;
  const running = row.state === 'running';
  // Working, waiting on the owner, or to be woken.
  if (running && view?.status !== 'idle') return true;
  if (openWakes(db, [row.id]).length > 0) return true;
  if (row.keepAwake === 1 || session?.pinnedAt) return true;
  if (sid && withOpenItems(db, [sid]).size > 0) return true;
  if (keptDraft(db, row.id)) return true;
  if (running && now - Math.max(openedAt(db, row), view?.inputAt ?? 0) < HOUR_MS) return true;
  // Another conversation in its terminal, or a prompt in this one: a person went on with it.
  if (sid !== run.sessionId || (await askedSince(sid, row.cwd, run.startedAt ?? 0))) return true;
  // The routine's own folder may be a worktree too; that one is not the run's.
  const folder = session?.cwd ?? row.cwd;
  if (folder !== r.cwd && (await unmerged(folder))) return true;
  return running && view !== undefined && (await busyBox(o, view));
}

/** Text typed and not sent, or something it runs in the background: stopping it would lose either. */
async function busyBox(o: Tidying, view: HostedSession): Promise<boolean> {
  // Null: not readable, so not known.
  if (hasTerminal(view) && (await o.daemon.read(view.id)).draft !== '') return true;
  if (view.sdk?.background) return true;
  if (view.claudeSessionId && stateBackground(view.claudeSessionId, view.cwd) > 0) return true;
  const processes: ProcessLine[] = view.pid ? await allProcesses() : [];
  return view.pid ? backgroundCommand(processes, view.pid) !== null : false;
}

/** Whether the session was given a prompt since then that is not one a run is sent. */
async function askedSince(sid: string | null, cwd: string, since: number): Promise<boolean> {
  const path = sid ? locateTranscript(sid, cwd) : null;
  if (!path) return false;
  const file = Bun.file(path);
  if (file.size > TRANSCRIPT_MAX) return true;
  for (const text of (await file.text()).split('\n')) {
    const line = parseLine(text);
    if (!line || line.sidechain || (line.at ?? 0) < since) continue;
    for (const rec of line.records)
      if (rec.kind === 'prompt' && !isRunPrompt(rec.text)) return true;
  }
  return false;
}

/** Whether a folder is a linked worktree with work its repository's default branch lacks. */
async function unmerged(folder: string): Promise<boolean> {
  const git = (cwd: string, args: string[]) =>
    runCommand(gitRead(args), { cwd, env: gitReadEnv(), timeoutMs: 5000, stderr: 'ignore' });
  const dirs = await git(folder, [
    'rev-parse',
    '--path-format=absolute',
    '--git-dir',
    '--git-common-dir',
  ]);
  const [own, common] = dirs.out.trim().split('\n');
  // No repository (or the folder is gone), or the main checkout.
  if (dirs.code !== 0 || !own || !common || own === common) return false;
  if ((await uncommitted(folder))?.count !== 0) return true;
  const checkout = dirname(common);
  const base = await git(checkout, ['rev-parse', '--verify', await defaultBase(checkout)]);
  if (base.code !== 0) return true;
  const merged = await git(folder, ['merge-base', '--is-ancestor', 'HEAD', base.out.trim()]);
  return merged.code !== 0;
}
