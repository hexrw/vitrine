// What a wait asks a forge's own command line tool (gh, glab), and how its answer reads
// (docs/scheduling.md, "Waiting for something to happen"). The tool runs in the session's folder
// with the person's own login, with fixed arguments: a number, or a branch's name checked first.
// Plain functions; the look that runs the tool is wake-look.ts. Names a forge sends (a check's, a
// commenter's) are somebody else's words: cleaned and cut before they reach a prompt.
import type { CommentMark, Look, PullGoal, WaitForge } from './wake-when.ts';

export interface ForgeTool {
  command: string;
  label: string;
  login: string;
}
export const FORGE_TOOLS: Record<WaitForge, ForgeTool> = {
  github: { command: 'gh', label: 'the GitHub CLI (gh)', login: 'gh auth login' },
  gitlab: { command: 'glab', label: 'the GitLab CLI (glab)', login: 'glab auth login' },
};

/** What is asked: a pull request's or a branch's state, or a run's. */
export type ForgeAsk =
  | { kind: 'pull'; ref: string; goal: PullGoal; forge: WaitForge; mark: CommentMark | null }
  | { kind: 'run'; run: string; forge: WaitForge };

export const isNumber = (ref: string): boolean => /^[1-9]\d{0,17}$/.test(ref);
/** A branch's name that is no option and holds nothing a URL or a shell would read. */
export const isBranch = (ref: string): boolean =>
  ref.length <= 200 && /^[A-Za-z0-9_][\w./@+-]*$/.test(ref) && !ref.includes('..');

/** The tool's arguments, all of them reads. */
export function forgeArgs(ask: ForgeAsk): string[] {
  if (ask.forge === 'gitlab') {
    const project = 'projects/:fullpath';
    if (ask.kind === 'run') return ['api', `${project}/pipelines/${ask.run}`];
    return isNumber(ask.ref)
      ? ['api', `${project}/merge_requests/${ask.ref}`]
      : ['api', `${project}/pipelines?ref=${encodeURIComponent(ask.ref)}&per_page=1`];
  }
  if (ask.kind === 'run') {
    return ['run', 'view', ask.run, '--json', 'status,conclusion,workflowName'];
  }
  if (!isNumber(ask.ref)) {
    const fields = 'status,conclusion,workflowName,headSha,createdAt';
    return ['run', 'list', '--branch', ask.ref, '--limit', '30', '--json', fields];
  }
  const fields = {
    checks: 'state,statusCheckRollup',
    merged: 'state',
    comment: 'state,comments,reviews',
  }[ask.goal];
  return ['pr', 'view', ask.ref, '--json', fields];
}

