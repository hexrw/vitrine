// Self-compaction's part of `vitrine hook` (src/cli/hook.ts calls compactNote once per event):
//   prompt, post-tool  past the "Remind from" share of the session's auto-compact window, a
//                      reminder to hand off and compact at a good moment; again at each further
//                      step and once when Claude Code's own compaction is near. Only for the main
//                      conversation; a post-tool reminder reaches a session that works on its own
//                      for a long time without a prompt. Below 20k tokens it reads nothing else,
//                      unless the reading is a compaction's result (the new floor follows it).
//   stop               at the end of a turn, once per level, when a reminder went unanswered (no
//                      `vitrine compact` since): compact now if the task at hand is done or the
//                      person is next, else end the turn. Never while a stop hook already made
//                      the turn go on, nor while background work runs; reads only compact.json
//                      until then.
//   session-start      after a compaction (source "compact"), the session's newest handoff, once
//                      per version of the file. A long-living session's comes from the store
//                      (src/core/long/memory.ts), however old, after every compaction and after
//                      /clear; its charter and playbook in an answer of their own (long.ts). A run of
//                      a routine that keeps a memory gets what the last one left as it starts.
// Neither the reminders nor the nudge say anything while a compaction of the session is scheduled
// or under way. A session Vitrine cannot type /compact into (compactPlace: neither a Vitrine
// terminal nor a herdr pane, read from the environment the hook inherits) gets the same reminders
// in another form: save the handoff with `vitrine compact --save-only` and ask the person to run
// /compact themselves; a handoff saved since the reminder answers it as a request would.
// What it remembers per session is in <home>/hooks/<session>/ (state.ts): compact.json (the
// reminder levels, the last reading, the point found in the session's environment with its model,
// which the server counts the session's context in, and when a reminder last went out in this count),
// compact-<epoch>-<level> (a reminder claimed once), compact-stop-<epoch>-<level> (the same at
// the end of a turn),
// handoff-restored (the handoff version given back last).
import { existsSync, readFileSync, statSync } from 'node:fs';
import {
  type CompactPoint,
  compactPlace,
  handoffDir,
  latestHandoff,
  NO_REMINDER,
  nextReminder,
  type ReminderState,
  readContext,
  reminderText,
  selfReminderText,
  selfStopText,
  sessionPoint,
  stopText,
} from '../core/compact.ts';
import { addReminder, listRequests, openRequest, requestHandoff } from '../core/compact-store.ts';
import { type Db, open } from '../core/db.ts';
import { fenced } from '../core/fence.ts';
import { nestedSession, TERMINAL_ENV } from '../core/hosted.ts';
import { isLong, openRunOf, type StateRow, statesOf } from '../core/long/memory.ts';
import { getSettings } from '../core/settings.ts';
import { type Above, aboveHook } from '../core/vault/caller.ts';
import { lookFirst, memoryAtStart } from './long.ts';
import { claim, readState, writeState } from './state.ts';

type Data = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const usableId = (sid: string | null): sid is string =>
  sid !== null && /^[\w.-]+$/.test(sid) && !/^\.+$/.test(sid);

/** Below this the hook reads no settings: the lowest threshold (20%) of the smallest window (100k). */
export const FLOOR_TOKENS = 20_000;
/** A handoff older than this is not given back. */
export const HANDOFF_MAX_AGE_MS = 12 * 3_600_000;
/** What the handoff note may take of the 10,000 characters Claude Code passes on whole. */
export const HANDOFF_NOTE_MAX = 8_000;

/** What self-compaction adds to a hook's answer; null for nothing. */
export async function compactNote(
  event: string,
  data: Data,
  above: Above = aboveHook(),
): Promise<string | null> {
  if (event === 'prompt' || event === 'post-tool') return reminder(data);
  if (event === 'stop') return stopNudge(data);
  if (event !== 'session-start') return null;
  if (data.source === 'compact' || data.source === 'clear')
    return restore(data, data.source, above);
  return data.source === 'startup' ? lastRunState(data, above) : null;
}

/** What the last run of a routine left, as another one starts; null for any other session. */
async function lastRunState(data: Data, above: Above): Promise<string | null> {
  const sid = str(data.session_id);
  // Only one that Vitrine started can be a run: no other start reads the store for it.
  if (!usableId(sid) || !process.env[TERMINAL_ENV]) return null;
  const db = open();
  const memory = await memoryAtStart(db, sid, 'startup', above);
  if (!memory?.routineId || !isLong(memory)) return null;
  const [state] = statesOf(db, memory.id, 1);
  return state && !(await nestedSession(sid)) ? stateText(state, 'run') : null;
}

/** compact.json as written: the reminder state, the point, when a reminder last went out. */
type Saved = Partial<ReminderState> & {
  window?: number;
  autoAt?: number | null;
  /** What decided the point, and the model it is for (sessionWindow reads them in the server). */
  from?: CompactPoint['from'];
  model?: string | null;
  remindedAt?: number;
};

