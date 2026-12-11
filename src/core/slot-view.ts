// The heavy slot as the page and `vitrine slot status` show it: each session under the name
// Vitrine knows it by (its hosted session's title, its own name in the store, else the folder
// the hook saw), and the configuration with what Claude Code's settings hold.
import type { Database } from 'bun:sqlite';
import type {
  SlotConfigResponse,
  SlotCount,
  SlotHistoryEvent,
  SlotHolder,
  SlotResponse,
  SlotWaiter,
} from '../shared/types.ts';
import { type Hold, keptForever, recordedCount, runsOf, type SlotState } from './slot.ts';
import { DEFAULT_PATTERNS, patternsOf, type SlotConfig } from './slot-config.ts';

export interface Known {
  name: string | null;
  /** The hosted session that runs it. */
  hosted: string | null;
}

/** What the store knows of these sessions; an empty map when there is no store to ask. */
export function slotNames(sqlite: Database | null, ids: readonly string[]): Map<string, Known> {
  const known = new Map<string, Known>();
  const unique = [...new Set(ids)];
  if (!sqlite || unique.length === 0) return known;
  const marks = unique.map(() => '?').join(', ');
  try {
    const own = sqlite
      .query(`SELECT id, name FROM sessions WHERE id IN (${marks})`)
      .all(...unique) as { id: string; name: string | null }[];
    for (const row of own) known.set(row.id, { name: row.name?.trim() || null, hosted: null });
    const hosted = sqlite
      .query(
        `SELECT id, title, claude_session_id AS sid FROM hosted_sessions
         WHERE claude_session_id IN (${marks}) ORDER BY updated_at DESC`,
      )
      .all(...unique) as { id: string; title: string | null; sid: string }[];
    for (const row of hosted) {
      const seen = known.get(row.sid);
      if (seen?.hosted) continue;
      known.set(row.sid, { name: row.title?.trim() || seen?.name || null, hosted: row.id });
    }
  } catch {
    // an older or unreadable store: the labels the hook saw
  }
  return known;
}

export function slotView(
  state: SlotState,
  config: SlotConfig,
  known: Map<string, Known>,
  now: number,
  count: SlotCount,
): SlotResponse {
  const name = (session: string | null, label: string | null) =>
    (session && known.get(session)?.name) || label || session?.slice(0, 8) || '';
  const holderOf = (hold: Hold): SlotHolder => {
    const runs = runsOf(state.runs, hold);
    return {
      slot: hold.slot,
      session: hold.session,
      name: name(hold.session, hold.label),
      hosted: known.get(hold.session)?.hosted ?? null,
      cwd: hold.cwd,
      since: hold.acquiredAt,
      lastActive: hold.lastActive,
      keptUntil: hold.keepUntil > now ? hold.keepUntil : null,
      keptForever: keptForever(hold, now),
      kind: hold.kind,
      phrase: hold.phrase,
      command: hold.command,
      processes: recordedCount(runs),
      server: runs.some((r) => r.kind === 'server' && r.members.length > 0),
    };
  };
  const holders = state.holds.map(holderOf);
  const queue: SlotWaiter[] = [];
  const holding = new Set(state.holds.map((h) => h.session));
  for (const w of state.queue) {
    if (holding.has(w.session) || queue.some((q) => q.session === w.session)) continue;
    queue.push({
      session: w.session,
      name: name(w.session, w.label),
      hosted: known.get(w.session)?.hosted ?? null,
      cwd: w.cwd,
      since: w.since,
    });
  }
  const history: SlotHistoryEvent[] = state.events.map((e) => ({
    id: e.id,
    at: e.at,
    what: e.what,
    session: e.session,
    name: e.session || e.label ? name(e.session, e.label) : null,
    detail: e.detail,
  }));
  return {
    enabled: config.enabled,
    now,
    holder: holders[0] ?? null,
    holders,
    count,
    queue,
    history,
    limits: config.limits,
  };
}

/** Every session id the view names, for slotNames. */
export const viewSessions = (state: SlotState): string[] => [
  ...state.holds.map((h) => h.session),
  ...state.queue.map((w) => w.session),
  ...state.events.flatMap((e) => (e.session ? [e.session] : [])),
];

export function configView(
  config: SlotConfig,
  hooks: SlotConfigResponse['hooks'],
  count: SlotCount,
): SlotConfigResponse {
  return {
    enabled: config.enabled,
    count,
    kinds: config.kinds.map((k) => ({
      id: k.id,
      on: k.on,
      patterns: [...patternsOf(k)],
      defaults: [...DEFAULT_PATTERNS[k.id]],
      edited: k.patterns !== null,
    })),
    limits: config.limits,
    hooks,
  };
}
