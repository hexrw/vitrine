// The day view: for each day of a range, the sessions that did something and
// what happened, in order across projects. Built from the per-day activity
// tables, the activity timeline (prompts, commits, pull requests, checks),
// the person's decisions, published items and work record changes.
import { and, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import {
  type CheckStatus,
  type Day,
  type DaySession,
  type DaysResponse,
  type DecisionKind,
  type DecisionOutcome,
  ITEM_KINDS,
  type ItemKind,
  type Milestone,
  type MilestoneKind,
  type MilestoneThumb,
  RECORD_KINDS,
  type RecordKind,
  type SessionStatus,
} from '../shared/types.ts';
import { dayOf, daysBetween, nextDay, startOfDay } from './calendar.ts';
import type { Db } from './db.ts';
import { givenTitles } from './given-titles.ts';
import { clip } from './redact.ts';
import * as t from './schema.ts';

/** Milestones per day, at most. */
export const MAX_MILESTONES = 400;
export const MAX_RANGE_DAYS = 31;

const EVENT_KINDS = ['prompt', 'commit', 'pr', 'test', 'build', 'check'] as const;
const STATUSES = new Set<string>(['passed', 'failed', 'unknown']);
const SESSION_STATUSES = new Set<string>(['busy', 'waiting', 'idle', 'ended']);
const DECISION_KINDS = new Set<string>(['question', 'plan', 'permission', 'interrupt']);

const oneLine = (text: string | null, max = 240) =>
  text ? clip(text.replace(/\s+/g, ' ').trim(), max) : null;

function milestone(
  m: Partial<Milestone> & Pick<Milestone, 'at' | 'sessionId' | 'kind'>,
): Milestone {
  return {
    text: null,
    ref: null,
    status: null,
    itemKind: null,
    recordKind: null,
    recordState: null,
    decision: null,
    thumb: null,
    ...m,
  };
}

interface PictureRow {
  kind: string;
  objectKey: string | null;
  posterKey: string | null;
  thumbKey: string | null;
  width: number | null;
  height: number | null;
  thumbWidth: number | null;
  thumbHeight: number | null;
}

/** What a card shows of an item: an image's thumbnail (or itself), a video's poster. */
function thumbOf(row: PictureRow): MilestoneThumb | null {
  if (row.kind === 'image' && row.thumbKey) {
    return { key: row.thumbKey, width: row.thumbWidth, height: row.thumbHeight };
  }
  if (row.kind === 'image' && row.objectKey) {
    return { key: row.objectKey, width: row.width, height: row.height };
  }
  if (row.kind === 'video' && row.posterKey) {
    return { key: row.posterKey, width: row.width, height: row.height };
  }
  return null;
}

/** Keeps a day's milestones under the cap: prompts after each session's first go first, then the newest. */
function capped(all: Milestone[]): { milestones: Milestone[]; omitted: number } {
  all.sort((a, b) => a.at - b.at);
  if (all.length <= MAX_MILESTONES) return { milestones: all, omitted: 0 };
  // A session's start milestone is its first prompt.
  const firstPrompt = new Set(all.filter((m) => m.kind === 'start').map((m) => m.sessionId));
  const kept = all.filter((m) => {
    if (m.kind !== 'prompt') return true;
    if (firstPrompt.has(m.sessionId)) return false;
    firstPrompt.add(m.sessionId);
    return true;
  });
  const milestones = kept.slice(0, MAX_MILESTONES);
  return { milestones, omitted: all.length - milestones.length };
}

/** Every day from `from` to `to` (both local YYYY-MM-DD, at most 31 days apart). */
export function dayView(db: Db, from: string, to: string): DaysResponse {
  const days = daysBetween(from, to, MAX_RANGE_DAYS) ?? [];
  const start = startOfDay(from) ?? 0;
  const end = startOfDay(nextDay(to)) ?? start;
  const dayRows = db
    .select()
    .from(t.activityDays)
    .where(and(gte(t.activityDays.day, from), lte(t.activityDays.day, to)))
    .all();
  const usageRows = db
    .select()
    .from(t.activityUsage)
    .where(and(gte(t.activityUsage.day, from), lte(t.activityUsage.day, to)))
    .all();
  const events = db
    .select()
    .from(t.activityEvents)
    .where(
      and(
        gte(t.activityEvents.at, start),
        lt(t.activityEvents.at, end),
        inArray(t.activityEvents.kind, [...EVENT_KINDS]),
      ),
    )
    .all();
  const when = sql<number>`coalesce(${t.activityDecisions.at}, ${t.activityDecisions.askedAt})`;
  const decisions = db
    .select()
    .from(t.activityDecisions)
    .where(and(gte(when, start), lt(when, end)))
    .all();
  const items = db
    .select({
      id: t.items.id,
      sessionId: t.items.sessionId,
      kind: t.items.kind,
      title: t.items.title,
      createdAt: t.items.createdAt,
      objectKey: t.items.objectKey,
      posterKey: t.items.posterKey,
      thumbKey: t.items.thumbKey,
      width: t.items.width,
      height: t.items.height,
      thumbWidth: t.items.thumbWidth,
      thumbHeight: t.items.thumbHeight,
    })
    .from(t.items)
    .where(
      and(isNull(t.items.trashedAt), gte(t.items.createdAt, start), lt(t.items.createdAt, end)),
    )
    .all();
  const records = db
    .select()
    .from(t.workRecords)
    .where(
      or(
        and(gte(t.workRecords.createdAt, start), lt(t.workRecords.createdAt, end)),
        and(gte(t.workRecords.closedAt, start), lt(t.workRecords.closedAt, end)),
      ),
    )
    .all();

  const ids = [
    ...new Set([
      ...dayRows.map((r) => r.sessionId),
      ...usageRows.map((r) => r.sessionId),
      ...events.map((r) => r.sessionId),
      ...decisions.map((r) => r.sessionId),
      ...items.map((r) => r.sessionId),
      ...records.map((r) => r.sessionId),
    ]),
  ];
  const sessions = new Map(
    (ids.length ? db.select().from(t.sessions).where(inArray(t.sessions.id, ids)).all() : []).map(
      (s) => [s.id, s],
    ),
  );
  const facts = new Map(
    (ids.length
      ? db
          .select({
            sessionId: t.activity.sessionId,
            firstPrompt: t.activity.firstPrompt,
            firstPromptAt: t.activity.firstPromptAt,
          })
          .from(t.activity)
          .where(inArray(t.activity.sessionId, ids))
          .all()
      : []
    ).map((a) => [a.sessionId, a]),
  );

  const perDay = new Map<string, { sessions: Map<string, DaySession>; milestones: Milestone[] }>(
    days.map((d) => [d, { sessions: new Map(), milestones: [] }]),
  );
  const given = givenTitles(db, [...sessions.keys()]);
  const card = (day: string, sessionId: string): DaySession | null => {
    const bucket = perDay.get(day);
    const s = sessions.get(sessionId);
    if (!bucket || !s) return null;
    let c = bucket.sessions.get(sessionId);
    if (!c) {
      c = {
        sessionId,
        name: s.name,
        givenTitle: given.get(sessionId) ?? null,
        projectId: s.projectId,
        project: s.project,
        status: (SESSION_STATUSES.has(s.status ?? '') ? s.status : 'idle') as SessionStatus,
        firstPrompt: oneLine(facts.get(sessionId)?.firstPrompt ?? null),
        firstAt: null,
        lastAt: null,
        workMs: 0,
        activeMs: 0,
        agentMs: 0,
        prompts: 0,
        commits: 0,
        items: 0,
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
      bucket.sessions.set(sessionId, c);
    }
    return c;
  };
  const seen = (c: DaySession, at: number) => {
    c.firstAt = c.firstAt === null ? at : Math.min(c.firstAt, at);
    c.lastAt = c.lastAt === null ? at : Math.max(c.lastAt, at);
  };
  const add = (m: Milestone) => {
    const day = dayOf(m.at);
    const c = card(day, m.sessionId);
    if (!c) return;
    seen(c, m.at);
    perDay.get(day)?.milestones.push(m);
  };

  for (const r of dayRows) {
    const c = card(r.day, r.sessionId);
    if (!c) continue;
    c.workMs += r.workMs;
    c.activeMs += r.activeMs;
    c.agentMs = (c.agentMs ?? 0) + r.agentMs;
    c.prompts += r.prompts;
    if (r.firstAt !== null) seen(c, r.firstAt);
    if (r.lastAt !== null) seen(c, r.lastAt);
  }
  for (const r of usageRows) {
    const c = card(r.day, r.sessionId);
    if (!c) continue;
    c.tokens.input += r.input;
    c.tokens.output += r.output;
    c.tokens.cacheRead += r.cacheRead;
    c.tokens.cacheWrite += r.cacheWrite;
  }
  for (const [sessionId, f] of facts) {
    if (f.firstPromptAt !== null && f.firstPromptAt >= start && f.firstPromptAt < end) {
      add(
        milestone({ at: f.firstPromptAt, sessionId, kind: 'start', text: oneLine(f.firstPrompt) }),
      );
    }
  }
  for (const e of events) {
    if (e.kind === 'prompt' && e.at === facts.get(e.sessionId)?.firstPromptAt) continue;
    const check = e.kind === 'test' || e.kind === 'build' || e.kind === 'check';
    add(
      milestone({
        at: e.at,
        sessionId: e.sessionId,
        kind: e.kind as MilestoneKind,
        text: e.text,
        ref: e.ref,
        status: check && e.status && STATUSES.has(e.status) ? (e.status as CheckStatus) : null,
      }),
    );
    if (e.kind === 'commit') {
      const c = card(dayOf(e.at), e.sessionId);
      if (c) c.commits++;
    }
  }
  for (const d of decisions) {
    const at = d.at ?? d.askedAt;
    if (at === null || !DECISION_KINDS.has(d.kind)) continue;
    add(
      milestone({
        at,
        sessionId: d.sessionId,
        kind: 'decision',
        text: d.text,
        ref: String(d.id),
        decision: { kind: d.kind as DecisionKind, outcome: d.outcome as DecisionOutcome },
      }),
    );
  }
  for (const item of items) {
    if (item.createdAt === null) continue;
    const kind = ITEM_KINDS.find((k) => k === item.kind) ?? 'file';
    add(
      milestone({
        at: item.createdAt,
        sessionId: item.sessionId,
        kind: 'item',
        text: item.title,
        ref: String(item.id),
        itemKind: kind satisfies ItemKind,
        thumb: thumbOf(item),
      }),
    );
    const c = card(dayOf(item.createdAt), item.sessionId);
    if (c) c.items++;
  }
  for (const r of records) {
    const recordKind = RECORD_KINDS.find((k) => k === r.kind) as RecordKind | undefined;
    if (!recordKind) continue;
    const base = {
      sessionId: r.sessionId,
      kind: 'record' as const,
      text: oneLine(r.text, 300),
      ref: r.id,
      recordKind,
    };
    if (r.createdAt >= start && r.createdAt < end) add(milestone({ ...base, at: r.createdAt }));
    if (
      r.closedAt !== null &&
      r.closedAt >= start &&
      r.closedAt < end &&
      r.closedAt !== r.createdAt
    ) {
      add(milestone({ ...base, at: r.closedAt, recordState: r.state }));
    }
  }

  return {
    from,
    to,
    days: days.map((day): Day => {
      const bucket = perDay.get(day) ?? { sessions: new Map(), milestones: [] };
      const list = [...bucket.sessions.values()].sort(
        (a, b) =>
          b.workMs - a.workMs || b.activeMs - a.activeMs || (a.firstAt ?? 0) - (b.firstAt ?? 0),
      );
      return {
        day,
        sessions: list,
        ...capped(bucket.milestones),
        workMs: list.reduce((n, s) => n + s.workMs, 0),
        activeMs: list.reduce((n, s) => n + s.activeMs, 0),
        agentMs: list.reduce((n, s) => n + (s.agentMs ?? 0), 0),
      };
    }),
    now: Date.now(),
  };
}
