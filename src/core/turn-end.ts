// Whether Claude's turn is over, read from the end of the transcript (docs/compaction.md). Claude
// Code's live file says `shell` while a command of the session runs in the background, which reads as
// working everywhere: a session that keeps a server up would never be idle. Its transcript knows
// better: the last thing in it is a finished reply, and nothing is asked of a tool.
import { endEntries, lastTurn } from './after-sleep.ts';
import { tail } from './compact.ts';

/** What a reply ends with when Claude is done; `tool_use` is a turn that goes on. */
const DONE: readonly unknown[] = ['end_turn', 'stop_sequence', 'max_tokens', 'refusal'];

/** The end read first, and at most, for the last turn. */
const FIRST_READ = 64 << 10;
const LAST_READ = 1 << 20;

/** The transcript's entries from its last turn on; empty when there is none, or no file. */
export function transcriptEnd(path: string | null): unknown[] {
  if (!path) return [];
  for (const bytes of [FIRST_READ, LAST_READ]) {
    const read = tail(path, bytes);
    if (!read) return [];
    const entries = endEntries(read.text.toString('utf8'), read.whole);
    if (entries.length > 0 || read.whole) return entries;
  }
  return [];
}

/** The last turn of these entries is over: a finished reply, an error in its place, or a summary. */
export function turnOver(entries: readonly unknown[]): boolean {
  const last = lastTurn(entries);
  if (!last) return false;
  // What a compaction leaves behind: nothing was asked after it.
  if (last.type === 'user') return last.isCompactSummary === true;
  if (last.isApiErrorMessage === true) return true;
  const message = last.message as { stop_reason?: unknown } | undefined;
  return DONE.includes(message?.stop_reason);
}
