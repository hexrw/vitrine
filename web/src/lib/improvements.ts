// What the Improvements page and a session page's Suggestions block show of the suggestions the
// server sends (docs/improvements.md, "The pages"): the tabs by state and their counts, the
// filters and the search, what a row and its details say, and what its menu offers; the batches
// the reviewer drafted, a change card's lines, decisions and menu, and the reviewer's panel
// ("Deciding"). Plain data, no DOM, so the page and the block draw it and the tests check it.
import {
  type ImproveApplyHow,
  type ImproveApplyResult,
  type ImproveBatch,
  type ImproveChange,
  type ImproveCost,
  type ImproveFileBudget,
  type ImproveRecurrence,
  type ImproveRuleEntry,
  type ImproveRulesResponse,
  type ImproveRunEntry,
  type ImproveStatus,
  type PromptAuditStatus,
  SUGGESTION_STATES,
  SUGGESTION_TARGETS,
  SUGGESTION_VERDICTS,
  type SuggestionEntry,
  type SuggestionSource,
  type SuggestionState,
  type SuggestionTarget,
  type SuggestionVerdict,
} from '@shared/types';
import { formatDate } from './format';
import { ONLY_ON_MAC } from './glossary';
import { AUDIT, countsLine, DECIDE, IMPROVE, RULES } from './glossary-improvements';
import type { MarkOf } from './icons';
import type { MenuEntry } from './row-menu';
import type { Marks } from './session-tint';

export type ImprovementTab = SuggestionState | 'all';

export interface TabView {
  tab: ImprovementTab;
  label: string;
  count: number;
}

/** The names the rows show for sessions and projects, by id. */
export interface Names {
  sessions: ReadonlyMap<string, string>;
  projects: ReadonlyMap<string, string>;
}

export interface ImprovementFilters {
  target: SuggestionTarget | null;
  project: string | null;
  session: string | null;
  source: SuggestionSource | null;
  /** The search's words, each of which must be found. */
  q: string;
}

export const NO_FILTERS: ImprovementFilters = {
  target: null,
  project: null,
  session: null,
  source: null,
  q: '',
};

export const isFiltered = (f: ImprovementFilters): boolean =>
  f.target !== null ||
  f.project !== null ||
  f.session !== null ||
  f.source !== null ||
  f.q.trim() !== '';

const sourceOf = (e: SuggestionEntry): SuggestionSource => e.source ?? 'session';
const newestFirst = (a: SuggestionEntry, b: SuggestionEntry) => b.createdAt - a.createdAt;

export const stateWord = (state: SuggestionState): string => IMPROVE.state[state] ?? state;

/** What it would change, in words: the target's name, then its scope (a glob, a skill's name). */
export const targetWords = (target: SuggestionTarget, scope: string | null | undefined): string => {
  const name = IMPROVE.target[target] ?? target;
  return scope ? `${name}: ${scope}` : name;
};

const countOf = (entries: readonly SuggestionEntry[], tab: ImprovementTab): number =>
  tab === 'all' ? entries.length : entries.filter((e) => e.state === tab).length;

const tabView = (entries: readonly SuggestionEntry[], tab: ImprovementTab): TabView => ({
  tab,
  label: tab === 'all' ? IMPROVE.all : stateWord(tab),
  count: countOf(entries, tab),
});

/**
 * The states the page's tabs show: New and Proposed, which wait for something, always; another only
 * while it is the one in view, chosen from the filters.
 */
export function improvementTabs(
  entries: readonly SuggestionEntry[],
  current: ImprovementTab,
): TabView[] {
  const always: ImprovementTab[] = ['new', 'proposed'];
  return [...new Set([...always, current])].map((tab) => tabView(entries, tab));
}

/** The states the filters offer: each that has suggestions, New always, the one in view; then All. */
export function stateChoices(
  entries: readonly SuggestionEntry[],
  current: ImprovementTab,
): TabView[] {
  const states = SUGGESTION_STATES.filter(
    (state) => state === 'new' || state === current || countOf(entries, state) > 0,
  );
  return [...states, 'all' as const].map((tab) => tabView(entries, tab));
}

const sessionName = (id: string, names: Names) =>
  names.sessions.get(id) ?? IMPROVE.sessionShort(id);
