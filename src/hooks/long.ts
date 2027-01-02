// A long-living session's memory coming back to it (docs/long-living.md):
//   long-start   at its start, after a compaction and after /clear: the charter and the playbook
//                whole; on a resume only what changed, since the conversation still holds the rest.
//   prompt       what the owner changed since, or all of it once the mode was turned on while it ran.
//   pre-compact  before Claude Code compacts by itself: what its summary must keep, and the handoff.
// The state (its last handoff) comes back in the other SessionStart answer (src/hooks/compact.ts).
// What it was told is in <home>/hooks/<session>/long-told, a hash of each part; `long-clear` says that
// a /clear was seen while Claude Code's own file still named the conversation before it, so that the
// next prompt takes the memory over.
import { existsSync, rmSync } from 'node:fs';
import { type Db, open } from '../core/db.ts';
import { hostedIdsOf, nestedSession } from '../core/hosted.ts';
import { failedCommand, noteCorrection } from '../core/long/facts.ts';
import {
  addEvent,
  eventsOf,
  longLimits,
  noteFixed,
  openNudge,
  optionsOf,
  turnEnd,
  wordOf,
} from '../core/long/keep-store.ts';
import { newsOf } from '../core/long/look.ts';
import {
  charterOf,
  followMemory,
  isLong,
  type MemoryRow,
  memoryOf,
  openRunOf,
  type StartSource,
  statesOf,
  workMemory,
} from '../core/long/memory.ts';
import { openItems } from '../core/long/queue.ts';
import {
  ASK_WORDS,
  newsBlock,
  OFF_NOTE,
  type Told,
  toldNow,
  wholeBlock,
} from '../core/long/words.ts';
import { sentByCommand } from '../core/session-sends.ts';
import { getSettings } from '../core/settings.ts';
import { type Above, aboveHook, hookOfAnother, ownTerminal } from '../core/vault/caller.ts';
import { CORRECTION, ownerTyped } from './improve.ts';
import { noteOwner, ownerThere } from './long-guard.ts';
import { claim, readState, stateFile, writeState } from './state.ts';

type Data = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const usableId = (sid: string | null): sid is string =>
  sid !== null && /^[\w.-]+$/.test(sid) && !/^\.+$/.test(sid);

const TOLD = 'long-told';
const CLEARED = 'long-clear';
/** What the other notes of a prompt may still add (the compaction reminder comes last). */
const LEFT_FOR_OTHERS = 1000;
/** What Claude Code passes on whole of one hook's answer, with a little to spare. */
const ANSWER_MAX = 9900;

const SOURCES: readonly string[] = ['startup', 'resume', 'clear', 'compact', 'fork'];
export const sourceOf = (data: Data): StartSource =>
  SOURCES.includes(String(data.source)) ? (data.source as StartSource) : null;

function readTold(sid: string): Told | null {
  try {
    const raw = JSON.parse(readState(sid, TOLD) ?? 'null') as Partial<Told> | null;
    if (typeof raw?.memory !== 'string') return null;
    return {
      memory: raw.memory,
      charter: String(raw.charter),
      playbook: String(raw.playbook),
      shared: String(raw.shared ?? ''),
    };
  } catch {
    return null;
  }
}

const writeTold = (sid: string, told: Told) => writeState(sid, TOLD, JSON.stringify(told));

function forget(sid: string, name: string): void {
  const file = stateFile(sid, name);
  if (file) rmSync(file, { force: true });
}

/**
 * The memory of the session a hook runs for, taken over from the conversation before a /clear or a
 * rewind. Nothing is taken over for a claude that another session started: it inherits the
 * terminal's name and is not the session in it; nor for a hook that only names the terminal
 * (`ownTerminal`).
 */
export async function memoryAtStart(
  db: Db,
  sid: string,
  source: StartSource,
  above: Above = aboveHook(),
): Promise<MemoryRow | null> {
  const own = memoryOf(db, sid);
  if (own?.sessionId === sid && isLong(own)) return own;
  const hostedId = await ownTerminal(db, above);
  if (own?.sessionId === sid) return workMemory(db, sid, hostedId);
  if (await nestedSession(sid)) {
    if (source === 'clear') writeState(sid, CLEARED, String(Date.now()));
    return null;
  }
  const followed = followMemory(db, { sessionId: sid, hostedId, source });
  return isLong(followed) ? followed : (workMemory(db, sid, hostedId) ?? followed);
}

/**
 * Whether a start is of the session the hook runs in. Just after /clear or a resume Claude Code's own
 * file may still name the conversation before: then the terminal must be its own, and the memory asked
 * for none of another one's.
 */