// ------------------------------------------------------------------ reading the answer

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const time = (v: unknown): number => Date.parse(str(v)) || 0;
/** Somebody else's word in one of ours: no control characters, no brackets of a marker, short. */
const name = (v: unknown): string =>
  str(v)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what goes
    .replace(/[\u0000-\u001f\u007f[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

interface Check {
  name: string;
  state: 'runs' | 'passed' | 'failed' | 'skipped';
  /** Which of two with one name counts: the later. */
  at: number;
}

const PASSED = new Set(['success', 'neutral']);
const SKIPPED = new Set(['skipped', 'stale']);
/** GitHub's conclusion of a check that has completed. */
const concluded = (conclusion: string): Check['state'] =>
  PASSED.has(conclusion) ? 'passed' : SKIPPED.has(conclusion) ? 'skipped' : 'failed';

function checkOf(c: Obj): Check {
  // An older commit status has a state alone; a check run a status, then a conclusion.
  if ('context' in c) {
    const state = str(c.state).toLowerCase();
    const runs = state === 'pending' || state === 'expected' || state === '';
    return {
      name: name(c.context),
      state: runs ? 'runs' : concluded(state),
      at: time(c.startedAt),
    };
  }
  const done = str(c.status).toLowerCase() === 'completed';
  return {
    name: [name(c.workflowName), name(c.name)].filter(Boolean).join(' / '),
    state: done ? concluded(str(c.conclusion).toLowerCase()) : 'runs',
    at: time(c.startedAt) || time(c.createdAt),
  };
}

/** The checks as one answer: ended once there are some and none runs. A re-run replaces its first. */
export function checksLook(raw: readonly Obj[], closed = false): Look {
  const latest = new Map<string, Check>();
  for (const check of raw.map(checkOf)) {
    const known = latest.get(check.name);
    if (!known || check.at >= known.at) latest.set(check.name, check);
  }
  const all = [...latest.values()];
  if (all.length === 0) {
    return closed
      ? { is: 'never', said: 'it is closed and has no checks' }
      : { is: 'no', said: 'it has no checks yet' };
  }
  const of = (state: Check['state']) => all.filter((c) => c.state === state);
  const runs = of('runs').length;
  if (runs > 0) return { is: 'no', said: `${runs} of ${all.length} checks still run` };
  const failed = of('failed');
  const named = failed.slice(0, 5).map((c) => c.name);
  const more = failed.length - named.length;
  const parts = [
    of('passed').length > 0 ? `${of('passed').length} passed` : null,
    failed.length > 0
      ? `${failed.length} failed (${named.join(', ')}${more > 0 ? ` and ${more} more` : ''})`
      : null,
    of('skipped').length > 0 ? `${of('skipped').length} skipped` : null,
  ];
  return { is: 'yes', said: `the checks ended: ${parts.filter(Boolean).join(', ')}` };
}

const merged = (state: string): Look =>
  state === 'merged'
    ? { is: 'yes', said: 'it was merged' }
    : state === 'closed'
      ? { is: 'never', said: 'it was closed without being merged' }
      : { is: 'no', said: 'it is open, not merged' };

const PIPELINE_ENDS = new Set(['success', 'failed', 'canceled', 'skipped', 'manual']);
/** A GitLab pipeline's state; one that waits for a person's click has ended as far as it goes. */
const pipeline = (raw: unknown, what: string): Look => {
  const status = name(obj(raw).status);
  if (!status) return { is: 'no', said: 'it has no pipeline yet' };
  return PIPELINE_ENDS.has(status)
    ? { is: 'yes', said: `${what} ended: ${status}` }
    : { is: 'no', said: `${what} is ${status}` };
};

const VERDICTS: Record<string, string> = {
  approved: 'approved it',
  changes_requested: 'asked for changes',
};

/** Comments and reviews against those there were when the wait was set. */
function commentLook(all: { who: string; did: string; at: number }[], before: CommentMark | null) {
  const newest = all.reduce((most, c) => Math.max(most, c.at), 0);
  const mark: CommentMark = { count: all.length, newest };
  const fresh = before ? all.filter((c) => c.at > before.newest).sort((a, b) => a.at - b.at) : [];
  const last = fresh.at(-1);
  if (!last) return { is: 'no', said: 'no new comment', mark } satisfies Look;
  const others = fresh.length - 1;
  const said = `${last.who || 'somebody'} ${last.did}${others > 0 ? `, after ${others} more new` : ''}`;
  return { is: 'yes', said, mark } satisfies Look;
}

/** What the tool printed, read; an answer that is not what was expected is no answer. */
export function readForge(ask: ForgeAsk, stdout: string): Look {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return { is: 'trouble', said: `${FORGE_TOOLS[ask.forge].command} did not answer with JSON` };
  }
  const o = obj(raw);
  if (ask.forge === 'gitlab') {
    if (ask.kind === 'run') return pipeline(raw, 'the pipeline');
    if (!isNumber(ask.ref)) return pipeline(list(raw)[0], 'its pipeline');
    const state = str(o.state).toLowerCase();
    if (ask.goal === 'merged') return merged(state);
    if (ask.goal === 'checks') {
      const look = pipeline(o.head_pipeline, 'its pipeline');
      const over = (state === 'merged' || state === 'closed') && !o.head_pipeline;
      return over ? { is: 'never', said: 'it is closed and has no pipeline' } : look;
    }
    // GitLab counts a merge request's comments and does not say here who wrote them.
    const count = typeof o.user_notes_count === 'number' ? o.user_notes_count : 0;
    const mark: CommentMark = { count, newest: 0 };
    const more = ask.mark ? count - ask.mark.count : 0;
    return more > 0
      ? { is: 'yes', said: `${more} new ${more === 1 ? 'comment' : 'comments'}`, mark }
      : { is: 'no', said: 'no new comment', mark };
  }
  if (ask.kind === 'run') {
    const status = name(o.status).toLowerCase();
    if (!status) return { is: 'trouble', said: 'gh did not say the run’s status' };
    return status === 'completed'
      ? { is: 'yes', said: `${name(o.workflowName) || 'the run'} ended: ${name(o.conclusion)}` }
      : { is: 'no', said: `it is ${status.replace(/_/g, ' ')}` };
  }
  if (!isNumber(ask.ref)) {
    // Newest first: the runs of the branch's newest commit are the branch's checks.
    const runs = list(raw).sort((a, b) => time(b.createdAt) - time(a.createdAt));
    const head = str(runs[0]?.headSha);
    return checksLook(runs.filter((r) => str(r.headSha) === head));
  }
  const state = str(o.state).toLowerCase();
  if (ask.goal === 'merged') return merged(state);
  if (ask.goal === 'checks') return checksLook(list(o.statusCheckRollup), state !== 'open');
  const comments = list(o.comments).map((c) => ({
    who: name(obj(c.author).login),
    did: 'commented',
    at: time(c.createdAt),
  }));
  const reviews = list(o.reviews).map((r) => ({
    who: name(obj(r.author).login),
    did: VERDICTS[str(r.state).toLowerCase()] ?? 'commented in a review',
    at: time(r.submittedAt),
  }));
  return commentLook([...comments, ...reviews], ask.mark);
}
