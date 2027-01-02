// A long-living session's memory as one Markdown file, for its owner and for the session's own
// `vitrine session memory export` (docs/long-living.md), and lessons read back from such a file.
import { CHARTER_MAX, dayOf, LESSONS_MAX, lessonLine, PLAYBOOK_MAX } from '../../shared/long.ts';
import type { LongLesson, LongMemory, LongMode } from '../../shared/types.ts';
import type { Db } from '../db.ts';
import { digestsOf } from './digest.ts';
import { helpedLessons } from './facts.ts';
import { type LessonInput, playbookOf } from './lessons.ts';
import {
  type Charter,
  charterOf,
  charterText,
  type MemoryRow,
  STATES_SHOWN,
  statesOf,
} from './memory.ts';
import { projectOf, proposedWhy, returnsOf, sharedFor } from './share.ts';
import { lastChange } from './undo.ts';

/** The memory as the page shows it. */
export function viewOf(db: Db, row: MemoryRow, now = Date.now()): LongMemory {
  const charter = charterOf(db, row.id);
  const book = playbookOf(db, row.id, { now });
  const helped = helpedLessons(db, row.id, now);
  const back = returnsOf(
    db,
    book.lessons.map((l) => l.id),
  );
  return {
    id: row.id,
    mode: row.mode as LongMode,
    modeAt: row.modeAt,
    charter: { ...charter, chars: charterText(charter).length, max: CHARTER_MAX },
    lessons: book.lessons.map((l) => {
      const found = helped.get(l.id);
      return {
        ...l,
        // Nothing is recorded of a routine's work, so nothing is said of whether a lesson helped.
        ...(found && !row.routineId ? { helped: found } : {}),
        ...(l.sharing === 'proposed' ? { shareWhy: proposedWhy(db, l.id) } : {}),
        back: back.get(l.id) ?? [],
      };
    }),
    playbook: { chars: book.chars, max: PLAYBOOK_MAX, kept: book.kept, keptMax: LESSONS_MAX },
    states: statesOf(db, row.id, STATES_SHOWN).map(({ id, text, at }) => ({ id, text, at })),
    lookedAt: row.lookedAt,
    digests: digestsOf(db, row.id),
    shared: sharedFor(db, row),
    project: projectOf(db, row) !== null,
    last: lastChange(db, row.id),
  };
}

export const EXPORT_PARTS = ['charter', 'playbook', 'state'] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

const proposals = (charter: Charter): string[] =>
  charter.proposed.map((p) =>
    p.part === 'words' ? `- ${dayOf(p.saidAt ?? p.at)}: "${p.text}"` : `- ${p.part}: ${p.text}`,
  );

const listed = (lessons: readonly LongLesson[], state: LongLesson['state']): string[] =>
  lessons
    .filter((l) => l.state === state)
    .map((l) => `${lessonLine(l)}${l.why ? ` [${l.why}]` : ''}`);

/** The parts asked for, each under its heading. */
export function memoryMarkdown(
  db: Db,
  row: MemoryRow,
  {
    title,
    parts = EXPORT_PARTS,
    now = Date.now(),
  }: { title: string; parts?: readonly ExportPart[]; now?: number },
): string {
  const out: string[] = [`# ${title}: its memory`];
  const section = (heading: string, lines: readonly string[]) => {
    if (lines.length > 0) out.push(`### ${heading}`, lines.join('\n'));
  };
  if (parts.includes('charter')) {
    const charter = charterOf(db, row.id);
    out.push('## Charter', charterText(charter) || 'None yet.');
    section('Proposed, not kept', proposals(charter));
  }
  if (parts.includes('playbook')) {
    const { lessons } = playbookOf(db, row.id, { now });
    out.push('## Playbook', listed(lessons, 'kept').join('\n') || 'No lessons yet.');
    section('Waiting for the owner', listed(lessons, 'candidate'));
    section('Dropped', listed(lessons, 'dropped'));
  }
  if (parts.includes('state')) {
    const [last] = statesOf(db, row.id, 1);
    out.push(
      '## State',
      last ? `Written ${new Date(last.at).toISOString()}\n\n${last.text}` : 'No handoff yet.',
    );
  }
  return `${out.join('\n\n')}\n`;
}

/** At most this many lessons from one file. */
export const IMPORT_MAX = 200;
const ITEM =
  /^\s*[-*]\s+(?:l\d+\s+)?(?:×\d+\s+)?(?:\[[^\]]*\]\s+)?(.+?)(?:\s+\(\d{1,2} \p{L}{3,5}\.?: (.*)\))?\s*$/u;

/** The list items of a Markdown text as lessons, an exported playbook's among them. */
export function lessonsIn(text: string): (LessonInput & { line: number })[] {
  return text.split('\n').flatMap((line, i) => {
    const found = ITEM.exec(line);
    return found?.[1]
      ? [{ line: i + 1, rule: found[1].trim(), happened: found[2]?.trim() ?? '', when: null }]
      : [];
  });
}
