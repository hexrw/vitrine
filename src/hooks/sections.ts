// What a session is told about its project's sections (docs/project-sections.md): at session
// start and after a compaction, each live, turned-on section of the session's project with the
// owner's instructions and how to fill it (a filled one, or one that does not apply, in a line);
// at the end of the work, once, the sections it still owes. Nothing for a session of no project,
// of a project without sections, a subagent, a claude started inside another session, the
// classifier or the helper (src/cli/hook.ts returns before for those).
import type { Db } from '../core/db.ts';
import {
  markTold,
  type SectionForSession,
  sectionsForSession,
  sessionProject,
} from '../core/project-sections.ts';
import { ensureSession, getSession } from '../core/store.ts';
import { INSTRUCTIONS_MAX, missingText, needsText, TOLD_MAX } from '../shared/project-sections.ts';
import { endOfWorkImprove } from './improve.ts';
import { claim } from './state.ts';

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

const when = (s: SectionForSession) =>
  s.section.expected === 'done' ? 'once your work is done' : 'in every session';

/** A section's head line: its title, when, and what it needs. */
function head(s: SectionForSession): string {
  const needs = needsText(s.section);
  return `[${s.section.title}] ${when(s)}${needs ? `; needs ${needs}` : ''}.`;
}

/**
 * One section as told, in at most `room` characters when its shortest form fits: filled or not
 * applicable in a line; otherwise its head and its instructions, whole when they fit (and are
 * within INSTRUCTIONS_MAX), else cut with where to read the rest, else only where to read them.
 */
function told(s: SectionForSession, room: number): string {
  const title = s.section.title;
  if (s.state === 'filled') return `[${title}] filled; vitrine section "${title}" shows it.`;
  if (s.state === 'na') return `[${title}] does not apply: ${clip(s.na ?? '', 120)}`;
  const parts = [head(s)];
  if (s.state === 'incomplete') parts.push(`Still missing: ${missingText(s.missing)}.`);
  const text = s.section.instructions.trim();
  const left = Math.min(INSTRUCTIONS_MAX, room - parts.join('\n').length - 1);
  const rest = ` (vitrine section "${title}" shows all of it)`;
  if (!text) parts.push('No instructions were written for it.');
  else if (text.length <= left) parts.push(text);
  else if (left - rest.length > 200) parts.push(`${clip(text, left - rest.length)}${rest}`);
  else parts.push(`Its instructions: vitrine section "${title}".`);
  return parts.join('\n');
}

const HOW =
  'Fill a section with vitrine section "<title>" --summary "..." (a --step "..." for each step to ' +
  'reproduce, when asked); put items in it with --section "<title>" on vitrine record, shot or ' +
  'add (vitrine edit ID --section "<title>" moves one there); vitrine section "<title>" --na ' +
  '"<why>" when it does not apply. vitrine section shows what is still missing.';

/**
 * The session-start block for a session's project sections, and the sections it names; null when
 * the session's project has none on.
 */
export function sectionsBlock(
  db: Db,
  sessionId: string,
  cwd: string | null,
): { text: string; ids: string[] } | null {
  const project = sessionProject(db, sessionId, cwd);
  const sections = sectionsForSession(db, sessionId, project);
  if (sections.length === 0) return null;
  const lines = [
    `Vitrine: the owner asks every session of this project to fill ${
      sections.length === 1 ? 'this section' : 'these sections'
    } on its Vitrine page; it is part of finishing work here, not a separate task. The ` +
      "instructions are the owner's, for this project.",
  ];
  // What the block takes so far, its last line and the line breaks included; each section keeps
  // room for the shortest form of every later one, so the whole stays within TOLD_MAX.
  let used = (lines[0]?.length ?? 0) + 1 + HOW.length;
  const shortest = sections.map((s) => told(s, 0).length + 1);
  sections.forEach((s, i) => {
    const later = shortest.slice(i + 1).reduce((sum, n) => sum + n, 0);
    const text = told(s, TOLD_MAX - used - later - 1);
    lines.push(text);
    used += text.length + 1;
  });
  lines.push(HOW);
  return { text: lines.join('\n'), ids: sections.map((s) => s.section.id) };
}

/**
 * Notes the sections as told to the session, making its row first when it has none yet (as a
 * first publish does), so they apply to it from now on.
 */
export function noteTold(db: Db, sessionId: string, cwd: string | null, ids: string[]): void {
  if (ids.length === 0) return;
  if (!getSession(db, sessionId)) ensureSession(db, sessionId, { cwd });
  markTold(db, sessionId, ids);
}

/**
 * The sections a session owes now: expected and neither filled nor said not to apply. `done`: the
 * work counts as reported done (a pull request was just opened).
 */
export function owedSections(db: Db, sessionId: string, done = false): SectionForSession[] {
  const project = getSession(db, sessionId)?.projectId ?? null;
  return sectionsForSession(db, sessionId, project, { done }).filter(
    (s) => s.expectedNow && (s.state === 'empty' || s.state === 'incomplete'),
  );
}

/** The sections a session owes, in one line; null when none. */
export function owedNote(owed: readonly SectionForSession[]): string | null {
  if (owed.length === 0) return null;
  const names = owed.map((s) => s.section.title);
  const which = names.length === 1 ? `section ${names[0]} is` : `sections ${names.join(', ')} are`;
  return (
    `Vitrine: this project's ${which} still to fill on your page ` +
    `(vitrine section "${names[0]}" says what ${names.length === 1 ? 'it asks' : 'each asks'}).`
  );
}

/**
 * At the end of the work (the summary set, a pull request opened): the sections the session still
 * owes, said once per session across those moments, and the improvements' line, once too
 * (src/hooks/improve.ts). One line each; null when neither is due.
 */
export function endOfWorkNote(db: Db, sessionId: string, done = false): string | null {
  const owed = owedNote(owedSections(db, sessionId, done));
  const sections = owed && claim(sessionId, 'told-sections') ? owed : null;
  return [sections, endOfWorkImprove(db, sessionId)].filter(Boolean).join('\n') || null;
}
