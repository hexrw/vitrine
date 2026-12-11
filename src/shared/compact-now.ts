// Whether the owner can compact a hosted session now, from its menu (docs/compaction.md, "From a
// session's menu"): the server's endpoint and the page's menu ask the same question, each saying
// the answer in its own words. `/compact` typed while Claude works or waits on a question would be
// taken as typed input, not as the command.

/** Why not now: it does not run, it works, it waits on the owner, or one is scheduled already. */
export type CompactBlock = 'asleep' | 'working' | 'waits' | 'scheduled';

export function compactBlock(
  s: { state: string; status: string | null; dialog?: string | null },
  scheduled: boolean,
): CompactBlock | null {
  if (s.state !== 'running') return 'asleep';
  if (s.status === 'waiting' || (s.status === null && s.dialog)) return 'waits';
  if (s.status !== 'idle') return 'working';
  return scheduled ? 'scheduled' : null;
}

/** The focus as one line, or null when it is longer than `vitrine compact` takes (500). */
export function compactFocus(text: string): string | null {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 500 ? null : line;
}

/** What is typed: `/compact <focus>`, or `/compact` alone. */
export const compactCommand = (focus: string): string => (focus ? `/compact ${focus}` : '/compact');
