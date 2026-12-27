// Rewind to before this (docs/sessions.md): a hosted session goes on from just before one of the owner's
// prompts. Claude Code's own rewind has no command to name a prompt, so the conversation is copied
// up to the message before it (as Branch copies, branch.ts) and the session continues on the copy;
// the original is only read, and kept as the session before the rewind. Every refusal comes before
// the copy is made. How the session moves to the copy:
//
//   asleep          its record names the copy, and it wakes in it
//   in a terminal   `/resume <copy>` typed, as the owner would; the SessionStart hook (or Claude's
//                   live file, read by the daemon) then moves the record, as after /clear
//   Agent SDK       stopped, its record moved, woken: it has no terminal to type into
//
// Restore files is Claude Code's own menu: `/rewind` typed under the same refusals.
import { beforePrompt, type ForkSession, loadFork } from '../core/branch.ts';
import type { Db } from '../core/db.ts';
import { findHosted, getHosted, HostedError, updateHosted } from '../core/hosted.ts';
import { carryIcon } from '../core/icon-store.ts';
import { locateTranscript } from '../core/indexer.ts';
import { dropLink, recordLink } from '../core/session-links.ts';
import { call } from '../daemon/client.ts';
import { type RewindBlock, rewindBlock } from '../shared/rewind-now.ts';
import type { HostedRewindResponse, HostedSession } from '../shared/types.ts';
import {
  copyOf,
  folderOf,
  isDir,
  MESSAGE_ID,
  NOT_IN_TRANSCRIPT,
  parentOf,
  TRANSCRIPT_GONE,
} from './branch.ts';

/** Why a session cannot be rewound, in the owner's words. */
export const REWIND_REFUSED: Record<RewindBlock, string> = {
  starting: 'Claude is starting in this session: try again once it is ready.',
  working: 'Claude is working in this session: try again once it has finished, or stop it first.',
  waits: 'Claude is waiting on a question in this session: answer it first.',
  draft: 'The terminal’s input box holds unsent text: send it or clear it there first.',
};
export const FIRST_PROMPT =
  'Nothing comes before the first prompt: start a new session with it instead.';
export const NO_PROMPT =
  'Only a prompt you sent between two turns can be rewound to: that line of the transcript is not one.';
export const NO_TERMINAL =
  'Claude Code’s own menu opens in a terminal, and this session has none running.';
/** Claude Code was told to go on in the copy, and did not in time. */
export const NOT_TAKEN = (copy: string) =>
  'Claude Code did not go on in the copy: look at the terminal, the session is as it was. ' +
  `To try it there, type: /resume ${copy}`;

export interface RewindDeps {
  db: Db;
  /** The session daemon's socket; absent: the install's. */
  socket?: string;
  /** The Agent SDK's copy; tests may hand their own. */
  fork?: () => Promise<ForkSession>;
  /** How long Claude Code may take to go on in the copy, and how often the record is read, ms. */
  takes?: { most: number; every: number };
}

const TAKES = { most: 20_000, every: 150 };

/** Refuses while the session cannot take a command, its input box read when it has one. */
async function refuseNow(now: HostedSession, socket: string | undefined): Promise<void> {
  const refused = (block: RewindBlock | null) => {
    if (block) throw new HostedError(REWIND_REFUSED[block], 409);
  };
  refused(rewindBlock(now));
  if (now.state !== 'running' || now.backing === 'chat') return;
  const { draft } = await call('read', { id: now.id, lines: 1 }, { socket });
  refused(rewindBlock(now, draft ?? null));
}

/** Goes back to just before a prompt, in a copy the session continues on. */
export async function rewindSession(
  deps: RewindDeps,
  asked: { ref: string; at: string },
): Promise<HostedRewindResponse> {
  const { db, socket, fork = loadFork, takes = TAKES } = deps;
  const prompt = asked.at.trim();
  if (!MESSAGE_ID.test(prompt)) throw new HostedError(`not a message’s id: ${prompt}`, 400);
  // Throws for a session Vitrine does not run: there is nothing to continue on the copy.
  const { id } = findHosted(db, asked.ref);
  const parent = await parentOf(db, id, socket);
  if (!parent.hosted) throw new HostedError(`no session ${asked.ref}`, 404);
  const { row, now } = parent.hosted;
  await refuseNow(now, socket);
  if (!isDir(parent.cwd)) throw new HostedError(`no such folder: ${parent.cwd}`, 409);
  const path = locateTranscript(parent.claudeId, parent.cwd);
  if (!path) throw new HostedError(TRANSCRIPT_GONE, 409);
  const before = beforePrompt(path, prompt);
  if (before === 'none') throw new HostedError(NOT_IN_TRANSCRIPT, 409);
  if (before === 'other') throw new HostedError(NO_PROMPT, 409);
  if (before === 'first') throw new HostedError(FIRST_PROMPT, 409);

  const copy = await copyOf(await fork(), parent.claudeId, {
    at: before.at,
    name: parent.title,
    dir: folderOf(path, parent.cwd),
  });
  recordLink(db, {
    sessionId: copy,
    parentId: parent.claudeId,
    atUuid: before.at,
    kind: 'rewind',
    learned: 'vitrine',
    madeBy: 'owner',
  });
  try {
    await goOnIn(deps, now, parent.claudeId, copy, takes);
  } catch (error) {
    // The copy stays on disk; the session goes on as it was, so nothing says it was rewound.
    dropLink(db, copy);
    throw error;
  }
  return {
    session: await call('get', { id: row.id }, { socket }),
    parentId: parent.claudeId,
    at: before.at,
    prompt: before.text,
    images: before.images,
  };
}

async function goOnIn(
  { db, socket }: RewindDeps,
  now: HostedSession,
  from: string,
  copy: string,
  takes: { most: number; every: number },
): Promise<void> {
  const { id } = now;
  const running = now.state === 'running';
  if (running && now.backing !== 'chat') {
    await call('prompt', { id, text: `/resume ${copy}` }, { socket });
    const until = Date.now() + takes.most;
    while (getHosted(db, id)?.claudeSessionId !== copy) {
      if (Date.now() >= until) throw new HostedError(NOT_TAKEN(copy), 409);
      await Bun.sleep(takes.every);
    }
    return;
  }
  // Its process ends first: the daemon writes the id that one runs under.
  if (running) await call('stop', { id }, { socket });
  updateHosted(db, id, { claudeSessionId: copy });
  carryIcon(db, from, copy);
  // One that cannot start again now wakes with its next prompt, as any session asleep.
  if (running) await call('wake', { id }, { socket }).catch(() => {});
}

/** Types /rewind into a running session's terminal: Claude Code's menu opens there. */
export async function openRestore(
  { db, socket }: Pick<RewindDeps, 'db' | 'socket'>,
  ref: string,
): Promise<HostedSession> {
  const { id } = findHosted(db, ref);
  const now = await call('get', { id }, { socket });
  if (now.state !== 'running' || now.backing === 'chat') throw new HostedError(NO_TERMINAL, 409);
  await refuseNow(now, socket);
  return call('prompt', { id, text: '/rewind' }, { socket });
}
