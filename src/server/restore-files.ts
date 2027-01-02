// Restore files in a session through the Agent SDK (docs/sessions.md, "Restore files without a
// terminal"): the files Claude changed with its tools since one of the owner's prompts go back to how
// they were at it, by Claude Code's own checkpoints (the SDK's rewindFiles, called on the running
// session by the daemon). In a terminal it is Claude Code's own menu instead (rewind.ts).
//
//   GET  /api/hosted-sessions/:id/sdk/files?at=<the prompt's uuid>  what would change; changes nothing
//   POST /api/hosted-sessions/:id/sdk/files { at, seen }            puts them back
//
// The second takes the `seen` of the first: what was shown, by the files' own state on the disk. When
// that is not what would change now (Claude went on, somebody edited one of them), nothing is put back
// and the page shows the list again. So nobody loses an edit to a file without having seen its name.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import {
  findHosted,
  HostedError,
  type HostedRow,
  hasTerminal,
  withSdkStatus,
} from '../core/hosted.ts';
import { redact } from '../core/redact.ts';
import { call, hello } from '../daemon/client.ts';
import { type Calls, SDK_FILES_FEATURE } from '../daemon/protocol.ts';
import { rewindBlock } from '../shared/rewind-now.ts';
import type {
  HostedSession,
  SdkFilesPreview,
  SdkFilesRestored,
  SdkFilesRestoreInput,
} from '../shared/types.ts';
import { REWIND_REFUSED } from './rewind.ts';
import { sdkCall } from './sdk-sessions.ts';

/** Why a session in a terminal is not asked: it has a menu of its own for it. */
export const FILES_NEED_SDK =
  'Only a session without a terminal puts files back from here; in a terminal, type /rewind there.';
export const FILES_ASLEEP = 'The session is asleep: wake it first.';
/** The daemon that runs was started before it could: its sessions keep no copies either. */
export const FILES_NEED_RESTART =
  'Files can be put back once the session daemon has been restarted, for what Claude changes from then on.';
export const NO_CHECKPOINT =
  'Claude Code kept no copy of the files at this prompt. It keeps them from the first prompt sent after the session daemon could put files back.';
export const CHECKPOINTS_OFF =
  'Claude Code’s own settings switch file checkpoints off, so it kept no copies of the files.';
export const CHANGED_SINCE =
  'What would change is not what you were shown: look at the files again. Nothing was put back.';
export const NOTHING_TO_RESTORE = 'No file is different from how it was at this prompt.';

const PROMPT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** How long Claude Code may take to compare the files, and to put them back. */
const FILES_MS = 30_000;
/** Files named to the page; all of them are counted. */
const FILES_NAMED = 200;

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {};
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/** Claude Code's own words for why it cannot, in the owner's. */
function whyNot(error: unknown): string {
  const said = typeof error === 'string' ? error.trim() : '';
  if (/no file checkpoint/i.test(said)) return NO_CHECKPOINT;
  if (/not enabled/i.test(said)) return CHECKPOINTS_OFF;
  return said ? redact(said).slice(0, 500) : 'Claude Code could not put the files back.';
}

/** What a file is now, in a few characters: another once anybody writes it. */
function stateOf(path: string): string {
  try {
    const { mtimeMs, size } = statSync(path);
    return `${mtimeMs}:${size}`;
  } catch {
    return 'none';
  }
}

/** What is asked of the session daemon; tests hand their own. */
export interface FilesDaemon {
  get(id: string): Promise<HostedSession>;
  /** What it can do beyond its first protocol; none when it does not answer. */
  features(): Promise<readonly string[]>;
  rewind(id: string, at: string, dryRun: boolean): Promise<Calls['sdkControl']['result']>;
}

const daemonAt = (socket: string): FilesDaemon => ({
  get: (id) => call('get', { id }, { socket }),
  features: async () => (await hello(socket))?.features ?? [],
  rewind: (id, at, dryRun) =>
    sdkCall(
      call(
        'sdkControl',
        { id, method: 'rewindFiles', args: [at, { dryRun }] },
        { socket, timeoutMs: FILES_MS },
      ),
    ),
});

