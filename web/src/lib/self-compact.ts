// Self-compaction among a session's tool calls (docs/compaction.md): each compaction with who
// started it, its focus, the context's size before and after and a link to its handoff; the
// compactions Claude asked for that have not happened (scheduled, under way, not done, cancelled,
// left to the person); and the reminders, as quiet lines. Plain data in, plain data out.
import type { SelfCompactRequest, SessionSelfCompact } from '@shared/types';
import { COMPACT } from './glossary-activity';
import { handoffLink, type PageLink, tokensWords } from './session-state';

export interface CompactEntry {
  key: string;
  at: number;
  /**
   * accepted: a permission prompt accepted by itself; switch: "Accept prompts by itself" switched
   * on or off, by whom (lib/auto-accept.ts), among the same lines; refused: a command or a prompt
   * Vitrine refused it by itself; master: an act of the master
   * agent's on the session (lib/master.ts); sent: a prompt or keys a session sent to this one by
   * command (lib/session-sends.ts); system: what it asked to have opened here (lib/system-asks.ts).
   */
  kind:
    | 'compaction'
    | 'request'
    | 'reminder'
    | 'accepted'
    | 'switch'
    | 'refused'
    | 'master'
    | 'sent'
    | 'system';
  title: string;
  /** What follows the title, quieter: the focus, the sizes, why it was not done. */
  detail: string | null;
  /** The handoff on the session's page. */
  link: PageLink | null;
  /** The session that did it, whose page the line links to; absent or null: none to open. */
  sender?: string | null;
  /** A request that was not carried out. */
  failed: boolean;
}

const joined = (parts: (string | null | false | undefined)[]) =>
  parts.filter(Boolean).join(' · ') || null;

function requestEntry(sessionId: string, r: SelfCompactRequest): CompactEntry | null {
  const link = r.handoff ? handoffLink(sessionId) : null;
  const base = { key: `request:${r.id}`, at: r.at, kind: 'request' as const, link };
  switch (r.state) {
    case 'waiting':
      return {
        ...base,
        title: COMPACT.request.waiting,
        detail: joined([COMPACT.waitsForTurn, r.focus]),
        failed: false,
      };
    case 'compacting':
      return {
        ...base,
        at: r.sentAt ?? r.at,
        title: COMPACT.request.compacting,
        detail: joined([COMPACT.typed, r.focus]),
        failed: false,
      };
    case 'failed':
      return {
        ...base,
        title: COMPACT.request.failed,
        detail: joined([r.reason, r.focus]),
        failed: true,
      };
    case 'cancelled':
      return { ...base, title: COMPACT.request.cancelled, detail: r.focus, failed: false };
    case 'asked':
      return { ...base, title: COMPACT.request.asked, detail: r.focus, failed: false };
    default:
      // Compacted, but its compaction is not in the part of the transcript read.
      return null;
  }
}

/** The entries, newest first. */
export function compactEntries(
  sessionId: string,
  sc: SessionSelfCompact | null | undefined,
): CompactEntry[] {
  if (!sc) return [];
  const requests = new Map(sc.requests.map((r) => [r.id, r]));
  const carried = new Set(sc.compactions.flatMap((c) => (c.request ? [c.request] : [])));
  const entries: CompactEntry[] = [];
  sc.compactions.forEach((c, i) => {
    const request = c.request ? requests.get(c.request) : undefined;
    const title =
      c.by === 'claude'
        ? COMPACT.compacted.claude
        : c.by === 'auto'
          ? COMPACT.compacted.auto
          : request
            ? COMPACT.compacted.asked
            : COMPACT.compacted.person;
    entries.push({
      key: `compaction:${i}:${c.at ?? 0}`,
      at: c.at ?? request?.compactedAt ?? 0,
      kind: 'compaction',
      title,
      detail: joined([
        c.focus,
        c.before !== null && c.after !== null
          ? COMPACT.sizes(tokensWords(c.before), tokensWords(c.after))
          : null,
        request?.state === 'continued' && COMPACT.continued,
      ]),
      link: c.handoff ? handoffLink(sessionId) : null,
      failed: false,
    });
  });
  for (const r of sc.requests) {
    if (carried.has(r.id)) continue;
    const entry = requestEntry(sessionId, r);
    if (entry) entries.push(entry);
  }
  for (const r of sc.reminders) {
    entries.push({
      key: `reminder:${r.at}`,
      at: r.at,
      kind: 'reminder',
      title: r.late ? COMPACT.remindedLate : COMPACT.reminded,
      detail: COMPACT.ofWindow(
        Math.round((r.tokens / Math.max(1, r.window)) * 100),
        tokensWords(r.window),
      ),
      link: null,
      failed: false,
    });
  }
  return entries.sort((a, b) => b.at - a.at);
}

/**
 * Tool-call nodes and compaction entries in one list, newest first: each entry before the first
 * node older than it. `at` reads a node's time.
 */
export function interleave<T>(
  nodes: readonly T[],
  at: (node: T) => number,
  entries: readonly CompactEntry[],
): ({ node: T; entry: null } | { node: null; entry: CompactEntry })[] {
  const out: ({ node: T; entry: null } | { node: null; entry: CompactEntry })[] = [];
  let e = 0;
  for (const node of nodes) {
    const t = at(node);
    while (e < entries.length && (entries[e]?.at ?? 0) >= t) {
      const entry = entries[e++];
      if (entry) out.push({ node: null, entry });
    }
    out.push({ node, entry: null });
  }
  for (; e < entries.length; e++) {
    const entry = entries[e];
    if (entry) out.push({ node: null, entry });
  }
  return out;
}
