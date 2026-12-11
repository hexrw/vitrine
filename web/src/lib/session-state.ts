// What Claude Code keeps for a session, as the State section shows it: groups that each say one
// line at a glance and open onto their details, in the order that matters (what waits on the
// owner first, the setting and environment last), and the few marks a session's row and terminal
// bar wear. Groups a session does not have are left out. Plain data in, plain data out.
import type {
  BackgroundKind,
  SelfCompactRequest,
  SessionBackgroundTask,
  SessionSelfCompact,
  SessionState,
  StateMarks,
} from '@shared/types';
import { stamp } from './format';
import {
  BACKGROUND_KIND,
  BACKGROUND_STATE,
  COMPACT,
  GOAL_STATE,
  PERMISSION_MODE,
  PLAN_STATE,
  SCHEDULE_KIND,
  STATE,
  STATE_MARK,
  WAITING_FOR,
} from './glossary-activity';

export type StateGroupKey = keyof typeof STATE.groups;

/** waiting: on the owner (orange); active: at work (green); plain: a fact. */
export type StateTone = 'waiting' | 'active' | 'plain';

export interface StateItem {
  label: string;
  value: string;
  /** Shown as code (a path, a command, a model id). */
  code?: boolean;
  tone?: StateTone;
  /** The value links to this place on a session's page. */
  link?: PageLink;
}

export interface StateGroup {
  key: StateGroupKey;
  title: string;
  /** One line, readable at a glance; cut at the end when it does not fit. */
  summary: string;
  /** A short word kept whole beside it: the goal's state, the next time something runs. */
  aside?: string | null;
  tone: StateTone;
  items: StateItem[];
  /** Longer text the details show as text (a goal's condition, a queued prompt). */
  text?: string | null;
  /** Markdown the details render, sanitised (the plan). */
  markdown?: string | null;
}

/** Claude's own task list, from the board's reader (GET /api/sessions/:id/plan). */
export interface TasksBrief {
  done: number;
  total: number;
  /** The task in progress, in its own words. */
  current: string | null;
}

export interface StateOptions {
  now: number;
  /** Earlier lines were left out: counts are of the part read. */
  cut: boolean;
  tasks?: TasksBrief | null;
  /** The owner's home folder, written as ~ in paths. */
  home?: string | null;
  /** Self-compaction's reminders, requests and compactions (the calls' answer), and the session. */
  selfCompact?: SessionSelfCompact | null;
  sessionId?: string | null;
  /** What the session has used so far, in words (lib/usage-history.ts, usageBrief). */
  usage?: UsageBrief | null;
}

/** The usage line of the Context group: label and value pairs, and its heavy-use factor. */
export interface UsageBrief {
  items: StateItem[];
  /** "4x usual" when it is flagged. */
  heavy: string | null;
}

/** A count of tokens as people say it: 950, 12k, 1.2M. */
export function tokensWords(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000)
    return `${n < 10_000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') : Math.round(n / 1000)}k`;
  const m = n / 1_000_000;
  return `${m < 10 ? m.toFixed(1).replace(/\.0$/, '') : Math.round(m)}M`;
}

/** A length of time as people say it: 40 s, 12 min, 2 h 05 min. */
export function spanWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
}

/** A path with the home folder as ~. */
export function homePath(path: string, home: string | null | undefined): string {
  const base = home?.replace(/\/+$/, '');
  if (base && (path === base || path.startsWith(`${base}/`))) return `~${path.slice(base.length)}`;
  return path;
}

/** An MCP server's key as Claude Code names its tools, in words: "plugin_oven_thermo" → "thermo". */
export function serverWords(key: string): string {
  return key
    .replace(/^plugin_[^_]+_/, '')
    .replace(/^claude_ai_/, '')
    .replace(/_/g, ' ');
}

const permissionWords = (mode: string) => PERMISSION_MODE[mode] ?? mode;

function countWords(tasks: SessionBackgroundTask[]): string[] {
  const counts = new Map<BackgroundKind, number>();
  for (const t of tasks) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => {
    const words = BACKGROUND_KIND[kind];
    return `${n} ${n === 1 ? words.one : words.many}`;
  });
}

