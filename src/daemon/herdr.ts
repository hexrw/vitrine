// Moving sessions over from herdr: reads herdr's panes through its read-only API (`herdr pane
// list`) and makes a sleeping hosted session for each Claude pane, so it can be opened in Vitrine
// once it is closed in herdr. Nothing here ever asks herdr to change anything.
import { closeSync, existsSync, openSync, readdirSync, readSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Db } from '../core/db.ts';
import { createHosted, listHosted } from '../core/hosted.ts';
import { claudeDir } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import { readLive } from '../core/sessions.ts';
import { type LiveProcess, whereOf } from '../core/where-running.ts';
import type { HerdrImportRow } from '../shared/types.ts';

export interface HerdrPane {
  paneId: string;
  workspaceId: string | null;
  title: string | null;
  /** The pane's shell folder. */
  cwd: string | null;
  agent: string | null;
  agentStatus: string | null;
  claudeSessionId: string | null;
}

export interface ImportRow {
  pane: HerdrPane;
  /** The folder the session resumes in: its transcript's, else Claude's live file's, else the pane's. */
  cwd: string | null;
  title: string;
  /** What happens to it. */
  action: 'add' | 'hosted already' | 'no Claude session' | 'no folder';
  /**
   * The Claude session still runs, in herdr or elsewhere (Claude Code's live file names a process
   * that runs): it can be woken only once that one is closed.
   */
  live: boolean;
  /** That process, to say where it runs (src/core/where-running.ts). */
  process: LiveProcess | null;
  /** The record made (not in a dry run). */
  id: string | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The panes in `herdr pane list` output. */
export function parsePanes(text: string): HerdrPane[] {
  const data: unknown = JSON.parse(text);
  const result = data && typeof data === 'object' ? (data as Record<string, unknown>).result : null;
  const panes =
    result && typeof result === 'object' ? (result as Record<string, unknown>).panes : null;
  if (!Array.isArray(panes))
    throw new Error('herdr pane list did not answer { result: { panes } }');
  return panes
    .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
    .map((p) => {
      const session =
        p.agent_session && typeof p.agent_session === 'object'
          ? (p.agent_session as Record<string, unknown>)
          : {};
      return {
        paneId: str(p.pane_id) ?? '?',
        workspaceId: str(p.workspace_id),
        title: str(p.label) ?? str(p.terminal_title_stripped),
        cwd: str(p.cwd),
        agent: str(p.agent),
        agentStatus: str(p.agent_status),
        claudeSessionId:
          str(p.agent) === 'claude' || str(session.agent) === 'claude' ? str(session.value) : null,
      };
    });
}

/** How long `herdr pane list` may take. */
export const HERDR_TIMEOUT_MS = 15_000;

/** The herdr command: `VITRINE_HERDR_BIN` (tests), else herdr on PATH; null when there is none. */
function herdrBin(): string | null {
  const given = process.env.VITRINE_HERDR_BIN;
  if (given) return existsSync(given) ? given : null;
  return Bun.which('herdr');
}

/** Whether herdr is on this machine, without asking it anything. */
export const herdrInstalled = (): boolean => herdrBin() !== null;

/** Runs `herdr pane list` (read-only) and returns its panes; throws saying why it could not. */
export async function herdrPanes(timeoutMs = HERDR_TIMEOUT_MS): Promise<HerdrPane[]> {
  const bin = herdrBin();
  if (!bin) throw new Error('herdr is not on PATH');
  const out = await runCommand([bin, 'pane', 'list'], { timeoutMs });
  if (out.failed) throw new Error(out.failed);
  if (out.timedOut) {
    const took = timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`;
    throw new Error(`herdr pane list did not answer within ${took}`);
  }
  if (out.code !== 0) {
    throw new Error(
      `herdr pane list failed: ${out.err.trim() || `exit ${out.code ?? out.signal}`}`,
    );
  }
  return parsePanes(out.out);
}

/** The first `cwd` a transcript names: the folder the session was started in. */
function transcriptCwd(claudeSessionId: string): string | null {
  const root = join(claudeDir(), 'projects');
  let projects: string[];
  try {
    projects = readdirSync(root);
  } catch {
    return null;
  }
  for (const project of projects) {
    const path = join(root, project, `${claudeSessionId}.jsonl`);
    if (!existsSync(path)) continue;
    let fd: number;
    try {
      fd = openSync(path, 'r');
    } catch {
      continue;
    }
    try {
      const buffer = Buffer.alloc(256 * 1024);
      const n = readSync(fd, buffer);
      for (const line of buffer.subarray(0, n).toString('utf8').split('\n')) {
        if (!line.includes('"cwd"')) continue;
        try {
          const cwd = str((JSON.parse(line) as Record<string, unknown>).cwd);
          if (cwd) return cwd;
        } catch {
          // a line cut at the end of the buffer
        }
      }
    } finally {
      closeSync(fd);
    }
  }
  return null;
}

/**
 * Plans the import and, unless `dryRun`, makes the records: of every pane, or of the panes
 * whose id is in `only` (the others stay planned).
 */
export function importHerdr(
  db: Db,
  panes: HerdrPane[],
  { dryRun = false, only }: { dryRun?: boolean; only?: ReadonlySet<string> } = {},
): ImportRow[] {
  const hosted = new Set(listHosted(db).map((r) => r.claudeSessionId));
  const live = readLive();
  return panes.map((pane) => {
    const sid = pane.claudeSessionId;
    const liveRecord = sid ? live.get(sid) : undefined;
    const cwd = sid ? (transcriptCwd(sid) ?? liveRecord?.cwd ?? pane.cwd) : pane.cwd;
    const title = pane.title ?? (cwd ? basename(cwd) : pane.paneId);
    const row: ImportRow = {
      pane,
      cwd,
      title,
      action: 'add',
      live: Boolean(liveRecord),
      process: liveRecord ? { pid: liveRecord.pid, startedAt: liveRecord.startedAt } : null,
      id: null,
    };
    if (!sid) row.action = 'no Claude session';
    else if (hosted.has(sid)) row.action = 'hosted already';
    else if (!cwd) row.action = 'no folder';
    const chosen = !only || only.has(pane.paneId);
    if (row.action === 'add' && sid && cwd && !dryRun && chosen) {
      row.id = createHosted(db, {
        cwd,
        title,
        claudeSessionId: sid,
        state: 'sleeping',
        origin: 'herdr',
        originRef: pane.paneId,
      }).id;
      hosted.add(sid);
    }
    return row;
  });
}

/** What the web pages see of a planned or imported pane. */
export function importRowView(row: ImportRow): HerdrImportRow {
  return {
    paneId: row.pane.paneId,
    workspaceId: row.pane.workspaceId,
    title: row.title,
    cwd: row.cwd,
    claudeSessionId: row.pane.claudeSessionId,
    agentStatus: row.pane.agentStatus,
    action: row.action,
    live: row.live,
    liveWhere: whereOf(row.process),
    id: row.id,
  };
}
