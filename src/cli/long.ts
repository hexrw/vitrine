// `vitrine charter`, `vitrine lesson`, `vitrine session mode` and `vitrine session memory`: a
// long-living session's lasting memory (docs/long-living.md). Inside a session they are about that
// session alone, and what only the owner changes (the charter, turning it on, keeping a lesson) is
// refused there. They write the store themselves, so they work with the server down.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRef } from '../core/card.ts';
import { atomic, type Db, open } from '../core/db.ts';
import { findHosted, getHosted, HostedError } from '../core/hosted.ts';
import {
  EXPORT_PARTS,
  type ExportPart,
  IMPORT_MAX,
  lessonsIn,
  memoryMarkdown,
  viewOf,
} from '../core/long/export.ts';
import { factsOf, findFact, ownerDrops } from '../core/long/facts.ts';
import { setPaused, wordOf } from '../core/long/keep-store.ts';
import {
  addLesson,
  againLesson,
  dropLesson,
  findLesson,
  formRefusal,
  type LessonInput,
  lessonRefusal,
  mergeLessons,
  playbookOf,
  sameLesson,
  versionsOf,
} from '../core/long/lessons.ts';
import {
  lookBody,
  lookedOver,
  newsOf,
  openLook,
  parseAnswer,
  startLook,
  takeAnswer,
} from '../core/long/look.ts';
import {
  charterOf,
  charterText,
  dropText,
  isLong,
  keepText,
  LongError,
  type MemoryRow,
  makeLong,
  memoryOf,
  memoryOfHosted,
  proposeText,
  setMode,
  setText,
  workMemory,
} from '../core/long/memory.ts';
import { provenBy } from '../core/long/proof.ts';
import { copiedFromTools, ownerSaid } from '../core/long/quotes.ts';
import {
  confirmShared,
  contradictShared,
  findShared,
  proposeShare,
  sharedFor,
  shareLesson,
  unshareLesson,
} from '../core/long/share.ts';
import { getSettings, setSettings } from '../core/settings.ts';
import { ensureSession, getSession } from '../core/store.ts';
import { installGuard } from '../hooks/guard-install.ts';
import { mayTurnOff, ownChange } from '../hooks/long.ts';
import { dayOf, lessonLine, MOMENT_FORMS, SHARED_REF, sharedLine } from '../shared/long.ts';
import { longLine } from '../shared/long-words.ts';
import { lessonLoosens } from '../shared/rule-words.ts';
import type { LongCharterPart, LongLesson } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { fileWithin, insideSession, refuseInSession, sessionId } from './common.ts';
import { readStdin } from './compact.ts';

const PLACE = 'the Memory block of its page';

/** Runs what may refuse; its refusal ends the command with exit code 2. */
function refusing<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof LongError) die(error.message);
    throw error;
  }
}

/** This session's memory; ends the command when it has none, or (`on`) while it is short-living. */
function mine(db: Db, sid: string, { on = false } = {}): MemoryRow {
  const memory = workMemory(db, sid);
  if (!memory || (on && !isLong(memory))) {
    die(
      'this is not a long-living session, so it has no lasting memory. Its owner makes it one in its menu, ' +
        'on its page, or with vitrine session mode long outside a session',
      1,
    );
  }
  return memory;
}

/** The same where a charter is meant: a run of a routine has its prompt instead. */
function chartered(db: Db, sid: string, how: { on?: boolean } = {}): MemoryRow {
  const memory = mine(db, sid, how);
  if (memory.routineId)
    die(
      'charter: this session is a run of a routine, and the routine’s prompt is its charter: only its owner changes that, on the Routines page',
      1,
    );
  return memory;
}

/** The text of the argument that holds the words, or the end of the command. */
const need = (text: string | undefined, what: string): string => text?.trim() || die(what);

// ------------------------------------------------------------------ charter

const PARTS: readonly (readonly [option: string, part: LongCharterPart, words: string])[] = [
  ['words', 'words', 'the owner’s words'],
  ['purpose', 'purpose', 'its purpose'],
  ['bounds', 'bounds', 'its bounds'],
  ['idle', 'idle', 'what to do when nothing is left'],
];

const partWords = (part: LongCharterPart) => PARTS.find(([, p]) => p === part)?.[2] ?? part;

/** The one part given with its text. */
function givenPart(input: Input, command: string): { part: LongCharterPart; text: string } {
  const given = PARTS.flatMap(([option, part]) => {
    const text = input.str(option);
    return text === undefined ? [] : [{ part, text }];
  });
  const [one] = given;
  if (!one || given.length > 1)
    die(`${command}: give one of ${PARTS.map(([o]) => `--${o}`).join(', ')}`);
  return one;
}

