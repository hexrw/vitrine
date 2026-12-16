// The project page's Sections editor and a section on a session's page, as plain data: a draft of
// a section's form, what is wrong with it, what it sends, the list's line, a move in the order,
// and the session page's one-line state. The rules themselves are shared with the server
// (src/shared/project-sections.ts).
import {
  instructionsProblem,
  missingText,
  needsText,
  optionsProblem,
  rangeText,
  TOLD_MAX,
  titleProblem,
} from '@shared/project-sections';
import type {
  ProjectSection,
  ProjectSectionInput,
  ProjectSectionOptions,
  ProjectSectionPatch,
  SectionExpected,
  SessionSection,
} from '@shared/types';
import { SECTIONS } from './glossary-sections';

/** The editor's fields as typed: lengths stay text until saved. */
export interface SectionDraft {
  title: string;
  instructions: string;
  expected: SectionExpected;
  summaryRequired: boolean;
  summaryMin: string;
  summaryMax: string;
  itemRequired: boolean;
  enabled: boolean;
}

const bound = (n: number | null) => (n === null ? '' : String(n));

/** A draft from a section, or an empty one for a new section. */
export function draftOf(section: ProjectSection | null): SectionDraft {
  return {
    title: section?.title ?? '',
    instructions: section?.instructions ?? '',
    expected: section?.expected ?? 'always',
    summaryRequired: section?.summaryRequired ?? false,
    summaryMin: bound(section?.summaryMin ?? null),
    summaryMax: bound(section?.summaryMax ?? null),
    itemRequired: section?.itemRequired ?? false,
    enabled: section?.enabled ?? true,
  };
}

/** A typed length: null when empty, NaN when it is no whole number. */
const lengthOf = (text: string): number | null => {
  const clean = text.trim();
  if (clean === '') return null;
  return /^\d{1,6}$/.test(clean) ? Number(clean) : Number.NaN;
};

/**
 * The options a draft gives, or null when a length is no whole number. The length counts only
 * while a summary is asked for.
 */
export function optionsOf(draft: SectionDraft): ProjectSectionOptions | null {
  const summaryMin = draft.summaryRequired ? lengthOf(draft.summaryMin) : null;
  const summaryMax = draft.summaryRequired ? lengthOf(draft.summaryMax) : null;
  if (Number.isNaN(summaryMin) || Number.isNaN(summaryMax)) return null;
  return {
    expected: draft.expected,
    summaryRequired: draft.summaryRequired,
    summaryMin,
    summaryMax,
    itemRequired: draft.itemRequired,
  };
}

export interface DraftProblems {
  title?: string;
  instructions?: string;
  length?: string;
}

/** What keeps a draft from being saved, by field; none when it can be. */
export function draftProblems(draft: SectionDraft, titles: readonly string[]): DraftProblems {
  const problems: DraftProblems = {};
  const title = titleProblem(draft.title);
  const clean = draft.title.replace(/\s+/g, ' ').trim().toLowerCase();
  if (title) problems.title = title;
  else if (titles.some((t) => t.toLowerCase() === clean)) {
    problems.title = 'the project already has a section of that title';
  }
  const instructions = instructionsProblem(draft.instructions);
  if (instructions) problems.instructions = instructions;
  const options = optionsOf(draft);
  const length = options
    ? optionsProblem(options)
    : 'a length is a whole number of characters, or empty';
  if (length) problems.length = length;
  return problems;
}

export const hasProblems = (problems: DraftProblems) => Object.keys(problems).length > 0;

/** What adding the draft sends. */
export function inputOf(draft: SectionDraft): ProjectSectionInput {
  const options = optionsOf(draft);
  return {
    title: draft.title.trim(),
    instructions: draft.instructions,
    enabled: draft.enabled,
    ...(options ?? {}),
  };
}

/** What saving the draft over a section sends: only what changed; instructions with their version. */
export function patchOf(draft: SectionDraft, section: ProjectSection): ProjectSectionPatch {
  const patch: ProjectSectionPatch = {};
  const options = optionsOf(draft);
  if (draft.title.trim() !== section.title) patch.title = draft.title.trim();
  if (draft.instructions !== section.instructions) {
    patch.instructions = draft.instructions;
    patch.base = section.version;
  }
  if (draft.enabled !== section.enabled) patch.enabled = draft.enabled;
  if (options) {
    for (const key of [
      'expected',
      'summaryRequired',
      'summaryMin',
      'summaryMax',
      'itemRequired',
    ] as const) {
      if (options[key] !== section[key]) Object.assign(patch, { [key]: options[key] });
    }
  }
  return patch;
}

/** Whether a draft differs from what it started from. */
export const changed = (draft: SectionDraft, from: SectionDraft) =>
  (Object.keys(draft) as (keyof SectionDraft)[]).some((key) => draft[key] !== from[key]);

/** The list's second line: when it is expected and what it asks for. */
export function sectionLine(section: ProjectSectionOptions): string {
  const needs = needsText(section);
  return `${SECTIONS.expectedLine[section.expected]}${needs ? ` · ${needs}` : ''}`;
}

/** The order after moving one section up (-1) or down (1); null when it cannot move that way. */
export function movedOrder(ids: readonly string[], id: string, by: -1 | 1): string[] | null {
  const at = ids.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(at, 1);
  next.splice(to, 0, id);
  return next;
}

/** A section's state on a session's page, in one line. */
export function stateLine(section: SessionSection): string {
  switch (section.state) {
    case 'na':
      return section.na ? `${SECTIONS.state.na}: ${section.na}` : SECTIONS.state.na;
    case 'filled':
      return SECTIONS.state.filled;
    case 'incomplete':
      return SECTIONS.state.incomplete(missingText(section.missing));
    case 'empty':
      return section.expectedNow || section.removed || !section.enabled
        ? SECTIONS.state.empty
        : `${SECTIONS.state.empty} · ${SECTIONS.notYet.toLowerCase()}`;
  }
}

/** Whether the session still owes the section: expected now and neither filled nor not applicable. */
export const owed = (section: SessionSection) =>
  section.expectedNow && (section.state === 'empty' || section.state === 'incomplete');

/** What the summary must be, for the session page's note: "200 to 500 characters". */
export const summaryRange = rangeText;

/** Past this many characters the editor's count line calls a section long. */
export const LONG_INSTRUCTIONS = 2_000;

/**
 * The editor's count line, after the count: about what the instructions cost each session, at
 * four characters a token rounded to the nearest 50, and past LONG_INSTRUCTIONS that the section
 * is long and how much all sections are told together; null with none written.
 */
export function costLine(length: number): string | null {
  if (length <= 0) return null;
  const tokens = Math.round(length / 4 / 50) * 50;
  return SECTIONS.form.cost(tokens, length > LONG_INSTRUCTIONS, TOLD_MAX);
}
