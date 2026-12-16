// `vitrine section`: this session's project sections (docs/project-sections.md). Alone, each of
// them with where the session stands; with a title, that section's instructions and what it still
// needs; with --summary, --step or --na, fills it. Items go in a section with --section "<title>"
// on the publishing commands (vitrine edit ID --section moves one). A session fills only its own
// project's sections: inside a Claude Code session, --session may name only that session.
import type { Db } from '../core/db.ts';
import {
  EXPECTED_WORDS,
  fillSection,
  markTold,
  SectionError,
  type SectionForSession,
  sectionsForSession,
} from '../core/project-sections.ts';
import { getSession } from '../core/store.ts';
import { missingText, namesSection, needsText, rangeText } from '../shared/project-sections.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { openSession, printView, sessionId, textOrStdin } from './common.ts';

/** The session filled or read: the caller's own, inside a Claude Code session. */
export function ownSession(input: Input, what = 'section'): string {
  const sid = sessionId(input);
  const own = process.env.CLAUDE_CODE_SESSION_ID;
  if (own && sid !== own) {
    die(`${what}: a session reads and fills only its own project sections (not session ${sid}'s)`);
  }
  return sid;
}

const STATE_WORD: Record<SectionForSession['state'], string> = {
  empty: 'empty',
  incomplete: 'missing',
  filled: 'filled',
  na: 'n/a',
};

/** Where the session stands in one section, in a few words. */
function standing(s: SectionForSession): string {
  if (s.state === 'na') return `does not apply: ${s.na ?? ''}`;
  const has: string[] = [];
  if (s.summary) has.push(`summary of ${s.summary.length} characters`);
  if (s.items > 0) has.push(s.items === 1 ? '1 item' : `${s.items} items`);
  if (s.steps.length > 0) has.push(s.steps.length === 1 ? '1 step' : `${s.steps.length} steps`);
  const missing = s.missing.length > 0 ? `still missing ${missingText(s.missing)}` : '';
  return [has.join(', '), missing].filter(Boolean).join('; ') || 'nothing yet';
}

const asks = (s: SectionForSession) => {
  const needs = needsText(s.section);
  const waiting = !s.expectedNow && (s.state === 'empty' || s.state === 'incomplete');
  return `expected ${EXPECTED_WORDS[s.section.expected]}${needs ? `; needs ${needs}` : ''}${
    waiting ? ' (not yet)' : ''
  }`;
};

/** The project sections in a few lines, for `vitrine section` and `vitrine card`. */
export function sectionLines(list: readonly SectionForSession[]): string[] {
  const width = Math.max(...list.map((s) => s.section.title.length), 8) + 2;
  return list.map(
    (s) =>
      `${s.section.title.padEnd(width)}${STATE_WORD[s.state].padEnd(9)}${standing(s)}  (${asks(s)})`,
  );
}

/** The session's project's live, turned-on sections; dies when it has none. */
function sectionsOf(db: Db, sid: string): SectionForSession[] {
  const project = getSession(db, sid)?.projectId ?? null;
  const list = sectionsForSession(db, sid, project);
  if (list.length === 0) {
    die(
      project
        ? "section: this session's project has no sections (they are made on the project's page in Vitrine)"
        : 'section: this session belongs to no project, so it has no sections',
      1,
    );
  }
  return list;
}

const fillHelp = (title: string) => [
  `fill it:      vitrine section "${title}" --summary "..." [--step "..." ...]`,
  `items:        vitrine record|shot|add ... --section "${title}"; vitrine edit ID --section "${title}" moves one`,
  `not here:     vitrine section "${title}" --na "<why>"`,
];

function show(s: SectionForSession): void {
  console.log(`${s.section.title}: ${STATE_WORD[s.state]}, ${standing(s)}`);
  console.log(asks(s));
  console.log('');
  console.log(s.section.instructions.trim() || '(no instructions written)');
  console.log('');
  if (s.summary) console.log(`summary: ${s.summary}`);
  s.steps.forEach((step, i) => {
    console.log(`step ${i + 1}: ${step}`);
  });
  for (const line of fillHelp(s.section.title)) console.log(line);
}