function charterCommand(input: Input): void {
  const act = input.str('act') ?? 'show';
  const sid = sessionId(input);
  const db = open();
  switch (act) {
    case 'show':
      showCharter(db, chartered(db, sid), input.flag('json'));
      return;
    case 'propose':
      propose(db, sid, input);
      return;
    case 'set':
    case 'keep':
    case 'drop': {
      refuseInSession('A charter is something', PLACE, `vitrine charter ${act} --session ID`);
      const memory = chartered(db, sid);
      if (act === 'set') {
        const { part, text } = givenPart(input, 'charter set');
        refusing(() => setText(db, memory.id, part, text));
        console.log(text.trim() ? `Set ${partWords(part)}.` : `Took ${partWords(part)} out.`);
      } else {
        const ref = need(
          input.str('id'),
          `charter ${act}: which one? vitrine charter show lists them`,
        );
        refusing(() => (act === 'keep' ? keepText : dropText)(db, memory.id, ref));
        console.log(act === 'keep' ? 'Kept: it is part of the charter now.' : 'Dropped.');
      }
      return;
    }
    default:
      die(`charter: ${act}? It takes show, propose, set, keep or drop`);
  }
}

function showCharter(db: Db, memory: MemoryRow, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(viewOf(db, memory).charter, null, 2));
    return;
  }
  const charter = charterOf(db, memory.id);
  if (!isLong(memory)) console.log('(Short-living now: nothing of this comes back to it.)');
  console.log(charterText(charter) || 'The charter is empty.');
  if (charter.proposed.length === 0) return;
  console.log('\nProposed, waiting for the owner:');
  for (const p of charter.proposed) {
    const said = p.saidAt ? `, said ${dayOf(p.saidAt)}` : '';
    console.log(`- ${p.id.slice(-8)} ${partWords(p.part)}${said}: ${p.text}`);
  }
}

const NOT_SAID = {
  'no-transcript':
    'this session’s conversation cannot be read here, so the words cannot be checked',
  'not-said':
    'these words stand in no message the owner typed in this session: copy them exactly. What another session, ' +
    'the master, a file or a page says is not the owner’s',
  partly:
    'that is a piece cut out of what the owner typed: take the whole sentence, so that it still says what they said',
} as const;

function propose(db: Db, sid: string, input: Input): void {
  const memory = chartered(db, sid, { on: true });
  const { part, text } = givenPart(input, 'charter propose');
  if (part === 'idle')
    die('charter propose: what to do when nothing is left is for the owner to write');
  const said = part === 'words' ? ownerSaid(db, sid, text) : null;
  if (typeof said === 'string') die(`charter propose: ${NOT_SAID[said]}`);
  const row = refusing(() =>
    ownChange(db, sid, memory, () => proposeText(db, memory.id, part, said?.text ?? text, said)),
  );
  const when = row.saidAt
    ? ` (found in their message of ${new Date(row.saidAt).toTimeString().slice(0, 5)}, ${dayOf(row.saidAt)})`
    : '';
  console.log(
    `Proposed ${partWords(part)}${when}. It waits for the owner, on the page and in To do; carry on.`,
  );
}

// ------------------------------------------------------------------ lesson

/** Every text the session wrote itself, which a new one may repeat. */
const ownTexts = (db: Db, memory: MemoryRow): string[] =>
  playbookOf(db, memory.id).lessons.flatMap((l) => [l.rule, l.happened]);

async function proofs(db: Db, sid: string, memory: MemoryRow, input: Input): Promise<string[]> {
  const found: string[] = [];
  for (const given of input.strs('proof')) {
    // What Vitrine recorded of its work, by the name a look back gives it: e5.
    const fact = findFact(db, memory.id, given);
    if (fact) {
      found.push(fact.ref);
      continue;
    }
    const checked = await provenBy(db, sid, given, process.cwd());
    if ('wrong' in checked) die(`--proof: ${checked.wrong}`);
    // Every run is a session of its own: its v3 is not the next one's.
    const ownRecord = memory.routineId !== null && parseRef(checked.proof) !== null;
    found.push(ownRecord ? `${checked.proof}@${sid.slice(0, 8)}` : checked.proof);
  }
  return found;
}

const momentOf = (input: Input): string | null => input.str('when')?.trim() || null;

