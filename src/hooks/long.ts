// A long-living session's memory coming back to it (docs/long-living.md):
//   long-start   at its start, after a compaction and after /clear: the charter and the playbook
//                whole; on a resume only what changed, since the conversation still holds the rest.
//   prompt       what the owner changed since, or all of it once the mode was turned on while it ran.
// The state (its last handoff) comes back in the other SessionStart answer (src/hooks/compact.ts).
// What it was told is in <home>/hooks/<session>/long-told, a hash of each part; `long-clear` says that
// a /clear was seen while Claude Code's own file still named the conversation before it, so that the
// next prompt takes the memory over.
import { rmSync } from 'node:fs';
import { type Db, open } from '../core/db.ts';
import { hostedIdsOf, nestedSession, TERMINAL_ENV } from '../core/hosted.ts';
import { failedCommand, noteCorrection } from '../core/long/facts.ts';
import {
  addEvent,
  eventsOf,
  longLimits,
  noteFixed,
  openNudge,
  optionsOf,
  turnEnd,
} from '../core/long/keep-store.ts';
import { newsOf } from '../core/long/look.ts';
import {
  charterOf,
  followMemory,
  isLong,
  type MemoryRow,
  memoryOf,
  type StartSource,
} from '../core/long/memory.ts';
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
import { CORRECTION, ownerTyped } from './improve.ts';
import { noteOwner } from './long-guard.ts';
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
    return { memory: raw.memory, charter: String(raw.charter), playbook: String(raw.playbook) };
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
 * terminal's name and is not the session in it.
 */
export async function memoryAtStart(
  db: Db,
  sid: string,
  source: StartSource,
  env: Record<string, string | undefined> = process.env,
): Promise<MemoryRow | null> {
  const own = memoryOf(db, sid);
  if (own?.sessionId === sid) return own;
  if (await nestedSession(sid, env)) {
    if (source === 'clear') writeState(sid, CLEARED, String(Date.now()));
    return null;
  }
  return followMemory(db, { sessionId: sid, hostedId: env[TERMINAL_ENV] ?? null, source });
}

/** `vitrine hook long-start`. */
export async function longStart(data: Data): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid) || str(data.agent_id)) return null;
  const db = open();
  const source = sourceOf(data);
  const memory = await memoryAtStart(db, sid, source);
  if (!memory || !isLong(memory) || (await nestedSession(sid))) return null;
  if (source === 'resume') {
    const news = newsBlock(db, memory, readTold(sid));
    if (news) writeTold(sid, news.told);
    return news?.text ?? null;
  }
  writeTold(sid, toldNow(db, memory));
  return wholeBlock(db, memory);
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

/** Once at 80 % of today's budget and once at all of it, in a turn its owner did not start. */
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
  return `Vitrine: 80 % of today’s budget of $${day} for this long-living session is used. Bring the step at hand to a good end and start nothing large.`;
}

// ------------------------------------------------------------------ what is told

/** With a prompt: what changed of its memory since it was told. `said`: how much the hook says already. */
export async function longNews(db: Db, sid: string, said: number): Promise<string | null> {
  const cleared = readState(sid, CLEARED) !== null;
  const memory = memoryOf(db, sid) ?? (cleared ? await memoryAtStart(db, sid, 'clear') : null);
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
    told === null && words.length === 0 && proposed.length === 0 ? `\n\n${ASK_WORDS}` : '';
  const room = ANSWER_MAX - LEFT_FOR_OTHERS - said - ask.length;
  const news = newsBlock(db, memory, told, { room });
  if (!news) return null;
  writeTold(sid, news.told);
  return `${news.text}${ask}`;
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
    });
  }
  return done;
}