async function startsHere(db: Db, sid: string, source: StartSource, above: Above) {
  if (!(await hookOfAnother(sid, above))) return true;
  const moved = source === 'clear' || source === 'resume';
  const terminal = moved ? await ownTerminal(db, above) : null;
  const memory = memoryOf(db, sid);
  return terminal !== null && (memory === null || memory.hostedId === terminal);
}

/** `vitrine hook long-start`. */
export async function longStart(data: Data, above: Above = aboveHook()): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid) || str(data.agent_id)) return null;
  const db = open();
  const source = sourceOf(data);
  if (!(await startsHere(db, sid, source, above))) return null;
  const memory = await memoryAtStart(db, sid, source, above);
  if (!memory || !isLong(memory) || (await nestedSession(sid))) return null;
  if (source === 'resume') {
    const news = newsBlock(db, memory, readTold(sid), { start: true });
    if (news) writeTold(sid, news.told);
    return news?.text ?? null;
  }
  writeTold(sid, toldNow(db, memory));
  return wholeBlock(db, memory);
}

/** What of the owner's words and of the steps the summary is asked to keep. */
const KEPT_WORDS = 2000;
const KEPT_STEPS = 10;

/**
 * `vitrine hook pre-compact`: Claude Code compacts by itself, before a handoff was asked for or
 * written. Printed as plain words, which it adds to what its summary is made by: the three things to
 * keep and where the last handoff is. Its memory comes back after it (`long-start`), so no lesson is
 * named. Null for a session without one.
 */
export async function beforeCompact(
  data: Data,
  above: Above = aboveHook(),
): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid) || str(data.agent_id) || data.trigger === 'manual') return null;
  const db = open();
  const memory = workMemory(db, sid);
  if (!memory || !isLong(memory) || (await nestedSession(sid))) return null;
  if (await hookOfAnother(sid, above)) return null;
  // What the run before this one left is no handoff of this one.
  const since = memory.routineId ? (openRunOf(db, sid)?.startedAt ?? 0) : 0;
  const state = statesOf(db, memory.id, 1).find((s) => s.at >= since);
  const file =
    state?.path && existsSync(state.path)
      ? state.path
      : state
        ? 'vitrine session memory export --part state'
        : null;
  const where = file
    ? `Its last handoff (${new Date(state?.at ?? 0).toISOString().slice(0, 16)}Z) is here, name it in the summary: ${file}\nWhat happened since then stands only in this conversation: say it in full.`
    : 'It has no handoff: what happened stands only in this conversation, so say it in full.';
  if (memory.routineId) {
    return [
      'This session is one run of a routine whose runs share a memory. Keep in the summary, beside what you would keep anyway:',
      '1. The prompt of this run, whole.',
      '2. What this run did and found.',
      '3. What is left of it, and that it saves its state before it ends (vitrine compact --save-only).',
      where,
    ].join('\n');
  }
  const { purpose, words } = charterOf(db, memory.id);
  const said: string[] = [];
  let used = 0;
  for (const { text } of [...words].reverse()) {
    if (used + text.length > KEPT_WORDS) break;
    used += text.length;
    said.unshift(`   - "${text}"`);
  }
  const steps = openItems(db, memory)
    .slice(0, KEPT_STEPS)
    .map((i) => `   - ${i.ref} ${i.text}`);
  return [
    'This is a long-living session. Keep in the summary, beside what you would keep anyway:',
    `1. What it is for: ${purpose?.text ?? 'what its owner asked for first, in their words'}`,
    ...(said.length > 0
      ? ['2. The owner’s words, exactly as they stand here:', ...said]
      : ['2. What the owner asked for and ruled out in this conversation, in their words.']),
    ...(steps.length > 0
      ? ['3. What is left, in this order:', ...steps]
      : ['3. What is left to do, in order.']),
    where,
  ].join('\n');
}

// ------------------------------------------------------------------ what the clock decides from

/** What only a long-living session's hooks note; nothing for any other, nor for a claude inside it. */
async function noting(sid: string, note: (db: Db, memoryId: string) => void): Promise<void> {
  const db = open();
  const memory = memoryOf(db, sid);
  if (memory && isLong(memory) && !(await nestedSession(sid))) note(db, memory.id);
}

/**
 * The owner wrote to the session: from now on it is theirs, for the guard and for the clock that has
 * it go on by itself. Not what Vitrine, the master or another session typed (`ownerTyped`,
 * `sentByCommand`): a stop or a bound is lifted by the owner alone.
 */
export async function noteWritten(
  sid: string,
  prompt: string,
  master: 'master' | 'claimed' | null,
): Promise<void> {
  if (!ownerTyped(prompt, master)) return;
  await noting(sid, (db, memoryId) => {
    if (sentByCommand(db, sid, prompt)) return;
    noteOwner(sid);
    addEvent(db, memoryId, 'owner');
    // Its first prompt corrects nothing: there is no work yet.
    if (CORRECTION.test(prompt) && eventsOf(db, memoryId, ['turn-end'], { last: 1 }).length > 0) {
      noteCorrection(db, memoryId, prompt);
    }
  });
}

