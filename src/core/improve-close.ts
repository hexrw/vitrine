// Closing the improvement loop (docs/improvements.md, "Closing the loop"), with no model: did an
// applied rule help (its problem coming back after it, counted), what it costs (its tokens times
// the requests a day that load its file, at the price table's cache-read price), each file against
// its size budget (src/shared/improve-budgets.ts), and which loop-added rules a prune batch looks
// at again. Only rules the loop applied (improve_applies) are ever counted or pruned: a rule the
// owner wrote by hand has no record here and is never part of it.
//
// Matching, for a rule applied at time T: a later suggestion (filed after T, not withdrawn, not a
// prune batch's own) counts against it when it carries the same topic key (once reviewed), runs a
// command with the same head as a command behind the rule (`git push`, `npm run`), or quotes the
// rule as the one it replaces; for a project's file, only that project's suggestions count. Vitrine's
// heavy-use signal behind a rule counts each session of that project flagged for the same subagent
// kind after T.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { and, desc, eq, gt, gte, inArray, isNull, lt, ne } from 'drizzle-orm';
import {
  type BudgetKind,
  budgetUse,
  FILE_BUDGETS,
  PRUNE_EVERY_DAYS,
  REVIEW_DAYS,
  tokensOf,
  WARN_SHARE,
} from '../shared/improve-budgets.ts';
import type {
  ImproveCost,
  ImproveFileBudget,
  ImproveHold,
  ImproveNotFollowed,
  ImproveRecurrence,
  ImproveRuleEntry,
} from '../shared/types.ts';
import { dayOf } from './calendar.ts';
import { atomic, type Db } from './db.ts';
import { type ApplyRow, MAX_APPLY_BYTES, shortPath, skillBody } from './improve-apply.ts';
import { costOf } from './prices.ts';
import { capHold, type ReviewDecision, type ReviewFacts } from './review-schedule.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { daysBefore } from './spend.ts';
import { BATCH_MAX, newRunId, REVIEW_MODEL, type RunRow, runningRun } from './suggestion-review.ts';
import { improvementsOn, newSuggestionId, parseDraft, type SuggestionRow } from './suggestions.ts';

const DAY_MS = 86_400_000;
/** The usage history's days a load rate is read from. */
export const LOAD_DAYS = 14;
/** At most this many applied rules and "not followed" rules go to a review run as evidence. */
export const EVIDENCE_MAX = 10;
/** A rule's text on the page and in the evidence, clipped. */
const RULE_CLIP = 300;
const EVIDENCE_CLIP = 120;
/** A quoted rule this short is too vague to match on. */
const QUOTE_MIN = 12;

/** What a prune batch's suggestion says it is: the start of its `what`, never a session's. */
export const PRUNE_WHAT = 'Loop-added rule past its review date';
export const PRUNE_TEXT = 'Keep, merge, shorten, move or remove this rule the loop added.';
export const PRUNE_OFF =
  'Pruning is off: turn on Prune loop-added rules in Settings, under Improvements.';
export const NOTHING_TO_PRUNE = 'No loop-added rule is past its review date.';

/** The setting improvePrune, only while improvements are on. Off by default. */
export const pruneOn = (db: Db): boolean =>
  improvementsOn(db) && getSettings(db).improvePrune === true;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const isPruneRow = (r: Pick<SuggestionRow, 'source' | 'what'>) =>
  r.source === 'vitrine' && r.what.startsWith(PRUNE_WHAT);

// ------------------------------------------------------------------ signatures

/**
 * A command's head: its program and, when the next word is not a flag or a path, that word too
 * (`git push`, `npm run`, `bunx biome`); leading variable assignments and sudo left out.
 */
export function commandHead(cmd: string): string | null {
  const words = cmd.trim().split(/\s+/).filter(Boolean);
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] ?? '')) words.shift();
  if (words[0] === 'sudo') words.shift();
  const program = words[0]?.split('/').pop()?.toLowerCase();
  if (!program) return null;
  const next = words[1]?.toLowerCase();
  return next && /^[a-z][\w:.-]*$/.test(next) ? `${program} ${next}` : program;
}

