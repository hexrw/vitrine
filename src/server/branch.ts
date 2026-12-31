// Branch: a session's conversation copied into a session of its own, which starts in the same
// folder, as the same kind, with the same model and start options; the original is only read
// (docs/sessions.md, "Branch"). One function for the route (POST /api/hosted-sessions/:id/branch),
// the command (`vitrine session branch`) and a session's own wake-up in a branch (`vitrine wake
// --as branch`, src/server/scheduler.ts). Every refusal comes before the copy is made, so a refused
// branch leaves nothing behind.
import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  type ForkSession,
  finishedReply,
  loadFork,
  messageAt,
  stoppedInToolCall,
} from '../core/branch.ts';
import { modelWindow, readContext } from '../core/compact.ts';
import type { Db } from '../core/db.ts';
import {
  findHosted,
  HostedError,
  type HostedRow,
  hostedStartOptions,
  liveRecordOf,
  statusOf,
  withSdkStatus,
} from '../core/hosted.ts';
import { encodeCwd, locateTranscript } from '../core/indexer.ts';
import { dropLink, recordLink } from '../core/session-links.ts';
import { carrySends } from '../core/session-sends.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { getSession } from '../core/store.ts';
import { call, DaemonError } from '../daemon/client.ts';
import { type Hello, MODEL_NAME, modelRefusal, startOptionsRefusal } from '../daemon/protocol.ts';
import { branchTitle } from '../shared/branch-title.ts';
import { sessionTitle, titleGiven } from '../shared/session-title.ts';
import { isDefaultStart, remoteStartRefusal, startDefaults } from '../shared/start-options.ts';
import type {
  HostedBacking,
  HostedBranchResponse,
  HostedSession,
  HostedStartOptions,
} from '../shared/types.ts';
import { startKind } from './start-kind.ts';

/** Why a session cannot be branched, in the owner's words. */
export const NOTHING_TO_BRANCH =
  'Nothing to branch yet: this session has no conversation Vitrine can read.';
export const TRANSCRIPT_GONE =
  'This session cannot be branched: its transcript is gone from this machine.';
export const NO_FINISHED_REPLY =
  'This session has not finished its first reply yet: branch it once it has.';
export const NOT_IN_TRANSCRIPT = 'That message is not in the session’s transcript any more.';
export const NO_MESSAGE =
  'A copy ends at a prompt or at a reply’s words: that line of the transcript is neither.';

/** A transcript line's id, as the chat's items carry it before the colon. */
export const MESSAGE_ID = /^[\w-]{1,128}$/;
const NAME_CHARS = 200;

export interface BranchAsked {
  /** A hosted session's id or its Claude session's, or a prefix of either; else a session Vitrine only shows, by its whole id. */
  ref: string;
  /** The message the copy ends at; absent: the whole conversation. */
  at?: string | null;
  name?: string | null;
  prompt?: string | null;
  /** The wake-up it is made for (its schedule entry's id); absent: the owner asked for it. */
  wake?: string | null;
}

export interface BranchDeps {
  db: Db;
  /** The session daemon's socket; absent: the install's. */
  socket?: string;
  /** Asked from away from the Mac: it starts no session looser than the defaults. */
  remote?: boolean;
  /** What this build's daemon announces; tests hand their own. */
  own?: readonly string[];
  /** The Agent SDK's copy; tests may hand their own. */
  fork?: () => Promise<ForkSession>;
  sshAuthSock?: string | null;
}

/** The session a copy is made of. */
export interface Parent {
  /** Its record, and what the daemon says of it now; null when Vitrine does not run it. */
  hosted: { row: HostedRow; now: HostedSession } | null;
  claudeId: string;
  cwd: string;
  title: string;
  /** What it runs in; null: Vitrine does not run it, and the setting decides. */
  backing: HostedBacking | null;
  options: HostedStartOptions | null;
  model: string | null;
  /** In the middle of a turn: working, or waiting on the owner. */
  working: boolean;
}

export const isDir = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const inTurn = (status: string | null | undefined): boolean =>
  status === 'busy' || status === 'waiting';

