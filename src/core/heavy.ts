// The heavy-use flag: a session, or one subagent in it, that costs far more than the owner's own
// sessions usually do. "Usual" comes from the owner's history, never a fixed number:
//
//   a session    its cost so far against the usual cost of the last LOOKBACK sessions of its
//                project that started before it (within LOOKBACK_DAYS), or of all projects while
//                its project has fewer than MIN_HISTORY; nothing is flagged below MIN_HISTORY
//   usual        their upper quartile: three in four cost less. Session costs spread widely (many
//                short sessions, a few long ones); against the median every long one would be
//                heavy, against the upper quartile the ones that stand out are
//   a subagent   its cost against the usual of the last LOOKBACK_AGENTS subagents of its kind
//   the floor    usual never counts as less than `usageFlagFloorUsd` (twice that for a
//                subagent), so after a quiet week of cheap sessions an ordinary one is not heavy
//   the steps    `usageFlag` picks three multiples of usual (low 5, 10, 20; normal 3, 6, 12;
//                high 2, 4, 8); reaching one flags it, and each step is told once (usage_flags)
//
// The check runs every minute while a page is open (src/server/inbox-events.ts), over the
// sessions that work now or did in the last few minutes: their stored history plus what their
// transcripts hold beyond it (usage-tail.ts). The comparisons are worked out once per project and
// kind and kept for BASELINE_MS. Cost is at list price (prices.ts), the same for every owner,
// subscription or API key: it measures how much work a session made, not what was paid.
import { and, desc, eq, gte, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm';
import type {
  HeavyMark,
  HeavyUsual,
  SpendReason,
  SpendTotals,
  UsageFlagSensitivity,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { ALL_SUBAGENTS, MAIN } from './history.ts';
import { dayKey, type RaiseResult, raiseNotification } from './inbox.ts';
import { HOST } from './paths.ts';
import { modelLabel, priceOf } from './prices.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { addRow, costsOf, noSpendTotals, type SessionSpend } from './spend.ts';
import { freshSpend } from './usage-tail.ts';

/** The multiples of usual each sensitivity flags at. */
export const STEPS: Record<
  Exclude<UsageFlagSensitivity, 'off'>,
  readonly [number, number, number]
> = {
  low: [5, 10, 20],
  normal: [3, 6, 12],
  high: [2, 4, 8],
};
/** Sessions (or subagents of a kind) a comparison needs before anything is flagged. */
export const MIN_HISTORY = 10;
export const LOOKBACK = 50;
export const LOOKBACK_AGENTS = 100;
export const LOOKBACK_DAYS = 60;
/** A comparison is worked out again after this long. */
export const BASELINE_MS = 10 * 60_000;
/** Sessions that did something this recently are checked. */
export const RECENT_MS = 15 * 60_000;
export const DEFAULT_FLOOR_USD = 5;
/** A subagent's floor, as a multiple of the session's. */
export const AGENT_FLOOR = 2;
const DAY_MS = 86_400_000;

/** The value `q` of the way up (0.5 the median, 0.75 the upper quartile), between neighbours; 0 for none. */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const lo = sorted[low] ?? 0;
  const hi = sorted[Math.ceil(at)] ?? lo;
  return lo + (hi - lo) * (at - low);
}

/** Usual is the upper quartile: three in four earlier sessions (or subagents) cost less. */
export const USUAL_QUANTILE = 0.75;

/** The step `cost` reaches against `usual` (0 for none), and its factor. */
export function stepOf(
  cost: number,
  usual: number,
  steps: readonly number[],
): { step: number; factor: number } {
  if (usual <= 0) return { step: 0, factor: 0 };
  const factor = cost / usual;
  let step = 0;
  for (const [i, s] of steps.entries()) if (factor >= s) step = i + 1;
  return { step, factor };
}

/** What a comparison came to: the usual cost (the floor applied) and what it was worked out from. */
export interface Baseline extends HeavyUsual {
  /** The upper quartile before the floor. */
  quartile: number;
}

/**
 * The usual cost from the costs of earlier sessions (or subagents): their upper quartile, so a
 * spread-out history (many small sessions, some long ones) does not make every long one heavy;
 * never less than the floor; null below MIN_HISTORY. Their working hours give the usual cost per
 * hour the same way.
 */
export function baselineOf(
  costs: readonly { cost: number; workMs: number }[],
  floor: number,
  of: HeavyUsual['of'],
): Baseline | null {
  if (costs.length < MIN_HISTORY) return null;
  const quartile = quantile(
    costs.map((c) => c.cost),
    USUAL_QUANTILE,
  );
  const rates = costs
    .filter((c) => c.workMs >= 10 * 60_000)
    .map((c) => c.cost / (c.workMs / 3_600_000));
  return {
    quartile,
    cost: Math.max(quartile, floor),
    perHour: rates.length >= MIN_HISTORY / 2 ? quantile(rates, USUAL_QUANTILE) : null,
    sessions: costs.length,
    of,
  };
}

interface Candidate {
  id: string;
  projectId: string | null;
  startedAt: number;
}

/** The comparisons, kept a while: they move slowly. */
export class Baselines {
  readonly #sessions = new Map<string, { at: number; value: Baseline | null }>();
  readonly #agents = new Map<string, { at: number; value: Baseline | null }>();

  constructor(
    readonly db: Db,
    readonly floor: number,
  ) {}

  /** A subagent's usual never counts as less than twice the floor: subagents are many, and small. */
  get agentFloor(): number {
    return this.floor * AGENT_FLOOR;
  }

  /**
   * Earlier sessions with history: of a project, or of all (null), started before `before`. Those
   * removed for good count too, by their record (src/core/removal.ts): their history is kept.
   */
  #earlier(projectId: string | null, before: number): string[] {
    const project = projectId === null ? '' : 'AND c.project_id = ?';
    return (
      this.db.sqlite
        .query(
          `SELECT c.id AS id FROM (
             SELECT id, project_id, started_at FROM sessions
             UNION ALL
             SELECT r.id, r.project_id, r.started_at FROM removed_sessions r
             WHERE NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = r.id)
           ) c
           WHERE c.started_at < ? AND c.started_at >= ? ${project}
             AND EXISTS (SELECT 1 FROM usage_history h WHERE h.session_id = c.id)
           ORDER BY c.started_at DESC
           LIMIT ?`,
        )
        .all(
          before,
          before - LOOKBACK_DAYS * DAY_MS,
          ...(projectId === null ? [] : [projectId]),
          LOOKBACK,
        ) as { id: string }[]
    ).map((r) => r.id);
  }

  #compute(ids: string[], of: HeavyUsual['of']): Baseline | null {
    if (ids.length < MIN_HISTORY) return null;
    const { sessions } = costsOf(this.db, ids);
    return baselineOf([...sessions.values()], this.floor, of);
  }

  /** The usual cost of a session like `c`: its project's, or everyone's. */
  session(c: Candidate, now = Date.now()): Baseline | null {
    // Sessions starting the same hour compare with the same history.
    const hour = Math.floor(c.startedAt / 3_600_000) * 3_600_000;
    const key = `${c.projectId ?? ''}\0${hour}`;
    const known = this.#sessions.get(key);
    if (known && now - known.at < BASELINE_MS) return known.value;
    let value: Baseline | null = null;
    if (c.projectId !== null) value = this.#compute(this.#earlier(c.projectId, hour), 'project');
    value ??= this.#compute(this.#earlier(null, hour), 'all');
    this.#sessions.set(key, { at: now, value });
    return value;
  }

  /** The usual cost of a subagent of `kind` started before `before`. */
  agent(kind: string, before: number, now = Date.now()): Baseline | null {
    const hour = Math.floor(before / 3_600_000) * 3_600_000;
    const key = `${kind}\0${hour}`;
    const known = this.#agents.get(key);
    if (known && now - known.at < BASELINE_MS) return known.value;
    const rows = this.db
      .select({ sessionId: t.usageAgents.sessionId, agentId: t.usageAgents.agentId })
      .from(t.usageAgents)
      .where(
        and(
          eq(t.usageAgents.kind, kind),
          lt(t.usageAgents.startedAt, hour),
          gte(t.usageAgents.startedAt, hour - LOOKBACK_DAYS * DAY_MS),
        ),
      )
      .orderBy(desc(t.usageAgents.startedAt))
      .limit(LOOKBACK_AGENTS)
      .all();
    let value: Baseline | null = null;
    if (rows.length >= MIN_HISTORY) {
      const wanted = new Set(rows.map((r) => `${r.sessionId}\0${r.agentId}`));
      const { agents } = costsOf(this.db, [...new Set(rows.map((r) => r.sessionId))]);
      const costs = [...agents].filter(([k]) => wanted.has(k)).map(([, a]) => a);
      value = baselineOf(costs, this.agentFloor, 'all');
    }
    this.#agents.set(key, { at: now, value });
    return value;
  }
}

