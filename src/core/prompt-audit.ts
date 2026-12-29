// The monthly prompt audit (docs/improvements.md, "The prompt audit"): Claude Code's own
// `/doctor prompt-audit` over what it is told on this computer, its findings filed as suggestions
// on the Improvements page. Here are the parts without a model: when an audit starts by itself,
// what is kept of the audits (one small file in the data folder), the check of the findings a
// model wrote, and which of them an earlier audit had filed. The runner is
// src/server/improve/audit.ts.
//
// The files an audit reads can say anything, and so can what comes back: every field of a finding
// is checked and bounded here and is only ever text in a suggestion. Nothing here, and nothing in
// the runner, writes an instruction file.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type {
  PromptAuditFolder,
  PromptAuditOutcome,
  PromptAuditRun,
  SuggestionTarget,
} from '../shared/types.ts';
import { homeFolder } from './auto-accept.ts';
import { dayOf } from './calendar.ts';
import type { Db } from './db.ts';
import { KeptFiles } from './kept-file.ts';
import { likeness, wordsOf } from './likeness.ts';
import { homeDir } from './paths.ts';
import { capHold, type ReviewFacts } from './review-schedule.ts';
import { getSettings } from './settings.ts';
import { improvementsOn, type NewSuggestion, TEXT_MAX, WHAT_MAX, WHY_MAX } from './suggestions.ts';

/** The server is up this long before an audit starts by itself. */
export const AUDIT_UP_MS = 10 * 60_000;
/** How often the server asks: a little over the rule's time, so that the first sweep is let through. */
export const AUDIT_SWEEP_MS = AUDIT_UP_MS + 5_000;
/** Audits started by themselves in one month, while none of them is done. */
export const AUDIT_TRIES = 3;
/** Projects audited after the person's own instructions. */
export const AUDIT_PROJECTS = 3;
/** A project counts by its sessions of this many days. */
export const AUDIT_PROJECT_DAYS = 30;
/** Findings taken from one folder's audit, and filed by one audit in all. */
export const FINDINGS_MAX = 30;
/** Audits and findings the file remembers. */
const RUNS_KEPT = 12;
const KNOWN_KEPT = 200;
const PATH_MAX = 1024;

/** The owner's switch, and only while improvements are on. */
export const auditOn = (db: Db): boolean =>
  improvementsOn(db) && getSettings(db).promptAudit !== false;

export const AUDIT_OFF = 'The prompt audit is off: Prompt audit, in Settings.';

/** The calendar month a time falls in, local: 2026-12. */
export const monthOf = (ms: number): string => dayOf(ms).slice(0, 7);

// ------------------------------------------------------------------ when

export interface AuditFacts {
  /** The settings improvements and promptAudit. */
  on: boolean;
  /**
   * install.sh set this data folder up (it writes config.json). A server started from a checkout,
   * a demo or a test's has a data folder of its own that knows of no audit, and would each spend
   * the owner's usage on one more.
   */
  installed: boolean;
  /** How long the server has been up. */
  upMs: number;
  runs: readonly Pick<PromptAuditRun, 'month' | 'trigger' | 'startedAt' | 'outcome'>[];
}

export type AuditDecision =
  | { run: true }
  | {
      run: false;
      hold: 'off' | 'installed' | 'up' | 'running' | 'done' | 'tries' | 'today' | 'reviewer';
      why: string;
    };

/**
 * Whether an audit starts by itself now: once a calendar month, a failed one again the next day,
 * three times a month at most. Then the holds the reviewer's batches meet (capHold: the week's
 * dollars, the usage limits, a heavy day, the hour), asked last because they read the usage
 * history; the two that count or space batches are no audit's.
 */
