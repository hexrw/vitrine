// Runs of tool calls in the chat (docs/chat.md): four or more finished calls in a row are drawn as
// one line ("12 steps: 5 reads, 4 edits, 3 commands") that opens in place. A call that runs,
// failed or was stopped stands on its own, and so do a plan and questions, whose content is the
// message itself. What is open is the page's alone: nothing is kept across a reload. Plain data.
import type { ChatCallItem, ChatTool } from '@shared/types';
import type { ChatRow } from './conversation';
import { CHAT } from './glossary-chat';

/** This many finished calls in a row fold. */
export const FOLD_AT = 4;

/** Calls whose details show at once: what they carry is the message itself. */
export const OPEN_TOOLS: ReadonlySet<ChatTool> = new Set<ChatTool>(['plan', 'question']);

export interface CallFold {
  kind: 'fold';
  key: string;
  calls: readonly ChatCallItem[];
  open: boolean;
}

/** A row as it is drawn: a call under its open fold is marked. */
export type DrawnRow = (ChatRow & { inFold?: boolean }) | CallFold;

/**
 * The key of the last row that was copied into a branch: its own messages start under it. Null
 * where none of the rows held is (the copy's end not read yet, or an older server). A session that
 * went on after a rewind was copied whole once more: `branchedAt` then tells the two apart.
 */
export function lastCopied(
  rows: readonly DrawnRow[],
  { branchedAt, rewound }: { branchedAt: number | null; rewound: boolean },
): string | null {
  const was = (item: { copied?: boolean; at: number | null }): boolean =>
    item.copied === true &&
    (!rewound || (item.at !== null && branchedAt !== null && item.at <= branchedAt));
  const last = rows.findLast((row) =>
    row.kind === 'item' ? was(row.item) : row.kind === 'fold' && row.calls.some(was),
  );
  return last?.key ?? null;
}

const folds = (row: ChatRow): ChatCallItem | null =>
  row.kind === 'item' &&
  row.item.kind === 'call' &&
  row.item.state === 'done' &&
  !OPEN_TOOLS.has(row.item.tool)
    ? row.item
    : null;

/**
 * The rows with their runs of finished calls folded. A fold is open while one of its calls is in
 * `opened`: its line then stands above them, each a row of its own as before. `keys` is the page's
 * memory of each fold's key by its calls: a run grows at its end as Claude works and at its start
 * as an older page comes, and stays the same row.
 */
export function foldCalls(
  rows: readonly ChatRow[],
  opened: ReadonlySet<string>,
  keys: Map<string, string>,
): DrawnRow[] {
  const out: DrawnRow[] = [];
  const used = new Set<string>();
  let run: { row: ChatRow; call: ChatCallItem }[] = [];
  const end = () => {
    const calls = run.map((r) => r.call);
    const first = calls[0];
    if (!first || calls.length < FOLD_AT) out.push(...run.map((r) => r.row));
    else {
      const known = calls.map((c) => keys.get(c.id)).find((k) => k !== undefined && !used.has(k));
      const own = `fold:${first.id}`;
      // A run parted later, by a call that no longer counts as finished: a key of its own.
      const key = known ?? (used.has(own) ? `${own}:${used.size}` : own);
      used.add(key);
      for (const c of calls) keys.set(c.id, key);
      const open = calls.some((c) => opened.has(c.id));
      out.push({ kind: 'fold', key, calls, open });
      if (open) out.push(...run.map((r) => ({ ...r.row, inFold: true })));
    }
    run = [];
  };
  for (const row of rows) {
    const call = folds(row);
    if (call) run.push({ row, call });
    else {
      end();
      out.push(row);
    }
  }
  end();
  return out;
}

/** Whether a row stands for this key: its own, or a call's inside a closed fold. */
export const rowHolds = (row: DrawnRow, key: string): boolean =>
  row.key === key || (row.kind === 'fold' && !row.open && row.calls.some((c) => c.id === key));

/** `opened` with these calls opened, or with none of them; the same set when nothing changes. */
export function withOpened(
  opened: ReadonlySet<string>,
  ids: readonly string[],
  open: boolean,
): ReadonlySet<string> {
  if (ids.every((id) => opened.has(id) === open)) return opened;
  const next = new Set(opened);
  for (const id of ids) {
    if (open) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** What a fold's calls did, by kind: the most first, equal ones in the order they came. */
export function foldWords(calls: readonly ChatCallItem[]): string {
  const counts = new Map<ChatTool, number>();
  for (const { tool } of calls) counts.set(tool, (counts.get(tool) ?? 0) + 1);
  return [...counts]
    .sort(([, a], [, b]) => b - a)
    .map(([tool, n]) => CHAT.fold.kinds(tool, n))
    .join(', ');
}
