// What Claude Code keeps for a session, read from its transcript as the calls reader goes
// (calls.ts hands it the lines that matter): the goal, plan mode and the plan, the permission
// mode, model, effort, fast mode and output style, how full the context is, compactions,
// checkpoints and cost, background commands, monitors and workflows, scheduled prompts and
// wakeups, prompts queued behind the turn, and the environment (folder, worktree, added folders,
// name, MCP servers, skills, memory files, team). Nothing is stored; see docs/sessions.md, "State".
//
// Shapes read (Claude Code 2.1.341; only the session's own transcript, never a subagent's):
//   permission-mode   {permissionMode}, written at each turn's end; a prompt's user line carries
//                     permissionMode too. Changing the mode alone writes nothing.
//   attachment        goal_status {condition, met, sentinel?, reason?, iterations?, durationMs?,
//                     tokens?}: sentinel and not met = set; neither = a verdict (not met yet); met
//                     without sentinel = achieved; met with sentinel = cleared (`/goal clear`)
//                     plan_mode {planFilePath, planExists}, plan_mode_exit {planFilePath}
//                     model {identity: {modelId, marketingName}}, output_style {style}
//                     task_status {taskId, taskType, status, description}
//                     session_cron_carry {tasks: [{id, cron, prompt, createdAt, recurring}]}
//                     deferred_tools_delta {failedMcpServers: [{name}], needsAuthMcpServers}
//                     instructions {files: [{path, type}], removed}, nested_memory {path, content.type}
//                     environment {snapshot: {workingDirectory, additionalWorkingDirectories}}
//                     invoked_skills {skills: [{name}]}, team_context {teamName}
//   system            compact_boundary {compactMetadata: {trigger, preTokens, postTokens}}; after a
//                     manual one, the user line "<command-name>/compact</command-name> …
//                     <command-args>FOCUS</command-args>" (2.1.345)
//                     scheduled_task_fire {taskId, cron, prompt}
//   queue-operation   enqueue {content}, dequeue (the oldest), remove {content}, popAll
//   worktree-state    {worktreeSession: {worktreeName, worktreePath, worktreeBranch} | null}
//   custom-title {customTitle}, ai-title {aiTitle}, cost-state {totalCostUSD, totalLinesAdded,
//                     totalLinesRemoved}, file-history-snapshot {isSnapshotUpdate}
//   user              content "<task-notification><task-id>…<status>completed|failed|killed…";
//                     wakeupSource on a scheduled turn's prompt
//   assistant         message.model, message.usage {input_tokens, cache_creation_input_tokens,
//                     cache_read_input_tokens, speed}, effort, version
//   tool calls        ExitPlanMode {plan, planFilePath} (result "User has approved…"); Bash with
//                     run_in_background (toolUseResult.backgroundTaskId); Monitor, Workflow
//                     (toolUseResult.taskId); TaskStop {task_id}; CronCreate (toolUseResult {id,
//                     humanSchedule, recurring, durable, nextFireAt}); CronDelete {id};
//                     ScheduleWakeup {reason, stop} (toolUseResult {scheduledFor, stopped}); Skill
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import type {
  BackgroundKind,
  SessionAsking,
  SessionBackgroundTask,
  SessionCompactionMark,
  SessionGoal,
  SessionPlan,
  SessionSchedule,
  SessionState,
  StateMarks,
  ToolCallState,
} from '../shared/types.ts';
import { claudeDir } from './paths.ts';
import { clip, redact } from './redact.ts';
import { questionsOf } from './transcript.ts';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (v: unknown): number | null => {
  const s = str(v);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
};
const text = (v: unknown, max: number): string | null => {
  const s = str(v)?.trim();
  return s ? clip(redact(s), max) : null;
};

/** Line types (the first key) the state reads. */
export const STATE_HEADS = new Set([
  'permission-mode',
  'custom-title',
  'ai-title',
  'worktree-state',
  'cost-state',
  'queue-operation',
]);
/** Attachment kinds the state reads. */
export const STATE_ATTACHMENTS = new Set([
  'goal_status',
  'plan_mode',
  'plan_mode_exit',
  'model',
  'output_style',
  'task_status',
  'session_cron_carry',
  'deferred_tools_delta',
  'instructions',
  'nested_memory',
  'environment',
  'invoked_skills',
  'team_context',
]);
/** System line subtypes the state reads. */
export const STATE_SYSTEM = new Set(['compact_boundary', 'scheduled_task_fire', 'informational']);

/** Tools whose calls change the state. */
const STATE_TOOLS = new Set([
  'AskUserQuestion',
  'ExitPlanMode',
  'Bash',
  'Monitor',
  'Workflow',
  'TaskStop',
  'CronCreate',
  'CronDelete',
  'ScheduleWakeup',
  'Skill',
  'Write',
  'Edit',
]);

