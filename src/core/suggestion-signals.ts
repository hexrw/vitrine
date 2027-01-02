// Vitrine's own suggestions, without a model (docs/improvements.md, "Vitrine's own suggestions"):
// signals the store and the machine already hold, filed as suggestions from Vitrine. Run by the
// server's hourly housekeeping. A signal is filed once: never again while any suggestion with the
// same target, project and words exists, whatever its state, so a withdrawn or rejected one stays
// gone.
//   - Heavy use: the same subagent kind flagged heavy (usage_flags) in 3 sessions of a project
//     within 7 days; target that project.
//   - Auto memories: the same feedback memory (by its name) in 2 projects' auto memory
//     (<claude>/projects/*/memory/*.md, read only); target the global instructions.
// A lesson a long-living session saw a third time is asked about too (proposeRepeatedLessons): kept
// as one for its project, it reaches the other sessions without an instruction file, so it waits as a
// lesson to share (src/core/long/share.ts), also while Improvements are off.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, gte, ne } from 'drizzle-orm';
import { SUGGEST_FROM } from '../shared/long-facts.ts';
import type { Db } from './db.ts';
import { LongError } from './long/memory.ts';
import { inUse, proposeShare } from './long/share.ts';
import { claudeDir } from './paths.ts';
import { DAY } from './schedule.ts';
import * as t from './schema.ts';
import {
  createSuggestion,
  improvementsOn,
  type NewSuggestion,
  normalized,
  type SuggestionRow,
  suggestionRefusal,
  TEXT_MAX,
  WHAT_MAX,
  WHY_MAX,
} from './suggestions.ts';

export const SIGNAL_DAYS = 7;
export const HEAVY_SESSIONS = 3;
export const MEMORY_PROJECTS = 2;
/** At most this many are filed by one run. */
export const PER_SCAN = 5;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const fromVitrine = (
  s: Pick<NewSuggestion, 'target' | 'text' | 'what' | 'why'> & Partial<NewSuggestion>,
): NewSuggestion => ({
  source: 'vitrine',
  ...s,
  text: clip(s.text, TEXT_MAX),
  what: clip(s.what, WHAT_MAX),
  why: s.why ? clip(s.why, WHY_MAX) : null,
});

/** Subagent kinds flagged heavy in at least HEAVY_SESSIONS sessions of one project. */
export function heavySignals(db: Db, now: number): NewSuggestion[] {
  const rows = db
    .select({
      sessionId: t.usageFlags.sessionId,
      kind: t.usageAgents.kind,
      projectId: t.sessions.projectId,
    })
    .from(t.usageFlags)
    .innerJoin(
      t.usageAgents,
      and(
        eq(t.usageAgents.sessionId, t.usageFlags.sessionId),
        eq(t.usageAgents.agentId, t.usageFlags.agentId),
      ),
    )
    .innerJoin(t.sessions, eq(t.sessions.id, t.usageFlags.sessionId))
    .where(and(ne(t.usageFlags.agentId, ''), gte(t.usageFlags.at, now - SIGNAL_DAYS * DAY)))
    .all();
  const groups = new Map<string, { projectId: string; kind: string; sessions: Set<string> }>();
  for (const r of rows) {
    if (!r.projectId || !r.kind) continue;
    const key = `${r.projectId}\0${r.kind}`;
    const group = groups.get(key) ?? {
      projectId: r.projectId,
      kind: r.kind,
      sessions: new Set<string>(),
    };
    group.sessions.add(r.sessionId);
    groups.set(key, group);
  }
  return [...groups.values()]
    .filter((g) => g.sessions.size >= HEAVY_SESSIONS)
    .sort((a, b) => b.sessions.size - a.sessions.size || a.kind.localeCompare(b.kind))
    .map((g) =>
      fromVitrine({
        target: 'project',
        projectId: g.projectId,
        text:
          `Give ${g.kind} subagents a narrow brief and a scope they can finish in one go; use a ` +
          'cheaper model for them where the work is mechanical.',
        what: `${g.kind} subagents were flagged as heavy use in ${g.sessions.size} sessions of this project within ${SIGNAL_DAYS} days`,
        why: 'The same kind of subagent ran far over its usual cost in several sessions',
        from: ['cost'],
      }),
    );
}

export interface FeedbackMemory {
  /** The memory's project folder under <claude>/projects. */
  project: string;
  name: string;
  description: string;
}