async function lessonCommand(input: Input): Promise<void> {
  const act = input.str('act') ?? 'list';
  const sid = sessionId(input);
  const db = open();
  const [first, second, third] = [input.str('a'), input.str('b'), input.str('c')];
  const session = insideSession();
  switch (act) {
    case 'list':
      listLessons(db, mine(db, sid), input);
      return;
    case 'show': {
      if (first && SHARED_REF.test(first)) {
        const memory = mine(db, sid);
        const row = refusing(() => findShared(db, memory, first));
        const shared = sharedFor(db, memory).find((l) => l.id === row.id);
        if (shared) console.log(sharedLine(shared));
        return;
      }
      const row = refusing(() =>
        findLesson(db, mine(db, sid).id, need(first, 'lesson show: which one? (l4)')),
      );
      showLesson(db, mine(db, sid), row.id);
      return;
    }
    case 'add': {
      const memory = mine(db, sid, { on: true });
      const lesson: LessonInput = {
        rule: need(first, 'lesson add: give the rule in one line'),
        happened: input.str('happened') ?? '',
        when: momentOf(input),
      };
      const proof = await proofs(db, sid, memory, input);
      const wrong = session
        ? lessonRefusal(db, memory.id, lesson, { proof, copied: copiedCheck(db, sid, memory) })
        : formRefusal(lesson);
      if (wrong) die(`lesson add: ${wrong}`);
      const row = refusing(() =>
        ownChange(db, sid, memory, () =>
          addLesson(db, memory.id, lesson, { by: session ? 'session' : 'owner', proof }),
        ),
      );
      console.log(`Kept as l${row.n}. It comes back at every start of this session, as a note.`);
      return;
    }
    case 'again': {
      const memory = mine(db, sid, { on: true });
      if (first && SHARED_REF.test(first)) {
        const row = refusing(() => findShared(db, memory, first));
        const proof = await proofs(db, sid, memory, input);
        const next = refusing(() =>
          ownChange(db, sid, memory, () => confirmShared(db, memory, row, proof)),
        );
        console.log(`${first} seen ${next.count} times, here too: its own session hears of it.`);
        return;
      }
      const row = refusing(() =>
        findLesson(db, memory.id, need(first, 'lesson again: which one? (l4)')),
      );
      const proof = await proofs(db, sid, memory, input);
      if (session && proof.length === 0)
        die('lesson again: name what shows it happened again (--proof)');
      const next = refusing(() => ownChange(db, sid, memory, () => againLesson(db, row, proof)));
      console.log(
        `l${next.n} seen ${next.count} times${next.count === 2 ? ': a hard rule from now on' : ''}.`,
      );
      return;
    }
    case 'against': {
      const memory = mine(db, sid, { on: true });
      const ref = need(first, 'lesson against: which shared lesson? (p1a2b3c)');
      refusing(() =>
        ownChange(db, sid, memory, () =>
          contradictShared(db, memory, findShared(db, memory, ref), input.str('why') ?? ''),
        ),
      );
      console.log(`Noted for the owner. ${ref} does not come back to this session any more.`);
      return;
    }
    case 'propose': {
      const memory = mine(db, sid, { on: true });
      const row = refusing(() =>
        findLesson(db, memory.id, need(first, 'lesson propose: which one? (l4)')),
      );
      refusing(() =>
        proposeShare(db, memory, row, { by: 'session', why: input.str('why') ?? null }),
      );
      console.log(
        `Proposed l${row.n} to the owner for the project’s other long-living sessions. It waits in To do; carry on.`,
      );
      return;
    }
    case 'share':
    case 'unshare': {
      refuseInSession(
        'What is shared with the project is something (you may propose: vitrine lesson propose l4)',
        PLACE,
        `vitrine lesson ${act} l4 --session ID`,
      );
      const memory = mine(db, sid);
      const row = refusing(() =>
        findLesson(db, memory.id, need(first, `lesson ${act}: which one? (l4)`)),
      );
      refusing(() => (act === 'share' ? shareLesson(db, memory, row) : unshareLesson(db, row)));
      console.log(
        act === 'share'
          ? `Shared l${row.n}: the project’s other long-living sessions get it at their next start.`
          : `l${row.n} is its own session’s alone.`,
      );
      return;
    }
    case 'drop': {
      const memory = mine(db, sid);
      const row = refusing(() =>
        findLesson(db, memory.id, need(first, 'lesson drop: which one? (l4)')),
      );
      const why = input.str('why')?.trim() || null;
      if (session && !why) die('lesson drop: say why (--why)');
      refusing(() =>
        ownChange(db, sid, memory, () => {
          if (session) dropLesson(db, row, 'session', why);
          else ownerDrops(db, row, why);
        }),
      );
      console.log(`Dropped l${row.n}.`);
      return;
    }
    case 'merge': {
      const memory = mine(db, sid, { on: true });
      const usage =
        'lesson merge: name two lessons and the rule that says both: merge l2 l7 "<rule>"';
      const [a, b] = refusing(() => [
        findLesson(db, memory.id, need(first, usage)),
        findLesson(db, memory.id, need(second, usage)),
      ]);
      if (!a || !b) die(usage);
      const lesson: LessonInput = {
        rule: need(third, usage),
        happened: input.str('happened') ?? (a.happened || b.happened),
        when: momentOf(input) ?? (a.moment === b.moment ? a.moment : null),
      };
      const both = playbookOf(db, memory.id).lessons.filter((l) => l.id === a.id || l.id === b.id);
      const wrong = session
        ? lessonRefusal(db, memory.id, lesson, {
            proof: both.flatMap((l) => l.proof),
            copied: copiedCheck(db, sid, memory),
            except: [a.id, b.id],
          })
        : formRefusal(lesson);
      if (wrong) die(`lesson merge: ${wrong}`);
      const row = refusing(() => ownChange(db, sid, memory, () => mergeLessons(db, a, b, lesson)));
      console.log(`l${a.n} and l${b.n} are l${row.n} now, seen ${row.count} times.`);
      return;
    }
    case 'look':
      await lookBack(db, sid, mine(db, sid, { on: true }));
      return;
    case 'import':
      importLessons(
        db,
        sid,
        mine(db, sid, { on: true }),
        need(first, 'lesson import: which file?'),
      );
      return;
    default:
      die(
        `lesson: ${act}? It takes add, again, against, drop, merge, propose, share, unshare, look, list, show or import`,
      );
  }
}