// ------------------------------------------------------------------ why

/** A context this large per reply, on average, is huge. */
const HUGE_CONTEXT = 150_000;

/**
 * Why a session costs what it does, most telling first: a subagent that took a large part, cache
 * writes after its cache expired, a huge context, a long run of replies and tool calls, a dear
 * model, and output when it is most of the cost.
 */
export function spendReasons(
  spend: Pick<SessionSpend, 'total' | 'agents' | 'byModel'>,
): SpendReason[] {
  const { total } = spend;
  if (total.cost <= 0) return [];
  const out: SpendReason[] = [];
  const top = spend.agents.find((a) => a.agentId !== ALL_SUBAGENTS);
  if (top && top.total.cost / total.cost >= 0.25) {
    out.push({
      kind: 'subagent',
      share: top.total.cost / total.cost,
      agentId: top.agentId,
      agentKind: top.kind,
      label: top.label,
      cost: top.total.cost,
    });
  }
  const rewrite = total.costs.cacheRewrite / total.cost;
  if (rewrite >= 0.15) out.push({ kind: 'rewrite', share: rewrite, tokens: total.cacheRewrite });
  const prompt = total.input + total.cacheRead + total.cacheWrite5m + total.cacheWrite1h;
  const perReply = total.replies > 0 ? prompt / total.replies : 0;
  if (perReply >= HUGE_CONTEXT) out.push({ kind: 'context', tokens: Math.round(perReply) });
  if (total.replies >= 400 || total.toolCalls >= 300 || total.workMs >= 3 * 3_600_000) {
    out.push({
      kind: 'loop',
      replies: total.replies,
      toolCalls: total.toolCalls,
      workMs: total.workMs,
    });
  }
  const dear = spend.byModel.find((m) => (priceOf(m.key)?.output ?? 0) >= 40);
  if (dear && dear.total.cost / total.cost >= 0.5) {
    out.push({ kind: 'model', share: dear.total.cost / total.cost, model: dear.key });
  }
  const output = total.costs.output / total.cost;
  if (output >= 0.6) out.push({ kind: 'output', share: output, tokens: total.output });
  return out;
}

