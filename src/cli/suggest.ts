// `vitrine suggest`: a reusable improvement for future sessions, mostly a change to the global or a
// project's instructions, kept for the owner and a reviewer (docs/improvements.md).
//   suggest CHANGE --what WHAT --target TARGET [--why WHY] [--from ORIGIN]... [--cmd CMD]
//           [--replaces RULE]
//   suggest list [--all] [--json]    suggest edit ID [CHANGE] [--what ...]    suggest withdraw ID
//   suggest delete ID (the owner's only, outside a session: a withdrawn or rejected one)
// (--list, --edit ID, --withdraw ID and --delete ID do the same.) It writes its rows itself, as `vitrine remind`
// does. A session ($CLAUDE_CODE_SESSION_ID) files within the caps and sees and changes only its
// own; the owner, outside a session, is not capped. Exit codes: 0 done, 2 refused by a cap, 1
// otherwise. A `vitrine batch` manifest's "suggest" files through the same reader.
import { eq } from 'drizzle-orm';
import { type Db, open } from '../core/db.ts';
import { getHosted, TERMINAL_ENV } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { projectForFolder } from '../core/projects.ts';
import * as t from '../core/schema.ts';
import { ensureSession } from '../core/store.ts';
import {
  CMD_MAX,
  createSuggestion,
  deleteSuggestion,
  editSuggestion,
  IMPROVEMENTS_OFF,
  improvementsOn,
  isOrigin,
  listSuggestions,
  matchSuggestions,
  type NewSuggestion,
  PER_DAY,
  PER_SESSION,
  parseTarget,
  REPLACES_MAX,
  type SuggestionEdit,
  type SuggestionRow,
  suggestionRefusal,
  suggestionView,
  TEXT_MAX,
  targetText,
  transcriptFacts,
  WHAT_MAX,
  WHY_MAX,
  withdrawSuggestion,
} from '../core/suggestions.ts';
import { SUGGESTION_ORIGINS, SUGGESTION_TARGETS, type SuggestionOrigin } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';

export const EXIT_REFUSED = 2;

/** The Claude session that runs the command, when it runs in one; null for the owner. */
function sessionOf(input: Input): string | null {
  const sid =
    input.str('session') || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid) return null;
  if (!/^[\w.-]+$/.test(sid) || /^\.+$/.test(sid)) {
    die(`not a usable session id: ${JSON.stringify(sid)} (letters, digits, - _ and . only)`, 1);
  }
  return sid;
}

/** The words of a suggestion as given, from the command line or a batch manifest. */
export interface SuggestionWords {
  text: string;
  what: string;
  target: string;
  why?: string | null;
  from?: readonly string[];
  cmd?: string | null;
  replaces?: string | null;
}

/** A suggestion's own words, checked. */
export type Words = Pick<
  NewSuggestion,
  'target' | 'scope' | 'text' | 'what' | 'why' | 'from' | 'cmd' | 'replaces'
>;

/** `--from` values: repeatable, or comma-separated. */
function originsOf(values: readonly string[]): SuggestionOrigin[] | { error: string } {
  const out: SuggestionOrigin[] = [];
  for (const value of values.flatMap((v) => v.split(','))) {
    const word = value.trim().toLowerCase();
    if (!word) continue;
    if (!isOrigin(word))
      return { error: `--from ${word}: one of ${SUGGESTION_ORIGINS.join(', ')}` };
    if (!out.includes(word)) out.push(word);
  }
  return out;
}

/** Checks what a suggestion says, before anything is opened; the problem, or its words. */
export function readWords(w: SuggestionWords): Words | { error: string } {
  if (!w.text.trim()) return { error: 'give the change, as it should read in the target' };
  if (!w.what.trim()) return { error: 'give --what: what went wrong, in one line' };
  if (!w.target.trim()) {
    return {
      error: `give --target: ${SUGGESTION_TARGETS.join(', ')} (rules:<glob>, skill:<name>)`,
    };
  }
  const target = parseTarget(w.target);
  if ('error' in target) return target;
  const from = originsOf(w.from ?? []);
  if ('error' in from) return from;
  return {
    ...target,
    text: w.text,
    what: w.what,
    why: w.why ?? null,
    from,
    cmd: w.cmd ?? null,
    replaces: w.replaces ?? null,
  };
}

