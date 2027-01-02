// Start fresh from the handoff (docs/compaction.md): the owner's press, POST
// /api/hosted-sessions/:id/fresh. A new session starts in the same folder, as the same kind, with the
// same model and start options, and reads the other one's newest handoff and what is open on its card
// (src/core/fresh.ts); no line of the conversation goes along. The other session is only read, and
// both then name each other. A session asks for the same with `vitrine wake --as fresh`.
import { freshPrompt, newestHandoff, recordFresh } from '../core/fresh.ts';
import { HostedError } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { call } from '../daemon/client.ts';
import { modelRefusal } from '../daemon/protocol.ts';
import { freshTitle } from '../shared/branch-title.ts';
import type { HostedFreshResponse } from '../shared/types.ts';
import { type BranchDeps, isDir, modelOf, parentOf, startsAs } from './branch.ts';

/** Why nothing can start from it, in the owner's words. */
export const NO_HANDOFF =
  'This session has no handoff to start from: its file is gone, or it never wrote one. Ask it to run vitrine compact, which writes one.';

const TITLE_MAX = 200;

export async function startFresh(
  deps: Omit<BranchDeps, 'fork'>,
  ref: string,
): Promise<HostedFreshResponse> {
  const { db, socket } = deps;
  const from = await parentOf(db, ref, socket);
  // Throws when no daemon answers.
  const said = await call('hello', {}, { socket, timeoutMs: 3000 });
  if (!isDir(from.cwd)) throw new HostedError(`no such folder: ${from.cwd}`, 409);
  const handoff = newestHandoff(db, from.claudeId, from.cwd);
  if (!handoff) throw new HostedError(NO_HANDOFF, 409);
  const { options, backing } = await startsAs(deps, from, said);
  const transcript = locateTranscript(from.claudeId, from.cwd);
  const model = from.model ?? (transcript ? modelOf(transcript) : null);
  const names = { title: from.title, sessionId: from.claudeId };
  const prompt = freshPrompt(db, { ...names, handoff: handoff.path });
  const session = await call(
    'create',
    {
      cwd: from.cwd,
      title: freshTitle(from.title).slice(0, TITLE_MAX),
      prompt,
      ...(model && !modelRefusal(model, said) ? { model } : {}),
      startOptions: options,
      ...(backing === 'chat' ? { backing } : {}),
      sshAuthSock: deps.sshAuthSock ?? null,
    },
    { socket },
  );
  recordFresh(db, session.id, { ...names, hostedId: from.hosted?.row.id ?? null }, prompt);
  return { session, from: from.claudeId, handoffAt: handoff.at };
}