function goalGroup(state: SessionState, now: number): StateGroup | null {
  const goal = state.goal;
  if (!goal) return null;
  const active = goal.state === 'active';
  const since = goal.setAt !== null ? spanWords((goal.endedAt ?? now) - goal.setAt) : null;
  const facts = [
    GOAL_STATE[goal.state],
    !active && goal.turns !== null ? STATE.turns(goal.turns) : null,
  ].filter(Boolean);
  const items: StateItem[] = [];
  if (goal.setAt !== null) {
    items.push({
      label: STATE.setAt,
      value: [stamp(goal.setAt, now), active && since ? STATE.runningFor(since) : null]
        .filter(Boolean)
        .join(' · '),
    });
  }
  if (goal.endedAt !== null) items.push({ label: STATE.endedAt, value: stamp(goal.endedAt, now) });
  const spent = [
    goal.turns !== null ? STATE.turns(goal.turns) : null,
    goal.tokens !== null ? STATE.tokens(tokensWords(goal.tokens)) : null,
    goal.durationMs !== null ? spanWords(goal.durationMs) : null,
  ].filter((x): x is string => x !== null);
  if (spent.length > 0) items.push({ label: STATE.spent, value: spent.join(' · ') });
  if (goal.reason) items.push({ label: STATE.reason, value: goal.reason });
  return {
    key: 'goal',
    title: STATE.groups.goal,
    summary: goal.condition,
    aside: facts.join(' · '),
    tone: active ? 'active' : 'plain',
    items,
    text: goal.condition,
  };
}

function planGroup(state: SessionState, now: number): StateGroup | null {
  const plan = state.plan;
  const on = state.modes.permission === 'plan';
  if (!plan && !on) return null;
  // What it waits on first: the plan's state, then the mode.
  const words = [plan ? PLAN_STATE[plan.state] : null, on ? STATE.planMode : null];
  const items: StateItem[] = [];
  if (plan?.file) items.push({ label: STATE.planFile, value: plan.file, code: true });
  return {
    key: 'plan',
    title: STATE.groups.plan,
    summary: words.filter(Boolean).join(' · '),
    aside: plan?.at && plan.state !== 'drafting' ? stamp(plan.at, now) : null,
    tone: plan?.state === 'proposed' ? 'waiting' : on ? 'active' : 'plain',
    items,
    markdown: plan?.text ?? null,
    text: plan && !plan.text ? STATE.noPlanText : null,
  };
}

function tasksGroup(tasks: TasksBrief | null | undefined): StateGroup | null {
  if (!tasks || tasks.total === 0) return null;
  const done = STATE.tasksDone(tasks.done, tasks.total);
  return {
    key: 'tasks',
    title: STATE.groups.tasks,
    summary: [done, tasks.current].filter(Boolean).join(' · '),
    tone: tasks.current ? 'active' : 'plain',
    items: [],
  };
}

function backgroundGroup(state: SessionState, now: number): StateGroup | null {
  if (state.background.length === 0) return null;
  const running = state.background.filter((t) => t.state === 'running');
  const items: StateItem[] = state.background.map((t) => ({
    label: `${BACKGROUND_KIND[t.kind].one[0]?.toUpperCase() ?? ''}${BACKGROUND_KIND[t.kind].one.slice(1)}`,
    value: [
      t.label,
      t.state === 'running'
        ? t.startedAt !== null
          ? STATE.runningFor(spanWords(now - t.startedAt))
          : BACKGROUND_STATE.running
        : `${BACKGROUND_STATE[t.state]}${t.endedAt !== null ? ` ${stamp(t.endedAt, now)}` : ''}`,
    ].join(' · '),
    tone: t.state === 'running' ? 'active' : 'plain',
  }));
  const ended = state.background.length - running.length;
  const summary =
    running.length > 0
      ? STATE.backgroundCount(countWords(running))
      : `${STATE.backgroundEnded}: ${countWords(state.background).join(', ')}`;
  return {
    key: 'background',
    title: STATE.groups.background,
    summary:
      running.length > 0 && ended > 0
        ? `${summary} · ${ended} ${STATE.backgroundEnded.toLowerCase()}`
        : summary,
    tone: running.length > 0 ? 'active' : 'plain',
    items,
  };
}