const usd = (n: number) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);
const pct = (share: number) => `${Math.round(share * 100)}%`;
const hours = (ms: number) =>
  ms >= 3_600_000 ? `${(ms / 3_600_000).toFixed(1)} h` : `${Math.round(ms / 60_000)} min`;
const tokensText = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : `${Math.round(n / 1000)} k`;

/** One reason in plain words, for the Inbox. */
export function reasonText(r: SpendReason): string {
  switch (r.kind) {
    case 'subagent':
      return `One ${r.agentKind ?? 'subagent'} subagent${r.label ? ` (“${r.label}”)` : ''} spent ${pct(r.share ?? 0)} of it.`;
    case 'rewrite':
      return `${pct(r.share ?? 0)} went on writing its context to the cache again after the cache expired (${tokensText(r.tokens ?? 0)} tokens).`;
    case 'context':
      return `Its replies read a huge context: ${tokensText(r.tokens ?? 0)} tokens each on average.`;
    case 'loop':
      return `It kept going: ${r.replies ?? 0} replies and ${r.toolCalls ?? 0} tool calls over ${hours(r.workMs ?? 0)} of work.`;
    case 'output':
      return `${pct(r.share ?? 0)} of it is output (${tokensText(r.tokens ?? 0)} tokens).`;
    case 'model':
      return `${pct(r.share ?? 0)} of it ran on ${modelLabel(r.model ?? '')}, a dearer model.`;
  }
}

