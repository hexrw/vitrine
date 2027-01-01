// What the person decided in Claude Code, and what a waiting session waits
// on, read back for the API. Both come from the transcript (see extract.ts):
// questions (AskUserQuestion) with their answers, plans (ExitPlanMode),
// permission prompts the person answered, and interrupts. What a session
// waits on right now joins Claude Code's live status (waitingFor, from its
// session file) with the tool calls the transcript shows without a result.
import { and, count, desc, eq, inArray, max, sql } from 'drizzle-orm';
import { waitsOnRefusal } from '../shared/refusal.ts';
import type {
  AskedQuestion,
  DecisionCount,
  DecisionKind,
  DecisionOutcome,
  HumanDecision,
  NeedsBrief,
  NeedsKind,
  NeedsYou,
  TimelineEntry,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { type CarryState, loadState, type StoredQuestion } from './extract.ts';
import { clip } from './redact.ts';
import * as t from './schema.ts';

type DecisionRow = typeof t.activityDecisions.$inferSelect;

const KINDS = new Set<string>(['question', 'plan', 'permission', 'interrupt']);
const OUTCOMES = new Set<string>([
  'answered',
  'approved',
  'rejected',
  'interrupted',
  'pending',
  'unanswered',
]);

interface Detail {
  action?: string | null;
  feedback?: string | null;
  questions?: StoredQuestion[] | null;
  answers?: Record<string, string> | null;
  notes?: Record<string, string> | null;
  plan?: string | null;
}

function detailOf(json: string | null): Detail {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Detail) : {};
  } catch {
    return {};
  }
}

function questionsOf(detail: Detail): AskedQuestion[] {
  const answers = detail.answers ?? {};
  const notes = detail.notes ?? {};
  return (Array.isArray(detail.questions) ? detail.questions : []).map((q) => ({
    question: q.question,
    header: q.header ?? null,
    multiSelect: q.multiSelect === true,
    options: Array.isArray(q.options) ? q.options : [],
    answer: answers[q.question] ?? null,
    notes: notes[q.question] ?? null,
  }));
}

/** A tool call without a result, with the transcript (main: null) it is in. */
export interface OpenCall {
  id: string;
  tool: string;
  at: number;
  action: string | null;
  agentId: string | null;
}

/** Tool calls the session's transcripts show without a result yet, oldest first. */
export function openCalls(db: Db, sessionId: string): OpenCall[] {
  const calls: OpenCall[] = [];
  for (const row of db
    .select({ agentId: t.transcripts.agentId, state: t.transcripts.state })
    .from(t.transcripts)
    .where(eq(t.transcripts.sessionId, sessionId))
    .all()) {
    const state: CarryState = loadState(row.state);
    if (!Array.isArray(state.calls)) continue;
    for (const call of state.calls) {
      if (!Array.isArray(call) || typeof call[0] !== 'string' || typeof call[1] !== 'string')
        continue;
      calls.push({
        id: call[0],
        tool: call[1],
        at: typeof call[2] === 'number' ? call[2] : 0,
        action: typeof call[3] === 'string' ? call[3] : null,
        agentId: row.agentId,
      });
    }
  }
  return calls.sort((a, b) => a.at - b.at);
}

export interface SessionState {
  id: string;
  status: string | null;
  waitingFor: string | null;
  statusAt?: number | null;
}

function toDecision(row: DecisionRow, open: Set<string>, live: boolean): HumanDecision {
  const detail = detailOf(row.detail);
  let outcome = (OUTCOMES.has(row.outcome) ? row.outcome : 'pending') as DecisionOutcome;
  // Still asked only while the call is open in a live session.
  if (outcome === 'pending' && !(live && open.has(row.key))) outcome = 'unanswered';
  return {
    id: row.id,
    kind: (KINDS.has(row.kind) ? row.kind : 'permission') as DecisionKind,
    outcome,
    askedAt: row.askedAt,
    at: outcome === 'unanswered' ? null : row.at,
    text: row.text,
    questions: questionsOf(detail),
    plan: detail.plan ?? null,
    tool: row.tool,
    action: detail.action ?? null,
    feedback: detail.feedback ?? null,
    bySubagent: row.agentId !== null,
  };
}

const MAX_DECISIONS = 200;

/** The person's decisions, newest first. */
export function sessionDecisions(
  db: Db,
  session: SessionState,
  limit = MAX_DECISIONS,
): HumanDecision[] {
  const open = new Set(openCalls(db, session.id).map((c) => c.id));
  const live = session.status !== null && session.status !== 'ended';
  return db
    .select()
    .from(t.activityDecisions)
    .where(eq(t.activityDecisions.sessionId, session.id))
    .orderBy(
      desc(sql`coalesce(${t.activityDecisions.at}, ${t.activityDecisions.askedAt})`),
      desc(t.activityDecisions.id),
    )
    .limit(limit)
    .all()
    .map((row) => toDecision(row, open, live));
}