function scheduledGroup(state: SessionState, now: number): StateGroup | null {
  if (state.scheduled.length === 0) return null;
  const next = state.scheduled
    .map((s) => s.nextAt)
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b)[0];
  const items: StateItem[] = state.scheduled.map((s) => ({
    label: SCHEDULE_KIND[s.kind],
    value: [
      s.prompt,
      s.schedule,
      s.kind === 'cron' ? (s.recurring ? STATE.recurring : STATE.once) : null,
      s.nextAt !== null ? STATE.next(stamp(s.nextAt, now)) : null,
      s.firedAt !== null ? STATE.lastFired(stamp(s.firedAt, now)) : null,
    ]
      .filter(Boolean)
      .join(' · '),
  }));
  return {
    key: 'scheduled',
    title: STATE.groups.scheduled,
    summary: STATE.scheduledCount(state.scheduled.length),
    aside: next !== undefined ? STATE.next(stamp(next, now)) : null,
    tone: 'plain',
    items,
  };
}

function waitingGroup(state: SessionState): StateGroup | null {
  if (!state.waitingFor && state.queued.length === 0) return null;
  const waiting = state.waitingFor ? (WAITING_FOR[state.waitingFor] ?? state.waitingFor) : null;
  const items: StateItem[] = state.queued.map((q) => ({ label: STATE.queued, value: q }));
  return {
    key: 'waiting',
    title: STATE.groups.waiting,
    summary: [waiting, state.queued.length > 0 ? STATE.queuedCount(state.queued.length) : null]
      .filter(Boolean)
      .join(' · '),
    tone: waiting ? 'waiting' : 'plain',
    items,
  };
}

function modesGroup(state: SessionState): StateGroup | null {
  const m = state.modes;
  if (!m.permission && !m.model) return null;
  const model = m.modelName ?? m.model;
  const items: StateItem[] = [];
  if (m.permission) items.push({ label: STATE.permission, value: permissionWords(m.permission) });
  if (m.model) items.push({ label: STATE.model, value: model ?? m.model });
  if (m.effort) items.push({ label: STATE.effort, value: m.effort });
  if (m.fast) items.push({ label: STATE.fast, value: STATE.fastOn });
  if (m.outputStyle) items.push({ label: STATE.outputStyle, value: m.outputStyle });
  return {
    key: 'modes',
    title: STATE.groups.modes,
    summary: [
      m.permission ? permissionWords(m.permission) : null,
      model,
      m.effort,
      m.fast ? STATE.fast : null,
      m.outputStyle,
    ]
      .filter(Boolean)
      .join(' · '),
    tone: 'plain',
    items,
  };
}

/** A place on a session's page: its id and the anchor (a section's, `slugify` in anchors.ts). */
export interface PageLink {
  sessionId: string;
  hash: string;
}

/** The Handoffs section's anchor: `vitrine compact` adds each handoff there. */
export const HANDOFFS_ANCHOR = 'handoffs';

/** The session's page, at its Handoffs section. */
export const handoffLink = (sessionId: string): PageLink => ({ sessionId, hash: HANDOFFS_ANCHOR });

/** The compaction Claude asked for that is still to happen (scheduled or typed), if any. */
export function openRequest(sc: SessionSelfCompact | null | undefined): SelfCompactRequest | null {
  if (!sc) return null;
  const carried = new Set(sc.compactions.flatMap((c) => (c.request ? [c.request] : [])));
  return (
    [...sc.requests]
      .reverse()
      .find((r) => (r.state === 'waiting' || r.state === 'compacting') && !carried.has(r.id)) ??
    null
  );
}

