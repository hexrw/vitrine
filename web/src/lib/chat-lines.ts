// What a session through the Agent SDK says beside its messages (an error, a retry, a limit, an
// interrupted turn; docs/chat.md), as quiet lines among the conversation's rows. The transcript
// has none of them, but it notes an interrupt and a compaction in its own way: then its note
// stands and the line goes, so nothing is said twice. Plain data.
import type { ChatLiveLine } from '@shared/types';
import type { ChatRow } from './conversation';

/** How far apart the transcript's note and the live line of one event can be. */
export const SAME_EVENT_MS = 15_000;

/** When a row was said; null when the transcript does not say. */
function timeOf(row: ChatRow): number | null {
  switch (row.kind) {
    case 'item':
      return row.item.at;
    case 'live':
      return row.message.at;
    case 'sent':
      return row.sent.at;
    case 'line':
      return row.line.at;
  }
}

/** The transcript's note of the same event, by its kind; null for a line it never has. */
function noteOf(line: ChatLiveLine): 'interrupt' | 'compact' | null {
  if (line.level !== 'info') return null;
  return line.about === 'result' ? 'interrupt' : line.about === 'compact' ? 'compact' : null;
}

const noted = (rows: readonly ChatRow[], line: ChatLiveLine): boolean => {
  const note = noteOf(line);
  return (
    note !== null &&
    rows.some(
      (r) =>
        r.kind === 'item' &&
        r.item.kind === 'note' &&
        r.item.note === note &&
        r.item.at !== null &&
        Math.abs(r.item.at - line.at) <= SAME_EVENT_MS,
    )
  );
};

/** The rows with each line after the last row said before it (or at the same moment). */
export function withLines(
  rows: readonly ChatRow[],
  lines: readonly ChatLiveLine[] | null | undefined,
): ChatRow[] {
  const out = [...rows];
  for (const line of lines ?? []) {
    if (noted(rows, line)) continue;
    const after = out.findLastIndex((r) => {
      const at = timeOf(r);
      return at !== null && at <= line.at;
    });
    out.splice(after + 1, 0, { kind: 'line', key: `line:${line.id}`, line });
  }
  return out;
}