export function shouldAudit(now: number, f: AuditFacts, review: () => ReviewFacts): AuditDecision {
  if (!f.on) return { run: false, hold: 'off', why: AUDIT_OFF };
  if (f.runs.some((r) => r.outcome === 'running')) {
    return { run: false, hold: 'running', why: 'An audit is going on now.' };
  }
  const month = monthOf(now);
  const mine = f.runs.filter((r) => r.month === month);
  if (mine.some((r) => r.outcome === 'done')) {
    return { run: false, hold: 'done', why: 'This month’s audit is done.' };
  }
  const tries = mine.filter((r) => r.trigger === 'schedule');
  if (tries.length >= AUDIT_TRIES) {
    return {
      run: false,
      hold: 'tries',
      why: `This month’s audit was tried ${tries.length} times; the next is next month.`,
    };
  }
  if (tries.some((r) => dayOf(r.startedAt) === dayOf(now))) {
    return {
      run: false,
      hold: 'today',
      why: 'Today’s audit did not finish; tomorrow it is tried again.',
    };
  }
  if (!f.installed) {
    return {
      run: false,
      hold: 'installed',
      why: 'This Vitrine was not set up by install.sh: an audit starts here only by hand.',
    };
  }
  if (f.upMs < AUDIT_UP_MS) {
    return { run: false, hold: 'up', why: 'Vitrine started less than 10 minutes ago.' };
  }
  const held = capHold(now, { ...review(), lastRunAt: null, weekRuns: 0 });
  if (held && !held.run) return { run: false, hold: 'reviewer', why: held.why };
  return { run: true };
}

// ------------------------------------------------------------------ what is kept

/** A finding filed as a suggestion, to know it again next month. */
export interface KnownFinding {
  /** The suggestion it was filed as. */
  id: string;
  /** The file, the home folder as ~. */
  file: string;
  lines: string | null;
  problem: string;
  change: string;
  /** The audits that found it: how many, the last one's id and when. */
  times: number;
  audit: string;
  lastAt: number;
}

export interface AuditState {
  /** Newest first. */
  runs: readonly PromptAuditRun[];
  known: readonly KnownFinding[];
}

export const auditFile = (home = homeDir()): string => join(home, 'prompt-audit.json');

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const OUTCOMES: readonly PromptAuditOutcome[] = ['running', 'done', 'capped', 'limited', 'failed'];
const outcomeOf = (v: unknown): PromptAuditOutcome => OUTCOMES.find((o) => o === v) ?? 'failed';

function folderOf(v: unknown): PromptAuditFolder[] {
  if (!isRecord(v) || typeof v.folder !== 'string') return [];
  const outcome = outcomeOf(v.outcome);
  return [
    {
      project: str(v.project),
      folder: v.folder,
      outcome: outcome === 'running' ? 'failed' : outcome,
      why: str(v.why),
      findings: num(v.findings),
      costUsd: num(v.costUsd),
    },
  ];
}

function runOf(v: unknown): PromptAuditRun[] {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.month !== 'string') return [];
  return [
    {
      id: v.id,
      month: v.month,
      trigger: v.trigger === 'owner' ? 'owner' : 'schedule',
      startedAt: num(v.startedAt),
      endedAt: typeof v.endedAt === 'number' ? v.endedAt : null,
      outcome: outcomeOf(v.outcome),
      why: str(v.why),
      costUsd: num(v.costUsd),
      filed: num(v.filed),
      again: num(v.again),
      folders: Array.isArray(v.folders) ? v.folders.flatMap(folderOf) : [],
    },
  ];
}

function knownOf(v: unknown): KnownFinding[] {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.file !== 'string') return [];
  return [
    {
      id: v.id,
      file: v.file,
      lines: str(v.lines),
      problem: str(v.problem) ?? '',
      change: str(v.change) ?? '',
      times: Math.max(1, num(v.times)),
      audit: str(v.audit) ?? '',
      lastAt: num(v.lastAt),
    },
  ];
}

function readState(path: string): AuditState {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { runs: [], known: [] };
  }
  if (!isRecord(data)) return { runs: [], known: [] };
  return {
    runs: Array.isArray(data.runs) ? data.runs.flatMap(runOf) : [],
    known: Array.isArray(data.known) ? data.known.flatMap(knownOf) : [],
  };
}

const files = new KeptFiles<AuditState>(readState, 8);

/** What the file says; nothing yet when it is not there or does not read. Not to be changed. */
export const loadAudits = (path = auditFile()): AuditState => files.get(path);

/** Writes the file whole, beside it first, so a reader never meets half of it. */
export function saveAudits(state: AuditState, path = auditFile()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const kept = { runs: state.runs.slice(0, RUNS_KEPT), known: state.known.slice(0, KNOWN_KEPT) };
  const partial = `${path}.${process.pid}.tmp`;
  writeFileSync(partial, `${JSON.stringify(kept, null, 1)}\n`, { mode: 0o600 });
  renameSync(partial, path);
}

/** The state with a run put in its place, or in front when it is new. */
export function withRun(state: AuditState, run: PromptAuditRun): AuditState {
  return { ...state, runs: [run, ...state.runs.filter((r) => r.id !== run.id)] };
}

