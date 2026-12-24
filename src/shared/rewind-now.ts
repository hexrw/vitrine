// Whether a hosted session can go back to an earlier prompt now (docs/sessions.md, "Rewind to
// here"): the server's endpoints and the chat's menu ask the same question, each saying the answer
// in its own words. A terminal gets the command typed: while Claude works or waits on a question it
// would be taken as an answer, and after unsent text as part of it.

/** Why not now: it is starting, it works, it waits on the owner, or its box holds unsent text. */
export type RewindBlock = 'starting' | 'working' | 'waits' | 'draft';

export function rewindBlock(
  s: { state: string; status: string | null; dialog?: string | null },
  draft: string | null = null,
): RewindBlock | null {
  // Asleep: nothing is typed, it wakes in the copy.
  if (s.state !== 'running') return null;
  if (s.status === 'waiting' || (s.status === null && s.dialog)) return 'waits';
  if (s.status === null) return 'starting';
  if (s.status !== 'idle') return 'working';
  return draft?.trim() ? 'draft' : null;
}