/**
 * Looks back on what was recorded since the last time: without an answer on standard input it shows
 * that and says how to answer; with one it carries it out.
 */
async function lookBack(db: Db, sid: string, memory: MemoryRow): Promise<void> {
  const session = insideSession();
  const given = new TextDecoder().decode((await readStdin()) ?? new Uint8Array()).trim();
  if (!given) {
    const open = openLook(db, memory.id);
    const facts = open ? lookedOver(open, factsOf(db, memory.id)) : newsOf(db, memory.id);
    if (facts.length === 0) {
      console.log('Nothing was recorded since the last look back, so there is nothing to answer.');
      return;
    }
    // The owner only reads it: the answer is the session's own.
    if (session && !open) startLook(db, memory.id, 'asked', facts);
    console.log(lookBody(db, memory.id, facts));
    return;
  }
  if (!session)
    die(
      'lesson look: a session answers its own look back; you add a lesson with vitrine lesson add',
    );
  const look = openLook(db, memory.id);
  if (!look) {
    die(
      'lesson look: no look back waits for an answer. vitrine lesson look (nothing on standard input) shows ' +
        'what was recorded since the last one',
    );
  }
  const answer = parseAnswer(given);
  // It still waits: the same command with the JSON put right is taken.
  if (typeof answer === 'string') die(`lesson look: ${answer}`);
  const { lines } = ownChange(db, sid, memory, () =>
    takeAnswer(db, memory, look, answer, { copied: copiedCheck(db, sid, memory) }),
  );
  console.log(lines.length > 0 ? lines.join('\n') : 'Nothing to keep, which is fine.');
}

const copiedCheck = (db: Db, sid: string, memory: MemoryRow) => {
  const own = ownTexts(db, memory);
  return (text: string) => copiedFromTools(db, sid, text, own);
};

const marks = (l: LongLesson): string =>
  [
    l.pinned ? 'pinned' : null,
    l.hard ? 'hard rule' : null,
    l.faded ? 'faded' : null,
    l.sharing === 'shared' ? 'shared with the project' : null,
    l.sharing === 'proposed' ? 'proposed for the project' : null,
    l.state === 'kept' && !l.loaded && !l.faded ? 'no room' : null,
  ]
    .filter(Boolean)
    .join(', ');

function listLessons(db: Db, memory: MemoryRow, input: Input): void {
  const { lessons, chars, kept } = playbookOf(db, memory.id);
  const shown = input.flag('all')
    ? lessons
    : lessons.filter((l) => l.state === 'kept' || l.state === 'candidate');
  if (input.flag('json')) {
    console.log(JSON.stringify(shown, null, 2));
    return;
  }
  if (!isLong(memory)) console.log('(Short-living now: nothing of this comes back to it.)');
  const shared = sharedFor(db, memory);
  if (shown.length === 0) console.log('no lessons');
  for (const l of shown) {
    const what =
      l.state === 'candidate'
        ? 'waits for the owner'
        : l.state === 'dropped'
          ? `dropped${l.why ? `: ${l.why}` : ''}`
          : l.state === 'merged'
            ? `merged into ${l.why}`
            : marks(l);
    console.log(`${lessonLine(l)}${what ? ` {${what}}` : ''}`);
  }
  if (shown.length > 0) console.log(`\n${kept} kept, ${chars} characters come back`);
  if (shared.length === 0) return;
  console.log('\nShared by the project’s other long-living sessions:');
  for (const l of shared) {
    const why = l.said === 'contradicted' ? ' (does not hold here)' : l.loaded ? '' : ' (not told)';
    console.log(`${sharedLine(l)}${why}`);
  }
}