const projectName = (id: string, names: Names) => names.projects.get(id) ?? id;

function matches(e: SuggestionEntry, words: readonly string[], names: Names): boolean {
  if (words.length === 0) return true;
  const hay = [
    e.id,
    e.text,
    e.what,
    e.why,
    e.cmd,
    e.replaces,
    targetWords(e.target, e.scope),
    e.sessionId ? sessionName(e.sessionId, names) : null,
    e.projectId ? projectName(e.projectId, names) : null,
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The list under the tabs: the tab's suggestions the filters and the search keep, newest first. */
export function shownSuggestions(
  entries: readonly SuggestionEntry[],
  tab: ImprovementTab,
  f: ImprovementFilters,
  names: Names,
): SuggestionEntry[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  return entries
    .filter(
      (e) =>
        (tab === 'all' || e.state === tab) &&
        (f.target === null || e.target === f.target) &&
        (f.project === null || e.projectId === f.project) &&
        (f.session === null || e.sessionId === f.session) &&
        (f.source === null || sourceOf(e) === f.source) &&
        matches(e, words, names),
    )
    .sort(newestFirst);
}

export interface Choice<V extends string = string> {
  value: V;
  label: string;
}

const byLabel = (a: Choice, b: Choice) => a.label.localeCompare(b.label);

/** What each filter offers: only the values the suggestions hold, by their names. */
export function filterChoices(
  entries: readonly SuggestionEntry[],
  names: Names,
): {
  target: Choice<SuggestionTarget>[];
  project: Choice[];
  session: Choice[];
  source: Choice<SuggestionSource>[];
} {
  const has = <T>(pick: (e: SuggestionEntry) => T | null | undefined) =>
    new Set(entries.flatMap((e) => pick(e) ?? []));
  const targets = has((e) => e.target);
  const sources = has(sourceOf);
  const projects = has((e) => e.projectId);
  const sessions = has((e) => e.sessionId);
  return {
    target: SUGGESTION_TARGETS.filter((t) => targets.has(t)).map((t) => ({
      value: t,
      label: IMPROVE.target[t],
    })),
    project: [...projects]
      .map((id) => ({ value: id, label: projectName(id, names) }))
      .sort(byLabel),
    session: [...sessions]
      .map((id) => ({ value: id, label: sessionName(id, names) }))
      .sort(byLabel),
    source: (['session', 'owner', 'vitrine', 'audit'] as const)
      .filter((s) => sources.has(s))
      .map((s) => ({ value: s, label: IMPROVE.source[s] })),
  };
}

export interface ImprovementRow {
  id: string;
  /** The change, on one line. */
  change: string;
  target: string;
  /** Who filed it and what it came from. */
  from: string;
  session: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  when: number;
  state: string;
  /** Who moved it to its state, when known. */
  stateBy: string | null;
  stateAt: number | null;
  /** The earlier suggestion from another session it repeats. */
  duplicateOf: string | null;
  suspicious: boolean;
}

export function improvementRow(e: SuggestionEntry, names: Names): ImprovementRow {
  const origins = (e.from ?? []).map((o) => IMPROVE.origin[o] ?? o);
  const source = IMPROVE.source[sourceOf(e)];
  return {
    id: e.id,
    change: e.text.replace(/\s+/g, ' ').trim(),
    target: targetWords(e.target, e.scope),
    from: origins.length > 0 ? `${source}, from ${origins.join(', ')}` : source,
    session: e.sessionId ? { id: e.sessionId, name: sessionName(e.sessionId, names) } : null,
    project: e.projectId ? { id: e.projectId, name: projectName(e.projectId, names) } : null,
    when: e.createdAt,
    state: stateWord(e.state),
    stateBy: e.stateBy ? (IMPROVE.by[e.stateBy] ?? e.stateBy) : null,
    stateAt: e.stateAt ?? null,
    duplicateOf: e.duplicateOf ?? null,
    suspicious: (e.suspicious ?? []).length > 0,
  };
}

/**
 * Whose a suggestion or a change is, as the mark at its line's left: the session's that filed it
 * (`session` names another, the first a change came from), else its project's; null for neither.
 */
export function suggestionOwner(
  e: Pick<SuggestionEntry, 'sessionId' | 'projectId'>,
  names: Names,
  marks: Marks,
  session: string | null | undefined = e.sessionId,
): MarkOf | null {
  return session ? marks.session(session, sessionName(session, names)) : marks.project(e.projectId);
}

export interface DetailField {
  label: string;
  value: string;
  /** Shown as code: a command, a folder, an id. */
  code?: boolean;
}

/** What a row's details list under the change: the evidence it has, in this order. */
export function detailFields(e: SuggestionEntry): DetailField[] {
  const origins = (e.from ?? []).map((o) => IMPROVE.origin[o] ?? o);
  const audit = sourceOf(e) === 'audit';
  const fields: (DetailField | null)[] = [
    { label: audit ? IMPROVE.field.wrong : IMPROVE.field.what, value: e.what },
    e.why ? { label: audit ? IMPROVE.field.where : IMPROVE.field.why, value: e.why } : null,
    e.found && e.found.times > 1
      ? {
          label: IMPROVE.field.found,
          value: IMPROVE.foundBy(e.found.times, formatDate(e.found.lastAt)),
        }
      : null,
    origins.length > 0 ? { label: IMPROVE.field.from, value: origins.join(', ') } : null,
    e.cmd ? { label: IMPROVE.field.cmd, value: e.cmd, code: true } : null,
    e.replaces ? { label: IMPROVE.field.replaces, value: e.replaces } : null,
    e.branch ? { label: IMPROVE.field.branch, value: e.branch, code: true } : null,
    e.cwd ? { label: IMPROVE.field.folder, value: e.cwd, code: true } : null,
    e.model ? { label: IMPROVE.field.model, value: e.model } : null,
    (e.suspicious ?? []).length > 0
      ? { label: IMPROVE.suspicious, value: (e.suspicious ?? []).join(', ') }
      : null,
    { label: IMPROVE.field.id, value: e.id, code: true },
  ];
  return fields.filter((f): f is DetailField => f !== null && f.value.trim() !== '');
}

/** A session page's block: its own suggestions, newest first, and how many in each state. */
export function sessionSuggestions(
  entries: readonly SuggestionEntry[],
  sessionId: string,
): { entries: SuggestionEntry[]; line: string } {
  const mine = entries.filter((e) => e.sessionId === sessionId).sort(newestFirst);
  const counts = SUGGESTION_STATES.flatMap((state) => {
    const n = mine.filter((e) => e.state === state).length;
    return n > 0 ? [[stateWord(state), n] as const] : [];
  });
  return { entries: mine, line: countsLine(counts) };
}

/** Only a waiting suggestion can be withdrawn: the server's rule (WAITING in suggestions.ts). */
export const canWithdraw = (state: SuggestionState): boolean =>
  state === 'new' || state === 'parked';

/** Only a withdrawn or rejected suggestion can be deleted: the server's rule (DELETABLE). */
export const canDelete = (state: SuggestionState): boolean =>
  state === 'withdrawn' || state === 'rejected';

export type ImprovementAction = 'open' | 'session' | 'first' | 'copy' | 'withdraw' | 'delete';

/** What a suggestion's row offers, on the Improvements page and in a session's block. */
export function improvementMenu(
  e: Pick<SuggestionEntry, 'state' | 'sessionId' | 'duplicateOf'>,
  ctx: { open: boolean; onSessionPage?: boolean },
): MenuEntry<ImprovementAction>[] {
  const entries: (MenuEntry<ImprovementAction> | null)[] = [
    {
      id: 'open',
      label: ctx.open ? IMPROVE.hideDetails : IMPROVE.showDetails,
      name: IMPROVE.showDetails,
      group: 'open',
      shortcut: 'improvements.open',
    },
    e.sessionId && !ctx.onSessionPage
      ? { id: 'session', label: IMPROVE.openSession, group: 'open' }
      : null,
    e.duplicateOf && !ctx.onSessionPage
      ? { id: 'first', label: IMPROVE.showFirst, group: 'open' }
      : null,
    { id: 'copy', label: IMPROVE.copyChange, group: 'copy' },
    e.state === 'withdrawn'
      ? null
      : {
          id: 'withdraw',
          label: IMPROVE.withdraw,
          group: 'danger',
          shortcut: 'improvements.withdraw',
          disabled: canWithdraw(e.state) ? null : IMPROVE.cannotWithdraw,
        },
    // Deleting is the owner's, on the Improvements page: a session's block leaves it out.
    canDelete(e.state) && !ctx.onSessionPage
      ? { id: 'delete', label: IMPROVE.delete, group: 'danger', shortcut: 'improvements.delete' }
      : null,
  ];
  return entries.filter((x): x is MenuEntry<ImprovementAction> => x !== null);
}

// ------------------------------------------------------------------ batches and decisions

/** The page's three views; the address's `view` names the last two. */
export type ImproveView = 'suggestions' | 'batches' | 'reviewer' | 'rules';

const isTargetKind = (v: string): v is SuggestionTarget =>
  (SUGGESTION_TARGETS as readonly string[]).includes(v);

/** A drafted change's target in words: global → Global instructions, rules:a.md → Rules: a.md. */
export function draftTargetWords(target: string): string {
  const at = target.indexOf(':');
  const kind = at < 0 ? target : target.slice(0, at);
  return isTargetKind(kind) ? targetWords(kind, at < 0 ? null : target.slice(at + 1)) : target;
}

/** $0.42, $1.50. */
export const dollars = (usd: number): string =>
  usd > 0 && usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`;

/** The verdict line once reviewed: a row's details, a session's block, a change card. */
export function verdictLine(e: Pick<SuggestionEntry, 'verdict' | 'verdictReason'>): string | null {
  if (!e.verdict) return null;
  return DECIDE.verdictLine(DECIDE.verdict[e.verdict], e.verdictReason);
}

/** A batch's head: how many changes wait, and those by target (2 Global instructions, 1 Skill). */
export function batchHead(b: Pick<ImproveBatch, 'waiting' | 'byTarget'>): {
  title: string;
  targets: string;
} {
  return {
    title: b.waiting > 0 ? DECIDE.toDecide(b.waiting) : DECIDE.allDecided,
    targets: b.byTarget
      .map((t) => `${t.count} ${isTargetKind(t.target) ? IMPROVE.target[t.target] : t.target}`)
      .join(', '),
  };
}

/** How many suggestions took each verdict, in the verdicts' order: "3 accepted, 1 rejected". */
export function verdictCounts(v: Partial<Record<SuggestionVerdict, number>>): string {
  return SUGGESTION_VERDICTS.flatMap((k) => {
    const n = v[k] ?? 0;
    return n > 0 ? [`${n} ${DECIDE.verdict[k].toLowerCase()}`] : [];
  }).join(', ');
}

/** One line of a drafted change: removed (the lines it replaces) or added (its new text). */
export interface ChangeLine {
  kind: 'removed' | 'added';
  text: string;
}

const linesOf = (s: string): string[] => s.replace(/\n+$/, '').split('\n');

/** A change as removed and added lines: the replaced lines first, then the new ones. */
export function changeLines(replaces: string | null | undefined, text: string): ChangeLine[] {
  const removed: ChangeLine[] = replaces?.trim()
    ? linesOf(replaces).map((t) => ({ kind: 'removed', text: t }))
    : [];
  return [...removed, ...linesOf(text).map((t): ChangeLine => ({ kind: 'added', text: t }))];
}

/** The text a card shows and copies: the approved text once approved, else the drafted one. */
export const changeText = (e: Pick<SuggestionEntry, 'approvedText' | 'draft' | 'text'>): string =>
  e.approvedText ?? e.draft?.text ?? e.text;

/** Where the owner's decision stands, in words; null while it waits. */
export function decisionWords(
  e: Pick<SuggestionEntry, 'state' | 'edited' | 'decidedAt' | 'rejectedQuick' | 'rejectedReason'>,
): string | null {
  // Applied too: the time beside it is the approval's; the apply's time is on its own line.
  if (e.state === 'approved' || e.state === 'applied') {
    return e.edited ? DECIDE.approvedEdited : DECIDE.approved;
  }
  if (e.state === 'rejected' && e.decidedAt) {
    const why = [e.rejectedQuick ? DECIDE.quick[e.rejectedQuick] : null, e.rejectedReason]
      .filter((w): w is string => !!w)
      .join('. ');
    return why ? `${DECIDE.rejected}: ${why}` : DECIDE.rejected;
  }
  return null;
}

/** Only the owner's own decision is undone, and only while nothing is applied. */
export const canUndo = (e: Pick<SuggestionEntry, 'state' | 'decidedAt'>): boolean =>
  (e.state === 'approved' || e.state === 'rejected') && !!e.decidedAt;

export type ChangeAction =
  | 'approve'
  | 'edit'
  | 'reject'
  | 'later'
  | 'undo'
  | 'apply'
  | 'undoApply'
  | 'copy'
  | 'session';

/** What applying offers on a change card: the setting, where it goes, its latest apply. */
export interface ApplyFacts {
  /** The setting improveApply. */
  on: boolean;
  how?: ImproveApplyHow;
  /** Its latest apply is in place (not undone). */
  applied?: boolean;
  /** A paired device: applying and its Undo are the Mac's alone (src/server/mac-only.ts). */
  away?: boolean;
}

/** The apply facts of a change card. */
export const applyFacts = (c: ImproveChange, on: boolean, away = false): ApplyFacts => ({
  on,
  away,
  ...(c.applyTo ? { how: c.applyTo.how } : {}),
  applied: !!c.applied && !c.applied.undoneAt && c.suggestion.state === 'applied',
});

/** Apply is offered: applying on, an approved change Vitrine writes or a card's session to start. */
export const canApply = (e: Pick<SuggestionEntry, 'state'>, a?: ApplyFacts): boolean =>
  !a?.away && offersApply(e, a);

/** Whether Apply is offered at all; on a paired device it says that only the Mac may. */
export const offersApply = (e: Pick<SuggestionEntry, 'state'>, a?: ApplyFacts): boolean =>
  !!a?.on &&
  e.state === 'approved' &&
  (a.how === 'file' || a.how === 'section' || a.how === 'card');

/**
 * What a change card offers, in its menu, its buttons and its keys: Approve, Edit, Reject and Later
 * while it waits; Undo once the owner decided; Copy the text; Open its session.
 */
export function changeMenu(
  e: Pick<SuggestionEntry, 'state' | 'decidedAt' | 'approvedText' | 'sessionId'>,
  apply?: ApplyFacts,
): MenuEntry<ChangeAction>[] {
  const waiting = e.state === 'proposed';
  const entries: (MenuEntry<ChangeAction> | null)[] = [
    waiting
      ? { id: 'approve', label: DECIDE.approve, group: 'answer', shortcut: 'improvements.approve' }
      : null,
    waiting
      ? { id: 'edit', label: DECIDE.edit, group: 'answer', shortcut: 'improvements.edit' }
      : null,
    waiting
      ? { id: 'reject', label: DECIDE.reject, group: 'answer', shortcut: 'improvements.reject' }
      : null,
    waiting
      ? { id: 'later', label: DECIDE.later, group: 'answer', shortcut: 'improvements.later' }
      : null,
    offersApply(e, apply)
      ? {
          id: 'apply',
          label: apply?.how === 'card' ? DECIDE.startSession : DECIDE.apply,
          group: 'answer',
          shortcut: 'improvements.apply',
          disabled: apply?.away ? ONLY_ON_MAC : null,
        }
      : null,
    apply?.applied
      ? {
          id: 'undoApply',
          label: DECIDE.undoApply,
          group: 'state',
          disabled: apply.away ? ONLY_ON_MAC : null,
        }
      : null,
    canUndo(e) ? { id: 'undo', label: DECIDE.undo, group: 'state' } : null,
    {
      id: 'copy',
      label: e.state === 'approved' && e.approvedText ? DECIDE.copy : DECIDE.copyDraft,
      group: 'copy',
    },
    e.sessionId ? { id: 'session', label: IMPROVE.openSession, group: 'open' } : null,
  ];
  return entries.filter((x): x is MenuEntry<ChangeAction> => x !== null);
}

/** The card after this one that still waits, else the one before; null when none waits. */
export function nextWaiting(
  ids: readonly string[],
  waiting: ReadonlySet<string>,
  from: string,
): string | null {
  const i = ids.indexOf(from);
  const after = ids.slice(i + 1).find((id) => waiting.has(id));
  if (after) return after;
  return (
    ids
      .slice(0, Math.max(0, i))
      .reverse()
      .find((id) => waiting.has(id)) ?? null
  );
}

// ------------------------------------------------------------------ the reviewer's panel

export interface ReviewerRun {
  id: string;
  at: number;
  by: string;
  outcome: string;
  /** Why it stopped early or failed. */
  why: string | null;
  verdicts: string;
  cost: string;
}

export const reviewerRun = (r: ImproveRunEntry): ReviewerRun => ({
  id: r.id,
  at: r.startedAt,
  by: DECIDE.trigger[r.trigger] ?? r.trigger,
  outcome: DECIDE.outcome[r.outcome],
  why: r.error ?? null,
  verdicts: DECIDE.runVerdicts(r.verdicts, r.suggestions),
  cost: r.costUsd === null || r.costUsd === undefined ? '' : dollars(r.costUsd),
});

/** The panel's lines: on or off, what waits, the week against its caps, the last hold. */
export function reviewerLines(s: ImproveStatus): {
  on: boolean;
  state: string;
  waiting: string;
  week: string | null;
  hold: { reason: string; why: string; at: number } | null;
} {
  const on = s.improvements !== false && s.reviewer === true;
  return {
    on,
    state: on ? DECIDE.on : DECIDE.off,
    waiting: DECIDE.waiting(s.waiting),
    week: s.week
      ? DECIDE.week(s.week.runs, s.week.runsCap, dollars(s.week.usd), dollars(s.week.usdCap))
      : null,
    hold: s.hold
      ? { reason: DECIDE.holdReason[s.hold.reason], why: s.hold.why, at: s.hold.at }
      : null,
  };
}

/** Review now's confirm: the cap of one run, as set. */
export function reviewAbout(s: Pick<ImproveStatus, 'caps'>): string {
  const caps = s.caps;
  return DECIDE.reviewAbout(caps?.batchMax ?? 20, dollars(caps?.runUsd ?? 1.5), caps?.turns ?? 12);
}

/** Why Review now cannot start, or null when it can. */
export function reviewBlocked(s: ImproveStatus): string | null {
  if (s.improvements === false || s.reviewer !== true) return DECIDE.reviewOff;
  if (s.running) return DECIDE.running;
  if (s.waiting === 0) return DECIDE.nothingWaits;
  return null;
}

// ------------------------------------------------------------------ applying

export interface ApplyListEntry {
  id: string;
  label: string;
  /** The file, the home folder shortened; null for a section. */
  path: string | null;
  /** The owner's tick is needed. */
  tick: boolean;
}

/** Apply all approved's confirmation: the files to be written, the cards, the ones to copy. */
export interface ApplyPlan {
  write: ApplyListEntry[];
  cards: ApplyListEntry[];
  copy: ApplyListEntry[];
}

/** The plan of the batch's approved changes, in the cards' order. */
export function applyPlan(changes: readonly ImproveChange[]): ApplyPlan {
  const plan: ApplyPlan = { write: [], cards: [], copy: [] };
  for (const c of changes) {
    if (c.suggestion.state !== 'approved' || !c.applyTo) continue;
    const entry: ApplyListEntry = {
      id: c.suggestion.id,
      label: c.applyTo.label,
      path: c.applyTo.path ?? null,
      tick: !!c.applyTo.tick,
    };
    if (c.applyTo.how === 'file' || c.applyTo.how === 'section') plan.write.push(entry);
    else if (c.applyTo.how === 'card') plan.cards.push(entry);
    else plan.copy.push(entry);
  }
  return plan;
}

/** The ids Apply all approved sends: those written, those ticked among them. */
export function applyRequest(
  plan: ApplyPlan,
  ticked: ReadonlySet<string>,
): { ids: string[]; agree: string[] } {
  const ids = plan.write.map((e) => e.id);
  return { ids, agree: ids.filter((id) => ticked.has(id)) };
}

/**
 * The card's line about applying: off (today's sentence, Copy), ready (Apply), card (a session
 * to start), copy or refused (why), applied (when, Undo) or undone (when, how).
 */
export type ApplyState =
  | { kind: 'off' }
  | { kind: 'ready'; target: string }
  | { kind: 'card'; why: string }
  | { kind: 'copy'; why: string }
  | { kind: 'refused'; why: string }
  | { kind: 'applied'; at: number; target: string }
  | { kind: 'undone'; at: number; how: string };

export function applyState(c: ImproveChange, on: boolean): ApplyState | null {
  const e = c.suggestion;
  const a = c.applied;
  if (e.state === 'applied' && a) {
    return { kind: 'applied', at: a.at, target: a.path ?? a.target };
  }
  if (e.state !== 'approved') return null;
  if (a?.undoneAt) {
    return { kind: 'undone', at: a.undoneAt, how: DECIDE.undoneHow[a.undoneHow ?? ''] ?? '' };
  }
  if (!on || !c.applyTo) return { kind: 'off' };
  const to = c.applyTo;
  if (to.how === 'file' || to.how === 'section') {
    return { kind: 'ready', target: to.path ?? to.label };
  }
  if (to.how === 'card') return { kind: 'card', why: to.why ?? '' };
  if (to.how === 'copy') return { kind: 'copy', why: to.why ?? DECIDE.applyCopy };
  return { kind: 'refused', why: to.why ?? '' };
}

/** One result of an Apply, in words: "Applied" or "Refused: <why>". */
export function resultLine(r: Pick<ImproveApplyResult, 'outcome' | 'why'>): string {
  const word = DECIDE.result[r.outcome] ?? r.outcome;
  return r.outcome === 'applied' || !r.why ? word : `${word}: ${r.why}`;
}

/** Apply's confirmation lists each file once, with how many changes go to it and their ticks. */
export interface ApplyFile {
  key: string;
  /** The file, the home folder shortened; the section in words without one. */
  label: string;
  count: number;
  /** The changes going to it, in the cards' order. */
  ids: string[];
  /** Of them, those that need the owner's tick. */
  ticks: string[];
}

export function applyFiles(plan: Pick<ApplyPlan, 'write'>): ApplyFile[] {
  const files = new Map<string, ApplyFile>();
  for (const e of plan.write) {
    const label = e.path ?? e.label;
    const f = files.get(label) ?? { key: label, label, count: 0, ids: [], ticks: [] };
    f.count += 1;
    f.ids.push(e.id);
    if (e.tick) f.ticks.push(e.id);
    files.set(label, f);
  }
  return [...files.values()];
}

/**
 * What a card shows of applying: its state line, and the last Apply's result. A refused result is
 * the card's one current line (red, as the refusal before Apply): the state it replaces (ready,
 * undone) is no longer what holds. An applied result stands beside the applied state; once that
 * change is undone (from its card or with its whole Apply), the result is over and only Undone shows.
 */
export function cardLines(
  state: ApplyState | null,
  result: Pick<ImproveApplyResult, 'outcome' | 'why'> | null | undefined,
): { state: ApplyState | null; result: { text: string; refused: boolean } | null } {
  if (!result || result.outcome === 'card') return { state, result: null };
  const text = resultLine(result);
  if (result.outcome === 'refused') return { state: null, result: { text, refused: true } };
  if (result.outcome === 'applied' && state?.kind === 'undone') return { state, result: null };
  return { state, result: { text, refused: false } };
}

// ------------------------------------------------------------------ rules and budgets

const DAY_MS = 86_400_000;
const num = (n: number): string => Math.round(n).toLocaleString('en-US');
const usd = (n: number): string => (n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

/** "came back 3 times in 14 days" (days since the apply), or "has not come back". */
export function recurrenceWords(r: ImproveRecurrence, appliedAt: number, now: number): string {
  if (r.count === 0) return RULES.notBack;
  return RULES.cameBack(r.count, Math.max(1, Math.ceil((now - appliedAt) / DAY_MS)));
}

/** What a rule or file costs, in words. */
export function costWords(c: ImproveCost): string {
  if (c.requestsPerDay == null) return RULES.costWhenUsed(num(c.tokens));
  return RULES.cost(
    num(c.tokens),
    num(c.requestsPerDay),
    c.usdPerWeek == null ? null : usd(c.usdPerWeek),
  );
}

/** One rule's lines on the page. */
export interface RuleRow {
  id: string;
  text: string;
  where: string;
  facts: string[];
  /** Past its review date. */
  due: boolean;
}

export function ruleRow(e: ImproveRuleEntry, now: number, appliedWhen: string): RuleRow {
  const review = e.pruning
    ? RULES.pruning
    : e.reviewAt <= now
      ? RULES.reviewWasDue(formatDate(e.reviewAt, { now }))
      : RULES.reviewDue(formatDate(e.reviewAt, { now }));
  return {
    id: e.applyId,
    text: e.text,
    where: e.path ?? e.target,
    facts: [
      RULES.applied(appliedWhen),
      recurrenceWords(e.recurrence, e.appliedAt, now),
      ...(e.notFollowed > 0 ? [RULES.notFollowed(e.notFollowed)] : []),
      costWords(e.cost),
      review,
    ],
    due: !e.pruning && e.reviewAt <= now,
  };
}

/** A file's budget line: the bar's value (0 to 100), its words, and the warning at 90%. */
export interface BudgetLine {
  key: string;
  label: string;
  path: string | null;
  value: number;
  words: string;
  warn: boolean;
}

export function budgetLine(f: ImproveFileBudget): BudgetLine {
  const chars = RULES.chars(num(f.chars), f.budgetChars ? num(f.budgetChars) : null);
  const lines = RULES.lines(num(f.lines), f.budgetLines ? num(f.budgetLines) : null);
  const pct = Math.round(f.share * 100);
  return {
    key: f.path ?? f.label,
    label: f.label,
    path: f.path ?? null,
    value: Math.min(100, Math.max(0, pct)),
    words: `${RULES.budget(chars, lines)} (${RULES.percent(pct)})`,
    warn: f.warn,
  };
}

/** The prune's state in words: on or off, when the next is due, how many rules wait for it. */
export function pruneLines(p: ImproveRulesResponse['prune'], now: number): string[] {
  if (!p.on) return [RULES.pruneOff, RULES.dueRules(p.due)];
  const next =
    p.nextAt == null || p.nextAt <= now
      ? RULES.dueNow
      : RULES.nextDue(formatDate(p.nextAt, { now }));
  return [RULES.pruneOn, `${next}. ${RULES.dueRules(p.due)}`];
}

// ------------------------------------------------------------------ the prompt audit

export interface AuditLines {
  on: boolean;
  state: string;
  running: boolean;
  /** The last audit in one line, without when: "2 new findings, 1 found before, cost $0.82". */
  last: { at: number; text: string; why: string | null; folders: string[] } | null;
  hold: { why: string; at: number } | null;
}

/** The Reviewer view's prompt audit: on or off, the last one with its cost, each folder's part. */
export function auditLines(a: PromptAuditStatus): AuditLines {
  const last = a.last;
  const ended = last && last.outcome !== 'done' ? AUDIT.outcome[last.outcome] : null;
  return {
    on: a.on,
    state: a.on ? AUDIT.on : AUDIT.off,
    running: a.running !== null,
    last: last
      ? {
          at: last.startedAt,
          text: [
            ended,
            AUDIT.filed(last.filed),
            last.again > 0 ? AUDIT.again(last.again) : null,
            AUDIT.cost(dollars(last.costUsd)),
          ]
            .filter((x): x is string => x !== null)
            .join(', '),
          why: last.why,
          folders: last.folders.map((f) => {
            const name = f.project ?? AUDIT.own;
            return f.outcome === 'done' || f.findings > 0
              ? AUDIT.folder(name, f.findings)
              : AUDIT.folderEnded(name, AUDIT.outcome[f.outcome]);
          }),
        }
      : null,
    // Off says so itself, and one going on is no hold.
    hold: a.on && a.running === null ? a.hold : null,
  };
}

/** Why Audit now cannot start, or null: the server's own two refusals. */
export const auditBlocked = (a: PromptAuditStatus): string | null =>
  !a.on ? AUDIT.isOff : a.running ? AUDIT.running : null;

/** Audit now's confirm: what it reads, and the most it may spend. */
export const auditAbout = (a: PromptAuditStatus): string => AUDIT.about(dollars(a.usdCap));