/**
 * What is recorded without asking: the session, its hosted session, project, folder, branch and
 * model, and the transcript position for --from owner (the last prompt the owner typed) and
 * --from failure (the last failed tool result).
 */
export function recorded(
  db: Db,
  sid: string | null,
  from: readonly SuggestionOrigin[],
): Omit<NewSuggestion, keyof Words> {
  const cwd = process.cwd();
  let projectId: string | null = null;
  let branch: string | null = null;
  if (sid) {
    ensureSession(db, sid, { cwd });
    const row = db
      .select({ projectId: t.sessions.projectId, branch: t.sessions.branch })
      .from(t.sessions)
      .where(eq(t.sessions.id, sid))
      .get();
    projectId = row?.projectId ?? null;
    branch = row?.branch ?? null;
  }
  if (!projectId) {
    try {
      projectId = projectForFolder(db, cwd).id;
    } catch {
      projectId = null;
    }
  }
  const terminal = process.env[TERMINAL_ENV];
  const hosted = sid && terminal ? getHosted(db, terminal) : null;
  const facts = transcriptFacts(sid ? locateTranscript(sid, cwd) : null);
  return {
    source: sid ? 'session' : 'owner',
    sessionId: sid,
    hostedId: hosted && hosted.claudeSessionId === sid ? hosted.id : null,
    projectId,
    cwd,
    branch: facts.branch ?? branch,
    model: facts.model,
    promptUuid: from.includes('owner') ? facts.promptUuid : null,
    failureUuid: from.includes('failure') ? facts.failureUuid : null,
  };
}

/** What the command prints for a suggestion it filed. */
export function filedLines(row: SuggestionRow): string[] {
  const lines = [
    `Suggestion ${row.id} filed for ${targetText(row.target, row.scope)}: "${row.text}"`,
  ];
  if (row.suspicious) lines.push(`Flagged ${row.suspicious}: the reviewer and the owner see why.`);
  if (row.duplicateOf) lines.push(`Another session filed the same change (${row.duplicateOf}).`);
  lines.push(
    `vitrine suggest edit ${row.id} changes it; vitrine suggest withdraw ${row.id} takes it back.`,
  );
  return lines;
}

function wordsOf(input: Input, text: string): SuggestionWords {
  return {
    text,
    what: input.str('what') ?? '',
    target: input.str('target') ?? '',
    why: input.str('why') ?? null,
    from: input.strs('from'),
    cmd: input.str('cmd') ?? null,
    replaces: input.str('replaces') ?? null,
  };
}

