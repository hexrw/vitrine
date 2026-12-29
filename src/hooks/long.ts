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
import { nestedSession, TERMINAL_ENV } from '../core/hosted.ts';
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
import { readState, stateFile, writeState } from './state.ts';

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