/** The value of a `key: value` line in a frontmatter block, quotes taken off. */
function field(block: string, key: string): string | null {
  const m = block.match(new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, 'm'));
  return m?.[1] ? m[1].replace(/^(["'])(.*)\1$/, '$2').trim() || null : null;
}

/** The feedback memories in every project's auto memory, read only. */
export function feedbackMemories(dir = join(claudeDir(), 'projects')): FeedbackMemory[] {
  const out: FeedbackMemory[] = [];
  let projects: string[];
  try {
    projects = readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const project of projects) {
    let files: string[];
    try {
      files = readdirSync(join(dir, project, 'memory')).filter(
        (f) => f.endsWith('.md') && f !== 'MEMORY.md',
      );
    } catch {
      continue;
    }
    for (const file of files.sort()) {
      let text: string;
      try {
        text = readFileSync(join(dir, project, 'memory', file), 'utf8');
      } catch {
        continue;
      }
      const block = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
      if (!block || field(block, 'type') !== 'feedback') continue;
      const name = field(block, 'name');
      const description = field(block, 'description');
      if (name && description) out.push({ project, name, description });
    }
  }
  return out;
}

/** The same feedback memory in at least MEMORY_PROJECTS projects: a candidate for the global file. */
export function memorySignals(memories: readonly FeedbackMemory[]): NewSuggestion[] {
  const byName = new Map<string, FeedbackMemory[]>();
  for (const m of memories) {
    const key = m.name.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), m]);
  }
  const out: NewSuggestion[] = [];
  for (const list of byName.values()) {
    const projects = [...new Set(list.map((m) => m.project))];
    const first = list[0];
    if (!first || projects.length < MEMORY_PROJECTS) continue;
    out.push(
      fromVitrine({
        target: 'global',
        text: first.description,
        what: `The feedback memory "${first.name}" is in the auto memory of ${projects.length} projects`,
        why: `Kept by sessions of ${projects.length} projects (${projects.join(', ')}), so it holds beyond one`,
        from: ['repeat'],
      }),
    );
  }
  return out;
}

const keyOf = (s: {
  target: string;
  scope?: string | null;
  projectId?: string | null;
  text: string;
}) => `${s.target}\0${s.scope ?? ''}\0${s.projectId ?? ''}\0${normalized(s.text)}`;

/**
 * Proposes each lesson that was seen a third time to its owner: keep it for the whole project? Once:
 * one they turned down is not asked about again. How many it proposed.
 */
export function proposeRepeatedLessons(db: Db, now: number): number {
  const l = t.longLessons;
  const rows = db
    .select()
    .from(l)
    .where(and(eq(l.state, 'kept'), eq(l.scope, 'session'), gte(l.count, SUGGEST_FROM)))
    .all();
  let proposed = 0;
  for (const row of rows) {
    const memory = inUse(db, row.memoryId);
    if (!memory) continue;
    const times = row.count === 3 ? 'a third time' : `${row.count} times`;
    try {
      proposeShare(
        db,
        memory,
        row,
        { by: 'vitrine', why: `This came up ${times}: keep it as a lesson for the whole project?` },
        now,
      );
      proposed++;
    } catch (error) {
      // Of no project, turned down, or enough wait already.
      if (!(error instanceof LongError)) throw error;
    }
  }
  return proposed;
}

/** Files what the signals say that no suggestion says yet; at most PER_SCAN. */
export function fileVitrineSuggestions(
  db: Db,
  now: number,
  { memoryDir }: { memoryDir?: string } = {},
): SuggestionRow[] {
  if (!improvementsOn(db)) return [];
  const candidates = [...heavySignals(db, now), ...memorySignals(feedbackMemories(memoryDir))];
  if (candidates.length === 0) return [];
  const known = new Set(
    db
      .select({
        target: t.suggestions.target,
        scope: t.suggestions.scope,
        projectId: t.suggestions.projectId,
        text: t.suggestions.text,
      })
      .from(t.suggestions)
      .all()
      .map(keyOf),
  );
  const filed: SuggestionRow[] = [];
  for (const s of candidates) {
    if (filed.length >= PER_SCAN) break;
    if (known.has(keyOf(s)) || suggestionRefusal(db, s, now)) continue;
    filed.push(createSuggestion(db, s, now));
    known.add(keyOf(s));
  }
  return filed;
}