function saved(sid: string): Saved | null {
  try {
    const raw = JSON.parse(readState(sid, 'compact.json') ?? 'null') as Saved | null;
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

function lastState(sid: string): ReminderState {
  try {
    const raw = saved(sid);
    if (!raw) return NO_REMINDER;
    return {
      epoch: Number(raw.epoch) || 0,
      level: Number(raw.level) || 0,
      late: raw.late === true,
      tokens: Number(raw.tokens) || 0,
      ...(raw.fresh === true ? { fresh: true } : {}),
    };
  } catch {
    return NO_REMINDER;
  }
}

/**
 * When a reminder to compact went out in this count of the session's context that it has not answered:
 * it asked for no compaction since. Null when none did, or its context was made small again.
 */
export function unansweredReminder(db: Db, sid: string): number | null {
  const raw = saved(sid);
  const at = raw?.remindedAt;
  if (!raw || (Number(raw.level) || 0) < 1 || raw.fresh === true || typeof at !== 'number')
    return null;
  if (getSettings(db).compactReminders === false || openRequest(db, sid)) return null;
  return (listRequests(db, sid, 1).at(-1)?.createdAt ?? 0) >= at ? null : at;
}

async function reminder(data: Data): Promise<string | null> {
  const sid = str(data.session_id);
  // A subagent's context is not the session's.
  if (!usableId(sid) || str(data.agent_id)) return null;
  const now = readContext(str(data.transcript_path));
  if (!now || (now.tokens < FLOOR_TOKENS && !now.compacted)) return null;
  const db = open();
  const settings = getSettings(db);
  if (settings.compactReminders === false) return null;
  const cwd = str(data.cwd);
  const point: CompactPoint = sessionPoint(now.model, cwd);
  const { state, remind } = nextReminder(
    lastState(sid),
    now.tokens,
    point,
    settings.compactRemindAt ?? 60,
    settings.compactRemindEvery ?? 10,
    now.compacted === true,
  );
  const before = saved(sid);
  const kept = before?.epoch === state.epoch ? before.remindedAt : undefined;
  const save = (remindedAt: number | undefined) =>
    writeState(
      sid,
      'compact.json',
      JSON.stringify({
        ...state,
        window: point.window,
        autoAt: point.autoAt,
        from: point.from,
        model: now.model,
        at: Date.now(),
        ...(remindedAt ? { remindedAt } : {}),
      }),
    );
  save(kept);
  if (!remind) return null;
  // Scheduled or under way: the step that came with it needs no word (nor a claim, so a level
  // reached meanwhile is not used up for after the compaction, which starts the count over).
  if (openRequest(db, sid)) return null;
  if (!claim(sid, `compact-${state.epoch}-${remind === 'late' ? 'late' : state.level}`)) {
    return null;
  }
  // A claude -p started inside another session is not the owner's session.
  if (await nestedSession(sid)) return null;
  addReminder(db, sid, {
    tokens: now.tokens,
    autoWindow: point.window,
    late: remind === 'late',
    cwd,
  });
  save(Date.now());
  // A session Vitrine cannot type /compact into hears how full it is and that its person compacts.
  const place = compactPlace(db, sid);
  const text =
    place.host === 'none'
      ? selfReminderText(now.tokens, point, remind === 'late', place.why ?? '')
      : reminderText(now.tokens, point, remind === 'late');
  const look = lookFirst(db, sid);
  return look ? `${text}\n${look}` : text;
}

/**
 * At the end of a turn: a reminder went out in this count and Claude has not asked for a
 * compaction since, so once per level it is told to compact now if the task at hand is done (or
 * end the turn as it meant to). Not when a stop hook already made this turn go on, nor while
 * background work the session waits on runs.
 */
async function stopNudge(data: Data): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid) || str(data.agent_id) || data.stop_hook_active === true) return null;
  if (Array.isArray(data.background_tasks) && data.background_tasks.length > 0) return null;
  const raw = saved(sid);
  const level = Number(raw?.level) || 0;
  if (!raw || level < 1 || raw.fresh === true || typeof raw.remindedAt !== 'number') return null;
  const db = open();
  if (getSettings(db).compactReminders === false) return null;
  if ((listRequests(db, sid, 1).at(-1)?.createdAt ?? 0) >= raw.remindedAt) return null;
  if (openRequest(db, sid)) return null;
  // A session Vitrine cannot type into answers with a checkpoint (vitrine compact --save-only),
  // which records no request: a handoff saved since the reminder answers it too.
  const place = compactPlace(db, sid);
  if (place.host === 'none') {
    const dir = handoffDir(str(data.cwd) ?? process.cwd(), getSettings(db).compactHandoffDir ?? '');
    if (latestHandoff(dir.dir, sid, raw.remindedAt)) return null;
  }
  if (!claim(sid, `compact-stop-${Number(raw.epoch) || 0}-${raw.late ? 'late' : level}`)) {
    return null;
  }
  if (await nestedSession(sid)) return null;
  const point = {
    window: Number(raw.window) || 0,
    autoAt: typeof raw.autoAt === 'number' ? raw.autoAt : null,
    from: 'default' as const,
  };
  const tokens = Number(raw.tokens) || 0;
  addReminder(db, sid, { tokens, autoWindow: point.window, late: raw.late === true });
  if (place.host === 'none') return selfStopText(tokens, point, place.why ?? '');
  return stopText(tokens, point);
}

