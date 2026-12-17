// What the Improvements page and a session page's Suggestions block show of the suggestions the
// server sends (docs/improvements.md, "The pages"): the tabs by state and their counts, the
// filters and the search, what a row and its details say, and what its menu offers. Plain data,
// no DOM, so the page and the block draw it and the tests check it.
import {
  SUGGESTION_STATES,
  SUGGESTION_TARGETS,
  type SuggestionEntry,
  type SuggestionSource,
  type SuggestionState,
  type SuggestionTarget,
} from '@shared/types';
import { countsLine, IMPROVE } from './glossary-improvements';
import type { MenuEntry } from './row-menu';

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

/** The tabs: each state that has suggestions, New always, the one in view; then All. */
export function improvementTabs(
  entries: readonly SuggestionEntry[],
  current: ImprovementTab,
): TabView[] {
  const count = (state: SuggestionState) => entries.filter((e) => e.state === state).length;
  const states = SUGGESTION_STATES.filter(
    (state) => state === 'new' || state === current || count(state) > 0,
  );
  return [
    ...states.map((state) => ({ tab: state, label: stateWord(state), count: count(state) })),
    { tab: 'all', label: IMPROVE.all, count: entries.length },
  ];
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
    source: (['session', 'owner', 'vitrine'] as const)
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

export interface DetailField {
  label: string;
  value: string;
  /** Shown as code: a command, a folder, an id. */
  code?: boolean;
}

/** What a row's details list under the change: the evidence it has, in this order. */
export function detailFields(e: SuggestionEntry): DetailField[] {
  const origins = (e.from ?? []).map((o) => IMPROVE.origin[o] ?? o);
  const fields: (DetailField | null)[] = [
    { label: IMPROVE.field.what, value: e.what },
    e.why ? { label: IMPROVE.field.why, value: e.why } : null,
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

export type ImprovementAction = 'open' | 'session' | 'first' | 'copy' | 'withdraw';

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
  ];
  return entries.filter((x): x is MenuEntry<ImprovementAction> => x !== null);
}
