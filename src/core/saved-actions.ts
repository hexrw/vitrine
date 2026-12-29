// The owner's saved actions (docs/desktop.md, "Saved actions"): a script, a Shortcut, a D-Bus call
// or a command that they wrote and named. Only the owner's routes write, read or run one
// (src/server/saved-routes.ts); a session hears the names of those marked for sessions and what they
// take, and asks for one by its name (system-requests.ts). Nothing here runs anything: the desktop
// app does, with the values apart from the text.
//
// What a session was allowed holds for one text: its hash is part of what a rule fixes. So a change
// to what runs takes the rules for it, and what was asked of the old text, away. The files that text
// names are part of it too (named-files.ts): while one is another than it was, no rule holds.
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { and, asc, eq, isNull, like, or, sql } from 'drizzle-orm';
import { MADE_UP, runsShell, SAVED_ARG_TYPES, SAVED_KINDS } from '../shared/saved-actions.ts';
import type { AskedProposal } from '../shared/system-words.ts';
import type {
  DesktopAction,
  OfferedAction,
  SavedAction,
  SavedArg,
  SavedArgType,
  SavedDraft,
  SavedKind,
  SavedTestRequest,
  SavedWork,
  SystemOutcome,
} from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import { filesNamed } from './named-files.ts';
import * as t from './schema.ts';

const NAME_MAX = 60;
const ABOUT_MAX = 300;
export const TEXT_MAX = 16_000;
export const ARGS_MAX = 3;
const VALUE_MAX = 2000;
/** More than anyone reads through. */
const ACTIONS_MAX = 100;

export const CHANGED =
  'The saved action, or a file it names, was changed or taken away after this was asked.';
export const NOT_OFFERED =
  'No saved action of that name is there for sessions. vitrine system list names those that are.';
export const NAME_TAKEN = 'Another saved action has that name.';

/** Line ends, control characters and those that hide or turn text around. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}]/u;
/** The same in a value, which may have more than one line. */
const UNSEEN_IN_VALUE = /[\p{Zl}\p{Zp}]|(?![\n\t])\p{C}/u;

type Row = typeof t.systemActions.$inferSelect;

/** Of these, what runs: the hash changes with any of it. */
export const hashOf = ({ kind, text, args }: Pick<SavedDraft, 'kind' | 'text' | 'args'>): string =>
  createHash('sha256')
    .update(JSON.stringify([kind, text, args.map((arg) => [arg.name, arg.type])]))
    .digest('hex');

/** What a rule for it fixes: this action in this text, with the files it names as they are now. */
export function fixedOf(action: Pick<SavedAction, 'id' | 'hash' | 'kind' | 'text'>): string {
  const files = filesNamed(action);
  return `${action.id}:${action.hash}${files ? `:${files}` : ''}`;
}

/** The kinds that run on a computer of this platform. */
export const kindsOn = (platform: NodeJS.Platform = process.platform): SavedKind[] => {
  const here = platform === 'darwin' ? 'mac' : 'linux';
  return (Object.keys(SAVED_KINDS) as SavedKind[]).filter((kind) =>
    SAVED_KINDS[kind].on.includes(here),
  );
};

// ---------------------------------------------------------------------- the text

/** A line that is an input and nothing else, or for D-Bus a list with one. */
const INPUT = /^(?:\{([a-z][\w-]*)\}|\[\{([a-z][\w-]*)\}\])$/i;
const inputOf = (line: string): string | null => {
  const [, plain, listed] = INPUT.exec(line) ?? [];
  return plain ?? listed ?? null;
};

/** Programs that read an argument as a program's text, and the options they take it after. */
const READS_TEXT =
  /^(?:env|(?:ba|z|da|k|c|tc|fi)?sh|python[\d.]*|perl|ruby|node|bun|deno|php|lua|osascript|[gmn]?awk)$/;
const TEXT_AFTER = /^(?:-\w*[cepr]|--(?:command|eval|execute|print|run))$/i;