/** One that can be asked, or why not, in words. */
async function asked(db: Db, daemon: FilesDaemon, ref: string, at: unknown) {
  if (typeof at !== 'string' || !PROMPT_ID.test(at)) {
    throw new HostedError('expected at as the prompt’s id', 400);
  }
  const row = findHosted(db, ref);
  if (hasTerminal(row)) throw new HostedError(FILES_NEED_SDK, 409);
  const now = withSdkStatus(await daemon.get(row.id));
  if (now.state !== 'running') throw new HostedError(FILES_ASLEEP, 409);
  if (!(await daemon.features()).includes(SDK_FILES_FEATURE)) {
    throw new HostedError(FILES_NEED_RESTART, 409);
  }
  const block = rewindBlock(now);
  if (block) throw new HostedError(REWIND_REFUSED[block], 409);
  return { row, at };
}

/** Asks the running session; its refusal (a turn that began, a session that ended) is thrown. */
async function rewind(
  daemon: FilesDaemon,
  row: HostedRow,
  at: string,
  dryRun: boolean,
): Promise<Obj> {
  const done = await daemon.rewind(row.id, at, dryRun);
  if (!done.ok) throw new HostedError(done.why, 409);
  return obj(done.value);
}

async function preview(daemon: FilesDaemon, row: HostedRow, at: string): Promise<SdkFilesPreview> {
  const said = await rewind(daemon, row, at, true);
  if (said.canRewind !== true) return { can: false, why: whyNot(said.error) };
  const given = Array.isArray(said.filesChanged) ? said.filesChanged : [];
  const paths = [...new Set(given.filter((p): p is string => typeof p === 'string'))].sort();
  if (paths.length === 0) return { can: false, why: NOTHING_TO_RESTORE };
  const insertions = count(said.insertions);
  const deletions = count(said.deletions);
  const whole = (path: string) => (isAbsolute(path) ? path : join(row.cwd, path));
  const states = paths.map((path) => [path, stateOf(whole(path))]);
  const named = paths.slice(0, FILES_NAMED).map((path) => {
    const inside = relative(row.cwd, whole(path));
    return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside : whole(path);
  });
  return {
    can: true,
    files: named,
    count: paths.length,
    insertions,
    deletions,
    seen: createHash('sha256')
      .update(JSON.stringify([at, states, insertions, deletions]))
      .digest('hex')
      .slice(0, 32),
  };
}

export interface RestoreFilesOptions {
  /** The session daemon's socket. */
  socket: string;
  /** Tells the pages that a session's records changed. */
  notify: (sessions: string[]) => void;
  /** Default: the one at `socket`. */
  daemon?: FilesDaemon;
}

export function restoreFilesRoutes(
  app: Hono,
  db: Db,
  { socket, notify, daemon = daemonAt(socket) }: RestoreFilesOptions,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  app.get('/api/hosted-sessions/:id/sdk/files', async (c) => {
    const { row, at } = await asked(db, daemon, c.req.param('id'), c.req.query('at'));
    return c.json((await preview(daemon, row, at)) satisfies SdkFilesPreview);
  });

  app.post('/api/hosted-sessions/:id/sdk/files', async (c) => {
    const given: Partial<Record<keyof SdkFilesRestoreInput, unknown>> = await body(c.req.raw);
    const { row, at } = await asked(db, daemon, c.req.param('id'), given.at);
    if (typeof given.seen !== 'string' || !given.seen) {
      return c.json({ error: 'expected seen as the files’ own GET answered it' }, 400);
    }
    const now = await preview(daemon, row, at);
    if (!now.can) return c.json({ error: now.why }, 409);
    if (now.seen !== given.seen) return c.json({ error: CHANGED_SINCE }, 409);
    const said = await rewind(daemon, row, at, false);
    if (said.canRewind !== true) return c.json({ error: whyNot(said.error) }, 409);
    if (row.claudeSessionId) notify([row.claudeSessionId]);
    const left = Math.min(now.count, count(said.skippedLinks));
    return c.json({ restored: now.count - left, left } satisfies SdkFilesRestored);
  });
}