const HEAVY = /^(.+?) subagents were flagged as heavy use/;

/** What a rule's suggestions leave as its evidence signature: command heads, heavy-use kinds. */
export interface Signature {
  cmds: Set<string>;
  /** Vitrine's heavy-use signal: the subagent kind, in the suggestion's project. */
  heavy: { projectId: string; kind: string }[];
}

export function signatureOf(rows: readonly SuggestionRow[]): Signature {
  const cmds = new Set<string>();
  const heavy: Signature['heavy'] = [];
  for (const r of rows) {
    const head = r.cmd ? commandHead(r.cmd) : null;
    if (head) cmds.add(head);
    const m = r.source === 'vitrine' ? HEAVY.exec(r.what) : null;
    if (m?.[1] && r.projectId) heavy.push({ projectId: r.projectId, kind: m[1] });
  }
  return { cmds, heavy };
}

// ------------------------------------------------------------------ the rules

/** A rule the loop applied that still stands: its apply, its suggestion and those merged in. */
export interface LoopRule {
  apply: ApplyRow;
  lead: SuggestionRow;
  group: SuggestionRow[];
  /** The text as placed, trimmed. */
  text: string;
}

/**
 * The rules the loop applied and nothing took out: an apply not undone that added text, which no
 * newer apply replaced, and which its file still holds (when the file can be read).
 */
export function loopRules(db: Db, read: (path: string) => string | null = readText): LoopRule[] {
  const applies = db
    .select()
    .from(t.improveApplies)
    .where(isNull(t.improveApplies.undoneAt))
    .orderBy(desc(t.improveApplies.appliedAt), desc(t.improveApplies.id))
    .all();
  if (applies.length === 0) return [];
  const ids = [...new Set(applies.map((a) => a.suggestionId))];
  const rows = db.select().from(t.suggestions).where(inArray(t.suggestions.id, ids)).all();
  const merged = db
    .select()
    .from(t.suggestions)
    .where(inArray(t.suggestions.mergedInto, ids))
    .all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const files = new Map<string, string | null>();
  const fileOf = (path: string) => {
    if (!files.has(path)) files.set(path, read(path));
    return files.get(path) ?? null;
  };
  const out: LoopRule[] = [];
  for (const a of applies) {
    const text = a.added.trim();
    const lead = byId.get(a.suggestionId);
    if (!text || !lead) continue;
    // A newer apply in the same place that replaced it (a prune's shorten or remove).
    const replaced = applies.some(
      (b) =>
        b.appliedAt > a.appliedAt &&
        (b.path ?? b.sectionId) === (a.path ?? a.sectionId) &&
        (b.removed ?? '').includes(text),
    );
    if (replaced) continue;
    if (a.path) {
      const now = fileOf(a.path);
      if (now !== null && !now.includes(text)) continue;
    }
    out.push({
      apply: a,
      lead,
      group: [lead, ...merged.filter((m) => m.mergedInto === lead.id)],
      text,
    });
  }
  return out;
}