/** The hosted record a reference names; null when none does but the store knows the session. */
export function hostedOf(db: Db, ref: string): HostedRow | null {
  try {
    return findHosted(db, ref);
  } catch (error) {
    if (error instanceof HostedError && getSession(db, ref.trim())) return null;
    throw error;
  }
}

export async function parentOf(db: Db, ref: string, socket: string | undefined): Promise<Parent> {
  const row = hostedOf(db, ref);
  const live = readLive();
  if (row) {
    const now: HostedSession = withSdkStatus(await call('get', { id: row.id }, { socket }));
    // After /clear or a resume typed in it, the live file names the session it runs now.
    const rec = liveRecordOf(row, live);
    const claudeId = rec?.sessionId ?? now.claudeSessionId ?? row.claudeSessionId;
    if (!claudeId) throw new HostedError(NOTHING_TO_BRANCH, 409);
    const known = getSession(db, claudeId);
    const given = titleGiven(row, known?.givenTitle, known?.name);
    return {
      hosted: { row, now },
      claudeId,
      cwd: row.cwd,
      title: sessionTitle({
        id: claudeId,
        givenTitle: given,
        name: known?.name ?? null,
        cwd: row.cwd,
      }),
      backing: row.backing === 'chat' ? 'chat' : 'terminal',
      options: hostedStartOptions(row),
      model: now.sdk?.model ?? null,
      // One that sleeps here may be open in another terminal, in the middle of a turn there.
      working: inTurn(now.state === 'running' ? now.status : statusOf(live.get(claudeId))),
    };
  }
  const known = getSession(db, ref.trim());
  if (!known) throw new HostedError(`no session ${ref.trim()}`, 404);
  if (!known.cwd) throw new HostedError(NOTHING_TO_BRANCH, 409);
  return {
    hosted: null,
    claudeId: known.id,
    cwd: known.cwd,
    title: sessionTitle(known),
    backing: null,
    options: null,
    model: null,
    working: inTurn(statusOf(live.get(known.id))),
  };
}

/**
 * How a session made from another one starts: the start options and the kind that one has, else the
 * defaults. Throws in words when it could not start so.
 */
export async function startsAs(
  { db, remote = false, own }: Pick<BranchDeps, 'db' | 'remote' | 'own'>,
  parent: Parent,
  said: Hello,
): Promise<{ options: HostedStartOptions; backing: HostedBacking }> {
  const settings = getSettings(db);
  const defaults = startDefaults(settings);
  const kept = parent.options ?? (parent.backing ? {} : defaults);
  // Away from the Mac it starts no looser than a new session would from there.
  const options = remote && remoteStartRefusal(kept, defaults) ? defaults : kept;
  if (!isDefaultStart(options)) {
    const refused = startOptionsRefusal(options, said);
    if (refused) throw new HostedError(refused, 409);
  }
  const { backing, refused } = await startKind({
    asked: parent.backing,
    cwd: parent.cwd,
    options,
    settings,
    hello: async () => said,
    own,
  });
  if (refused) throw new HostedError(refused, 409);
  return { options, backing };
}

/** The model the parent's newest reply came from, with the long window when its context needs it. */
export function modelOf(path: string): string | null {
  const now = readContext(path);
  if (!now?.model || !MODEL_NAME.test(now.model)) return null;
  const long = now.tokens > modelWindow(now.model) && !/\[1m\]$/i.test(now.model);
  return long ? `${now.model}[1m]` : now.model;
}

/** Where the copy ends, and whether that leaves out the turn the parent is in. */
function endOf(path: string, asked: string | null, working: boolean) {
  if (asked !== null) {
    const what = messageAt(path, asked);
    if (what === 'none') throw new HostedError(NOT_IN_TRANSCRIPT, 409);
    if (what === 'other') throw new HostedError(NO_MESSAGE, 409);
    return { at: asked, cut: false };
  }
  // One stopped in the middle of a tool call is cut too: the copy would end in the call.
  if (!working && !stoppedInToolCall(path)) return { at: null, cut: false };
  const reply = finishedReply(path);
  if (!reply) throw new HostedError(NO_FINISHED_REPLY, 409);
  return { at: reply.uuid, cut: !reply.last };
}

/**
 * The folder the SDK looks for the transcript under, when that is where it is: a session's file
 * may be in two of Claude Code's folders, and the copy is made of the one read here.
 */