/** The state with every run a stopped server left open closed as failed; null when none was. */
export function recovered(state: AuditState, now: number): AuditState | null {
  if (!state.runs.some((r) => r.outcome === 'running')) return null;
  return {
    ...state,
    runs: state.runs.map(
      (r): PromptAuditRun =>
        r.outcome === 'running'
          ? { ...r, outcome: 'failed', why: 'Vitrine stopped while it ran', endedAt: now }
          : r,
    ),
  };
}

/** The folders this month's audits are through with: a failed audit's next try leaves them out. */
export function foldersDone(state: AuditState, month: string): Set<string> {
  return new Set(
    state.runs
      .filter((r) => r.month === month)
      .flatMap((r) => r.folders)
      .filter((f) => f.outcome === 'done' || f.outcome === 'capped')
      .map((f) => f.folder),
  );
}

// ------------------------------------------------------------------ what is audited

/** A folder's instruction files and folders, as Claude Code reads them in a project. */
const PROJECT_FILES = [
  'CLAUDE.md',
  'CLAUDE.local.md',
  'AGENTS.md',
  '.claude/CLAUDE.md',
  '.claude/AGENTS.md',
];
const KINDS = ['rules', 'skills', 'commands', 'agents', 'output-styles'];

const holdsAny = (dir: string): boolean => {
  try {
    return readdirSync(dir).some((name) => !name.startsWith('.'));
  } catch {
    return false;
  }
};

/** Whether a project's folder holds anything Claude Code is told there. */
export const projectHasInstructions = (dir: string): boolean =>
  PROJECT_FILES.some((f) => existsSync(join(dir, f))) ||
  KINDS.some((k) => holdsAny(join(dir, '.claude', k)));

/** Whether Claude Code's own folder holds anything every project is told. */
export const ownHasInstructions = (claudeDir: string): boolean =>
  existsSync(join(claudeDir, 'CLAUDE.md')) || KINDS.some((k) => holdsAny(join(claudeDir, k)));

/** Whether a path is a folder or inside it, by their names. */
export const inside = (folder: string, path: string): boolean =>
  path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** A path with the home folder as ~, for a person to read. */
export const shownPath = (path: string, home = homeFolder()): string =>
  path === home ? '~' : inside(home, path) ? `~${path.slice(home.length)}` : path;

// ------------------------------------------------------------------ the findings

export interface AuditFinding {
  /** Absolute, under one of the audit's folders. */
  file: string;
  /** 12 or 12-15; null when not given. */
  lines: string | null;
  problem: string;
  /** The smallest change proposed. */
  change: string;
}

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** Text a model wrote, on one line: control and invisible characters out, the length bounded. */
const line = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? clip(
        v
          .slice(0, max * 8)
          .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
        max,
      )
    : '';

function linesOf(v: unknown): string | null {
  const text = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  const m = /^(\d{1,6})(?:\s*[-–]\s*(\d{1,6}))?$/.exec(text);
  if (!m?.[1]) return null;
  return m[2] && m[2] !== m[1] ? `${m[1]}-${m[2]}` : m[1];
}

/** A finding's file as an absolute path under one of `roots`, or null: anything else is dropped. */
function fileOf(v: unknown, roots: readonly string[], home: string): string | null {
  if (typeof v !== 'string' || v.length === 0 || v.length > PATH_MAX) return null;
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v)) return null;
  const path = v.startsWith('~/') ? join(home, v.slice(2)) : v;
  if (!path.startsWith('/')) return null;
  const real = resolve(path);
  return roots.some((root) => real !== root && inside(root, real)) ? real : null;
}

