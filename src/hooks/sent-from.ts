// What a session is told of where its owner writes from, with a prompt (docs/sent-from.md): one
// line when it is another place than the last one it knew, and at its first prompt from a phone;
// nothing in between, and nothing for a prompt that is not the owner's. The place itself is kept
// whether it is said or not (src/core/sent-from.ts); the setting tellSentFrom turns the line off.
// It reads the store alone, so the server may be away. What was last heard is a small file of the
// session's (state.ts), emptied as its conversation is compacted: that lost the line too.
import type { Db } from '../core/db.ts';
import { getHosted, TERMINAL_ENV } from '../core/hosted.ts';
import { isRunPrompt } from '../core/routines.ts';
import { heardFrom } from '../core/sent-from.ts';
import { getSettings } from '../core/settings.ts';
import { changeNote, readSent } from '../shared/sent-from.ts';
import { ownerTyped } from './improve.ts';
import { readState, writeState } from './state.ts';

const HEARD = 'sent-from';

/** The conversation lost what was said: the next prompt from a phone says it again. */
export const forgetPlace = (sid: string): void => {
  if (readState(sid, HEARD)) writeState(sid, HEARD, '');
};

/** What the prompt hook knows of a prompt. */
export interface PromptOf {
  text: string;
  /** Who it says it is from: the Master or a session of its team, or a claim to be. */
  said: 'master' | 'claimed' | null;
  /** Whether this claude was started from inside another session (it reads the process tree). */
  nested: () => Promise<boolean>;
  env?: Record<string, string | undefined>;
}

/** The line for this prompt, or null. Keeps where it came from either way. */
export async function sentFromNote(
  db: Db,
  sid: string,
  { text, said, nested, env = process.env }: PromptOf,
  now = Date.now(),
): Promise<string | null> {
  const terminal = env[TERMINAL_ENV];
  // A claude started inside a session has that one's variable and an id of its own.
  const own = terminal ? getHosted(db, terminal)?.claudeSessionId === sid : false;
  const from = await heardFrom(
    db,
    {
      sessionId: sid,
      hostedId: own && terminal ? terminal : null,
      text,
      typed: ownerTyped(text, said) && !isRunPrompt(text) && !text.startsWith('Vitrine: '),
      // Claude Code's own word for a person at its prompt; a script's `claude -p` has another.
      terminal: async () => !terminal && env.CLAUDE_CODE_ENTRYPOINT === 'cli' && !(await nested()),
    },
    now,
  );
  if (!from) return null;
  const before = readSent(readState(sid, HEARD));
  const note = changeNote(before, from);
  if (note || !before) writeState(sid, HEARD, JSON.stringify(from));
  return getSettings(db).tellSentFrom === false ? null : note;
}