/** Whether one of these programs would read an input as its text, somewhere in a command's lines. */
const readsInput = (lines: readonly string[]): boolean =>
  lines.some((line, at) => {
    const name = line.split('/').at(-1) ?? '';
    if (!READS_TEXT.test(name)) return false;
    const after = lines.slice(at + 1);
    // The first word that is no option: what the option before it is about.
    const isText = (words: readonly string[]) =>
      inputOf(words.find((word) => !word.startsWith('-')) ?? '') !== null;
    if (name.endsWith('awk')) {
      // Its first word is the text, unless that is in a file.
      const words = after.filter((_, i) => !/^-[Fv]$/.test(after[i - 1] ?? ''));
      return !after.includes('-f') && isText(words);
    }
    if (name === 'env' && after.some((word) => /^(?:-S|--split-string)/.test(word))) {
      return after.some((word) => inputOf(word) !== null);
    }
    return after.some((word, i) => TEXT_AFTER.test(word) && isText(after.slice(i + 1)));
  });

/** What is wrong with a command or a D-Bus call, one word to a line; null when nothing is. */
function checkLines(kind: 'dbus' | 'command', text: string, args: readonly SavedArg[]) {
  const lines = text.split('\n');
  if (lines.includes('')) return 'A line is empty: each line is one word.';
  const fixed = kind === 'dbus' ? lines.slice(0, 4) : lines.slice(0, 1);
  if (fixed.some((line) => inputOf(line))) {
    return kind === 'dbus'
      ? 'What is called is written out: an input can only be one of the values.'
      : 'The program is written out: an input can only be one of its arguments.';
  }
  if (kind === 'dbus') {
    const [bus = '', name = '', path = '', method = ''] = lines;
    if (bus !== 'session' && bus !== 'system') return 'The first line is session or system.';
    if (!/^[\w-]+(\.[\w-]+)+$/.test(name)) return 'The second line is a name on the bus.';
    if (!/^\/$|^(\/\w+)+$/.test(path)) return 'The third line is the object’s path.';
    if (!/^\w+(\.\w+)+$/.test(method)) return 'The fourth line is the method, with its interface.';
    if (lines.slice(4).some((line) => line.startsWith('-'))) {
      return 'A value cannot begin with a minus: write int32 -1.';
    }
  } else {
    if (lines.some((line) => /^\[\{.*\}\]$/.test(line) && inputOf(line))) {
      return 'An argument is an input as {name}, without brackets.';
    }
    if (readsInput(lines)) {
      return 'An input there would be run as a program’s text. Hand it on as an argument.';
    }
  }
  const named = lines.map(inputOf).filter((name) => name !== null);
  const unknown = named.find((name) => !args.some((arg) => arg.name === name));
  if (unknown) return `{${unknown}} is not one of its inputs.`;
  const unused = args.find((arg) => !named.includes(arg.name));
  return unused ? `No line is {${unused.name}}, one of its inputs.` : null;
}