async function section(input: Input): Promise<void> {
  const sid = ownSession(input);
  const { db } = openSession(input);
  const list = sectionsOf(db, sid);
  const title = input.str('title');
  // Reading them is being told about them: from now on they apply to this session.
  markTold(
    db,
    sid,
    list.map((s) => s.section.id),
  );
  if (title === undefined) {
    for (const line of sectionLines(list)) console.log(line);
    printView(sid);
    return;
  }
  const found = list.find((s) => namesSection(title, s.section.title));
  if (!found) {
    die(
      `section: no section called ${title} in this project (its sections: ${list
        .map((s) => s.section.title)
        .join(', ')})`,
      1,
    );
  }
  const summaryText = input.str('summary');
  const steps = input.strs('step');
  const na = input.str('na');
  const clear = input.flag('clear');
  if (summaryText === undefined && steps.length === 0 && na === undefined && !clear) {
    show(found);
    printView(sid);
    return;
  }
  if (na !== undefined && (summaryText !== undefined || steps.length > 0)) {
    die('section: --na says it does not apply; give it alone, without --summary or --step');
  }
  const summary = summaryText === undefined ? undefined : await textOrStdin(summaryText);
  const name = found.section.title;
  try {
    fillSection(db, sid, found.section, {
      ...(clear ? { summary: null, steps: [], na: null } : {}),
      ...(summary === undefined ? {} : { summary }),
      ...(steps.length > 0 ? { steps } : {}),
      ...(na === undefined ? {} : { na }),
      by: process.env.CLAUDE_CODE_SESSION_ID ? 'agent' : 'owner',
    });
  } catch (error) {
    if (error instanceof SectionError) die(`section ${name}: ${error.message}. Nothing saved.`, 1);
    throw error;
  }
  const now = sectionsForSession(db, sid, getSession(db, sid)?.projectId ?? null).find(
    (s) => s.section.id === found.section.id,
  );
  if (!now) return;
  console.log(`${name}: ${STATE_WORD[now.state]}, ${standing(now)}`);
  if (now.missing.includes('item')) console.log(fillHelp(name)[1]);
  if (now.missing.includes('summary')) {
    const range = rangeText(now.section);
    console.log(
      `summary:      vitrine section "${name}" --summary "..."${range ? ` (${range})` : ''}`,
    );
  }
  printView(sid);
}

export const SECTION_COMMANDS: CommandSpec[] = [
  {
    name: 'section',
    group: 'records',
    summary: "List, read or fill this session's project sections",
    details: [
      "A project can define sections every session of it fills on its page (the project's page " +
        'in Vitrine, Sections): a title, the owner’s instructions, when it is expected (always, ' +
        'or once the work is done) and what it needs (a summary of a length range, at least one ' +
        'item). Sessions are told about them at their start and after a compaction.',
      'With no title: each section and where this session stands. With a title: its ' +
        'instructions and what it still needs. --summary, --step and --na fill it; a summary ' +
        'outside its range is refused with the count. Items go in it with --section "<title>" on ' +
        'vitrine record, shot or add, and vitrine edit ID --section "<title>" moves one there. ' +
        'A session reads and fills only its own project’s sections.',
    ],
    session: true,
    args: [{ name: 'title', count: '?', help: 'the section, by its title (any case)' }],
    options: [
      {
        name: 'summary',
        type: 'string',
        help: 'the text the section asks for, or - to read it from standard input (replaces it)',
      },
      {
        name: 'step',
        type: 'string',
        multiple: true,
        help: 'a step to reproduce it, one per option, in order (replaces them)',
      },
      {
        name: 'na',
        type: 'string',
        metavar: 'WHY',
        help: 'the section does not apply to this session, and why',
      },
      { name: 'clear', type: 'boolean', help: 'empty the summary, steps and --na (items stay)' },
    ],
    examples: [
      'vitrine section',
      'vitrine section "Release notes"',
      'vitrine section "Release notes" --summary "Coupons can be removed from the cart."',
      'vitrine record qa.mjs --url http://localhost:3000 -t "Removing a coupon" --section "Release notes"',
      'vitrine section "Release notes" --na "Only the build scripts changed"',
    ],
    run: section,
  },
];