/** A file's text, or null when it cannot be read or is too large. */
export function readText(path: string): string | null {
  try {
    if (statSync(path).size > MAX_APPLY_BYTES) return null;
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ did it help

/** The suggestions filed after `since` that may count against a rule. */
function laterSuggestions(db: Db, since: number): SuggestionRow[] {
  return db
    .select()
    .from(t.suggestions)
    .where(and(gt(t.suggestions.createdAt, since), ne(t.suggestions.state, 'withdrawn')))
    .all()
    .filter((r) => !isPruneRow(r));
}

/** Whether a later suggestion matches a rule's topic key or signature, in its scope. */
export function matchesRule(rule: LoopRule, sig: Signature, s: SuggestionRow): boolean {
  if (s.createdAt <= rule.apply.appliedAt) return false;
  if (rule.group.some((g) => g.id === s.id) || isPruneRow(s)) return false;
  const project = rule.apply.projectId;
  if (rule.apply.kind !== 'global' && rule.apply.kind !== 'skill' && project) {
    if (s.projectId !== project) return false;
  }
  if (s.topic && rule.lead.topic && s.topic === rule.lead.topic) return true;
  const head = s.cmd ? commandHead(s.cmd) : null;
  if (head && sig.cmds.has(head)) return true;
  const quoted = s.replaces?.trim() ?? '';
  return quoted.length >= QUOTE_MIN && (rule.text.includes(quoted) || quoted.includes(rule.text));
}

const NOT_FOLLOWED = /not followed/i;

export interface RuleFacts {
  recurrence: ImproveRecurrence;
  notFollowed: number;
}

/** How often a rule's problem came back after its apply, and how often it was broken. */
export function recurrenceOf(db: Db, rule: LoopRule, later?: SuggestionRow[]): RuleFacts {
  const sig = signatureOf(rule.group);
  const since = rule.apply.appliedAt;
  const matched = (later ?? laterSuggestions(db, since)).filter((s) => matchesRule(rule, sig, s));
  const times = matched.map((s) => s.createdAt);
  for (const h of sig.heavy) times.push(...heavySince(db, h.projectId, h.kind, since));
  times.sort((a, b) => a - b);
  return {
    recurrence: { count: times.length, first: times[0] ?? null, last: times.at(-1) ?? null },
    notFollowed: matched.filter(
      (s) => s.verdictRule === 'R4' && NOT_FOLLOWED.test(s.verdictReason ?? ''),
    ).length,
  };
}

/** Sessions of a project flagged heavy for a subagent kind after `since`: each first flag's time. */
function heavySince(db: Db, projectId: string, kind: string, since: number): number[] {
  const rows = db
    .select({ sessionId: t.usageFlags.sessionId, at: t.usageFlags.at })
    .from(t.usageFlags)
    .innerJoin(
      t.usageAgents,
      and(
        eq(t.usageAgents.sessionId, t.usageFlags.sessionId),
        eq(t.usageAgents.agentId, t.usageFlags.agentId),
      ),
    )
    .innerJoin(t.sessions, eq(t.sessions.id, t.usageFlags.sessionId))
    .where(
      and(
        ne(t.usageFlags.agentId, ''),
        gt(t.usageFlags.at, since),
        eq(t.usageAgents.kind, kind),
        eq(t.sessions.projectId, projectId),
      ),
    )
    .all();
  const first = new Map<string, number>();
  for (const r of rows) first.set(r.sessionId, Math.min(first.get(r.sessionId) ?? r.at, r.at));
  return [...first.values()];
}

/** The reviewer's "covered: <path:line>, not followed" rejections, counted per rule named. */
export function notFollowedRules(db: Db): ImproveNotFollowed[] {
  const rows = db
    .select({ reason: t.suggestions.verdictReason, at: t.suggestions.createdAt })
    .from(t.suggestions)
    .where(eq(t.suggestions.verdictRule, 'R4'))
    .all();
  const by = new Map<string, ImproveNotFollowed>();
  for (const r of rows) {
    if (!r.reason || !NOT_FOLLOWED.test(r.reason)) continue;
    const m = /covered:?\s*([^,;]+?)\s*(?:[,;]|\bnot followed\b|$)/i.exec(r.reason);
    const rule = m?.[1]?.trim();
    if (!rule) continue;
    const e = by.get(rule) ?? { rule, count: 0, first: r.at, last: r.at };
    e.count += 1;
    e.first = Math.min(e.first, r.at);
    e.last = Math.max(e.last, r.at);
    by.set(rule, e);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || b.last - a.last);
}

const isoDay = (ms: number | null | undefined) =>
  ms ? new Date(ms).toISOString().slice(0, 10) : null;

/**
 * What a review run is given about the loop's own rules (get_batch's `closing`): the applied rules
 * whose problem came back, and the rules sessions broke, counted, at most EVIDENCE_MAX of each;
 * a rule's text only clipped, never in full.
 */
export function closingEvidence(db: Db, wrap: (from: string, text: string) => string) {
  const applied = loopRules(db)
    .map((rule) => ({ rule, facts: recurrenceOf(db, rule) }))
    .filter((x) => x.facts.recurrence.count > 0)
    .sort((a, b) => b.facts.recurrence.count - a.facts.recurrence.count)
    .slice(0, EVIDENCE_MAX)
    .map(({ rule, facts }) => ({
      topic: rule.lead.topic,
      target: rule.apply.target,
      appliedOn: isoDay(rule.apply.appliedAt),
      cameBack: facts.recurrence.count,
      first: isoDay(facts.recurrence.first),
      last: isoDay(facts.recurrence.last),
      notFollowed: facts.notFollowed,
      commands: [...signatureOf(rule.group).cmds].slice(0, 3),
      rule: wrap(`applied rule ${rule.apply.id}`, clip(rule.text, EVIDENCE_CLIP)),
    }));
  const notFollowed = notFollowedRules(db)
    .slice(0, EVIDENCE_MAX)
    .map((n) => ({
      rule: wrap('a rule the reviewer named', n.rule),
      count: n.count,
      first: isoDay(n.first),
      last: isoDay(n.last),
    }));
  return { applied, notFollowed };
}

// ------------------------------------------------------------------ what it costs

/** The requests a day that load a file, and their average cache-read price per token. */
export interface LoadRate {
  requestsPerDay: number;
  /** USD per token read from the cache, averaged over those requests' models and rates. */
  usdPerToken: number | null;
}

/**
 * From the usage history's last LOAD_DAYS whole days (usage_daily): its requests (replies) on the
 * days that had any, sessions' and subagents' alike, for one project or all; null with none.
 */
export function loadRate(db: Db, projectId: string | null, now: number): LoadRate | null {
  const today = dayOf(now);
  const rows = db
    .select({
      day: t.usageDaily.day,
      model: t.usageDaily.model,
      rate: t.usageDaily.rate,
      replies: t.usageDaily.replies,
    })
    .from(t.usageDaily)
    .where(
      and(
        gte(t.usageDaily.day, daysBefore(today, LOAD_DAYS)),
        lt(t.usageDaily.day, today),
        ...(projectId === null ? [] : [eq(t.usageDaily.projectId, projectId)]),
      ),
    )
    .all();
  const days = new Set<string>();
  let requests = 0;
  let priced = 0;
  let usd = 0;
  for (const r of rows) {
    if (r.replies <= 0) continue;
    days.add(r.day);
    requests += r.replies;
    const c = costOf(r.model, r.rate, {
      input: 0,
      output: 0,
      cacheRead: 1_000_000,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      webSearch: 0,
    });
    if (c) {
      priced += r.replies;
      usd += (r.replies * c.cacheRead) / 1_000_000;
    }
  }
  if (days.size === 0) return null;
  return { requestsPerDay: requests / days.size, usdPerToken: priced > 0 ? usd / priced : null };
}

/** chars → tokens (approximate) × requests a day × 7 × the cache-read price. */
export function costFrom(chars: number, load: LoadRate | null, loaded = true): ImproveCost {
  const tokens = tokensOf(chars);
  if (!loaded) return { chars, tokens, requestsPerDay: null, usdPerWeek: null };
  const perDay = load?.requestsPerDay ?? 0;
  const price = load?.usdPerToken ?? null;
  return {
    chars,
    tokens,
    requestsPerDay: Math.round(perDay),
    usdPerWeek: price === null ? null : tokens * perDay * 7 * price,
  };
}

/** The kind of budget an apply's file is held to, or null (a project section). */
export const budgetKindOf = (kind: string): BudgetKind | null =>
  kind === 'global' ? 'global' : kind === 'local' ? 'local' : kind === 'skill' ? 'skill' : null;

/** Whose requests load a rule's file: every project's (null), one project's, or none (a skill). */
const loadScope = (a: ApplyRow): { project: string | null; loaded: boolean } =>
  a.kind === 'skill'
    ? { project: null, loaded: false }
    : { project: a.kind === 'global' ? null : (a.projectId ?? null), loaded: true };

// ------------------------------------------------------------------ the page's view

export interface CloseContext {
  db: Db;
  claudeDir: string;
  now: number;
  read?: (path: string) => string | null;
}

/**
 * When a rule is due for review: REVIEW_DAYS after its apply, or after the last prune of it that
 * is over (the reviewer kept it, or the owner decided its change).
 */
export function reviewAtOf(rule: LoopRule, keeps: readonly SuggestionRow[]): number {
  let at = rule.apply.appliedAt + REVIEW_DAYS * DAY_MS;
  for (const k of keeps) {
    if (k.replaces?.trim() === rule.text)
      at = Math.max(at, (k.stateAt ?? k.updatedAt) + REVIEW_DAYS * DAY_MS);
  }
  return at;
}

/** The prune batches' suggestions: kept ones push a review date; open ones mark a rule pruning. */
function pruneRows(db: Db): SuggestionRow[] {
  return db
    .select()
    .from(t.suggestions)
    .where(and(eq(t.suggestions.source, 'vitrine'), ne(t.suggestions.state, 'withdrawn')))
    .all()
    .filter(isPruneRow);
}

const OPEN_PRUNE = new Set(['in review', 'proposed', 'approved']);

/** Each loop rule with its facts for the page and the prune batch, newest first. */
export function ruleEntries(c: CloseContext): { rule: LoopRule; entry: ImproveRuleEntry }[] {
  const rules = loopRules(c.db, c.read ?? readText);
  if (rules.length === 0) return [];
  const oldest = Math.min(...rules.map((r) => r.apply.appliedAt));
  const later = laterSuggestions(c.db, oldest);
  const prunes = pruneRows(c.db);
  // A prune that is over (kept by the reviewer, or its change decided) moves the review date on.
  const keeps = prunes.filter((p) => !OPEN_PRUNE.has(p.state));
  const loads = new Map<string, LoadRate | null>();
  const loadOf = (project: string | null) => {
    const key = project ?? '';
    if (!loads.has(key)) loads.set(key, loadRate(c.db, project, c.now));
    return loads.get(key) ?? null;
  };
  return rules.map((rule) => {
    const a = rule.apply;
    const facts = recurrenceOf(c.db, rule, later);
    const scope = loadScope(a);
    return {
      rule,
      entry: {
        applyId: a.id,
        suggestionId: a.suggestionId,
        topic: rule.lead.topic,
        kind: a.kind,
        target: a.target,
        path: shortPath(a.path),
        text: clip(rule.text, RULE_CLIP),
        appliedAt: a.appliedAt,
        reviewAt: reviewAtOf(rule, keeps),
        recurrence: facts.recurrence,
        notFollowed: facts.notFollowed,
        cost: costFrom(rule.text.length, scope.loaded ? loadOf(scope.project) : null, scope.loaded),
        pruning: prunes.some((p) => OPEN_PRUNE.has(p.state) && p.replaces?.trim() === rule.text),
      },
    };
  });
}

/**
 * Each file against its budget: the global instructions always (when there), and every file a
 * loop rule stands in. A skill counts its body; a project section has no budget here.
 */
export function fileBudgets(c: CloseContext, rules: readonly LoopRule[]): ImproveFileBudget[] {
  const read = c.read ?? readText;
  const files = new Map<string, { kind: BudgetKind; project: string | null }>();
  files.set(join(c.claudeDir, 'CLAUDE.md'), { kind: 'global', project: null });
  for (const r of rules) {
    const kind = budgetKindOf(r.apply.kind);
    if (kind && r.apply.path && !files.has(r.apply.path)) {
      files.set(r.apply.path, { kind, project: r.apply.projectId ?? null });
    }
  }
  const out: ImproveFileBudget[] = [];
  for (const [path, f] of files) {
    const text = read(path);
    if (text === null) continue;
    const counted = f.kind === 'skill' ? skillBody(text) : text;
    const use = budgetUse(f.kind, counted);
    const b = FILE_BUDGETS[f.kind];
    const loaded = f.kind !== 'skill';
    out.push({
      kind: f.kind,
      label: b.label,
      path: shortPath(path),
      chars: use.chars,
      lines: use.lines,
      budgetChars: b.chars ?? null,
      budgetLines: b.lines ?? null,
      share: use.share ?? 0,
      warn: use.warn,
      cost: costFrom(use.chars, loaded ? loadRate(c.db, f.project, c.now) : null, loaded),
    });
  }
  return out;
}

// ------------------------------------------------------------------ the prune batch

/** When the last prune batch started; null before the first. */
export function lastPruneAt(db: Db): number | null {
  return (
    db
      .select({ at: t.improveRuns.startedAt })
      .from(t.improveRuns)
      .where(eq(t.improveRuns.mode, 'prune'))
      .orderBy(desc(t.improveRuns.startedAt))
      .limit(1)
      .get()?.at ?? null
  );
}

/** When the next monthly prune is due; null: due now (none ran yet). */
export const nextPruneAt = (last: number | null): number | null =>
  last === null ? null : last + PRUNE_EVERY_DAYS * DAY_MS;

/** The rules a prune batch takes: loop-added, past their review date, in no prune batch now. */
export function pruneInput(c: CloseContext): { rule: LoopRule; entry: ImproveRuleEntry }[] {
  return ruleEntries(c)
    .filter((x) => x.entry.reviewAt <= c.now && !x.entry.pruning)
    .sort((a, b) => a.entry.reviewAt - b.entry.reviewAt)
    .slice(0, BATCH_MAX);
}

const money = (usd: number | null | undefined) =>
  usd == null ? 'an unknown cost' : `$${usd < 0.01 ? usd.toFixed(3) : usd.toFixed(2)} a week`;

/** What a prune batch's suggestion says of its rule: recurrence and cost, then where it stands. */
export function pruneWords(
  entry: ImproveRuleEntry,
  heading: string | null,
): { what: string; why: string } {
  const r = entry.recurrence;
  const back =
    r.count === 0
      ? 'its problem has not come back'
      : `its problem came back ${r.count} ${r.count === 1 ? 'time' : 'times'}`;
  const cost =
    entry.cost.requestsPerDay == null
      ? `about ${entry.cost.tokens} tokens, loaded when used`
      : `about ${entry.cost.tokens} tokens × ${entry.cost.requestsPerDay} requests a day, ${money(entry.cost.usdPerWeek)}`;
  const broke = entry.notFollowed > 0 ? `; broken ${entry.notFollowed} times since` : '';
  return {
    what: clip(`${PRUNE_WHAT}: ${back}${broke}; ${cost}`, 200),
    why: clip(
      `Applied ${isoDay(entry.appliedAt)} to ${entry.target}${heading ? ` under "${heading}"` : ''}; review was due ${isoDay(entry.reviewAt)}.`,
      200,
    ),
  };
}

export type OpenPrune = { run: RunRow; batch: SuggestionRow[] } | { error: string; status: 409 };

/**
 * Opens a prune run: one suggestion from Vitrine per rule, in review in the run's batch, quoting
 * the rule as the lines it replaces and saying its recurrence and cost. Refused while a run goes
 * or with no rule.
 */
export function openPrune(
  db: Db,
  input: readonly { rule: LoopRule; entry: ImproveRuleEntry }[],
  o: { trigger: 'owner' | 'schedule'; model?: string },
  now: number,
): OpenPrune {
  return atomic(db, () => {
    const busy = runningRun(db);
    if (busy) return { error: `A reviewer run is going (${busy.id}).`, status: 409 as const };
    if (input.length === 0) return { error: NOTHING_TO_PRUNE, status: 409 as const };
    const run: RunRow = {
      id: newRunId(),
      mode: 'prune',
      trigger: o.trigger,
      startedAt: now,
      endedAt: null,
      suggestions: input.length,
      verdicts: 0,
      model: o.model ?? REVIEW_MODEL,
      claudeSessionId: null,
      turns: null,
      toolCalls: 0,
      costUsd: null,
      inputTokens: null,
      outputTokens: null,
      outcome: 'running',
      error: null,
    };
    db.insert(t.improveRuns).values(run).run();
    const batch = input.map(({ rule, entry }, i) => {
      const words = pruneWords(entry, parseDraft(rule.lead.draft)?.heading ?? null);
      const row: SuggestionRow = {
        id: newSuggestionId(),
        source: 'vitrine',
        sessionId: null,
        hostedId: null,
        projectId: rule.apply.projectId ?? rule.lead.projectId,
        cwd: null,
        branch: null,
        model: null,
        target: rule.lead.target,
        scope: rule.lead.scope,
        text: PRUNE_TEXT,
        what: words.what,
        why: words.why,
        origins: null,
        cmd: null,
        replaces: rule.text,
        promptUuid: null,
        failureUuid: null,
        suspicious: null,
        duplicateOf: null,
        state: 'in review',
        stateAt: now,
        stateBy: 'vitrine',
        // In the rules' order, a millisecond apart, so the batch lists them as given.
        createdAt: now + i,
        updatedAt: now,
        verdict: null,
        verdictReason: null,
        verdictRule: null,
        topic: rule.lead.topic,
        draft: null,
        batchId: run.id,
        mergedInto: null,
        decidedAt: null,
        decidedBy: null,
        approvedText: null,
        rejectedReason: null,
        rejectedQuick: null,
      };
      db.insert(t.suggestions).values(row).run();
      return row;
    });
    return { run, batch };
  });
}

/** What the prune decision needs besides the review batches' facts. */
export interface PruneFacts {
  /** improvePrune (with improvements) on. */
  on: boolean;
  lastAt: number | null;
  /** Rules past their review date, in no prune batch now. */
  due: number;
  /** Files at WARN_SHARE of their budget or more. */
  near: number;
}

/**
 * Whether a prune batch starts now, and with how many dollars; or the one reason it holds. The
 * schedule's: monthly, or sooner while a file is at 90% of its budget, then every hold a review
 * batch meets. The owner's Prune now: the same caps, without the month and the two holds that only
 * pace the schedule (too soon after the last batch, outside the hour).
 */
export function shouldPrune(
  now: number,
  f: ReviewFacts,
  p: PruneFacts,
  owner = false,
): ReviewDecision {
  const held = (hold: ImproveHold, why: string): ReviewDecision => ({ run: false, hold, why });
  if (!p.on) return held('off', PRUNE_OFF);
  if (!f.on) return held('off', 'The reviewer is off: Review suggestions, in Settings.');
  if (f.running) return held('running', 'A batch is under review now.');
  if (p.due === 0) return held('few', NOTHING_TO_PRUNE);
  const next = nextPruneAt(p.lastAt);
  if (!owner && next !== null && now < next && p.near === 0) {
    return held(
      'recent',
      `The last prune batch started less than ${PRUNE_EVERY_DAYS} days ago, and no file is at 90% of its budget.`,
    );
  }
  const capped = capHold(now, f, { schedule: !owner });
  if (capped) return capped;
  return {
    run: true,
    why: `${p.due} loop-added ${p.due === 1 ? 'rule is' : 'rules are'} past review.`,
    usd: Math.min(f.caps.runUsd, f.caps.budgetWeekUsd - f.weekUsd),
  };
}

/** Whether a file is at WARN_SHARE of its budget or more. */
export const nearBudget = (files: readonly ImproveFileBudget[]): number =>
  files.filter((f) => f.share >= WARN_SHARE).length;

/** What `vitrine doctor` says of pruning. */
export function pruneDoctor(c: CloseContext): string {
  const entries = ruleEntries(c);
  const due = entries.filter((x) => x.entry.reviewAt <= c.now && !x.entry.pruning).length;
  const near = nearBudget(
    fileBudgets(
      c,
      entries.map((x) => x.rule),
    ),
  );
  const next = nextPruneAt(lastPruneAt(c.db));
  const when = next === null || next <= c.now ? 'due now' : `next ${dayOf(next)}`;
  return `pruning ${pruneOn(c.db) ? 'on' : 'off'}: ${entries.length} loop-added rules, ${due} past review; ${near} files at 90% of budget or more; ${when}`;
}