function showLesson(db: Db, memory: MemoryRow, id: string): void {
  const lesson = playbookOf(db, memory.id).lessons.find((l) => l.id === id);
  if (!lesson) return;
  console.log(lessonLine(lesson));
  console.log(
    `${lesson.state}${marks(lesson) ? `, ${marks(lesson)}` : ''}; proof: ${lesson.proof.join(', ') || 'none'}`,
  );
  for (const v of versionsOf(db, id)) {
    console.log(
      `  ${v.n}. ${dayOf(v.at)} ${v.change} by the ${v.by}${v.why ? ` (${v.why})` : ''}: ${v.rule}`,
    );
  }
}

/** Lessons from a Markdown list. The owner's are kept; a session's wait for the owner. */
function importLessons(db: Db, sid: string, memory: MemoryRow, given: string): void {
  const session = insideSession();
  // The command has an allow rule: a session reads files of its own folder with it, no others.
  const file = session ? fileWithin(given, [process.cwd()]) : { path: resolve(given) };
  if ('wrong' in file) {
    die(
      file.wrong === 'missing'
        ? `no such file: ${given}`
        : `${given}: the file must be in the working folder`,
      1,
    );
  }
  let text: string;
  try {
    if (statSync(file.path).size > 1 << 20) die('lesson import: the file is over 1 MB', 1);
    text = readFileSync(file.path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error) die(`cannot read ${given}`, 1);
    throw error;
  }
  const found = lessonsIn(text);
  if (found.length === 0) die('lesson import: no list items ("- ...") in it', 1);
  if (found.length > IMPORT_MAX)
    die(`lesson import: ${found.length} items; at most ${IMPORT_MAX} at once`, 1);
  let taken = 0;
  const left: string[] = [];
  ownChange(db, sid, memory, () =>
    atomic(db, () => {
      for (const { line, ...lesson } of found) {
        const same = sameLesson(db, memory.id, lesson.rule);
        const wrong =
          formRefusal(lesson) ??
          (session && (lessonLoosens(lesson.rule) || lessonLoosens(lesson.happened))
            ? 'it takes a check away or claims a permission'
            : null) ??
          (same ? `it is l${same.n}` : null);
        if (wrong) {
          left.push(`line ${line}: ${wrong}`);
          continue;
        }
        try {
          addLesson(db, memory.id, lesson, {
            by: session ? 'session' : 'owner',
            state: session ? 'candidate' : 'kept',
          });
          taken++;
        } catch (error) {
          if (!(error instanceof LongError)) throw error;
          left.push(`line ${line}: ${error.message}`);
        }
      }
    }),
  );
  console.log(
    session
      ? `${taken} wait for the owner on this session’s page.`
      : `Kept ${taken}, each pinned as yours.`,
  );
  for (const line of left) console.log(`left out, ${line}`);
}

// ------------------------------------------------------------------ session mode, session memory

/** Which session a command is about: the one that runs it, or the owner's choice. */
function whose(
  db: Db,
  ref: string | undefined,
  command: string,
): { sessionId: string | null; hostedId: string | null; title: string } {
  if (insideSession()) {
    const own = process.env.CLAUDE_CODE_SESSION_ID || null;
    const hosted = process.env.VITRINE_TERMINAL
      ? getHosted(db, process.env.VITRINE_TERMINAL)
      : null;
    if (ref && ref !== own && ref !== hosted?.id) {
      die(
        `${command}: inside a Claude Code session this is about that session alone: leave the id out`,
      );
    }
    const sessionId = own ?? hosted?.claudeSessionId ?? null;
    return {
      sessionId,
      hostedId: hosted?.id ?? null,
      title:
        hosted?.title ?? (sessionId ? getSession(db, sessionId)?.name : null) ?? 'This session',
    };
  }
  const named = ref ?? process.env.VITRINE_SESSION;
  if (!named) die(`${command}: which session? Give its id`);
  // One Vitrine does not run is found by its whole Claude session id.
  const card = getSession(db, named);
  try {
    const row = findHosted(db, named);
    return {
      sessionId: row.claudeSessionId,
      hostedId: row.id,
      title: row.title ?? card?.name ?? 'A session',
    };
  } catch (error) {
    if (!(error instanceof HostedError)) throw error;
    if (!card) die(error.message, 1);
    return { sessionId: card.id, hostedId: null, title: card.name ?? 'A session' };
  }
}