export function folderOf(path: string, cwd: string): string | null {
  try {
    return basename(dirname(path)) === encodeCwd(realpathSync(cwd)) ? cwd : null;
  } catch {
    return null;
  }
}

/** Copies the conversation and starts the copy as a new hosted session. */
export async function branchSession(
  deps: BranchDeps,
  asked: BranchAsked,
): Promise<HostedBranchResponse> {
  const { db, socket, fork = loadFork } = deps;
  const wanted = asked.at?.trim() || null;
  if (wanted !== null && !MESSAGE_ID.test(wanted)) {
    throw new HostedError(`not a message’s id: ${wanted}`, 400);
  }
  const parent = await parentOf(db, asked.ref, socket);
  // Throws when no daemon answers: nothing is copied that could not start.
  const said = await call('hello', {}, { socket, timeoutMs: 3000 });
  if (!isDir(parent.cwd)) throw new HostedError(`no such folder: ${parent.cwd}`, 409);
  const path = locateTranscript(parent.claudeId, parent.cwd);
  if (!path) throw new HostedError(TRANSCRIPT_GONE, 409);

  const { options, backing } = await startsAs(deps, parent, said);
  const model = parent.model ?? modelOf(path);
  const { at, cut } = endOf(path, wanted, parent.working);
  const name = (asked.name?.replace(/\s+/g, ' ').trim() || branchTitle(parent.title)).slice(
    0,
    NAME_CHARS,
  );

  const copy = await copyOf(await fork(), parent.claudeId, {
    at,
    name,
    dir: folderOf(path, parent.cwd),
  });
  recordLink(db, {
    sessionId: copy,
    parentId: parent.claudeId,
    atUuid: at,
    learned: 'vitrine',
    kind: asked.wake ? 'wake' : 'branch',
    madeBy: asked.wake ? 'wake' : 'owner',
    madeByRef: asked.wake ?? null,
  });
  try {
    // The SDK writes the copy beside the original.
    const copyPath = join(dirname(path), `${copy}.jsonl`);
    carrySends(db, { parentId: parent.claudeId, parentPath: path, copyId: copy, copyPath });
  } catch (error) {
    // The copy is whole without them: its prompts then name no sender.
    console.error('vitrine: the senders of a branch’s prompts could not be carried over:', error);
  }
  let session: HostedSession;
  try {
    session = await call(
      'create',
      {
        cwd: parent.cwd,
        title: name,
        prompt: asked.prompt?.trim() || null,
        resume: copy,
        // An older daemon that cannot name a model starts it as it wakes any session.
        ...(model && !modelRefusal(model, said) ? { model } : {}),
        startOptions: options,
        ...(backing === 'chat' ? { backing } : {}),
        sshAuthSock: deps.sshAuthSock ?? null,
      },
      { socket },
    );
  } catch (error) {
    // The copy is a session on disk already: say which, so that it is not made twice. It names its
    // original itself, which gives it its place in the thread once it runs (core/lineage.ts).
    dropLink(db, copy);
    const why = error instanceof Error ? error.message : String(error);
    throw new DaemonError(
      `The copy was made but did not start: ${why}. ` +
        `Start it with: vitrine session new ${parent.cwd} --resume ${copy}`,
      409,
    );
  }
  return { session, parentId: parent.claudeId, at, cut };
}

/** The copy's id; throws in words when it cannot be made. */
export async function copyOf(
  fork: ForkSession,
  sessionId: string,
  { at, name, dir }: { at: string | null; name: string; dir: string | null },
): Promise<string> {
  try {
    const done = await fork(sessionId, {
      title: name,
      ...(dir ? { dir } : {}),
      ...(at ? { upToMessageId: at } : {}),
    });
    return done.sessionId;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if (at && why.startsWith('Message ')) throw new HostedError(NOT_IN_TRANSCRIPT, 409);
    if (/no messages to fork/.test(why)) throw new HostedError(NOTHING_TO_BRANCH, 409);
    if (/not found/.test(why)) throw new HostedError(TRANSCRIPT_GONE, 409);
    throw new HostedError(`The conversation could not be copied: ${why}`, 409);
  }
}