/** Decisions as timeline entries: when decided, or when asked while still open. */
export function decisionTimeline(db: Db, session: SessionState): TimelineEntry[] {
  return sessionDecisions(db, session, 1000).map((d) => ({
    at: d.at ?? d.askedAt ?? 0,
    kind: 'decision',
    text: d.text ?? d.feedback,
    ref: String(d.id),
    status: null,
    runs: 1,
    durationMs: null,
    bySubagent: d.bySubagent,
    itemKind: null,
    decision: { kind: d.kind, outcome: d.outcome },
  }));
}

const BRIEF = 160;

/** What a waiting session waits on; null when it is not waiting. */
export function needsYou(db: Db, session: SessionState): NeedsYou | null {
  if (session.status !== 'waiting') return null;
  const calls = openCalls(db, session.id);
  const asks = calls.length
    ? db
        .select()
        .from(t.activityDecisions)
        .where(
          and(
            eq(t.activityDecisions.sessionId, session.id),
            inArray(
              t.activityDecisions.key,
              calls.map((c) => c.id),
            ),
            eq(t.activityDecisions.outcome, 'pending'),
          ),
        )
        .all()
    : [];
  const byKey = new Map(asks.map((a) => [a.key, a]));
  const newest = calls.at(-1) ?? null;
  const ask = [...calls].reverse().find((c) => byKey.has(c.id));
  const row = ask ? byKey.get(ask.id) : undefined;
  const waitingFor = session.waitingFor;
  const base = {
    waitingFor,
    since: session.statusAt ?? row?.askedAt ?? newest?.at ?? null,
    questions: [] as AskedQuestion[],
    plan: null as string | null,
    tool: null as string | null,
    action: null as string | null,
  };
  const make = (kind: NeedsKind, text: string, extra: Partial<NeedsYou> = {}): NeedsYou => ({
    ...base,
    kind,
    text: clip(text, BRIEF),
    ...extra,
  });
  // Not a call the transcript shows open: that one the refusal took back.
  if (waitingFor && waitsOnRefusal(waitingFor)) return make('dialog', waitingFor);
  if (waitingFor === 'dialog open') return make('dialog', 'A Claude Code dialog is open');
  if (row && ask) {
    const detail = detailOf(row.detail);
    if (row.kind === 'question') {
      return make('question', row.text ?? 'Claude asks a question', {
        questions: questionsOf(detail),
        tool: row.tool,
      });
    }
    if (row.kind === 'plan') {
      return make('plan', row.text ? `Plan: ${row.text}` : 'A plan awaits approval', {
        plan: detail.plan ?? null,
        tool: row.tool,
      });
    }
  }
  const call = { tool: newest?.tool ?? null, action: newest?.action ?? null };
  const described = call.tool ? `${call.tool}${call.action ? `: ${call.action}` : ''}` : null;
  if (waitingFor === 'sandbox request') {
    return make('permission', 'A sandboxed command needs network access', call);
  }
  if (waitingFor === 'input needed') {
    // A dialog the transcript does not show: a review's findings, an MCP form...
    return make('input', 'Claude Code is waiting for your input', call);
  }
  return make('permission', described ?? 'Waiting for permission', call);
}

/** Outcomes of a decision the person actually made. */
const MADE = ['answered', 'approved', 'rejected', 'interrupted'];

/** The decisions the person made per session (all sessions, or those named), with the latest's time. */
export function decisionCounts(db: Db, ids?: string[]): Map<string, DecisionCount> {
  const out = new Map<string, DecisionCount>();
  if (ids && ids.length === 0) return out;
  const rows = db
    .select({
      sessionId: t.activityDecisions.sessionId,
      n: count(),
      lastAt: max(t.activityDecisions.at),
    })
    .from(t.activityDecisions)
    .where(
      and(
        inArray(t.activityDecisions.outcome, MADE),
        ids ? inArray(t.activityDecisions.sessionId, ids) : undefined,
      ),
    )
    .groupBy(t.activityDecisions.sessionId)
    .all();
  for (const row of rows) out.set(row.sessionId, { count: row.n, lastAt: row.lastAt ?? null });
  return out;
}

/** The card's line for each waiting session. */
export function needsBriefs(db: Db, sessions: SessionState[]): Map<string, NeedsBrief> {
  const out = new Map<string, NeedsBrief>();
  for (const session of sessions) {
    const needs = needsYou(db, session);
    if (needs) out.set(session.id, { kind: needs.kind, text: needs.text, since: needs.since });
  }
  return out;
}
