// The rules of project sections that the server, the command, the hooks and the page all apply
// (docs/project-sections.md): the limits, what a definition may hold, whether a summary fits, and
// where a session stands in a section. Plain data in, plain data out.
import type {
  ProjectSectionOptions,
  SectionExpected,
  SectionMissing,
  SectionState,
} from './types.ts';

/** A section's title, in characters. */
export const TITLE_MAX = 60;
/**
 * The owner's instructions, in characters: about 1,500 tokens at the cap, told to every session
 * of the project at its start and after each compaction.
 */
export const INSTRUCTIONS_MAX = 6_000;
/**
 * The most the session-start block of a project's sections says, in characters, all sections
 * together: room for one section at INSTRUCTIONS_MAX whole with its head and how to fill one, and
 * with the rest of what session start says still under the 10,000 characters Claude Code passes on
 * whole. Past it a later section's instructions are cut, or named with the command that prints them.
 */
export const TOLD_MAX = INSTRUCTIONS_MAX + 1_000;
/** The highest bound a summary's length may be given. */
export const SUMMARY_LIMIT = 4_000;
/** Steps a session gives, as a check's (`vitrine verify --step`). */
export const STEPS_MAX = 20;
export const STEP_MAX = 300;
/** Why a section does not apply. */
export const NA_MAX = 300;
/** Sections a project may have, removed ones not counted. */
export const SECTIONS_MAX = 12;

export const EXPECTED: readonly SectionExpected[] = ['always', 'done'];

export const DEFAULT_OPTIONS: ProjectSectionOptions = {
  expected: 'always',
  summaryRequired: false,
  summaryMin: null,
  summaryMax: null,
  itemRequired: false,
};

/** Text as it is compared and stored: trimmed, spaces folded. */
export const cleanTitle = (title: string) => title.replace(/\s+/g, ' ').trim();

/** Whether an item's section names this section: its title, in any case. */
export const namesSection = (itemSection: string | null | undefined, title: string) =>
  !!itemSection && cleanTitle(itemSection).toLowerCase() === cleanTitle(title).toLowerCase();

/** Why a title cannot be one, or null. */
export function titleProblem(title: string): string | null {
  const clean = cleanTitle(title);
  if (!clean) return 'a section needs a title';
  if (clean.length > TITLE_MAX) return `a title takes at most ${TITLE_MAX} characters`;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (/[\u0000-\u001f\u007f"]/.test(clean))
    return 'a title cannot hold quotes or control characters';
  return null;
}

/** Why instructions cannot be kept, or null. */
export function instructionsProblem(text: string): string | null {
  if (text.length > INSTRUCTIONS_MAX) {
    return `instructions take at most ${INSTRUCTIONS_MAX.toLocaleString('en')} characters (these have ${text.length.toLocaleString('en')})`;
  }
  return null;
}

const isBound = (n: unknown): n is number | null =>
  n === null || (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= SUMMARY_LIMIT);

/** Why options cannot be, or null. */
export function optionsProblem(options: ProjectSectionOptions): string | null {
  if (!EXPECTED.includes(options.expected)) return 'expected: always or done';
  if (!isBound(options.summaryMin) || !isBound(options.summaryMax)) {
    return `a summary's length is a whole number from 0 to ${SUMMARY_LIMIT.toLocaleString('en')}`;
  }
  if (
    options.summaryMin !== null &&
    options.summaryMax !== null &&
    options.summaryMin > options.summaryMax
  ) {
    return "a summary's shortest length is above its longest";
  }
  if (options.summaryMax === 0) return "a summary's longest length must be above 0";
  return null;
}

const n = (value: number) => value.toLocaleString('en');

/** A summary's length range in words: "200 to 500 characters", "at least 200", "" when none. */
export function rangeText({
  summaryMin,
  summaryMax,
}: Pick<ProjectSectionOptions, 'summaryMin' | 'summaryMax'>): string {
  const min = summaryMin && summaryMin > 0 ? summaryMin : null;
  if (min !== null && summaryMax !== null) return `${n(min)} to ${n(summaryMax)} characters`;
  if (min !== null) return `at least ${n(min)} characters`;
  if (summaryMax !== null) return `at most ${n(summaryMax)} characters`;
  return '';
}

/** Why a summary does not fit the section, with its count and the range; null when it fits. */
export function summaryProblem(
  options: Pick<ProjectSectionOptions, 'summaryMin' | 'summaryMax'>,
  summary: string,
): string | null {
  const length = summary.trim().length;
  const { summaryMin: min, summaryMax: max } = options;
  if ((min !== null && length < min) || (max !== null && length > max)) {
    return `the summary has ${n(length)} characters; it takes ${rangeText(options)}`;
  }
  return null;
}

/** What a section asks for, in a few words: "a summary of 200 to 500 characters and an item". */
export function needsText(options: ProjectSectionOptions): string {
  const range = rangeText(options);
  const parts: string[] = [];
  if (options.summaryRequired) parts.push(range ? `a summary of ${range}` : 'a summary');
  if (options.itemRequired) parts.push('at least one item');
  return parts.join(' and ');
}

export interface SectionPart {
  summary: string | null;
  na: string | null;
  steps: readonly string[];
  items: number;
}

/** Where a session stands in a section, and what it still needs. */
export function sectionState(
  options: ProjectSectionOptions,
  part: SectionPart,
): { state: SectionState; missing: SectionMissing[] } {
  if (part.na?.trim()) return { state: 'na', missing: [] };
  const summary = !!part.summary?.trim();
  const missing: SectionMissing[] = [];
  if (options.summaryRequired && !summary) missing.push('summary');
  if (options.itemRequired && part.items === 0) missing.push('item');
  const anything = summary || part.items > 0 || part.steps.length > 0;
  if (!anything) return { state: 'empty', missing };
  return { state: missing.length > 0 ? 'incomplete' : 'filled', missing };
}

/** Whether a section is expected of a session now: always, or once it reports its work done. */
export const expectedNow = (expected: SectionExpected, workDone: boolean) =>
  expected === 'always' || workDone;

/** What a section still needs, in words: "a summary and an item". */
export const missingText = (missing: readonly SectionMissing[]) =>
  missing.map((m) => (m === 'summary' ? 'a summary' : 'an item')).join(' and ');