const dotted = (parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(' · ');

function contextGroup(state: SessionState, o: StateOptions): StateGroup | null {
  const { now, cut } = o;
  const c = state.context;
  const sc = o.selfCompact ?? null;
  const usage = o.usage ?? null;
  if (
    c.tokens === null &&
    c.compactions === 0 &&
    c.cost === null &&
    c.checkpoints === 0 &&
    !usage
  ) {
    return null;
  }
  // The session's own window, as its reminders count (an older server: the model's).
  const window = c.autoWindow || c.window;
  const fill =
    c.tokens !== null
      ? window
        ? STATE.ofWindow(Math.min(100, Math.round((c.tokens / window) * 100)), tokensWords(window))
        : tokensWords(c.tokens)
      : null;
  const items: StateItem[] = [];
  if (c.tokens !== null) {
    items.push({
      label: STATE.inContext,
      value: window ? `${tokensWords(c.tokens)} · ${fill}` : tokensWords(c.tokens),
    });
  }
  const pending = openRequest(sc);
  if (pending) {
    items.push({
      label: COMPACT.scheduledLabel,
      value: dotted([
        pending.state === 'waiting'
          ? `${COMPACT.scheduled}, ${COMPACT.waitsForTurn}`
          : COMPACT.typed,
        pending.focus,
      ]),
      tone: 'active',
    });
  }
  if (c.lastCompaction) {
    const l = c.lastCompaction;
    const newest = sc?.compactions.at(-1);
    const who = newest && newest.at === l.at ? newest : null;
    items.push({
      label: STATE.lastCompaction,
      value: dotted([
        l.at !== null ? stamp(l.at, now) : null,
        who ? COMPACT.by[who.by] : null,
        STATE.compacted(
          who ? null : l.trigger,
          l.before !== null ? tokensWords(l.before) : null,
          l.after !== null ? tokensWords(l.after) : null,
        ),
        who?.focus,
      ]),
    });
  }
  const handoff = pending?.handoff ?? sc?.compactions.at(-1)?.handoff ?? null;
  if (handoff && o.sessionId) {
    items.push({
      label: COMPACT.handoffLabel,
      value: COMPACT.handoffOnPage,
      link: handoffLink(o.sessionId),
    });
  }
  if (c.autoWindow) {
    items.push({
      label: COMPACT.autoLabel,
      value:
        c.autoAt !== null && c.autoAt !== undefined
          ? COMPACT.autoAt(tokensWords(c.autoAt), tokensWords(c.autoWindow))
          : COMPACT.autoOff,
    });
  }
  if (sc) {
    const last = sc.reminders.at(-1);
    items.push({
      label: COMPACT.remindersLabel,
      value: sc.on
        ? dotted([
            COMPACT.remindFrom(
              sc.remindAt,
              c.autoWindow ? tokensWords(Math.round((c.autoWindow * sc.remindAt) / 100)) : null,
            ),
            sc.reminders.length > 0 ? COMPACT.remindersSent(sc.reminders.length) : null,
            last ? COMPACT.remindedLast(stamp(last.at, now)) : null,
          ])
        : COMPACT.remindersOff,
    });
  }
  if (c.checkpoints > 0) items.push({ label: STATE.checkpoints, value: String(c.checkpoints) });
  if (c.cost) {
    items.push({
      label: STATE.cost,
      value: [
        `$${c.cost.usd.toFixed(2)}`,
        c.cost.linesAdded !== null && c.cost.linesRemoved !== null
          ? STATE.lines(c.cost.linesAdded, c.cost.linesRemoved)
          : null,
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }
  if (usage) items.push(...usage.items);
  return {
    key: 'context',
    title: STATE.groups.context,
    summary: dotted([
      fill,
      c.compactions > 0 ? STATE.compactions(c.compactions, cut) : null,
      pending ? COMPACT.request.waiting : null,
    ]),
    ...(usage?.heavy ? { aside: usage.heavy } : {}),
    tone: pending ? 'active' : 'plain',
    items,
  };
}

function environmentGroup(state: SessionState, home: string | null | undefined): StateGroup | null {
  const e = state.environment;
  const items: StateItem[] = [];
  if (e.name) items.push({ label: STATE.name, value: e.name });
  if (e.cwd) items.push({ label: STATE.cwd, value: homePath(e.cwd, home), code: true });
  if (e.worktree) {
    items.push({
      label: STATE.worktree,
      value:
        [e.worktree.name, e.worktree.branch].filter(Boolean).join(' · ') || (e.worktree.path ?? ''),
      code: true,
    });
  }
  for (const dir of e.addedDirs)
    items.push({ label: STATE.addedDirs, value: homePath(dir, home), code: true });
  if (e.mcpUsed.length > 0)
    items.push({ label: STATE.mcpUsed, value: e.mcpUsed.map(serverWords).join(', ') });
  if (e.mcpFailed.length > 0) {
    items.push({ label: STATE.mcpFailed, value: e.mcpFailed.join(', ') });
  }
  if (e.mcpNeedsAuth.length > 0) {
    items.push({ label: STATE.mcpNeedsAuth, value: e.mcpNeedsAuth.join(', '), tone: 'waiting' });
  }
  if (e.skills.length > 0) items.push({ label: STATE.skills, value: e.skills.join(', ') });
  for (const m of e.memory) {
    items.push({
      label: STATE.memory,
      value: `${homePath(m.path, home)}${m.kind ? ` (${m.kind})` : ''}`,
      code: true,
    });
  }
  if (e.team) items.push({ label: STATE.team, value: e.team });
  if (e.version) items.push({ label: STATE.version, value: e.version });
  if (items.length === 0) return null;
  const servers = new Set([...e.mcpUsed.map(serverWords), ...e.mcpFailed]).size;
  return {
    key: 'environment',
    title: STATE.groups.environment,
    summary: [
      e.worktree?.name
        ? `${STATE.worktree} ${e.worktree.name}`
        : e.cwd
          ? homePath(e.cwd, home)
          : null,
      servers > 0 ? STATE.mcpCount(servers, e.mcpFailed.length) : null,
    ]
      .filter(Boolean)
      .join(' · '),
    // A server that needs a login waits on the owner; one that failed says so in words.
    tone: e.mcpNeedsAuth.length > 0 ? 'waiting' : 'plain',
    items,
  };
}

/** The State section's groups, in the order they matter; the ones a session lacks left out. */
export function stateGroups(state: SessionState, o: StateOptions): StateGroup[] {
  return [
    waitingGroup(state),
    goalGroup(state, o.now),
    planGroup(state, o.now),
    tasksGroup(o.tasks),
    backgroundGroup(state, o.now),
    scheduledGroup(state, o.now),
    modesGroup(state),
    contextGroup(state, o),
    environmentGroup(state, o.home),
  ].filter((g): g is StateGroup => g !== null);
}

// ------------------------------------------------------------------ marks

export type MarkKind = 'goal' | 'plan' | 'mode' | 'scheduled' | 'background';

export interface RowMark {
  kind: MarkKind;
  /** What it says on hover and to a screen reader. */
  label: string;
  /** A short count shown beside the icon, when there is one. */
  count: number | null;
}

/**
 * The marks a running session's row and terminal bar wear: a goal (its condition on hover), plan
 * mode, a permission mode that skips every check, something scheduled, background work. The
 * everyday modes (manual, accept edits, auto), the model and the context stay in the section.
 */
export function rowMarks(marks: StateMarks | null | undefined, now: number): RowMark[] {
  if (!marks) return [];
  const out: RowMark[] = [];
  if (marks.goal) out.push({ kind: 'goal', label: STATE_MARK.goal(marks.goal), count: null });
  if (marks.plan) out.push({ kind: 'plan', label: STATE_MARK.plan, count: null });
  if (marks.mode) out.push({ kind: 'mode', label: STATE_MARK.mode(marks.mode), count: null });
  if (marks.scheduled > 0) {
    out.push({
      kind: 'scheduled',
      label: STATE_MARK.scheduled(
        marks.scheduled,
        marks.nextAt !== null ? stamp(marks.nextAt, now) : null,
      ),
      count: marks.scheduled > 1 ? marks.scheduled : null,
    });
  }
  if (marks.background > 0) {
    out.push({
      kind: 'background',
      label: STATE_MARK.background(marks.background),
      count: marks.background > 1 ? marks.background : null,
    });
  }
  return out;
}