function file(input: Input, text: string): void {
  const sid = sessionOf(input);
  const words = readWords(wordsOf(input, text));
  if ('error' in words) die(words.error, 1);
  const db = open();
  try {
    const now = Date.now();
    const s: NewSuggestion = { ...recorded(db, sid, words.from ?? []), ...words };
    const refused = suggestionRefusal(db, s, now);
    if (refused) {
      die(
        `refused: ${refused.error}. vitrine suggest list shows this session’s.`,
        refused.cap ? EXIT_REFUSED : 1,
      );
    }
    for (const line of filedLines(createSuggestion(db, s, now))) console.log(line);
  } finally {
    db.sqlite.close();
  }
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function list(input: Input): void {
  const sid = sessionOf(input);
  const db = open();
  try {
    const mine = sid && !input.flag('all');
    const rows = listSuggestions(db, mine ? { sessionId: sid } : {});
    if (input.flag('json')) {
      console.log(JSON.stringify(rows.map(suggestionView), null, 2));
      return;
    }
    if (rows.length === 0) {
      console.log(mine ? 'no suggestions from this session' : 'no suggestions');
      return;
    }
    for (const r of rows) {
      const flags = [
        r.suspicious ? `flagged ${r.suspicious}` : '',
        r.duplicateOf ? `same as ${r.duplicateOf}` : '',
      ]
        .filter(Boolean)
        .join('; ');
      console.log(
        `${r.id}  ${r.state}  ${targetText(r.target, r.scope)}  "${clip(r.text, 80)}"${flags ? `  (${flags})` : ''}`,
      );
    }
  } finally {
    db.sqlite.close();
  }
}

/** The one suggestion an id (or a prefix of it) names, among those the caller may change. */
function chosen(db: Db, sid: string | null, ref: string): string {
  if (!ref) die('give the suggestion’s id (vitrine suggest list)', 1);
  const found = matchSuggestions(db, ref, sid);
  if (found.length === 0) {
    die(`no suggestion ${ref}${sid ? ' filed by this session' : ''} (vitrine suggest list)`, 1);
  }
  if (found.length > 1) die(`${ref} names more than one suggestion: give more of its id`, 1);
  return found[0]?.id ?? '';
}

function edit(input: Input, ref: string, text: string | undefined): void {
  const sid = sessionOf(input);
  const change: SuggestionEdit = {};
  if (text !== undefined) change.text = text;
  const what = input.str('what');
  if (what !== undefined) change.what = what;
  const why = input.str('why');
  if (why !== undefined) change.why = why;
  const cmd = input.str('cmd');
  if (cmd !== undefined) change.cmd = cmd;
  const replaces = input.str('replaces');
  if (replaces !== undefined) change.replaces = replaces;
  const target = input.str('target');
  if (target !== undefined) {
    const parsed = parseTarget(target);
    if ('error' in parsed) die(parsed.error, 1);
    change.target = parsed.target;
    change.scope = parsed.scope;
  }
  if (input.strs('from').length > 0) {
    const from = originsOf(input.strs('from'));
    if ('error' in from) die(from.error, 1);
    change.from = from;
  }
  if (Object.keys(change).length === 0) {
    die(
      'give what to change: the new change text, --what, --why, --target, --from, --cmd or --replaces',
      1,
    );
  }
  const db = open();
  try {
    const id = chosen(db, sid, ref);
    const result = editSuggestion(db, id, change, Date.now());
    if ('error' in result) die(result.error, 1);
    console.log(
      `${id} changed: ${targetText(result.row.target, result.row.scope)}, "${result.row.text}"`,
    );
    if (result.row.suspicious) console.log(`Flagged ${result.row.suspicious}.`);
  } finally {
    db.sqlite.close();
  }
}

function withdraw(input: Input, ref: string): void {
  const sid = sessionOf(input);
  const db = open();
  try {
    const id = chosen(db, sid, ref);
    const result = withdrawSuggestion(db, id, sid ? 'session' : 'owner', Date.now());
    if ('error' in result) die(result.error, 1);
    console.log(`withdrew ${id}`);
  } finally {
    db.sqlite.close();
  }
}

const OWNER_ONLY =
  'Inside a Claude Code session a suggestion can be filed, listed, edited and withdrawn: deleting one is for the owner, on the Improvements page or in their own terminal.';

/** Deletes a withdrawn or rejected suggestion: the owner's only, refused inside a session. */
function remove(input: Input, ref: string): void {
  if (
    process.env.CLAUDE_CODE_SESSION_ID ||
    process.env[TERMINAL_ENV] ||
    process.env.VITRINE_SESSION ||
    input.str('session')
  )
    die(OWNER_ONLY, EXIT_REFUSED);
  const db = open();
  try {
    const id = chosen(db, null, ref);
    const result = deleteSuggestion(db, id);
    if ('error' in result) die(result.error, 1);
    console.log(`deleted ${id}`);
  } finally {
    db.sqlite.close();
  }
}

/** Filing and editing stop while the owner has improvements off; list and withdraw still work. */
function refuseWhenOff(): void {
  const db = open();
  try {
    if (!improvementsOn(db))
      die(`${IMPROVEMENTS_OFF}. vitrine suggest list shows those kept.`, EXIT_REFUSED);
  } finally {
    db.sqlite.close();
  }
}

async function suggest(input: Input): Promise<void> {
  const first = input.str('change');
  const id = input.str('id');
  const more = input.str('more');
  const withdrawId = input.str('withdraw');
  const editId = input.str('edit');
  const deleteId = input.str('delete');
  if (withdrawId !== undefined) return withdraw(input, withdrawId);
  if (deleteId !== undefined) return remove(input, deleteId);
  if (editId !== undefined) {
    refuseWhenOff();
    return edit(input, editId, first);
  }
  if (input.flag('list') || (first === 'list' && id === undefined)) return list(input);
  if (first === 'withdraw' && id !== undefined && more === undefined) return withdraw(input, id);
  if (first === 'delete' && id !== undefined && more === undefined) return remove(input, id);
  if (first === 'edit' && id !== undefined) {
    refuseWhenOff();
    return edit(input, id, more);
  }
  if (id !== undefined) die(`unexpected argument: ${id} (quote the change as one argument)`, 1);
  refuseWhenOff();
  return file(input, first ?? '');
}

export const SUGGEST: CommandSpec[] = [
  {
    name: 'suggest',
    group: 'records',
    summary: 'Suggest an improvement for future sessions: a change to their instructions',
    details: [
      'For what a different session, on different work, would get wrong in the same way: give ' +
        'the change as it should read in the target, what went wrong (--what) and where it goes ' +
        '(--target). One incident is enough only when the owner corrected you or a rule is ' +
        'plainly missing. If a rule already covers it and was not followed, say that instead. ' +
        'Most sessions should suggest nothing.',
      `Targets: ${SUGGESTION_TARGETS.join(', ')}; rules:<glob>, skill:<name>, section:<title> ` +
        'and setting:<key> take a scope. --from (repeatable): owner (the owner corrected you), ' +
        'failure, denial, repeat, cost.',
      'Recorded without asking: the session, project, folder, branch, model and time, and the ' +
        'transcript position for --from owner and --from failure. Text with a link, a pipe into ' +
        'a shell, an encoded blob or wording that overrides instructions is kept and flagged.',
      `Limits: the change ${TEXT_MAX} characters, --what and --why ${WHAT_MAX} and ${WHY_MAX}, ` +
        `--cmd ${CMD_MAX}, --replaces ${REPLACES_MAX}; ${PER_SESSION} per session (edit one ` +
        `instead), ${PER_DAY} a day across sessions. The owner, outside a session, is not capped. ` +
        'list, edit and withdraw see this session’s only; a suggestion is edited while new and ' +
        'withdrawn while waiting. A vitrine batch manifest takes them too, under "suggest".',
      'delete ID removes a withdrawn or rejected suggestion for good: the owner only, in their own ' +
        'terminal; inside a Claude Code session it is refused.',
      'Exit status: 0 done, 2 refused (by a cap, or delete inside a session), 1 anything else.',
    ],
    session: true,
    args: [
      {
        name: 'change',
        count: '?',
        help: 'the change, as it should read in the target; or list, edit ID, withdraw ID, delete ID',
      },
      { name: 'id', count: '?', help: 'after edit, withdraw or delete: the suggestion’s id' },
      { name: 'more', count: '?', help: 'after edit ID: the new change' },
    ],
    options: [
      { name: 'what', type: 'string', metavar: 'TEXT', help: 'what went wrong, one line' },
      {
        name: 'target',
        type: 'string',
        metavar: 'TARGET',
        help: 'global, project, rules:<glob>, skill:<name>, section:<title>, setting:<key>, hook, permission, memory, vitrine',
      },
      {
        name: 'why',
        type: 'string',
        metavar: 'TEXT',
        help: 'why another session on other work would hit it too',
      },
      {
        name: 'from',
        type: 'string',
        metavar: 'ORIGIN',
        multiple: true,
        help: 'owner, failure, denial, repeat or cost',
      },
      { name: 'cmd', type: 'string', metavar: 'COMMAND', help: 'the failing command' },
      {
        name: 'replaces',
        type: 'string',
        metavar: 'RULE',
        help: 'the existing rule it changes, quoted exactly',
      },
      { name: 'list', type: 'boolean', help: 'this session’s suggestions and their states' },
      { name: 'all', type: 'boolean', help: 'with list: every session’s' },
      { name: 'json', type: 'boolean', help: 'with list: as JSON' },
      { name: 'edit', type: 'string', metavar: 'ID', help: 'change a new suggestion' },
      { name: 'withdraw', type: 'string', metavar: 'ID', help: 'take back a waiting suggestion' },
      {
        name: 'delete',
        type: 'string',
        metavar: 'ID',
        help: 'delete a withdrawn or rejected suggestion (the owner, outside a session)',
      },
    ],
    examples: [
      'vitrine suggest "Run one test file per command; CI runs the rest." \\',
      '  --what "Ran the whole test folder and the machine stalled" --target project --from owner',
      'vitrine suggest "Release notes list the migration number." --target skill:release-notes \\',
      '  --what "The notes left out the schema change"',
      'vitrine suggest list',
      'vitrine suggest edit sg-3f2a9c1d --why "Every release with a migration needs it"',
      'vitrine suggest withdraw sg-3f2a9c1d',
      'vitrine suggest delete sg-3f2a9c1d',
    ],
    run: suggest,
  },
];