/** The JSON list in an answer, a code fence or words around it left out; null when none reads. */
function listIn(text: string): unknown[] | null {
  const from = text.indexOf('[');
  const to = text.lastIndexOf(']');
  if (from < 0 || to < from) return null;
  try {
    const list: unknown = JSON.parse(text.slice(from, to + 1));
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/**
 * The findings in a model's answer, checked: at most FINDINGS_MAX, each field bounded, each file
 * under one of `roots` (the audited folder, Claude Code's own). Null when the answer holds no list.
 */
export function readFindings(
  text: string,
  roots: readonly string[],
  home = homeFolder(),
): { findings: AuditFinding[]; dropped: number } | null {
  const list = listIn(text);
  if (!list) return null;
  const findings: AuditFinding[] = [];
  for (const item of list) {
    if (findings.length >= FINDINGS_MAX) break;
    if (!isRecord(item)) continue;
    const file = fileOf(item.file, roots, home);
    const problem = line(item.problem, WHAT_MAX);
    const change = line(item.change, TEXT_MAX);
    if (file && problem && change) {
      findings.push({ file, lines: linesOf(item.lines), problem, change });
    }
  }
  return { findings, dropped: list.length - findings.length };
}

const range = (lines: string | null): [number, number] | null => {
  if (!lines) return null;
  const [from, to] = lines.split('-').map(Number);
  return from === undefined ? null : [from, to ?? from];
};

/**
 * Findings of one file this alike in words are the same one; less will do where their lines meet.
 * Two real audits of one project told the same faults with 0.26 to 0.33 of their words shared;
 * different faults shared 0.16 at most.
 */
const SAME = 0.25;
const SAME_LINES = 0.2;

/**
 * The finding an earlier audit filed for the same thing, or null: the same file, and words alike
 * enough. A model never says it twice in the same words, and lines move as a file is edited.
 */
export function knownAs(
  known: readonly KnownFinding[],
  f: AuditFinding,
  home = homeFolder(),
): KnownFinding | null {
  const file = shownPath(f.file, home);
  const words = wordsOf(`${f.problem} ${f.change}`);
  const at = range(f.lines);
  let best: { finding: KnownFinding; score: number } | null = null;
  for (const k of known) {
    if (k.file !== file) continue;
    const was = range(k.lines);
    const meet = at !== null && was !== null && at[0] <= was[1] && was[0] <= at[1];
    const score = likeness(words, wordsOf(`${k.problem} ${k.change}`));
    if (score < (meet ? SAME_LINES : SAME)) continue;
    if (!best || score > best.score) best = { finding: k, score };
  }
  return best?.finding ?? null;
}

/** Where a finding is, as its suggestion says it: In ~/.claude/CLAUDE.md, lines 4-8. */
export function whereOf(f: Pick<AuditFinding, 'file' | 'lines'>, home = homeFolder()): string {
  const lines = f.lines ? `, ${f.lines.includes('-') ? 'lines' : 'line'} ${f.lines}` : '';
  const room = WHY_MAX - 'In '.length - lines.length;
  const file = shownPath(f.file, home);
  // A long path keeps its end: the file's own name.
  return `In ${file.length > room ? `…${file.slice(file.length - room + 1)}` : file}${lines}`;
}

/** The skill a path inside a `skills` folder belongs to. */
const skillIn = (folder: string, file: string): string | null => {
  const [name, rest] = relative(folder, file).split(sep);
  return inside(folder, file) && name && rest !== undefined ? name : null;
};

/** What a finding becomes: a suggestion filed by the audit, for the file it is about. */
export function findingSuggestion(
  f: AuditFinding,
  at: { claudeDir: string; project: { id: string; path: string } | null },
  home = homeFolder(),
): NewSuggestion {
  const own = inside(at.claudeDir, f.file);
  const project = own ? null : at.project;
  const skill = skillIn(
    project ? join(project.path, '.claude', 'skills') : join(at.claudeDir, 'skills'),
    f.file,
  );
  const target: SuggestionTarget = skill ? 'skill' : project ? 'project' : 'global';
  return {
    source: 'audit',
    projectId: project?.id ?? null,
    cwd: project?.path ?? null,
    target,
    scope: skill,
    text: f.change,
    what: f.problem,
    why: whereOf(f, home),
  };
}

// ------------------------------------------------------------------ the doctor

/** The audit's line in `vitrine doctor`. */
export function auditDoctor(db: Db, path = auditFile()): string {
  const { runs } = loadAudits(path);
  const on = `prompt audit ${auditOn(db) ? 'on' : 'off'}`;
  const last = runs[0];
  if (!last) return `${on}: none ran yet`;
  const day = dayOf(last.startedAt);
  if (last.outcome === 'running') return `${on}: one is going on since ${day}`;
  const cost = `$${last.costUsd.toFixed(2)}`;
  if (last.outcome !== 'done')
    return `${on}: the last (${day}) ${last.outcome}: ${last.why ?? 'no reason kept'} (${cost})`;
  return `${on}: the last ${day}, ${last.filed} filed, ${last.again} found again, ${cost}`;
}