// ------------------------------------------------------------------ the check

export interface HeavyOptions {
  now?: number;
  /** The sensitivity and floor; the settings' by default. */
  sensitivity?: UsageFlagSensitivity;
  floor?: number;
  /** Include what the transcripts hold beyond the indexer (true in the server). */
  tail?: boolean;
}

export interface HeavyRaised {
  sessionId: string;
  agentId: string | null;
  step: number;
  factor: number;
  notification: RaiseResult | null;
}

/** The sessions to look at: working now, or did something in the last RECENT_MS, on this machine. */
function candidates(db: Db, now: number): Candidate[] {
  return db
    .select({ id: t.sessions.id, projectId: t.sessions.projectId, startedAt: t.sessions.startedAt })
    .from(t.sessions)
    .where(
      and(
        isNotNull(t.sessions.startedAt),
        or(ne(t.sessions.status, 'ended'), gte(t.sessions.updatedAt, now - RECENT_MS)),
        or(sql`${t.sessions.host} IS NULL`, eq(t.sessions.host, HOST)),
      ),
    )
    .all()
    .map((r) => ({ id: r.id, projectId: r.projectId, startedAt: r.startedAt ?? now }));
}

/** What these sessions and their subagents have spent so far, the transcripts' unread ends included. */
function spentSoFar(
  db: Db,
  ids: string[],
  now: number,
  tail: boolean,
): Map<string, { total: SpendTotals; agents: Map<string, SpendTotals> }> {
  const out = new Map<string, { total: SpendTotals; agents: Map<string, SpendTotals> }>();
  if (ids.length === 0) return out;
  const rows = [
    ...db.select().from(t.usageHistory).where(inArray(t.usageHistory.sessionId, ids)).all(),
    ...(tail ? freshSpend(db, ids, now) : []),
  ];
  for (const r of rows) {
    let s = out.get(r.sessionId);
    if (!s) {
      s = { total: noSpendTotals(), agents: new Map() };
      out.set(r.sessionId, s);
    }
    addRow(s.total, r);
    if (r.agentId !== MAIN && r.agentId !== ALL_SUBAGENTS) {
      const a = s.agents.get(r.agentId) ?? noSpendTotals();
      addRow(a, r);
      s.agents.set(r.agentId, a);
    }
  }
  return out;
}

type FlagRow = typeof t.usageFlags.$inferSelect;

/** A session, or one subagent of it, against what is usual for it right now. */
export interface Assessment {
  sessionId: string;
  /** '' for the session as a whole. */
  agentId: string;
  /** The subagent's kind and label; null for the session. */
  kind: string | null;
  label: string | null;
  cost: number;
  workMs: number;
  usual: Baseline;
  step: number;
  factor: number;
}

/**
 * The sessions working now, and those of their subagents that could reach the first step, each
 * against what is usual for it; nothing is written. Sessions without enough history to compare
 * are left out. `sensitivity` picks the steps.
 */
export function assessNow(
  db: Db,
  baselines: Baselines,
  options: { now?: number; tail?: boolean; sensitivity: Exclude<UsageFlagSensitivity, 'off'> },
): { assessed: Assessment[]; working: { id: string; total: SpendTotals }[] } {
  const now = options.now ?? Date.now();
  const steps = STEPS[options.sensitivity];
  const list = candidates(db, now);
  if (list.length === 0) return { assessed: [], working: [] };
  const ids = list.map((c) => c.id);
  const spent = spentSoFar(db, ids, now, options.tail ?? false);
  const kinds = new Map(
    db
      .select()
      .from(t.usageAgents)
      .where(inArray(t.usageAgents.sessionId, ids))
      .all()
      .map((a) => [`${a.sessionId}\0${a.agentId}`, a]),
  );
  const assessed: Assessment[] = [];
  const working: { id: string; total: SpendTotals }[] = [];
  for (const c of list) {
    const s = spent.get(c.id);
    if (!s) continue;
    working.push({ id: c.id, total: s.total });
    const usual = baselines.session(c, now);
    if (usual) {
      assessed.push({
        sessionId: c.id,
        agentId: MAIN,
        kind: null,
        label: null,
        cost: s.total.cost,
        workMs: s.total.workMs,
        usual,
        ...stepOf(s.total.cost, usual.cost, steps),
      });
    }
    for (const [agentId, a] of s.agents) {
      // Only a subagent that could reach the first step is compared: most never come close.
      if (a.cost < steps[0] * baselines.agentFloor) continue;
      const info = kinds.get(`${c.id}\0${agentId}`);
      const kind = info?.kind ?? 'subagent';
      const agentUsual = baselines.agent(kind, info?.startedAt ?? c.startedAt, now);
      if (!agentUsual) continue;
      assessed.push({
        sessionId: c.id,
        agentId,
        kind,
        label: info?.label ?? null,
        cost: a.cost,
        workMs: a.workMs,
        usual: agentUsual,
        ...stepOf(a.cost, agentUsual.cost, steps),
      });
    }
  }
  return { assessed, working };
}