function checkText(kind: SavedKind, text: string, args: readonly SavedArg[]): string | null {
  if (!text.trim()) return 'It has no text yet.';
  if (text.length > TEXT_MAX) return `Its text has at most ${TEXT_MAX} characters.`;
  if (text.includes('\0')) return 'Its text holds characters that cannot be seen.';
  if (kind === 'dbus' || kind === 'command') return checkLines(kind, text, args);
  if (kind === 'shortcut') {
    if (UNSEEN.test(text) || text.length > 200) return 'A Shortcut is named on one line.';
    return text.startsWith('-') ? 'A Shortcut whose name begins with a minus cannot be run.' : null;
  }
  // The text may be right in another way, so only what never gets its inputs is refused.
  if (args.length === 0) return null;
  if (kind === 'applescript' && !/^\s*on\s+run\s+[{\w]/im.test(text)) {
    return 'A script with inputs begins with “on run argv”.';
  }
  return kind === 'jxa' && !/\brun\b/.test(text)
    ? 'A script with inputs has “function run(argv)”.'
    : null;
}

/**
 * What is never offered to a session, whoever wrote it, by words in the text: typing and clicking
 * into other programs, passwords and administrator's rights, and running a text that is only made as
 * it runs. The app holds what a session asked for against `HANDS` once more
 * (desktop/src-tauri/src/system/saved.rs). It stops an oversight, not an owner who writes around it.
 */
export const HANDS: readonly string[] = [
  'keystroke',
  'key code',
  'keycode',
  'axpress',
  'cgevent',
  'cliclick',
  'xdotool',
  'ydotool',
  'wtype',
  'remotedesktop',
];
/** Words of everyday use, which mean the same only beside System Events. */
export const HANDS_BESIDE: readonly string[] = ['click', 'perform action', 'actions['];
const RIGHTS =
  /administrator ?privileges|\b(?:sudo|doas|pkexec|tccutil|security|secret-tool)\b|keychain|org\.freedesktop\.secrets|kwallet|system (?:settings|preferences)/i;
const MADE_AS_IT_RUNS = /\b(?:run|load) script\b|\beval\s*\(|\bnew\s+Function\b|\bObjC\s*\./;

/** A command that has a program looked up by its name, itself or through `env`. */
function byName(text: string): boolean {
  const [program = ''] = text.split('\n');
  return !program.startsWith('/') || program.endsWith('/env');
}

function unfitText(text: string): 'hands' | 'rights' | 'made' | null {
  const low = text.toLowerCase();
  if (
    HANDS.some((word) => low.includes(word)) ||
    (low.includes('system events') && HANDS_BESIDE.some((word) => low.includes(word)))
  ) {
    return 'hands';
  }
  if (RIGHTS.test(text)) return 'rights';
  return MADE_AS_IT_RUNS.test(text) ? 'made' : null;
}

/** Why sessions cannot ask for it, for the owner; null when they may be let. */
export function neverForSessions({
  kind,
  text,
  args = [],
}: Pick<SavedDraft, 'text'> & Partial<Pick<SavedDraft, 'kind' | 'args'>>): string | null {
  const unfit = unfitText(text);
  if (unfit === 'hands') {
    return 'It types or clicks in other programs, so sessions cannot ask for it. You can still run it.';
  }
  if (unfit === 'rights') {
    return 'It is about passwords, the system’s settings or administrator’s rights, so sessions cannot ask for it. You can still run it.';
  }
  if (unfit === 'made') {
    return 'It runs a text that is made only as it runs, so sessions cannot ask for it. You can still run it.';
  }
  // A rule takes any value, so one that a shell reads as it is would be any command.
  if (args.length > 0 && runsShell(text) && !/\bquoted[\s¬]+form[\s¬]+of\b/i.test(text)) {
    return 'It hands what it is given to a shell without “quoted form of”, so a value could be a command of its own, and sessions cannot ask for it. You can still run it.';
  }
  // The app refuses it once more (desktop/src-tauri/src/system/saved.rs).
  return kind === 'command' && byName(text)
    ? 'It names its program without a whole path, which another program of that name could take the place of, so sessions cannot ask for it. Write /usr/bin/say in place of say. You can still run it.'
    : null;
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Its inputs, checked; a text is why not. */
function checkArgs(said: unknown): SavedArg[] | string {
  if (said === undefined) return [];
  if (!Array.isArray(said)) return 'Its inputs are a list.';
  if (said.length > ARGS_MAX) return `It takes at most ${ARGS_MAX} inputs.`;
  const args: SavedArg[] = [];
  for (const one of said as { name?: unknown; type?: unknown }[]) {
    const name = textOf(one?.name).trim();
    if (!/^[a-z][\w-]{0,23}$/i.test(name)) {
      return 'An input’s name is one word: a letter, then letters, digits, - or _.';
    }
    if (args.some((arg) => arg.name === name)) return `Two inputs are named ${name}.`;
    if (!Object.hasOwn(SAVED_ARG_TYPES, textOf(one?.type))) return `What is ${name}? ${TYPES}`;
    args.push({ name, type: one.type as SavedArgType });
  }
  return args;
}
const TYPES = `One of: ${Object.keys(SAVED_ARG_TYPES).join(', ')}.`;

/** What runs, checked; a text is why it cannot be. */
export function checkWhatRuns(said: unknown): Pick<SavedDraft, 'kind' | 'text' | 'args'> | string {
  const { kind, text: typed, args: listed } = (said ?? {}) as Record<string, unknown>;
  if (!Object.hasOwn(SAVED_KINDS, textOf(kind))) {
    return `It is one of: ${Object.keys(SAVED_KINDS).join(', ')}.`;
  }
  const args = checkArgs(listed);
  if (typeof args === 'string') return args;
  const text = textOf(typed).replace(/\r\n?/g, '\n').trimEnd();
  return checkText(kind as SavedKind, text, args) ?? { kind: kind as SavedKind, text, args };
}

/** A saved action as the owner wrote it, checked; a text is why it is not saved. */
export function checkDraft(said: unknown): SavedDraft | string {
  const given = (said ?? {}) as Record<string, unknown>;
  const name = textOf(given.name).trim();
  if (!name) return 'It needs a name.';
  if (name.length > NAME_MAX) return `A name has at most ${NAME_MAX} characters.`;
  if (UNSEEN.test(name) || name.startsWith('-')) {
    return 'A name is one line, and does not begin with a minus.';
  }
  const about = textOf(given.about).trim();
  if (about.length > ABOUT_MAX) return `What it does is said in at most ${ABOUT_MAX} characters.`;
  const runs = checkWhatRuns(given);
  if (typeof runs === 'string') return runs;
  const sessions = given.sessions === true;
  const never = sessions ? neverForSessions(runs) : null;
  if (never) return never;
  return { name, about, ...runs, sessions, whileAway: sessions && given.whileAway === true };
}

// ------------------------------------------------------------------ a proposal

/** More than this nobody reads through before they press Save. */
export const PROPOSED_LINES = 200;
export const PROPOSED_MAX = 8000;

/**
 * An action a session wrote for the owner to read and save, checked; a text is why they are not
 * asked. What it names as its own rights is dropped: an action is offered to sessions by the owner's
 * switch in Settings alone.
 */
export function checkProposal(
  {
    target,
    kind,
    text,
    args,
  }: { target?: unknown; kind?: unknown; text?: unknown; args?: unknown },
  platform?: NodeJS.Platform,
): AskedProposal | string {
  const draft = checkDraft({ name: target, kind, text, args });
  if (typeof draft === 'string') return draft;
  if (!kindsOn(platform).includes(draft.kind)) {
    return `${SAVED_KINDS[draft.kind].name} does not run on this computer.`;
  }
  if (draft.text.length > PROPOSED_MAX || draft.text.split('\n').length > PROPOSED_LINES) {
    return `The person reads all of it first: at most ${PROPOSED_LINES} lines and ${PROPOSED_MAX} characters.`;
  }
  if (UNSEEN_IN_VALUE.test(draft.text)) return 'Its text holds characters that cannot be seen.';
  if (unfitText(draft.text)) {
    return 'A text that types or clicks in other programs, is about passwords, the system’s settings or administrator’s rights, or runs one made only as it runs is not passed on. Say in your reply what it would do.';
  }
  return { name: draft.name, kind: draft.kind, text: draft.text, args: draft.args };
}

/** Keeps a proposal the owner said yes to, for no session; the name it got, or why it is not kept. */
export function saveProposal(
  db: Db,
  proposal: AskedProposal,
  now = Date.now(),
): { name: string } | string {
  return atomic(db, () => {
    // Another action's name is no reason to lose it, and is for no session to hear of.
    let name = proposal.name;
    for (let n = 2; taken(db, name); n++) {
      name = `${proposal.name.slice(0, NAME_MAX - 5).trimEnd()} (${n})`;
    }
    const draft = checkDraft({ ...proposal, name });
    if (typeof draft === 'string') return draft;
    const saved = addSaved(db, draft, now);
    return typeof saved === 'string' ? saved : { name: saved.name };
  });
}

// -------------------------------------------------------------------- the values

/** A value as it is handed on, or null for one that is not of its type. */
function readValue(kind: SavedKind, type: SavedArgType, text: string): string | null {
  if (text.length > VALUE_MAX || text.includes('\0')) return null;
  // The app hands these on as words of a command line, where one could pass for an option.
  if (kind === 'command' && text.startsWith('-')) return null;
  switch (type) {
    case 'text':
      return text;
    case 'number':
      return /^\d{1,15}$/.test(text) || (kind !== 'dbus' && /^-\d{1,15}$/.test(text)) ? text : null;
    case 'yes-no':
      return /^(yes|true)$/i.test(text) ? 'yes' : /^(no|false)$/i.test(text) ? 'no' : null;
    case 'path':
    case 'file-url':
      return isAbsolute(text) && !UNSEEN.test(text) ? text : null;
  }
}

const TAKES: Readonly<Record<SavedArgType, string>> = {
  text: 'a text',
  number: 'a whole number',
  'yes-no': 'yes or no',
  path: 'a whole path',
  'file-url': 'a whole path',
};

/**
 * The values for its inputs, each by its name, in the inputs' order; a text is why not. `seen`: a
 * session gives them, and the owner reads them before they decide: nothing in one may be unseen.
 */
export function readValues(
  { kind, args }: Pick<SavedDraft, 'kind' | 'args'>,
  said: unknown,
  { seen = false, madeUp = false } = {},
): [name: string, value: string][] | string {
  const given = (said ?? {}) as Record<string, unknown>;
  const other = Object.keys(given).find((name) => !args.some((arg) => arg.name === name));
  if (other !== undefined) {
    return args.length === 0
      ? 'It takes no input.'
      : `It takes: ${args.map((arg) => arg.name).join(', ')}.`;
  }
  const values: [string, string][] = [];
  for (const { name, type } of args) {
    const text = textOf(given[name]) || (madeUp ? MADE_UP[type] : given[name]);
    if (typeof text !== 'string') return `It needs ${name}: ${TAKES[type]}.`;
    const value = readValue(kind, type, text);
    if (value === null || (seen && UNSEEN_IN_VALUE.test(value))) {
      const minus = kind === 'command' ? ', which does not begin with a minus' : '';
      return `${name} is ${TAKES[type]} of at most ${VALUE_MAX} characters${minus}${seen ? ', with nothing in it that cannot be seen' : ''}.`;
    }
    values.push([name, value]);
  }
  return values;
}

/** All the app needs to run it, the values beside the text. */
export function workFor(
  { kind, text, args }: Pick<SavedDraft, 'kind' | 'text' | 'args'>,
  values: readonly (readonly [string, string])[],
  session: boolean,
): SavedWork {
  const given = new Map(values);
  return {
    kind,
    text,
    args: args.map(({ name, type }) => ({ name, type, value: given.get(name) ?? '' })),
    session,
  };
}

/** What Test runs: a text that need not be saved, made-up values for the inputs left empty. */
export function testWork(said: SavedTestRequest): SavedWork | string {
  const runs = checkWhatRuns(said);
  if (typeof runs === 'string') return runs;
  const values = readValues(runs, said.values, { madeUp: true });
  return typeof values === 'string' ? values : workFor(runs, values, false);
}

// --------------------------------------------------------------------- the store

const actionOf = (row: Row): SavedAction => {
  const draft = {
    kind: row.kind as SavedKind,
    text: row.text,
    args: JSON.parse(row.args) as SavedArg[],
  };
  return {
    id: row.id,
    name: row.name,
    about: row.about,
    ...draft,
    sessions: row.sessions === 1,
    whileAway: row.whileAway === 1,
    // Of the row as it stands, so that a text changed in the store by other means is another text.
    hash: hashOf(draft),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastRun:
      row.ranAt === null
        ? null
        : { at: row.ranAt, outcome: (row.outcome ?? 'failed') as SystemOutcome, say: row.say },
  };
};

export const listSaved = (db: Db): SavedAction[] =>
  db
    .select()
    .from(t.systemActions)
    .orderBy(asc(sql`lower(${t.systemActions.name})`), asc(t.systemActions.id))
    .all()
    .map(actionOf);

export function savedById(db: Db, id: string): SavedAction | null {
  const row = db.select().from(t.systemActions).where(eq(t.systemActions.id, id)).get();
  return row ? actionOf(row) : null;
}

/** How many of them the desktop app's menu lists. */
export const MENU_MAX = 5;

/** The first by name of those that run on this computer, for that menu. */
export function menuActions(db: Db, platform?: NodeJS.Platform): DesktopAction[] {
  const kinds = kindsOn(platform);
  return listSaved(db)
    .filter(({ kind }) => kinds.includes(kind))
    .slice(0, MENU_MAX)
    .map(({ id, name, args, lastRun }) => ({
      id,
      name,
      asks: args.length > 0,
      failed:
        lastRun && lastRun.outcome !== 'done'
          ? (lastRun.say ?? '')
              .replace(/[\p{C}\p{Z}]+/gu, ' ')
              .trim()
              .slice(0, FAILED_MAX)
          : null,
    }));
}
const FAILED_MAX = 80;

/** Another word for another such list. It gives nothing of it away: the ids in it are guessed by nobody. */
export function menuMark(db: Db, platform?: NodeJS.Platform): string | null {
  const actions = menuActions(db, platform);
  if (actions.length === 0) return null;
  return createHash('sha256').update(JSON.stringify(actions)).digest('hex').slice(0, 16);
}

/** Those a session may ask for. One that became unfit for it, whatever its row says, is none. */
const forSessions = (db: Db): SavedAction[] =>
  listSaved(db).filter((action) => action.sessions && neverForSessions(action) === null);

/** What a session is told of them: the names, and what each takes. */
export const offeredActions = (db: Db): OfferedAction[] =>
  forSessions(db).map(({ name, args }) => ({ name, args }));

export const offeredByName = (db: Db, name: string): SavedAction | null =>
  forSessions(db).find((action) => action.name.toLowerCase() === name.trim().toLowerCase()) ?? null;

/** The action a request or a rule was about, as long as it is offered in that same text. */
export function offeredAs(db: Db, fixed: string): SavedAction | null {
  const action = savedById(db, fixed.split(':')[0] ?? '');
  return action?.sessions && fixedOf(action) === fixed && neverForSessions(action) === null
    ? action
    : null;
}

const taken = (db: Db, name: string, but?: string): boolean =>
  listSaved(db).some((one) => one.id !== but && one.name.toLowerCase() === name.toLowerCase());

const fieldsOf = (draft: SavedDraft, now: number) => ({
  name: draft.name,
  kind: draft.kind,
  about: draft.about,
  text: draft.text,
  args: JSON.stringify(draft.args),
  sessions: draft.sessions ? 1 : 0,
  whileAway: draft.whileAway ? 1 : 0,
  updatedAt: now,
});

/** Keeps a new one; a text is why not. */
export function addSaved(db: Db, draft: SavedDraft, now = Date.now()): SavedAction | string {
  return atomic(db, () => {
    if (taken(db, draft.name)) return NAME_TAKEN;
    if (listSaved(db).length >= ACTIONS_MAX) return `There are ${ACTIONS_MAX} already.`;
    const id = newId();
    db.insert(t.systemActions)
      .values({ id, createdAt: now, ...fieldsOf(draft, now) })
      .run();
    return savedById(db, id) as SavedAction;
  });
}

/** Changes one; null when it is gone, a text is why not. */
export function changeSaved(
  db: Db,
  id: string,
  draft: SavedDraft,
  now = Date.now(),
): SavedAction | string | null {
  return atomic(db, () => {
    const before = savedById(db, id);
    if (!before) return null;
    if (taken(db, draft.name, id)) return NAME_TAKEN;
    db.update(t.systemActions).set(fieldsOf(draft, now)).where(eq(t.systemActions.id, id)).run();
    const after = savedById(db, id) as SavedAction;
    if (after.hash !== before.hash || !after.sessions) forget(db, id, now);
    return after;
  });
}

export function removeSaved(db: Db, id: string, now = Date.now()): boolean {
  return atomic(db, () => {
    if (db.delete(t.systemActions).where(eq(t.systemActions.id, id)).run().changes === 0) {
      return false;
    }
    forget(db, id, now);
    return true;
  });
}

/** What sessions were allowed of it, and what they asked and the app has not taken, is over. */
function forget(db: Db, id: string, now: number): void {
  // Its id is made here and holds no wildcard.
  const its = `${id}:%`;
  db.delete(t.systemRules)
    .where(and(eq(t.systemRules.action, 'run'), like(t.systemRules.fixed, its)))
    .run();
  db.update(t.systemRequests)
    .set({ state: 'refused', decidedBy: 'vitrine', say: CHANGED, ready: 0, endedAt: now })
    .where(
      and(
        eq(t.systemRequests.action, 'run'),
        like(t.systemRequests.fixed, its),
        or(eq(t.systemRequests.state, 'waiting'), eq(t.systemRequests.state, 'allowed')),
        isNull(t.systemRequests.claimedAt),
      ),
    )
    .run();
}

/** That it ran, and how that ended. */
export const ranSaved = (
  db: Db,
  id: string,
  { outcome, say }: { outcome: SystemOutcome; say: string | null },
  now = Date.now(),
): void =>
  void db
    .update(t.systemActions)
    .set({ ranAt: now, outcome, say })
    .where(eq(t.systemActions.id, id))
    .run();