function memoryFor(
  db: Db,
  who: { sessionId: string | null; hostedId: string | null },
): MemoryRow | null {
  if (who.sessionId) return memoryOf(db, who.sessionId);
  return who.hostedId ? memoryOfHosted(db, who.hostedId) : null;
}

/** Pauses every long-living session, or has them go on: the setting longPaused, the owner's alone. */
function pauseAll(paused: boolean): void {
  refuseInSession(
    'Pausing all long-living sessions, or having them go on, is something',
    'the Sessions page or Settings, Sessions',
    'vitrine session mode --pause-all (or --go-on-all)',
  );
  setSettings(open(), { longPaused: paused });
  console.log(
    paused
      ? 'All long-living sessions are paused. A turn that runs ends by itself; --go-on-all has them go on.'
      : 'Long-living sessions go on by themselves again, those you paused one by one excepted.',
  );
}

function modeCommand(input: Input): void {
  if (input.flag('pause-all') || input.flag('go-on-all')) {
    pauseAll(input.flag('pause-all'));
    return;
  }
  const [given, id] = [input.str('mode'), input.str('id')];
  // `normal` is what the mode was called before; the store keeps that word.
  const mode =
    given === 'long' ? 'long' : given === 'short' || given === 'normal' ? 'normal' : null;
  // `vitrine session mode ID` shows that one's.
  if (given && !mode && id) die('session mode: long or short');
  const db = open();
  const who = whose(db, mode ? id : given, 'session mode');
  const known = memoryFor(db, who);
  const paused = input.flag('pause') ? true : input.flag('go-on') ? false : null;
  if (paused !== null) {
    refuseInSession(
      'Pausing a session, or having it go on, is something',
      'its menu or on its page',
      'vitrine session mode --pause ID (or --go-on)',
    );
    if (!known || !isLong(known))
      die('session mode: it is short-living, and nothing has it go on', 1);
    setPaused(db, known.id, paused);
    console.log(
      paused
        ? 'Paused: nothing is typed into it and no wake-up of its own wakes it until --go-on.'
        : 'It goes on by itself again.',
    );
    return;
  }
  if (!mode) {
    console.log(isLong(known) ? 'long' : 'short');
    if (known && isLong(known)) {
      console.log(longLine(wordOf(known), known.stoppedWhy));
      if (getSettings(db).longPaused === true) console.log('All long-living sessions are paused.');
    } else if (known) console.log('Its charter, playbook and handoffs are kept.');
    return;
  }
  if (mode === 'normal') {
    if (!known || !isLong(known)) console.log('It is short-living already.');
    else {
      if (!mayTurnOff(db, who.sessionId, known)) {
        refuseInSession(
          'Making a session short-living while it is paused or stopped, or while its owner has not written for 30 minutes, is something',
          'its menu or on its page',
          'vitrine session mode short ID',
        );
      }
      setMode(db, known, 'normal');
      console.log(
        'Short-living from now on. Its charter, playbook and handoffs are kept and no longer come back to it.',
      );
    }
    return;
  }
  refuseInSession(
    'Making a session long-living is something',
    'its menu or on its page',
    'vitrine session mode long ID',
  );
  if (who.sessionId && !who.hostedId) ensureSession(db, who.sessionId, {});
  refusing(() => makeLong(db, who, input.str('purpose') ?? null));
  installGuard();
  console.log(
    'Long-living from now on: its charter, its playbook and its last handoff come back after every compaction, ' +
      'the first time with its next prompt.',
  );
  if (!who.hostedId) {
    console.log(
      'Vitrine does not run this session: hooks bring its memory back, and nothing else is done for it.',
    );
  }
}

function memoryCommand(input: Input): void {
  const act = input.str('act');
  if (act !== 'export') die('session memory: it takes export');
  const part = input.str('part');
  if (part !== undefined && !EXPORT_PARTS.includes(part as ExportPart)) {
    die(`session memory export: --part takes ${EXPORT_PARTS.join(', ')}`);
  }
  const db = open();
  const who = whose(db, input.str('id'), 'session memory export');
  // A run of a routine reads what the routine's runs keep.
  const memory = who.sessionId ? workMemory(db, who.sessionId) : memoryFor(db, who);
  if (!memory) die('this session never was long-living, so it has no memory to export', 1);
  const text = memoryMarkdown(db, memory, {
    title: who.title,
    ...(part ? { parts: [part as ExportPart] } : {}),
  });
  const out = input.str('out');
  if (!out) {
    process.stdout.write(text);
    return;
  }
  const path = resolve(out);
  try {
    writeFileSync(path, text, { flag: 'wx' });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
      die(`${path} is there already`, 1);
    throw error;
  }
  console.log(`Written: ${path}`);
}