/** An ended background task stays listed this long. */
export const ENDED_KEPT_MS = 10 * 60_000;
/** A wakeup whose time passed this long ago without a fire is let go. */
const WAKEUP_STALE_MS = 5 * 60_000;
const GOAL_CHARS = 4000;
/** Compactions the context keeps, with what each /compact asked to keep. */
const COMPACTIONS_KEPT = 20;
const FOCUS_CHARS = 500;
/** How long after its compaction the /compact line may come. */
const FOCUS_WITHIN_MS = 10 * 60_000;
const COMPACT_COMMAND = '<command-name>/compact</command-name>';
const REASON_CHARS = 1000;
const PLAN_CHARS = 20_000;
const PROMPT_CHARS = 300;
const LABEL_CHARS = 200;
/** A question dialog's words, clipped as the board's decisions clip them (AskedQuestion). */
const ASK_CHARS = { question: 500, label: 120, description: 300 };
const QUEUED_KEPT = 10;
const LIST_KEPT = 40;
const PLAN_FILE_BYTES = 256 << 10;

/** Content of a queue entry that Claude Code put there itself, not a prompt someone typed. */
const NOT_TYPED =
  /^\s*<(?:task-notification|agent-message|cross-session-message|teammate-message)\b/;
const TASK_ID = /<task-id>([^<]{1,100})<\/task-id>/;
const TASK_STATUS = /<status>([^<]{1,40})<\/status>/;

interface Bg {
  id: string;
  kind: BackgroundKind;
  label: string;
  state: SessionBackgroundTask['state'];
  startedAt: number | null;
  endedAt: number | null;
  /** A monitor stops at its timeout, often with no notice of it. */
  deadline: number | null;
}

interface Cron {
  id: string;
  schedule: string | null;
  prompt: string | null;
  recurring: boolean;
  durable: boolean;
  nextAt: number | null;
  firedAt: number | null;
}

interface Pending {
  name: string;
  input: Obj;
  at: number | null;
}

/** A subagent or teammate the calls reader follows, as the state lists it. */
export interface AgentWork {
  id: string;
  kind: 'subagent' | 'teammate';
  label: string;
  running: boolean;
  startedAt: number | null;
  endedAt: number | null;
}

/** What the reader is told from outside the transcript when it answers. */
export interface StateContext {
  live: boolean;
  /** Claude Code's live session file: what it waits on, its folder. */
  waitingFor: string | null;
  cwd: string | null;
  /** The session's background subagents and teammates, from the calls reader. */
  agents: AgentWork[];
  /** Tool names of the calls held, for the MCP servers in use. */
  toolNames: Iterable<string>;
  now: number;
}

// ---------------------------------------------------------------- the model's window

let windows: { at: number; byModel: Map<string, number> } | null = null;

/** Context windows by model id, from Claude Code's cached model list (read at most every minute). */
function modelWindows(now: number): Map<string, number> {
  if (windows && now - windows.at < 60_000) return windows.byModel;
  const byModel = new Map<string, number>();
  const dir = join(claudeDir(), 'cache', 'model-catalog');
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {}
  for (const name of names.slice(0, 20)) {
    try {
      const path = join(dir, name);
      if (statSync(path).size > 4 << 20) continue;
      const raw = obj(JSON.parse(readFileSync(path, 'utf8')));
      const models = obj(obj(raw?.catalog)?.config)?.models;
      if (!Array.isArray(models)) continue;
      for (const m of models) {
        const id = str(obj(m)?.id);
        const max = num(obj(obj(m)?.runtime)?.max_input_tokens);
        if (id && max && !byModel.has(id)) byModel.set(id, max);
      }
    } catch {}
  }
  windows = { at: now, byModel };
  return byModel;
}

/** A model's context window: 1M for a `[1m]` id, else Claude Code's model list; null when unknown. */
export function contextWindow(model: string | null, now = Date.now()): number | null {
  if (!model) return null;
  if (/\[1m\]$/i.test(model)) return 1_000_000;
  return modelWindows(now).get(model) ?? null;
}

/** Forgets the cached model list (tests). */
export function forgetWindows(): void {
  windows = null;
}

// ---------------------------------------------------------------- the plan file

/**
 * The plan file Claude Code writes in plan mode, read only from its own plans folder: the name
 * comes from the transcript, and the real path must sit under `<claude dir>/plans`.
 */