/** A turn ended, with what still runs in the background and how the last reply begins. */
export async function noteTurnEnd(data: Data): Promise<void> {
  const sid = str(data.session_id);
  if (!usableId(sid) || str(data.agent_id)) return;
  const tasks = data.background_tasks;
  await noting(sid, (db, memoryId) =>
    turnEnd(db, memoryId, {
      background: Array.isArray(tasks) ? tasks.length : 0,
      said: str(data.last_assistant_message),
      session: sid,
    }),
  );
}

/** A Bash command failed, or went through after it had. */
export async function noteCommand(sid: string, command: string, failed: boolean): Promise<void> {
  await noting(sid, (db, memoryId) =>
    failed ? failedCommand(db, memoryId, command) : noteFixed(db, memoryId, command),
  );
}

/**
 * With the reminder to compact: what was recorded and not looked back on yet, since after the
 * compaction only its summary is left to learn from.
 */
export function lookFirst(db: Db, sid: string): string | null {
  const memory = memoryOf(db, sid);
  if (!memory || !isLong(memory) || newsOf(db, memory.id).length === 0) return null;
  return 'This is a long-living session: before you compact, look back once with vitrine lesson look, which shows what was recorded of your work and how to answer.';
}

/** Once at 80% of today's budget and once at all of it, in a turn its owner did not start. */
export function budgetNote(db: Db, sid: string): string | null {
  const memory = memoryOf(db, sid);
  if (!memory || !isLong(memory)) return null;
  const run = openNudge(db, hostedIdsOf(db, sid));
  if (!run) return null;
  const day = optionsOf(memory).dayUsd ?? longLimits(getSettings(db)).dayUsd;
  if (run.limitedAt !== null) {
    if (!claim(sid, `long-limit-${run.id}`)) return null;
    return `Vitrine: today’s budget of $${day} for this long-living session is used. Save where the work stands (vitrine compact --save-only, with the handoff as a here-document) and end your turn now; it goes on tomorrow.`;
  }
  if (run.warnedAt === null || !claim(sid, `long-warn-${run.id}`)) return null;
  return `Vitrine: 80% of today’s budget of $${day} for this long-living session is used. Bring the step at hand to a good end and start nothing large.`;
}

// ------------------------------------------------------------------ what is told

/** With a prompt: what changed of its memory since it was told. `said`: how much the hook says already. */
export async function longNews(
  db: Db,
  sid: string,
  said: number,
  above: Above = aboveHook(),
): Promise<string | null> {
  const cleared = readState(sid, CLEARED) !== null;
  const memory =
    workMemory(db, sid) ?? (cleared ? await memoryAtStart(db, sid, 'clear', above) : null);
  if (!memory) return null;
  if (cleared) forget(sid, CLEARED);
  const told = readTold(sid);
  if (!isLong(memory)) {
    if (!told) return null;
    forget(sid, TOLD);
    return OFF_NOTE;
  }
  if (await nestedSession(sid)) return null;
  const { words, proposed } = charterOf(db, memory.id);
  const ask =
    told === null && !memory.routineId && words.length === 0 && proposed.length === 0
      ? `\n\n${ASK_WORDS}`
      : '';
  const room = ANSWER_MAX - LEFT_FOR_OTHERS - said - ask.length;
  const news = newsBlock(db, memory, told, { room });
  if (!news) return null;
  writeTold(sid, news.told);
  return `${news.text}${ask}`;
}

/**
 * Whether a session may make itself short-living, which ends its bounds: only with its owner there, and
 * never out of a pause or a stop.
 */
export function mayTurnOff(
  db: Db,
  sid: string | null,
  memory: Pick<MemoryRow, 'state'>,
  now = Date.now(),
): boolean {
  const word = wordOf(memory);
  if (word === 'paused' || word === 'stopped' || getSettings(db).longPaused === true) return false;
  return sid !== null && ownerThere(sid, now);
}

/**
 * Makes a change the session itself asks for with `vitrine lesson` or `vitrine charter propose`: it
 * knows what it wrote, so its next prompt does not say it again. A change of the owner's it was not
 * told yet still comes.
 */
export function ownChange<T>(db: Db, sid: string, memory: MemoryRow, change: () => T): T {
  const told = readTold(sid);
  const before = told ? toldNow(db, memory) : null;
  const done = change();
  if (told && before) {
    const after = toldNow(db, memory);
    writeTold(sid, {
      memory: memory.id,
      charter: told.charter === before.charter ? after.charter : told.charter,
      playbook: told.playbook === before.playbook ? after.playbook : told.playbook,
      shared: told.shared === before.shared ? after.shared : told.shared,
    });
  }
  return done;
}