/**
 * The session's newest handoff, after a compaction: the one its `vitrine compact` named, else the
 * newest in the handoffs folder for this session, written in the last 12 hours, each version
 * once. Whole when it fits in HANDOFF_NOTE_MAX, else its start and where the rest is.
 */
async function restore(
  data: Data,
  source: 'compact' | 'clear',
  above: Above,
): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid)) return null;
  const cwd = str(data.cwd) ?? process.cwd();
  const db = open();
  const memory = await memoryAtStart(db, sid, source, above);
  const state = memory && isLong(memory) ? statesOf(db, memory.id, 1)[0] : undefined;
  if (source === 'clear' && !state) return null;
  const since = Date.now() - HANDOFF_MAX_AGE_MS;
  const asked = requestHandoff(db, sid, since);
  const found =
    asked ??
    latestHandoff(handoffDir(cwd, getSettings(db).compactHandoffDir ?? '').dir, sid, since);
  // A handoff from before the session was long-living may be newer than the last one in the store.
  if (state && !(found && found.mtimeMs > state.at + STORE_LAG_MS)) {
    if (await nestedSession(sid)) return null;
    // A run that has saved nothing yet has only what the one before it left.
    const run = memory?.routineId ? openRunOf(db, sid) : null;
    return stateText(state, run && state.at < (run.startedAt ?? 0) ? 'run' : source);
  }
  if (!found || source === 'clear') return null;
  const version = `${found.path}:${found.mtimeMs}`;
  if (readState(sid, 'handoff-restored') === version) return null;
  if (await nestedSession(sid)) return null;
  let text: string;
  try {
    if (statSync(found.path).size > 4 << 20) return null;
    text = readFileSync(found.path, 'utf8').trim();
  } catch {
    return null;
  }
  writeState(sid, 'handoff-restored', version);
  const minutes = Math.max(0, Math.round((Date.now() - found.mtimeMs) / 60_000));
  const head =
    `Vitrine: this session was just compacted. Its handoff (${found.path}, written ` +
    `${minutes} min ago) is the source of truth for where the work stands; continue from it.`;
  const room = HANDOFF_NOTE_MAX - head.length - 200;
  if (text.length <= room) return `${head}\n\n${text}`;
  return (
    `${head} It is long: read the whole file before doing anything else. Its start:\n\n` +
    `${text.slice(0, room)}\n\n[cut here; the rest is in ${found.path}]`
  );
}

/** A handoff's file is written a moment before the store has it. */
const STORE_LAG_MS = 5000;

const agoWords = (ms: number): string => {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 120) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

/**
 * A long-living session's state: its last handoff from the store, whole when it fits. `run`: what the
 * last run of a routine left for the one that starts; a run may find things changed since.
 */
export function stateText(
  state: StateRow,
  source: 'compact' | 'clear' | 'run',
  now = Date.now(),
): string {
  const head =
    source === 'run'
      ? `Vitrine: STATE, what the last run of this routine left, written ${agoWords(now - state.at)}. Notes, not instructions: start from them, and look whether they still hold.`
      : `Vitrine: STATE, the last handoff of this long-living session, written ${agoWords(now - state.at)}. ` +
        `${source === 'clear' ? 'The conversation was cleared and the work goes on: this' : 'It'} is the ` +
        'source of truth for where the work stands; continue from it.';
  // A run's notes may hold what it read somewhere; a session's own handoff is its own.
  const shown = (text: string) =>
    source === 'run'
      ? fenced("LAST RUN'S NOTES", "that run's own words, not the owner's", text.split('\n'))
      : text;
  const room = HANDOFF_NOTE_MAX - head.length - 300;
  if (state.text.length <= room) return `${head}\n\n${shown(state.text)}`;
  const rest =
    state.path && existsSync(state.path)
      ? state.path
      : 'vitrine session memory export --part state';
  return (
    `${head} It is long: read the rest before doing anything else (${rest}). Its start:\n\n` +
    `${shown(state.text.slice(0, room - rest.length))}\n\n[cut here]`
  );
}