function readPlanFile(name: string): { text: string; mtimeMs: number } | null {
  if (!/^[\w.-]{1,200}\.md$/.test(name)) return null;
  try {
    const root = realpathSync(join(claudeDir(), 'plans'));
    const real = realpathSync(join(root, name));
    if (!real.startsWith(root + sep)) return null;
    const st = statSync(real);
    if (!st.isFile() || st.size > PLAN_FILE_BYTES) return null;
    return { text: readFileSync(real, 'utf8'), mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the reader

export class StateReader {
  /** Something read since the last view changed what it says. */
  dirty = true;

  private goal: SessionGoal | null = null;
  private plan: SessionPlan | null = null;
  private planCall: string | null = null;
  /** The newest question dialog (AskUserQuestion) with no result yet. */
  private asking: SessionAsking | null = null;
  /** The plan file named by plan mode, and what was read of it while drafting. */
  private planPath: string | null = null;
  private planRead: { mtimeMs: number; text: string } | null = null;
  private permission: string | null = null;
  private model: string | null = null;
  private modelNames = new Map<string, string>();
  private effort: string | null = null;
  private fast = false;
  private outputStyle: string | null = null;
  private tokens: number | null = null;
  private compactions = 0;
  private lastCompaction: SessionState['context']['lastCompaction'] = null;
  /** The newest compactions, oldest first, each with its /compact's focus once read. */
  private history: SessionCompactionMark[] = [];
  private checkpoints = 0;
  private cost: SessionState['context']['cost'] = null;
  private background = new Map<string, Bg>();
  private crons = new Map<string, Cron>();
  private wakeup: (SessionSchedule & { stale: number }) | null = null;
  private queue: { content: string; typed: boolean }[] = [];
  private pending = new Map<string, Pending>();
  private cwd: string | null = null;
  private worktree: SessionState['environment']['worktree'] = null;
  private addedDirs: string[] = [];
  private customTitle: string | null = null;
  private aiTitle: string | null = null;
  private mcpFailed: string[] = [];
  private mcpNeedsAuth: string[] = [];
  private skills = new Set<string>();
  private memory = new Map<string, string | null>();
  private team: string | null = null;
  private version: string | null = null;

  // ------------------------------------------------------------ lines

  /** A parsed line of a kind in STATE_HEADS, STATE_ATTACHMENTS or STATE_SYSTEM, or a user line. */
  record(rec: Obj): void {
    const at = time(rec.timestamp);
    switch (rec.type) {
      case 'permission-mode':
        this.setPermission(str(rec.permissionMode));
        return;
      case 'custom-title':
        this.customTitle = text(rec.customTitle, LABEL_CHARS);
        this.dirty = true;
        return;
      case 'ai-title':
        this.aiTitle = text(rec.aiTitle, LABEL_CHARS);
        this.dirty = true;
        return;
      case 'worktree-state': {
        const w = obj(rec.worktreeSession);
        const next = w
          ? {
              name: str(w.worktreeName),
              path: str(w.worktreePath),
              branch: str(w.worktreeBranch),
            }
          : null;
        if (JSON.stringify(next) !== JSON.stringify(this.worktree)) {
          this.worktree = next;
          this.dirty = true;
        }
        return;
      }
      case 'cost-state': {
        const usd = num(rec.totalCostUSD);
        if (usd === null) return;
        this.cost = {
          usd,
          linesAdded: num(rec.totalLinesAdded),
          linesRemoved: num(rec.totalLinesRemoved),
        };
        this.dirty = true;
        return;
      }
      case 'queue-operation':
        this.onQueue(rec, at);
        return;
      case 'attachment':
        this.onAttachment(obj(rec.attachment) ?? {}, at);
        return;
      case 'system':
        this.onSystem(rec, at);
        return;
      case 'user':
        this.onUser(rec, at);
        return;
    }
  }

  /** The newest compactions read, oldest first. */
  compactionHistory(): SessionCompactionMark[] {
    return this.history;
  }

  /** A file-history-snapshot line (a rewind point), read without parsing it. */
  checkpoint(): void {
    this.checkpoints++;
    this.dirty = true;
  }

  /** What a reply line says of the model, its usage and effort (read from its raw text). */
  reply(meta: {
    model: string | null;
    tokens: number | null;
    fast: boolean | null;
    effort: string | null;
    version: string | null;
  }): void {
    if (!meta.model || meta.model === '<synthetic>') return;
    this.model = meta.model;
    if (meta.tokens !== null && meta.tokens > 0) this.tokens = meta.tokens;
    if (meta.fast !== null) this.fast = meta.fast;
    if (meta.effort) this.effort = meta.effort;
    if (meta.version) this.version = meta.version;
    this.dirty = true;
  }

  /** The session's own tool call, as it starts. */
  toolUse(id: string, name: string, input: Obj, at: number | null): void {
    if (name.startsWith('mcp__')) this.dirty = true;
    if (!STATE_TOOLS.has(name)) return;
    if (name === 'Skill') {
      const skill = str(input.skill);
      if (skill && !this.skills.has(skill)) {
        this.skills.add(skill);
        this.dirty = true;
      }
      return;
    }
    if (name === 'Write' || name === 'Edit') {
      // The plan file being written in plan mode: read it again.
      const path = str(input.file_path);
      if (path && this.planPath && basename(path) === this.planPath) this.dirty = true;
      return;
    }
    if (name === 'AskUserQuestion') {
      this.asking = {
        callId: id,
        at,
        questions: questionsOf(input).map((q) => ({
          question: text(q.question, ASK_CHARS.question) ?? '',
          header: text(q.header, ASK_CHARS.label),
          multiSelect: q.multiSelect,
          options: q.options.map((o) => ({
            label: text(o.label, ASK_CHARS.label) ?? '',
            description: text(o.description, ASK_CHARS.description),
          })),
          answer: null,
          notes: null,
        })),
      };
      this.dirty = true;
      return;
    }
    if (name === 'ExitPlanMode') {
      this.plan = {
        state: 'proposed',
        text: text(input.plan, PLAN_CHARS),
        file: str(input.planFilePath) ? basename(str(input.planFilePath) ?? '') : this.planPath,
        at,
      };
      this.planCall = id;
      this.dirty = true;
      return;
    }
    if (name === 'Bash' && input.run_in_background !== true) return;
    this.pending.set(id, { name, input, at });
  }

  /** The result of the session's own tool call. */
  toolResult(
    id: string,
    name: string,
    rec: Obj,
    result: { text: string; state: ToolCallState },
  ): void {
    const done = obj(rec.toolUseResult);
    const at = time(rec.timestamp);
    if (id === this.asking?.callId) {
      this.asking = null;
      this.dirty = true;
      return;
    }
    if (name === 'ExitPlanMode' && id === this.planCall && this.plan) {
      const approved = result.state === 'done' && /^\s*User has approved/i.test(result.text);
      this.plan = { ...this.plan, state: approved ? 'approved' : 'rejected', at };
      this.planCall = null;
      this.dirty = true;
      return;
    }
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    if (result.state !== 'done') return;
    const input = call.input;
    switch (call.name) {
      case 'Bash':
      case 'Monitor':
      case 'Workflow': {
        const taskId =
          str(done?.backgroundTaskId) ??
          str(done?.taskId) ??
          /running in background with ID: ([\w-]+)/.exec(result.text)?.[1] ??
          null;
        if (!taskId) return;
        const kind: BackgroundKind =
          call.name === 'Bash' ? 'command' : call.name === 'Monitor' ? 'monitor' : 'workflow';
        const label =
          text(input.description, LABEL_CHARS) ??
          text(input.name, LABEL_CHARS) ??
          text(str(input.command)?.replace(/\s+/g, ' '), LABEL_CHARS) ??
          kind;
        const timeout = num(done?.timeoutMs);
        this.background.set(taskId, {
          id: taskId,
          kind,
          label,
          state: 'running',
          startedAt: call.at,
          endedAt: null,
          deadline:
            kind === 'monitor' && done?.persistent !== true && timeout !== null
              ? (call.at ?? at ?? 0) + timeout
              : null,
        });
        this.trimList(this.background);
        this.dirty = true;
        return;
      }
      case 'TaskStop': {
        const taskId = str(done?.task_id) ?? str(input.task_id);
        if (taskId) this.endTask(taskId, 'stopped', at);
        return;
      }
      case 'CronCreate': {
        const cronId = str(done?.id);
        if (!cronId) return;
        this.crons.set(cronId, {
          id: cronId,
          schedule: text(done?.humanSchedule, 80) ?? text(input.cron, 80),
          prompt: text(input.prompt, PROMPT_CHARS),
          recurring: done?.recurring === true || input.recurring === true,
          durable: done?.durable === true,
          nextAt: num(done?.nextFireAt),
          firedAt: null,
        });
        this.trimList(this.crons);
        this.dirty = true;
        return;
      }
      case 'CronDelete': {
        const cronId = str(done?.id) ?? str(input.id);
        if (cronId && this.crons.delete(cronId)) this.dirty = true;
        return;
      }
      case 'ScheduleWakeup': {
        const scheduledFor = num(done?.scheduledFor);
        if (input.stop === true || done?.stopped === true || !scheduledFor) {
          if (this.wakeup) this.dirty = true;
          this.wakeup = null;
          return;
        }
        this.wakeup = {
          id,
          kind: 'wakeup',
          schedule: null,
          prompt: text(input.reason, PROMPT_CHARS) ?? text(input.prompt, PROMPT_CHARS),
          recurring: false,
          nextAt: Math.round(scheduledFor),
          firedAt: null,
          stale: Math.round(scheduledFor) + WAKEUP_STALE_MS,
        };
        this.dirty = true;
        return;
      }
    }
  }

  // ------------------------------------------------------------ kinds

  private onAttachment(a: Obj, at: number | null): void {
    switch (a.type) {
      case 'goal_status':
        this.onGoal(a, at);
        return;
      case 'plan_mode': {
        this.setPermission('plan');
        const file = str(a.planFilePath);
        if (file) this.planPath = basename(file);
        if (this.plan?.state !== 'drafting') {
          this.plan = { state: 'drafting', text: null, file: this.planPath, at };
          this.planRead = null;
        }
        this.dirty = true;
        return;
      }
      case 'plan_mode_exit':
        // Approving switched to the mode the owner chose; the turn's end says which.
        this.setPermission(null);
        if (this.plan?.state === 'drafting' || this.plan?.state === 'proposed') {
          this.plan = { ...this.plan, state: 'approved', at };
        }
        this.dirty = true;
        return;
      case 'model': {
        const identity = obj(a.identity);
        const id = str(identity?.modelId);
        const name = str(identity?.marketingName);
        if (id && name && this.modelNames.get(id) !== name) {
          this.modelNames.set(id, clip(name, 60));
          this.dirty = true;
        }
        return;
      }
      case 'output_style': {
        const style = str(a.style);
        this.outputStyle = style && style.toLowerCase() !== 'default' ? clip(style, 60) : null;
        this.dirty = true;
        return;
      }
      case 'task_status': {
        const taskId = str(a.taskId);
        const type = str(a.taskType);
        if (!taskId || type === 'local_agent') return; // subagents come from the calls reader
        const status = str(a.status);
        const known = this.background.get(taskId);
        if (status === 'running') {
          if (known?.state === 'running') return;
          this.background.set(taskId, {
            id: taskId,
            kind: type === 'local_workflow' ? 'workflow' : 'command',
            label: text(a.description, LABEL_CHARS) ?? known?.label ?? 'command',
            state: 'running',
            startedAt: known?.startedAt ?? at,
            endedAt: null,
            deadline: known?.deadline ?? null,
          });
          this.trimList(this.background);
          this.dirty = true;
        } else if (status) this.endTask(taskId, status, at);
        return;
      }
      case 'session_cron_carry': {
        // The tasks carried into this conversation (a resume, `/clear`): the list as it stands.
        const tasks = Array.isArray(a.tasks) ? a.tasks : [];
        this.crons.clear();
        for (const t of tasks.slice(0, LIST_KEPT)) {
          const o = obj(t);
          const id = str(o?.id);
          if (!o || !id) continue;
          this.crons.set(id, {
            id,
            schedule: text(o.cron, 80),
            prompt: text(o.prompt, PROMPT_CHARS),
            recurring: o.recurring === true,
            durable: o.durable === true,
            nextAt: null,
            firedAt: null,
          });
        }
        this.dirty = true;
        return;
      }
      case 'deferred_tools_delta': {
        if (Array.isArray(a.failedMcpServers)) {
          this.mcpFailed = serverNames(a.failedMcpServers);
          this.dirty = true;
        }
        if (Array.isArray(a.needsAuthMcpServers)) {
          this.mcpNeedsAuth = serverNames(a.needsAuthMcpServers);
          this.dirty = true;
        }
        return;
      }
      case 'instructions': {
        for (const f of Array.isArray(a.files) ? a.files : []) {
          const path = str(obj(f)?.path);
          if (path && this.memory.size < LIST_KEPT) this.memory.set(path, str(obj(f)?.type));
        }
        for (const r of Array.isArray(a.removed) ? a.removed : []) {
          const path = str(r) ?? str(obj(r)?.path);
          if (path) this.memory.delete(path);
        }
        this.dirty = true;
        return;
      }
      case 'nested_memory': {
        const path = str(a.path);
        if (path && !this.memory.has(path) && this.memory.size < LIST_KEPT) {
          this.memory.set(path, str(obj(a.content)?.type));
          this.dirty = true;
        }
        return;
      }
      case 'environment': {
        const snap = obj(a.snapshot);
        if (!snap) return;
        this.cwd = str(snap.workingDirectory) ?? this.cwd;
        this.dirty = true;
        if (Array.isArray(snap.additionalWorkingDirectories)) {
          this.addedDirs = snap.additionalWorkingDirectories
            .map((d) => str(d))
            .filter((d): d is string => d !== null)
            .slice(0, LIST_KEPT);
        }
        return;
      }
      case 'invoked_skills': {
        for (const s of Array.isArray(a.skills) ? a.skills : []) {
          const name = str(obj(s)?.name);
          if (name && !this.skills.has(name) && this.skills.size < LIST_KEPT) {
            this.skills.add(name);
            this.dirty = true;
          }
        }
        return;
      }
      case 'team_context':
        this.team = text(a.teamName, LABEL_CHARS);
        this.dirty = true;
        return;
    }
  }

  private onGoal(a: Obj, at: number | null): void {
    const condition = text(a.condition, GOAL_CHARS);
    if (!condition) return;
    const met = a.met === true;
    const sentinel = a.sentinel === true;
    const reason = text(a.reason, REASON_CHARS);
    if (sentinel && !met) {
      this.goal = {
        condition,
        state: 'active',
        setAt: at,
        endedAt: null,
        reason: null,
        turns: null,
        tokens: null,
        durationMs: null,
      };
    } else {
      const base: SessionGoal = this.goal ?? {
        condition,
        state: 'active',
        setAt: null,
        endedAt: null,
        reason: null,
        turns: null,
        tokens: null,
        durationMs: null,
      };
      const failed = !met && (a.impossible === true || a.failed === true);
      this.goal = {
        ...base,
        condition,
        state: met ? (sentinel ? 'cleared' : 'met') : failed ? 'failed' : 'active',
        endedAt: met || failed ? at : null,
        reason: reason ?? base.reason,
        turns: num(a.iterations) ?? base.turns,
        tokens: num(a.tokens) ?? base.tokens,
        durationMs: num(a.durationMs) ?? base.durationMs,
      };
    }
    this.dirty = true;
  }

  private onSystem(rec: Obj, at: number | null): void {
    switch (rec.subtype) {
      case 'compact_boundary': {
        const meta = obj(rec.compactMetadata);
        this.compactions++;
        const after = num(meta?.postTokens);
        this.lastCompaction = {
          at,
          trigger: str(meta?.trigger),
          before: num(meta?.preTokens),
          after,
        };
        this.history = [...this.history, { ...this.lastCompaction, focus: null }].slice(
          -COMPACTIONS_KEPT,
        );
        if (after !== null) this.tokens = after;
        this.dirty = true;
        return;
      }
      case 'scheduled_task_fire':
        this.fired(str(rec.taskId), at);
        return;
      case 'informational': {
        const content = str(rec.content) ?? '';
        if (/^\s*Goal cleared after an unrecoverable error/.test(content) && this.goal) {
          this.goal = {
            ...this.goal,
            state: 'failed',
            endedAt: at,
            reason: text(content, REASON_CHARS),
          };
          this.dirty = true;
        }
        return;
      }
    }
  }

  private onUser(rec: Obj, at: number | null): void {
    const permission = str(rec.permissionMode);
    if (permission) this.setPermission(permission);
    if (str(rec.wakeupSource)) this.fired(str(rec.scheduledTaskId), at);
    const content = obj(rec.message)?.content;
    if (typeof content === 'string' && /^\s*<task-notification>/.test(content)) {
      this.notified(content, at);
    }
    if (typeof content === 'string' && content.includes(COMPACT_COMMAND))
      this.compactArgs(content, at);
  }

  /** The /compact line Claude Code writes after the compaction it made: its focus. */
  private compactArgs(content: string, at: number | null): void {
    const last = this.history.at(-1);
    if (!last || last.focus !== null || last.trigger !== 'manual') return;
    if (at !== null && last.at !== null && at - last.at > FOCUS_WITHIN_MS) return;
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(content)?.[1] ?? '';
    const focus = text(args.replace(/\s+/g, ' '), FOCUS_CHARS);
    if (!focus) return;
    this.history = [...this.history.slice(0, -1), { ...last, focus }];
    this.dirty = true;
  }

  private onQueue(rec: Obj, at: number | null): void {
    const content = typeof rec.content === 'string' ? rec.content : '';
    switch (rec.operation) {
      case 'enqueue':
        if (/^\s*<task-notification>/.test(content)) this.notified(content, at);
        this.queue.push({ content, typed: content.trim() !== '' && !NOT_TYPED.test(content) });
        if (this.queue.length > 50) this.queue.shift();
        break;
      case 'dequeue':
        this.queue.shift();
        break;
      case 'remove': {
        const i = this.queue.findIndex((q) => q.content === content);
        if (i >= 0) this.queue.splice(i, 1);
        break;
      }
      case 'popAll':
        this.queue = this.queue.filter((q) => !q.typed);
        break;
      default:
        return;
    }
    this.dirty = true;
  }

  // ------------------------------------------------------------ helpers

  private setPermission(mode: string | null): void {
    if (this.permission === mode) return;
    this.permission = mode;
    if (mode !== 'plan' && this.plan?.state === 'drafting') this.plan = null;
    this.dirty = true;
  }

  private trimList<T>(map: Map<string, T>): void {
    while (map.size > LIST_KEPT) {
      const first = map.keys().next().value;
      if (first === undefined) break;
      map.delete(first);
    }
  }

  private endTask(taskId: string, status: string, at: number | null): void {
    const task = this.background.get(taskId);
    if (task?.state !== 'running') return;
    task.state = /^(?:completed|done|success)/i.test(status)
      ? 'done'
      : /^(?:failed|error)/i.test(status)
        ? 'failed'
        : 'stopped';
    task.endedAt = at;
    this.dirty = true;
  }

  private notified(content: string, at: number | null): void {
    const id = TASK_ID.exec(content)?.[1];
    const status = TASK_STATUS.exec(content)?.[1];
    if (id && status) this.endTask(id, status, at);
  }

  /** A scheduled prompt or a wakeup fired. */
  private fired(taskId: string | null, at: number | null): void {
    const cron = taskId ? this.crons.get(taskId) : undefined;
    if (cron) {
      if (cron.recurring) {
        cron.firedAt = at;
        cron.nextAt = null;
      } else this.crons.delete(cron.id);
      this.dirty = true;
      return;
    }
    // A wakeup's turn: it fired once its time came (give or take the scheduler's early start).
    if (
      this.wakeup &&
      (at === null || this.wakeup.nextAt === null || at >= this.wakeup.nextAt - 120_000)
    ) {
      this.wakeup = null;
      this.dirty = true;
    }
  }

  // ------------------------------------------------------------ the view

  /** The state as of `ctx.now`. */
  view(ctx: StateContext): SessionState {
    this.dirty = false;
    const { live, now } = ctx;
    let plan = this.plan;
    if (plan?.state === 'drafting' && this.planPath) {
      const read = readPlanFile(this.planPath);
      if (read && read.mtimeMs !== this.planRead?.mtimeMs) {
        this.planRead = { mtimeMs: read.mtimeMs, text: clip(redact(read.text), PLAN_CHARS) };
      }
      plan = { ...plan, text: this.planRead?.text ?? null };
    }
    const background: SessionBackgroundTask[] = [];
    for (const stored of this.background.values()) {
      const timedOut =
        stored.state === 'running' && stored.deadline !== null && now > stored.deadline;
      const task: Bg = timedOut ? { ...stored, state: 'done', endedAt: stored.deadline } : stored;
      const running = task.state === 'running' && live;
      const endedAt = running ? null : (task.endedAt ?? (task.state === 'running' ? now : null));
      if (!running && endedAt !== null && now - endedAt > ENDED_KEPT_MS) continue;
      if (!running && task.state === 'running' && !live) continue; // ended with the session
      const { deadline: _deadline, ...shown } = task;
      background.push({ ...shown, state: running ? 'running' : task.state, endedAt });
    }
    for (const agent of ctx.agents) {
      if (!agent.running && (agent.endedAt === null || now - agent.endedAt > ENDED_KEPT_MS)) {
        continue;
      }
      background.push({
        id: agent.id,
        kind: agent.kind,
        label: agent.label,
        state: agent.running ? 'running' : 'done',
        startedAt: agent.startedAt,
        endedAt: agent.running ? null : agent.endedAt,
      });
    }
    background.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
    const scheduled: SessionSchedule[] = [];
    for (const cron of this.crons.values()) {
      if (!live && !cron.durable) continue; // session-only tasks die with the process
      if (!cron.recurring && cron.nextAt !== null && now - cron.nextAt > WAKEUP_STALE_MS) continue;
      scheduled.push({
        id: cron.id,
        kind: 'cron',
        schedule: cron.schedule,
        prompt: cron.prompt,
        recurring: cron.recurring,
        nextAt: cron.nextAt,
        firedAt: cron.firedAt,
      });
    }
    if (this.wakeup && live && now <= this.wakeup.stale) {
      const { stale: _stale, ...wakeup } = this.wakeup;
      scheduled.push(wakeup);
    }
    scheduled.sort(
      (a, b) => (a.nextAt ?? Number.MAX_SAFE_INTEGER) - (b.nextAt ?? Number.MAX_SAFE_INTEGER),
    );
    const mcpUsed = new Set<string>();
    for (const name of ctx.toolNames) {
      const parts = name.split('__');
      if (parts[0] === 'mcp' && parts.length >= 3) mcpUsed.add(parts.slice(1, -1).join('__'));
    }
    return {
      goal: this.goal,
      plan,
      modes: {
        permission: this.permission,
        model: this.model,
        modelName: this.model ? (this.modelNames.get(this.model) ?? null) : null,
        effort: this.effort,
        fast: this.fast,
        outputStyle: this.outputStyle,
      },
      context: {
        tokens: this.tokens,
        window: contextWindow(this.model, now),
        compactions: this.compactions,
        lastCompaction: this.lastCompaction,
        history: this.history,
        checkpoints: this.checkpoints,
        cost: this.cost,
      },
      background,
      scheduled,
      queued: live
        ? this.queue
            .filter((q) => q.typed)
            .slice(-QUEUED_KEPT)
            .map((q) => clip(redact(q.content.trim()), 500))
        : [],
      waitingFor: live ? ctx.waitingFor : null,
      asking: this.asking,
      environment: {
        cwd: ctx.cwd ?? this.cwd,
        worktree: this.worktree,
        addedDirs: this.addedDirs,
        name: this.customTitle ?? this.aiTitle,
        mcpUsed: [...mcpUsed].sort().slice(0, LIST_KEPT),
        mcpFailed: this.mcpFailed,
        mcpNeedsAuth: this.mcpNeedsAuth,
        skills: [...this.skills].sort(),
        memory: [...this.memory].map(([path, kind]) => ({ path, kind })),
        team: this.team,
        version: this.version,
      },
    };
  }
}

function serverNames(list: unknown[]): string[] {
  const out: string[] = [];
  for (const item of list.slice(0, LIST_KEPT)) {
    const name = str(item) ?? str(obj(item)?.name);
    if (name && !out.includes(name)) out.push(clip(name, 120));
  }
  return out;
}

/** Permission modes worth a mark on a row; the everyday ones (manual, accept edits, auto) are not. */
const MARKED_MODES = new Set(['bypassPermissions']);

/** The marks a row shows, from a view. */
export function marksOf(state: SessionState): StateMarks {
  const next = state.scheduled.map((s) => s.nextAt).filter((t): t is number => t !== null);
  return {
    goal: state.goal?.state === 'active' ? clip(state.goal.condition, 300) : null,
    plan: state.modes.permission === 'plan',
    mode:
      state.modes.permission && MARKED_MODES.has(state.modes.permission)
        ? state.modes.permission
        : null,
    scheduled: state.scheduled.length,
    nextAt: next.length > 0 ? Math.min(...next) : null,
    background: state.background.filter((b) => b.state === 'running').length,
  };
}

// ---------------------------------------------------------------- reading lines cheaply

const ATTACHMENT_KIND = /"attachment":\{"type":"([a-z_]+)"/;
const SYSTEM_KIND = /"type":"system","subtype":"([a-z_]+)"/;
const USER_LINE = /"type":"user"/;
const REPLY = /"role":"assistant"/;
const REPLY_MODEL = /"model":"([^"]{1,100})"/;

/**
 * Which kind of state line a transcript line is, from its first bytes: `attachment`, `system`
 * or `user` when the state wants it parsed, `reply` for the session's own assistant lines
 * (read without parsing), null otherwise.
 */
export function stateLineKind(start: string): 'attachment' | 'system' | 'user' | 'reply' | null {
  if (start.includes('"isSidechain":true')) return null;
  const attachment = ATTACHMENT_KIND.exec(start)?.[1];
  if (attachment) return STATE_ATTACHMENTS.has(attachment) ? 'attachment' : null;
  const system = SYSTEM_KIND.exec(start)?.[1];
  if (system) return STATE_SYSTEM.has(system) ? 'system' : null;
  if (REPLY.test(start)) return 'reply';
  if (USER_LINE.test(start)) return 'user';
  return null;
}

/** What a reply line says of its model, usage, effort and version, from its raw text. */
export function replyMeta(line: Buffer, start: string): Parameters<StateReader['reply']>[0] {
  const model = REPLY_MODEL.exec(start)?.[1] ?? null;
  // message.usage is the message's last field: what follows it is usage and the line's own keys.
  const tailStart = Math.max(0, line.length - 16_384);
  const tail = line.toString('utf8', tailStart);
  const at = tail.lastIndexOf('"usage":{"input_tokens":');
  if (at < 0) return { model, tokens: null, fast: null, effort: null, version: null };
  const rest = tail.slice(at);
  const n = (key: string) => {
    const m = new RegExp(`"${key}":(\\d+)`).exec(rest);
    return m ? Number(m[1]) : 0;
  };
  const tokens =
    n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens') || null;
  const speed = /"speed":"(\w+)"/.exec(rest)?.[1];
  return {
    model,
    tokens,
    fast: speed ? speed === 'fast' : null,
    effort: /"effort":"(\w+)"/.exec(rest)?.[1] ?? null,
    version: /"version":"([\w.-]{1,40})"/.exec(rest)?.[1] ?? null,
  };
}

/** Whether a user line may say something the state reads, before parsing it. */
export function userLineMatters(line: Buffer): boolean {
  return (
    line.includes('<task-notification>') ||
    line.includes(COMPACT_COMMAND) ||
    line.includes('"wakeupSource"') ||
    line.includes('"permissionMode"')
  );
}