/**
 * Checks the sessions working now and flags those far above usual. A session whose own flag or a
 * subagent's reached a higher step in this sweep gets its Inbox notification raised once, built
 * from everything flagged in it so far (kind heavy-use, one per session and day); a sweep that
 * finds the same steps raises nothing. Returns what was flagged anew.
 */
export function checkHeavy(
  db: Db,
  baselines: Baselines,
  options: HeavyOptions = {},
): HeavyRaised[] {
  const now = options.now ?? Date.now();
  const sensitivity = options.sensitivity ?? getSettings(db).usageFlag ?? 'normal';
  if (sensitivity === 'off') return [];
  const { assessed } = assessNow(db, baselines, { now, tail: options.tail, sensitivity });
  if (assessed.length === 0) return [];
  const flags = new Map<string, FlagRow>(
    db
      .select()
      .from(t.usageFlags)
      .where(inArray(t.usageFlags.sessionId, [...new Set(assessed.map((a) => a.sessionId))]))
      .all()
      .map((f) => [`${f.sessionId}\0${f.agentId}`, f]),
  );
  const stepped: Assessment[] = [];
  for (const a of assessed) {
    const known = flags.get(`${a.sessionId}\0${a.agentId}`) ?? null;
    if (a.step === 0 && !known) continue;
    if (keepFlag(db, a, known, now)) stepped.push(a);
  }
  // Every flag of the sweep is kept before a notification is built, so it tells all of them.
  const notifications = new Map<string, RaiseResult | null>();
  for (const a of stepped) {
    if (!notifications.has(a.sessionId)) {
      notifications.set(a.sessionId, raiseHeavy(db, a.sessionId, now));
    }
  }
  return stepped.map((a) => ({
    sessionId: a.sessionId,
    agentId: a.agentId || null,
    step: a.step,
    factor: a.factor,
    notification: notifications.get(a.sessionId) ?? null,
  }));
}

/**
 * Keeps a check's figures on the flag of a session or subagent (`known`: its row so far) and, when
 * it reached a higher step than before, raises the session's Inbox notification. The step never
 * goes down.
 */
export function recordFlag(
  db: Db,
  a: Assessment,
  known: FlagRow | null,
  now = Date.now(),
): RaiseResult | null {
  return keepFlag(db, a, known, now) ? raiseHeavy(db, a.sessionId, now) : null;
}

/** Writes a check's figures on a flag; true when it reached a higher step than before. */
function keepFlag(db: Db, a: Assessment, known: FlagRow | null, now: number): boolean {
  const before = known?.step ?? 0;
  const row = {
    sessionId: a.sessionId,
    agentId: a.agentId,
    step: Math.max(a.step, before),
    factor: a.factor,
    cost: a.cost,
    usual: a.usual.cost,
    at: a.step > before ? now : (known?.at ?? now),
    checkedAt: now,
  };
  db.insert(t.usageFlags)
    .values(row)
    .onConflictDoUpdate({ target: [t.usageFlags.sessionId, t.usageFlags.agentId], set: row })
    .run();
  return a.step > before;
}

const SEVERITY = ['notice', 'notice', 'warning', 'warning'] as const;

/** One flag of a session as its notification tells it. */
export interface HeavyFlag {
  /** '' for the session as a whole. */
  agentId: string;
  /** The subagent's kind and label; null for the session or when unknown. */
  kind: string | null;
  label: string | null;
  step: number;
  factor: number;
  cost: number;
  usual: number;
}