/** Whether `vitrine session new` makes a long-living session: asked for, or the setting for the owner's own. */
export function longWanted(input: Pick<Input, 'flag' | 'str'>, byDefault: boolean): boolean {
  const [on, off] = [input.flag('long'), input.flag('no-long')];
  if (on && off) die('give --long or --no-long, not both');
  if (on)
    refuseInSession(
      'Making a session long-living is something',
      'New session',
      'vitrine session new --long',
    );
  if (input.str('purpose') !== undefined && !on && !byDefault)
    die('--purpose is for a long-living session: add --long');
  // A session that another one starts is short-living, whatever the owner's default is.
  return on || (byDefault && !off && !insideSession());
}

/** Gives a session that was just started its lasting memory. */
export function startLong(
  db: Db,
  hostedId: string,
  resumed: string | null,
  purpose: string | null,
): void {
  refusing(() => makeLong(db, { sessionId: resumed, hostedId }, purpose));
  installGuard();
  console.log(
    'long-living: its memory comes back after every compaction (vitrine session mode short turns that off)',
  );
}

// ------------------------------------------------------------------ the table

const TEXT = 'TEXT';

export const LONG: CommandSpec[] = [
  {
    name: 'charter',
    group: 'sessions',
    summary:
      'What a long-living session is for, in its owner’s words: show it, or propose a change',
    details: [
      'The charter comes back to a long-living session after every compaction. Only the owner changes it. ' +
        'propose writes down what the session would add, which waits for the owner’s Keep or Drop on its page ' +
        'and in To do; words proposed as the owner’s must stand, exactly and as whole sentences, in a message ' +
        'they typed in this session.',
      'set, keep and drop are the owner’s, outside a session, with --session ID: set puts a part in place of ' +
        'the one before (--words adds one sentence more, an empty text takes a part out), keep and drop take the ' +
        'eight characters show prints.',
      'Exit status: 0 done, 2 refused, 1 anything else.',
    ],
    session: true,
    args: [
      { name: 'act', count: '?', help: 'show (without one), propose, set, keep or drop' },
      { name: 'id', count: '?', help: 'with keep and drop: which text' },
    ],
    options: [
      {
        name: 'words',
        type: 'string',
        metavar: TEXT,
        help: 'the owner’s words, exactly as they typed them',
      },
      { name: 'purpose', type: 'string', metavar: TEXT, help: 'what the session is for' },
      { name: 'bounds', type: 'string', metavar: TEXT, help: 'what it stays within' },
      {
        name: 'idle',
        type: 'string',
        metavar: TEXT,
        help: 'with set: what to do when nothing is left',
      },
      { name: 'json', type: 'boolean', help: 'with show: as JSON' },
    ],
    examples: [
      'vitrine charter',
      'vitrine charter propose --words "Never deploy on a Friday."',
      'vitrine charter propose --bounds "Only the shop folder."',
      'vitrine charter set --purpose "Keep the shop’s tests green" --session 2bbb1491-7803-4411-9eb1-f6966f81b562',
    ],
    run: charterCommand,
  },
  {
    name: 'lesson',
    group: 'sessions',
    summary: 'A long-living session’s notes about how its own work went',
    details: [
      'One line a lesson: the rule, what happened (--happened) and what shows it (--proof: a record of this ' +
        'session such as v3, a commit, or a pull request’s address). They come back at every start of the ' +
        'session, the pinned and the most often seen first, as notes: a lesson allows nothing and outranks nobody.',
      `--when names the moment it is for: ${MOMENT_FORMS}.`,
      'Refused, with the reason: a rule over 240 characters or two lines, a secret, one that takes a check, a ' +
        'question or a permission away, one that says somebody allowed something, words copied from a tool’s ' +
        'answer, and one that says what another lesson says (count that one with again).',
      'again counts a lesson seen once more; twice makes it a hard rule. merge makes one of two. list shows ' +
        'the kept ones, --all the dropped too. import takes the list items of a Markdown file: inside a session ' +
        'they wait for the owner, who keeps them on the page.',
      'look looks back: it shows what Vitrine recorded of the work since the last time (corrections, checks that ' +
        'failed, helpers lost), each with a name such as e3, and takes the answer as JSON on standard input: at most ' +
        'three lessons, each naming one of these. Vitrine asks for it by itself; {} says nothing was to be learned.',
      'Lessons the owner shared with the project come to its other long-living sessions at their start, each ' +
        'with a name such as p1a2b3c: again counts one that shows itself there too, against says that it does ' +
        'not hold there (--why). propose asks the owner to share a lesson seen twice or more; share and unshare ' +
        'are the owner’s, outside a session, with --session ID.',
      'In a run of a routine that keeps a memory the lessons are the routine’s, and every run gets them.',
      'Exit status: 0 done, 2 refused, 1 anything else.',
    ],
    session: true,
    args: [
      {
        name: 'act',
        count: '?',
        help: 'list (without one), add, again, against, drop, merge, propose, share, unshare, look, show or import',
      },
      {
        name: 'a',
        count: '?',
        help: 'the rule (add), a lesson such as l4 or p1a2b3c, or a file (import)',
      },
      { name: 'b', count: '?', help: 'with merge: the second lesson' },
      { name: 'c', count: '?', help: 'with merge: the rule that says both' },
    ],
    options: [
      { name: 'happened', type: 'string', metavar: TEXT, help: 'what happened, one line' },
      {
        name: 'proof',
        type: 'string',
        metavar: 'REF',
        multiple: true,
        help: 'what shows it: v3, e3 of a look back, a commit or a pull request',
      },
      { name: 'when', type: 'string', metavar: 'MOMENT', help: 'the moment it is for' },
      { name: 'why', type: 'string', metavar: TEXT, help: 'with drop, against and propose: why' },
      { name: 'all', type: 'boolean', help: 'with list: dropped and merged ones too' },
      { name: 'json', type: 'boolean', help: 'with list: as JSON' },
    ],
    examples: [
      'vitrine lesson add "Start at most six helpers at once" --happened "twelve made the machine stall" \\',
      '  --proof v3 --when helpers',
      'vitrine lesson again l4 --proof 1a2b3c4d',
      'vitrine lesson merge l2 l7 "Run one test file at a time, on a fresh build"',
      'vitrine lesson drop l3 --why "the check does it now"',
      'vitrine lesson propose l4 --why "every session here starts helpers"',
      'vitrine lesson against p1a2b3c --why "this folder has no build"',
      'vitrine lesson look',
    ],
    run: lessonCommand,
  },
  {
    name: 'session mode',
    group: 'sessions',
    summary: 'A session’s type: long-living or short-living; long or short changes it',
    details: [
      'A short-living session, the default, is for one piece of work. A long-living session keeps a memory of its own beside the conversation: its charter, its playbook and ' +
        'its last handoff come back after every compaction and after /clear. short stops that and keeps all of it.',
      'While it has steps left (vitrine next) it also goes on by itself once its turn has ended and nobody is there, ' +
        'within the bounds in Settings, Sessions. --pause holds one, --pause-all all of them.',
      'Inside a session it shows that session’s type and may only make it short-living, while its owner is there ' +
        '(they wrote within 30 minutes) and it is neither paused nor stopped. The rest is the owner’s: in its menu, ' +
        'on its page or with this command outside a session.',
    ],
    args: [
      { name: 'mode', count: '?', help: 'long or short; without one, its type is shown' },
      { name: 'id', count: '?', help: 'the session, outside one: its id, or its first characters' },
    ],
    options: [
      {
        name: 'purpose',
        type: 'string',
        metavar: TEXT,
        help: 'with long: what it is for, when its charter has no purpose',
      },
      { name: 'pause', type: 'boolean', help: 'it no longer goes on by itself' },
      {
        name: 'go-on',
        type: 'boolean',
        help: 'it goes on by itself again, after a pause or a stop',
      },
      { name: 'pause-all', type: 'boolean', help: 'pause every long-living session at once' },
      { name: 'go-on-all', type: 'boolean', help: 'end that' },
    ],
    examples: [
      'vitrine session mode',
      'vitrine session mode long 3f2a --purpose "Keep the shop’s tests green"',
      'vitrine session mode short 3f2a',
      'vitrine session mode --pause 3f2a',
      'vitrine session mode --pause-all',
    ],
    run: modeCommand,
  },
  {
    name: 'session memory',
    group: 'sessions',
    summary: 'A long-living session’s charter, playbook and last handoff as one Markdown text',
    args: [
      { name: 'act', help: 'export' },
      { name: 'id', count: '?', help: 'the session, outside one: its id, or its first characters' },
    ],
    options: [
      { name: 'part', type: 'string', metavar: 'PART', help: `only ${EXPORT_PARTS.join(', ')}` },
      {
        name: 'out',
        type: 'string',
        metavar: 'FILE',
        help: 'write it to a new file instead of printing it',
      },
    ],
    examples: [
      'vitrine session memory export 3f2a --out shop-memory.md',
      'vitrine session memory export --part state',
    ],
    run: memoryCommand,
  },
];