const times = (factor: number) => `${Math.round(factor)}x`;

/**
 * The words of a session's heavy-use notification, from every flag of it: the session's own first
 * when it is flagged, then its subagents (how many, the heaviest named). The severity is the
 * highest step's, so a subagent's lower step never lowers it.
 */
export function heavyNotice(flags: readonly HeavyFlag[]): {
  title: string;
  body: string;
  severity: 'notice' | 'warning';
} {
  const own = flags.find((f) => f.agentId === MAIN) ?? null;
  const agents = flags
    .filter((f) => f.agentId !== MAIN)
    .sort((a, b) => b.step - a.step || b.factor - a.factor);
  const top = agents[0] ?? null;
  const most = Math.max(0, ...agents.map((a) => a.factor));
  const n = agents.length;
  let title: string;
  if (own) {
    title = `Used ${times(own.factor)} what your sessions usually do`;
    if (n === 1) title += `, and a subagent ${times(most)} usual`;
    if (n > 1) title += `, and ${n} of its subagents up to ${times(most)} usual`;
  } else if (n > 1) {
    title = `${n} subagents used up to ${times(most)} what ones like them usually do`;
  } else {
    title = `A subagent used ${times(most)} what one like it usually does`;
  }
  const parts: string[] = [];
  if (own) {
    parts.push(
      `This session has cost ${usd(own.cost)} at list price so far; usual is ${usd(own.usual)}.`,
    );
  }
  if (top) {
    const which = `${top.kind ?? 'subagent'} subagent${top.label ? ` “${top.label}”` : ''}`;
    const spent = `has cost ${usd(top.cost)} at list price so far; usual for one like it is ${usd(top.usual)}.`;
    parts.push(
      n === 1
        ? `Its ${which} ${spent}`
        : `${n} of its subagents cost far more than ones like them usually do. The heaviest, its ${which}, ${spent}`,
    );
  }
  parts.push('Its usage, and what drives it, is on its page and the Usage page.');
  const step = Math.max(0, ...flags.map((f) => f.step));
  return { title, body: parts.join(' '), severity: SEVERITY[step] ?? 'warning' };
}

/**
 * The session's heavy-use notification, built from every flag of it so far: one per session and
 * day, so a later step of the session or of any subagent folds into it and rewrites it.
 */
function raiseHeavy(db: Db, sessionId: string, now: number): RaiseResult | null {
  const agents = new Map(
    db
      .select()
      .from(t.usageAgents)
      .where(eq(t.usageAgents.sessionId, sessionId))
      .all()
      .map((a) => [a.agentId, a]),
  );
  const flags = db
    .select()
    .from(t.usageFlags)
    .where(eq(t.usageFlags.sessionId, sessionId))
    .all()
    .filter((f) => f.step > 0)
    .map(
      (f): HeavyFlag => ({
        agentId: f.agentId,
        kind: f.agentId === MAIN ? null : (agents.get(f.agentId)?.kind ?? null),
        label: f.agentId === MAIN ? null : (agents.get(f.agentId)?.label ?? null),
        step: f.step,
        factor: f.factor,
        cost: f.cost,
        usual: f.usual,
      }),
    );
  if (flags.length === 0) return null;
  try {
    return raiseNotification(
      db,
      {
        kind: 'heavy-use',
        ...heavyNotice(flags),
        about: { type: 'session', id: sessionId },
        key: `heavy-use:${sessionId}:${dayKey(now)}`,
      },
      { now },
    );
  } catch (error) {
    console.error('vitrine: a notification could not be raised:', error);
    return null;
  }
}

/** The flag of one session (its highest step, the session's or a subagent's), for its page. */
export function heavyOf(db: Db, sessionId: string): HeavyMark | null {
  const rows = db.select().from(t.usageFlags).where(eq(t.usageFlags.sessionId, sessionId)).all();
  let best: (typeof rows)[number] | null = null;
  for (const r of rows)
    if (!best || r.step > best.step || (r.step === best.step && r.factor > best.factor)) best = r;
  return best ? { factor: best.factor, step: best.step, agentId: best.agentId || null } : null;
}
