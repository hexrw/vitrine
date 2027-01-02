// `vitrine hook EVENT`: what the hooks install.sh adds to Claude Code run,
// with the hook's JSON on stdin. Each one is cheap, blocks nothing and always
// exits 0; what it has to say goes back as additionalContext:
//   session-start  a typed session's short card (after compaction too), once its suggestions
//                  on how the work was confirmed, and the session's
//                  open action items and questions unchanged for a week; its project's sections
//                  with the owner's instructions (src/hooks/sections.ts); in a terminal the
//                  session daemon runs ($VITRINE_TERMINAL), tells its record the Claude
//                  session id
//   long-start     the second answer to the same event: a long-living session's charter and
//                  playbook (src/hooks/long.ts); nothing for any other session
//   instructions   the third: what Vitrine tells every session, by where it was started
//                  (src/hooks/instructions-note.ts); again after a compaction and /clear
//   subagent-start two sentences of it for a subagent
// A claude started from inside another session (a `claude -p` that a tool call or a subagent
// ran; see nestedSession) gets none of it: no card, no report, no classifier, no reminders.
//   prompt         adds the owner's answers that wait for the session's next prompt, once
//                  (src/core/answers.ts); starts the classifier on a real prompt, detached, until it
//                  finds a type (three tries at most; never once the agent or
//                  the owner set one); says once what the owner changed on the
//                  session's action items and questions, which expire soon, what the
//                  owner said of its checks ("Looks right", "Not right"), and once a day
//                  how many of its open items waited unchanged for todoRemindAfterDays;
//                  once per question open for questionNoteAfterHours without a note, to note
//                  what a late answer will need or to say that the session went on;
//                  the icon's word on a later prompt when its due turn used no tool;
//                  the session's own wake-ups (src/hooks/wake.ts): a wake-up's prompt said
//                  for what it is, notes that came due while it worked or waited, its spend;
//                  and first, on a prompt Vitrine's master agent typed (a master_sends row
//                  matches its hash within ten minutes, once), that it is the master's and not
//                  the owner's, and on one carrying the master's first line with no such row,
//                  that Vitrine has no record of it (src/core/master-sends.ts);
//                  the same of a prompt that a session of its team wrote, and with any prompt what
//                  waited for it from its team (src/core/team-messages.ts);
//                  and, when the session has open questions or action items, which they are and how
//                  to close one the owner settled (src/hooks/settle.ts): only when the open list
//                  changed, after a compaction or /clear, or 20 of the owner's prompts after;
//                  what the owner changed of a long-living session's memory (src/hooks/long.ts);
//                  where the owner writes from, when that changed (src/hooks/sent-from.ts)
//   pre-compact    before Claude Code compacts by itself: what the summary of a long-living session
//                  must keep, as plain words (src/hooks/long.ts); nothing for any other session
//   stop           once a turn, the open questions the owner's words recorded this turn may have
//                  settled, not twice in a row for the same ones (src/hooks/settle.ts), and
//                  self-compaction's nudge (src/hooks/compact.ts)
//   post-tool      a reminder, once per target, to record a change made
//                  outside version control; once, after a pull request is opened,
//                  a word on recording how the work was confirmed; once the project's
//                  sections the session still owes; once, at the first tool call of its
//                  second real prompt's turn or after it set its goal, a word asking it
//                  to pick its icon; a woken session's spend; once for each file it edits, that
//                  another session's worktree changes the same one (src/hooks/overlap.ts)
//   post-tool-failure
//                  a Bash command failed: the improvements' word once its third failure comes
//                  (src/hooks/improve.ts; the prompt hook says the owner's correction's word, the
//                  end-of-work note in src/hooks/sections.ts carries the last)
//   permission-denied
//                  auto mode's own check refused a call: kept, and told to the owner when it blocks
//                  the session (src/hooks/blocked.ts; prompt, post-tool, post-tool-failure and stop
//                  keep and lift the rest); nothing is said to the session
//   pre-tool, session-end
//                  the heavy slot's (src/cli/slot-hook.ts, which main.ts loads on its own)
// The next prompt or tool call after the classifier finished says once which
// type it chose.
// `vitrine classify` is the detached classifier run; `vitrine hooks` adds the
// hooks to settings.json, or removes them.
import { spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { promptAnswers, takeForPrompt } from '../core/answers.ts';
import { briefCard, buildCard, type Card, refOf } from '../core/card.ts';
import { ownerVerdicts, reportAnswers } from '../core/checks.ts';
import {
  CLASSIFIER_ENV,
  classifierOff,
  classifySession,
  claudeBinary,
  HELPER_ENV,
  isRealPrompt,
} from '../core/classify.ts';
import { type Db, open } from '../core/db.ts';
import { getHosted, nestedSession, reportHostedSession, TERMINAL_ENV } from '../core/hosted.ts';
import { chosenIcon } from '../core/icon-store.ts';
import { raiseQuietly } from '../core/inbox.ts';
import { longMemories } from '../core/long/keep-store.ts';
import { MASTER_CLAIMED_NOTE, MASTER_NOTE, matchSend } from '../core/master-sends.ts';
import { movedOf, noteStarted, signpostOf } from '../core/moves.ts';
import { neverRunLines } from '../core/never-run-file.ts';
import { claudeDir, dbPath, homeDir, listenHost, listenPort } from '../core/paths.ts';
import { listRecords } from '../core/records.ts';
import * as t from '../core/schema.ts';
import { selfCommand } from '../core/self-command.ts';
import { dropSelf, dropsSelf, openSelfOf } from '../core/self-control.ts';
import { linkFromHook } from '../core/session-links.ts';
import { sentNote, typedBy } from '../core/session-sends.ts';
import { getSettings } from '../core/settings.ts';
import { readConfig } from '../core/slot-config.ts';
import { getSession } from '../core/store.ts';
import { taskTypeDef } from '../core/task-types.ts';
import {
  giveWithPrompt,
  matchTeamSend,
  TEAM_CLAIMED_NOTE,
  TEAM_NOTE,
  waitingFor,
} from '../core/team-messages.ts';
import { teamLine, teamMark, teamRules } from '../core/teams.ts';
import {
  DAY_MS,
  expiresAt,
  expiringSoon,
  type OwnerChange,
  openOf,
  ownerChanges,
  staleOf,
  type TodoRecord,
  todoTimes,
} from '../core/todo.ts';
import { putOffs } from '../core/todo-later.ts';
import { type Above, aboveHook, hookOfAnother, ownTerminal } from '../core/vault/caller.ts';
import { ASK_ENV } from '../hooks/ask-guard.ts';
import { callRan, checkRefused, readRefusals, turnEnded } from '../hooks/blocked.ts';
import { chatHooksEdit, installedChatHooks } from '../hooks/chat-hooks.ts';
import { compactNote } from '../hooks/compact.ts';
import { correctionNote, failureNote } from '../hooks/improve.ts';
import { settingsPlan } from '../hooks/install-plan.ts';
import { moveBlock } from '../hooks/instructions-move.ts';
import { hookAnswers, instructionsNote, subagentNote } from '../hooks/instructions-note.ts';
import { limitsPromptNote } from '../hooks/limits.ts';
import {
  beforeCompact,
  budgetNote,
  longNews,
  longStart,
  noteCommand,
  noteTurnEnd,
  noteWritten,
} from '../hooks/long.ts';
import { overlapNote } from '../hooks/overlap.ts';
import { claudeJsonPath, syncMcpEntry } from '../hooks/question-tool.ts';
import { type Notice, notices, ruleContext } from '../hooks/rules.ts';
import { endOfWorkNote, noteTold, sectionsBlock } from '../hooks/sections.ts';
import { forgetPlace, type PromptOf, sentFromNote } from '../hooks/sent-from.ts';
import {
  backupPath,
  editSettingsFile,
  installedHooks,
  installHooks,
  SettingsError,
  uninstallHooks,
} from '../hooks/settings.ts';
import { forgetTold, promptSettleNote, stopSettleNote } from '../hooks/settle.ts';
import {
  claim,
  claimNotice,
  hooksDir,
  pruneStates,
  readState,
  writeState,
} from '../hooks/state.ts';
import { wakePromptNote, wakeToolNote } from '../hooks/wake.ts';
import { spanWords } from '../shared/late-answer.ts';
import type { HumanActionRecord, QuestionRecord } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { sessionId, tellOfAct, warn } from './common.ts';
import { runSlotHook } from './slot-hook.ts';

type Data = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const usableId = (sid: string | null): sid is string =>
  sid !== null && /^[\w.-]+$/.test(sid) && !/^\.+$/.test(sid);

/** Hook failures go to <home>/hooks/errors.log, never to the session. */
function logError(event: string, error: unknown): void {
  try {
    mkdirSync(hooksDir(), { recursive: true });
    const file = join(hooksDir(), 'errors.log');
    if (existsSync(file) && statSync(file).size > 256_000) return;
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    appendFileSync(file, `${new Date().toISOString()} ${event}: ${message}\n`);
  } catch {
    // nowhere to say it
  }
}

// --------------------------------------------------------------- the events

/**
 * Whether this claude was started from inside another session (nestedSession), asked once
 * and only when a hook would say or start something: it reads the process tree.
 */
function nestedCheck(sid: string): () => Promise<boolean> {
  let answer: Promise<boolean> | null = null;
  return () => {
    answer ??= nestedSession(sid);
    return answer;
  };
}

// ------------------------------------------------------------ action items

/** The most an action-item note adds to what a hook says. */
export const TODO_NOTE_MAX = 300;

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const days = (ms: number) => Math.max(1, Math.round(ms / DAY_MS));

/** `head` and as many `parts` as fit in TODO_NOTE_MAX with `tail`, counting the rest. */
function fit(head: string, parts: string[], tail: string): string | null {
  if (parts.length === 0) return null;
  for (let n = parts.length; n > 0; n--) {
    const rest = parts.length - n;
    const text = `${head}${parts.slice(0, n).join('; ')}${rest > 0 ? `; ${rest} more` : ''}. ${tail}`;
    if (text.length <= TODO_NOTE_MAX) return text;
  }
  return clip(`${head}${parts.length} items. ${tail}`, TODO_NOTE_MAX);
}

const WORD: Record<string, string> = { open: 'reopened' };

/** What the owner changed on the To do page: "a2 done by the owner: ...". */
export function ownerNote(changes: readonly OwnerChange[]): string | null {
  return fit(
    'Vitrine, from the owner: ',
    changes.map(
      (c) =>
        `${refOf(c.record)} ${WORD[c.state] ?? c.state} by the owner: "${clip(c.record.text, 50)}"`,
    ),
    'Do not ask for these again.',
  );
}

/** This session's items that expire within days. */
export function expiryNote(records: readonly TodoRecord[], db: Db, now: number): string | null {
  const times = todoTimes(db);
  const offs = putOffs(db);
  return fit(
    'Vitrine: ',
    records.map(
      (r) =>
        `${refOf(r)} expires in ${days(expiresAt(r, times, offs.get(r.id)) - now)} d unless changed: "${clip(r.text, 50)}"`,
    ),
    'Still needed: vitrine action REF open; not: vitrine action REF dropped.',
  );
}

/** This session's open items nobody changed for a week, for session start. */
export function staleNote(records: readonly TodoRecord[], now: number): string | null {
  return fit(
    'Vitrine: open for the owner and unchanged for a week: ',
    records.map((r) => `${refOf(r)} "${clip(r.text, 45)}" (${days(now - r.updatedAt)} d)`),
    'Confirm each with the owner: keep (vitrine action REF open), update, or close (done, dropped).',
  );
}

/** The reminder of a session's open items left unchanged, naming the command that lists them. */
export function oldItemsNote(count: number, days: number): string {
  const items =
    count === 1
      ? '1 of your open items for the owner is'
      : `${count} of your open items for the owner are`;
  return (
    `Vitrine: ${items} unchanged for ${days} days or more. List them with vitrine action list, ` +
    'then close what is done or no longer needed (vitrine action REF done or dropped) and update the rest.'
  );
}

/**
 * On a prompt: this session's open items nobody changed for todoRemindAfterDays (3 by default,
 * 0 never), said at most once a day per session; null otherwise. Reads only the session's open
 * items and one state file.
 */
export function oldItemsNews(db: Db, sid: string, now = Date.now()): string | null {
  const days = getSettings(db).todoRemindAfterDays ?? 3;
  if (days <= 0) return null;
  const old = openOf(db, sid).filter((r) => now - r.updatedAt >= days * DAY_MS);
  if (old.length === 0) return null;
  const last = Number(readState(sid, 'told-old'));
  if (last > 0 && now - last < DAY_MS) return null;
  writeState(sid, 'told-old', String(now));
  return oldItemsNote(old.length, days);
}

/** The most questions the note about open ones names. */
const UNNOTED_SHOWN = 3;

/**
 * As a turn starts: the session's questions open longer than questionNoteAfterHours (2 by default,
 * 0 never) with neither a note for a late answer nor word that it went on, each said once. Off with
 * the other reminders about open items (todoRemindAfterDays at 0).
 */
export function unnotedNews(db: Db, sid: string, now = Date.now()): string | null {
  const { questionNoteAfterHours: hours = 2, todoRemindAfterDays: days = 3 } = getSettings(db);
  if (hours <= 0 || days <= 0) return null;
  const old = openOf(db, sid)
    .filter((r): r is QuestionRecord => r.kind === 'question')
    .filter((q) => !q.remember && !q.wentOn && now - q.createdAt > hours * 3_600_000)
    .filter((q) => readState(sid, `unnoted-${q.id}`) === null)
    .slice(0, UNNOTED_SHOWN)
    .filter((q) => claim(sid, `unnoted-${q.id}`));
  const [first] = old;
  if (!first) return null;
  const open = (q: QuestionRecord) => spanWords(now - q.createdAt);
  const which =
    old.length === 1
      ? `your question ${refOf(first)} has been open for ${open(first)}`
      : `your questions ${old.map((q) => `${refOf(q)} (${open(q)})`).join(', ')} are still open`;
  return (
    `Vitrine: ${which}: attach what you will need to remember (vitrine question ${refOf(first)} ` +
    `remember "..."), or say that you went on (vitrine question ${refOf(first)} went-on "...").`
  );
}

/** What the owner said of the session's checks on its page: "Looks right", "Not right: ...". */
export function verdictNote(texts: readonly string[]): string | null {
  return fit(
    'Vitrine, from the owner, on your checks: ',
    texts.map((text) => `"${clip(text, 120)}"`),
    'Act on it; do not ask them to check again unless something changed.',
  );
}

/** What the owner said on the page of the checks this session reported they did. */
export function reportNote(records: readonly HumanActionRecord[]): string | null {
  const not = records.filter((r) => r.ownerWord?.word === 'disputed');
  const yes = records.filter((r) => r.ownerWord?.word === 'confirmed');
  const named = (list: readonly HumanActionRecord[]) =>
    list.map((r) => `${refOf(r)} "${clip(r.text, 80)}"`);
  return (
    [
      fit(
        'Vitrine, from the owner: this is not what they said, so it is taken back: ',
        named(not),
        'Do not count it as their check; record only their own words.',
      ),
      fit(
        'Vitrine, from the owner: they confirmed your report of their check: ',
        named(yes),
        'Do not ask them to check it again.',
      ),
    ]
      .filter(Boolean)
      .join('\n') || null
  );
}

/**
 * The prompt hook's word on action items and checks, each thing once: what the owner changed
 * (each version told once), what expires soon (once per expiry), each "Looks right" or
 * "Not right" the owner gave the session's checks, their answer to a check it reported they
 * did, once a day, how many of its open items have waited unchanged for todoRemindAfterDays, and,
 * once per question, one open for hours without a note for a late answer.
 */
function todoNews(sid: string, now = Date.now()): string | null {
  const db = open();
  // An answer given from Vitrine reaches the session as itself (answersNews), not as a change.
  const changes = ownerChanges(db, sid, now)
    .filter((c) => !(c.record.kind === 'question' && c.record.delivery))
    .filter((c) => claim(sid, `o-${c.record.id}-${c.n}`));
  const expiring = expiringSoon(db, sid, now).filter((r) => claim(sid, `x-${r.id}-${r.updatedAt}`));
  const records = listRecords(db, sid);
  const verdicts = ownerVerdicts(records, now).filter((h) => claim(sid, `v-${h.id}`));
  const answered = reportAnswers(records, now).filter((h) =>
    claim(sid, `r-${h.id}-${h.ownerWord?.word}`),
  );
  return (
    [
      ownerNote(changes),
      expiryNote(expiring, db, now),
      verdictNote(verdicts.map((h) => h.text)),
      reportNote(answered),
      oldItemsNews(db, sid, now),
      unnotedNews(db, sid, now),
    ]
      .filter(Boolean)
      .join('\n') || null
  );
}

/**
 * The owner's answers that waited for this prompt, added to it once (and those this prompt
 * carries, sent from Vitrine, marked delivered).
 */
function answersNews(sid: string, text: string): string | null {
  return takeForPrompt(open(), sid, text);
}

/**
 * The session's own wake-ups (src/hooks/wake.ts): a wake-up's prompt said for what it is, notes
 * that came due while it worked or waited, its spend after a wake-up. Never fails the prompt.
 */
function wakeNews(sid: string, text: string, hosted: string | null): string | null {
  try {
    return wakePromptNote(open(), sid, text, Date.now(), hosted);
  } catch (error) {
    logError('wake', error);
    return null;
  }
}

/** The plan's limits, when use runs ahead (src/hooks/limits.ts), once per period. Never fails it. */
async function limitsNews(sid: string): Promise<string | null> {
  try {
    return await limitsPromptNote(open(), sid);
  } catch (error) {
    logError('limits', error);
    return null;
  }
}

/**
 * A prompt came before the sleep or the archive the session asked for itself was done: dropped,
 * and the session told so (src/core/self-control.ts). Never fails the prompt.
 */
function selfDropped(sid: string, text: string): string | null {
  try {
    if (!dropsSelf(text)) return null;
    const dropped = dropSelf(open(), sid, 'vitrine', 'prompted');
    if (!dropped) return null;
    const what = dropped.action === 'archive' ? 'archive itself' : 'go to sleep';
    return (
      `Vitrine: this session had asked to ${what} once its turn ended; this prompt came first, ` +
      'so that is dropped. Ask again only when the person says so again.'
    );
  } catch (error) {
    logError('self-control', error);
    return null;
  }
}

/** The command by which a session ends itself, and how fresh an entry is a subagent's own. */
const SELF_ASKED = /(^|[\s;&|(])vitrine\s+session\s+(sleep|archive|stop)\b/;
const SELF_FRESH_MS = 60_000;

/** A subagent asked for its session's end, which only the main conversation does: taken back. */
function selfFromSubagent(sid: string, data: Data): string | null {
  if (data.tool_name !== 'Bash' || !str(data.agent_id)) return null;
  const input = data.tool_input;
  const command = input && typeof input === 'object' ? (input as Data).command : null;
  if (typeof command !== 'string' || !SELF_ASKED.test(command)) return null;
  try {
    const entry = openSelfOf(open(), sid);
    if (!entry || Date.now() - entry.createdAt > SELF_FRESH_MS) return null;
    if (!dropSelf(open(), sid, 'vitrine', 'session')) return null;
    return 'Vitrine: taken back. A subagent does not put its session to sleep or archive it; only the main conversation asks for that.';
  } catch (error) {
    logError('self-control', error);
    return null;
  }
}

function wakeSpend(sid: string): string | null {
  try {
    return wakeToolNote(open(), sid);
  } catch (error) {
    logError('wake', error);
    return null;
  }
}

/**
 * Whether Vitrine's master agent typed this prompt: its note when a send of this text matches
 * (once, within ten minutes), the other note when the prompt claims the master's first line with
 * no record of it, null otherwise.
 */
function masterNews(said: 'master' | 'claimed' | null): string | null {
  return said === 'master' ? MASTER_NOTE : said === 'claimed' ? MASTER_CLAIMED_NOTE : null;
}

/** The same of a prompt a session of its team wrote (src/server/team-post.ts typed it). */
const teamSendNews = (said: 'team' | 'claimed'): string =>
  said === 'team' ? TEAM_NOTE : TEAM_CLAIMED_NOTE;

/** Where the owner writes from, when that changed (src/hooks/sent-from.ts). Never fails the prompt. */
async function placeNews(sid: string, prompt: PromptOf): Promise<string | null> {
  try {
    return await sentFromNote(open(), sid, prompt);
  } catch (error) {
    logError('sent-from', error);
    return null;
  }
}

/**
 * The owner corrected the session (src/hooks/improve.ts): the improvements' word, twice at most,
 * an hour apart. Never for a prompt the master typed, nor in a claude started inside another
 * session, whose prompts a session typed.
 */
async function correctionNews(
  sid: string,
  text: string,
  said: 'master' | 'claimed' | null,
): Promise<string | null> {
  try {
    const note = correctionNote(open(), sid, text, said);
    return note && !(await nestedCheck(sid)()) ? note : null;
  } catch (error) {
    logError('improve', error);
    return null;
  }
}

/**
 * The session's open questions and action items and how to close one once the owner settled it
 * (src/hooks/settle.ts): when the list changed, after a compaction, or 20 prompts after. Never on a
 * prompt carrying an answer given in Vitrine or typed by the master, nor in a claude started
 * inside another session. Never fails the prompt.
 */
async function settleNews(
  sid: string,
  text: string,
  said: 'master' | 'claimed' | null,
): Promise<string | null> {
  try {
    const note = promptSettleNote(open(), sid, text, {
      carriesAnswer: promptAnswers(text).length > 0,
      fromMaster: said !== null,
    });
    return note && !(await nestedCheck(sid)()) ? note : null;
  } catch (error) {
    logError('settle', error);
    return null;
  }
}

/**
 * At the end of a turn, once (src/hooks/settle.ts): open questions older than the owner's words
 * recorded this turn, not twice in a row for the same ones. Not in a subagent, not while a stop
 * hook already made the turn go on, nor in a claude started inside another session.
 */
async function stop(data: Data): Promise<string | null> {
  const sid = str(data.session_id);
  // Whatever else is said: a long-living session goes on from here (src/server/long/keeper.ts).
  await quietly('long', () => noteTurnEnd(data));
  if (usableId(sid) && !str(data.agent_id)) {
    await quietly('blocked', async () => turnEnded(open(), data));
  }
  if (!usableId(sid) || str(data.agent_id) || data.stop_hook_active === true) return null;
  try {
    const note = stopSettleNote(open(), sid);
    return note && !(await nestedCheck(sid)()) ? note : null;
  } catch (error) {
    logError('settle', error);
    return null;
  }
}

/** Notes something for later; a failure is logged and never the hook's. */
async function quietly(what: string, note: () => Promise<void>): Promise<void> {
  try {
    await note();
  } catch (error) {
    logError(what, error);
  }
}

/** What a long-living session hears of today's budget. */
function longBudget(sid: string): string | null {
  try {
    return budgetNote(open(), sid);
  } catch (error) {
    logError('long', error);
    return null;
  }
}

/** The card's suggestions on how the work was confirmed, in one note; null when none. */
export function hintNote(
  card: Pick<Card, 'hints'>,
  head = 'Vitrine, worth a look: ',
): string | null {
  return fit(
    head,
    card.hints.map((h) => h.text),
    'Add what fits, or say why not with --na; `vitrine card` has the commands.',
  );
}

/** A pull request opened or marked ready: the moment work is usually reported done. */
const PULL_REQUEST_OPENED = /\b(gh\s+pr\s+(create|ready)|glab\s+mr\s+create)\b/;

/**
 * After a pull request is opened, once per session that started with checks that say how:
 * the card's suggestions, or, with none and no check recorded, how to record one. Nothing
 * when the card has checks and nothing to suggest.
 */
export function pullRequestNote(card: Card): string | null {
  if (!card.gated) return null;
  const hints = hintNote(card, 'Vitrine, a pull request is open; worth a look: ');
  if (hints) return hints;
  if (card.records.some((r) => r.kind === 'verification')) return null;
  return (
    'Vitrine: a pull request is open. Record how you confirmed the work (vitrine verify, with ' +
    '--cmd, or --step and --check-yourself for what a person sees; --not-verified --why for ' +
    'what you did not check), then end the reply with what vitrine verified prints.'
  );
}

const joined = (...said: (string | null)[]) => said.filter(Boolean).join('\n') || null;

/** The word asking a session to pick its icon (src/cli/icon.ts); about 45 tokens. */
export const ICON_NOTE =
  'Vitrine: this session has no icon yet. Before going on, run vitrine icon --suggest, then ' +
  'vitrine icon SET:NAME --color COLOUR with the best fit.';

/** `vitrine goal`, run by the session: its card now says what it is about. */
const GOAL_SET = /(^|[\s;&|(])vitrine\s+goal\b/;

/**
 * The icon's word, once per session, once it knows what it is about and has no icon: in the turn of
 * its second real prompt (after the first exchange), at its first tool call, when a session is
 * busy acting and acts on it (said with the prompt itself, small models answered the prompt and
 * let it be); on the prompt after that if that turn used no tool; or right after it set its goal,
 * whichever comes first. Asked at the first prompt it would guess. Never in a subagent (the
 * callers), for the helper or the classifier (hook), nor for a claude started inside another
 * session (a single prompt never reaches a second; the post-tool hook checks).
 */
function iconNews(sid: string, moment: { prompt: string } | 'tool' | 'goal'): string | null {
  if (readState(sid, 'told-icon') !== null) return null;
  if (moment === 'tool' && readState(sid, 'icon-due') === null) return null;
  if (typeof moment === 'object') {
    if (!isRealPrompt(moment.prompt)) return null;
    // The first real prompt: the session knows nothing yet.
    if (claim(sid, 'icon-first-prompt')) return null;
    // The second: due at its first tool call; said with a later prompt when none came.
    if (claim(sid, 'icon-due')) return null;
  }
  const row = open()
    .select({ icon: t.sessions.icon })
    .from(t.sessions)
    .where(eq(t.sessions.id, sid))
    .get();
  if (chosenIcon(row?.icon)) return null;
  return claim(sid, 'told-icon') ? ICON_NOTE : null;
}

/** A command of Claude Code's own that ends the conversation it is typed into: nothing goes with it. */
const ENDS_TALK = /^\s*\/(clear|compact|exit|quit|resume)\b/;

/**
 * What sessions of its team wrote while this one slept or worked (docs/teams.md): given with a prompt
 * it gets anyway, so that nothing is woken for it. Never fails the prompt. `hosted`: the record the
 * hook runs in (ownTerminal).
 */
async function teamWaits(
  db: Db,
  hosted: string | null,
  text: string,
  nested: () => Promise<boolean>,
): Promise<string | null> {
  if (!hosted || ENDS_TALK.test(text)) return null;
  try {
    if (waitingFor(db, hosted).length === 0 || teamRules(getSettings(db)).teams === 'off') {
      return null;
    }
    return (await nested()) ? null : giveWithPrompt(db, hosted);
  } catch (error) {
    logError('team', error);
    return null;
  }
}

/**
 * The team this session is in (docs/teams.md): said at every start, which lost what was said before,
 * and with a prompt when its team, its part or its lead changed since.
 */
async function teamNews(
  db: Db,
  sid: string,
  starts: boolean,
  nested: () => Promise<boolean>,
  above: Above,
): Promise<string | null> {
  const hosted = process.env[TERMINAL_ENV];
  if (!hosted || teamRules(getSettings(db)).teams === 'off') return null;
  const mark = teamMark(db, hosted);
  const told = readState(sid, 'told-team');
  if (mark === null ? !told : !starts && told === mark) return null;
  // A claude started inside a member has its environment, and is in no team; and any command can
  // name a terminal.
  if ((await nested()) || (await ownTerminal(db, above)) === null) return null;
  if (mark === null) {
    writeState(sid, 'told-team', '');
    return 'Vitrine: this session is in no team any more.';
  }
  writeState(sid, 'told-team', mark);
  return teamLine(db, hosted);
}

async function sessionStart(data: Data, above: Above): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid)) return null;
  if (data.source === 'startup') pruneStates();
  // The conversation lost what the open-items note said: the next prompt says it again.
  if (data.source === 'compact' || data.source === 'clear') {
    forgetTold(sid);
    forgetPlace(sid);
  }
  const nested = nestedCheck(sid);
  const db = open();
  // In a terminal the session daemon runs: that record now resumes this Claude session (never
  // a claude started inside it).
  const terminal = process.env[TERMINAL_ENV];
  const previousId = terminal ? (getHosted(db, terminal)?.claudeSessionId ?? null) : null;
  const moved = terminal && !(await nested()) ? await reportHostedSession(db, sid) : false;
  // It was moved here and starts for the first time: this is how it has arrived. Or it has moved
  // away, and somebody resumed what stayed here.
  noteStarted(db, sid, str(data.cwd));
  const away = signpostOf(db, sid) && !(await nested()) ? resumedHere(db, sid) : null;
  if (away) return away;
  // A branch (Claude Code's fork) names the session it was copied from.
  if (data.source === 'fork') noteFork(db, sid, data, moved ? previousId : null);
  const built = getSession(db, sid)?.taskType ? buildCard(db, sid) : null;
  const card = built ? briefCard(built) : null;
  // The suggestions on how the work was confirmed, once per session: an unfinished card.
  const hints =
    built && built.hints.length > 0 && claim(sid, 'told-start') ? hintNote(built) : null;
  const now = Date.now();
  const sections = projectSections(db, sid, data);
  const team = await teamNews(db, sid, true, nested, above);
  const said = joined(
    card,
    hints,
    staleNote(staleOf(db, sid, now), now),
    sections?.text ?? null,
    team,
  );
  if (!said || (await nested())) return null;
  if (sections) noteTold(db, sid, str(data.cwd), sections.ids);
  return said;
}

/** The session lives on another computer: told here, and once a day in the Inbox. */
function resumedHere(db: Db, sid: string): string | null {
  const moved = movedOf(db, sid);
  if (!moved) return null;
  const where = moved.url ? ` (${moved.url})` : '';
  raiseQuietly(db, {
    kind: 'remote-access',
    title: `Resumed here, though it has moved to ${moved.computer.name}`,
    body: `${moved.words}. What is written to the copy that stayed here does not reach it: end it here and go on there${where}.`,
    about: { type: 'page', id: 'computers' },
    key: `remote-access moved ${sid}`,
  });
  return (
    `Vitrine: this session is not here any more. ${moved.words}${where}, with its work. What is ` +
    'done in this copy does not reach it, and it cannot be moved back once both went on. Tell the ' +
    'person so before doing anything else.'
  );
}

/** Records what a forked session was branched from (src/core/session-links.ts). */
function noteFork(db: Db, sid: string, data: Data, previousId: string | null): void {
  if (str(data.agent_id)) return;
  try {
    linkFromHook(db, { sessionId: sid, transcriptPath: str(data.transcript_path), previousId });
  } catch (error) {
    logError('session-start', error);
  }
}

// --------------------------------------------------------- project sections
// The session's project's sections with the owner's instructions (src/hooks/sections.ts), at
// session start and after a compaction; never to a subagent. Once, at the end of the work (the
// pull request below, `vitrine summary`), the sections it still owes.

function projectSections(db: Db, sid: string, data: Data) {
  if (str(data.agent_id)) return null;
  try {
    return sectionsBlock(db, sid, str(data.cwd));
  } catch (error) {
    logError('sections', error);
    return null;
  }
}

/** After a pull request is opened, once per session: the project's sections it still owes. */
function sectionsAfterPullRequest(sid: string, data: Data): string | null {
  if (data.tool_name !== 'Bash' || str(data.agent_id)) return null;
  const input = data.tool_input;
  const command = input && typeof input === 'object' ? (input as Data).command : null;
  if (typeof command !== 'string' || !PULL_REQUEST_OPENED.test(command)) return null;
  try {
    return endOfWorkNote(open(), sid, true);
  } catch (error) {
    logError('sections', error);
    return null;
  }
}

/** Classifier runs per session at most; a later real prompt tries again while none found a type. */
export const MAX_ATTEMPTS = 3;
/** A run that never answered counts as finished after this long. */
const STALE_MS = 10 * 60_000;

/** The state file of attempt n: classify, classify-2, classify-3. */
const attemptFile = (n: number) => (n === 1 ? 'classify' : `classify-${n}`);

/** What the last classifier run answered: its attempt number, or 0 when none has answered yet. */
function answered(sid: string): { attempt: number; text: string } | null {
  const text = readState(sid, 'classified.json');
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    const attempt = parsed && typeof parsed === 'object' ? (parsed as Data).attempt : undefined;
    return { attempt: typeof attempt === 'number' ? attempt : 1, text };
  } catch {
    return null;
  }
}

/**
 * The type the classifier chose, said once per run, on the first prompt or
 * tool call after it finished; null when there is nothing (new) to say.
 */
function pendingAnnouncement(sid: string): string | null {
  const last = answered(sid);
  if (!last) return null;
  const file = last.attempt === 1 ? 'announced' : `announced-${last.attempt}`;
  if (readState(sid, file) !== null || !claim(sid, file)) return null;
  return announcement(sid, last.text);
}

/** The runs started so far, and whether the newest is still going. */
function attempts(sid: string): { started: number; running: boolean; typed: boolean } {
  let started = 0;
  while (started < MAX_ATTEMPTS && readState(sid, attemptFile(started + 1)) !== null) started++;
  const newest = started > 0 ? readState(sid, attemptFile(started)) : null;
  if (newest === 'typed already') return { started, running: false, typed: true };
  let at = 0;
  try {
    const parsed: unknown = newest ? JSON.parse(newest) : null;
    if (parsed && typeof parsed === 'object') {
      const value = (parsed as Data).at;
      at = typeof value === 'number' ? value : 0;
    }
  } catch {
    at = 0;
  }
  const finished = (answered(sid)?.attempt ?? 0) >= started;
  return { started, running: started > 0 && !finished && Date.now() - at < STALE_MS, typed: false };
}

function announcement(sid: string, classified: string): string | null {
  let type: string | null = null;
  try {
    const parsed: unknown = JSON.parse(classified);
    if (parsed && typeof parsed === 'object') type = str((parsed as Data).type);
  } catch {
    return null;
  }
  const def = taskTypeDef(type);
  if (!def) return null;
  const session = getSession(open(), sid);
  if (session?.taskType !== def.name || session.taskTypeBy !== 'classifier') return null;
  return (
    `Vitrine: this session looks like ${def.name} work: ${def.description}. Keep its card: ` +
    `${def.keep}. vitrine card shows what is missing; vitrine type changes the type.`
  );
}

/**
 * Starts the classifier on a real prompt while the session has no type: the
 * first, and (when the run found none fitting) later ones, up to
 * MAX_ATTEMPTS runs, one at a time. Never once the agent or the owner set the
 * type, or decided it needs none.
 */
async function prompt(data: Data, above: Above): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid) || str(data.agent_id)) return null;
  const own = await ownTerminal(open(), above);
  const hosted = own ?? '';
  // Named by a command run in another session: what waits for this one, the owner's answers first,
  // stays for its own next prompt. Only who wrote the prompt is said, in case it is its own.
  const sentBy = (mark: boolean) =>
    typedBy(open(), sid, str(data.prompt) ?? '', { terminal: hosted, mark });
  if (await hookOfAnother(sid, above)) {
    const text = str(data.prompt) ?? '';
    const byTeam = matchTeamSend(open(), hosted, text, Date.now(), false);
    if (byTeam === 'team') return teamSendNews(byTeam);
    const sent = sentBy(false);
    if (sent) return sentNote(sent);
    return byTeam ? teamSendNews(byTeam) : masterNews(matchSend(open(), text, Date.now(), false));
  }
  const nested = nestedCheck(sid);
  const byTeam = matchTeamSend(open(), hosted, str(data.prompt) ?? '', Date.now());
  const master = matchSend(open(), str(data.prompt) ?? '', Date.now());
  const sent = byTeam === 'team' || master === 'master' ? null : sentBy(true);
  // Typed by Vitrine for another session, or by a session's command: no more the owner's words than
  // the master's are.
  const said = sent ? 'master' : (master ?? (byTeam === 'team' ? 'master' : byTeam));
  await quietly('long', () => noteWritten(sid, str(data.prompt) ?? '', said));
  // A No at a prompt ends the turn with no Stop hook: read from the transcript now.
  const transcript = str(data.transcript_path);
  if (transcript) {
    await quietly('blocked', async () => {
      readRefusals(open(), sid, transcript, Date.now(), str(data.cwd));
    });
  }
  const first = joined(
    sent ? sentNote(sent) : byTeam ? teamSendNews(byTeam) : masterNews(said),
    // Quiet for a prompt another session sent: `said` is the master's then, and its row no owner's.
    await placeNews(sid, { text: str(data.prompt) ?? '', said, nested }),
    // Such a prompt brings no answer of the owner's, whatever it says of one.
    answersNews(sid, sent ? '' : (str(data.prompt) ?? '')),
    pendingAnnouncement(sid),
    todoNews(sid),
    iconNews(sid, { prompt: str(data.prompt) ?? '' }),
    wakeNews(sid, sent ? '' : (str(data.prompt) ?? ''), own),
    selfDropped(sid, str(data.prompt) ?? ''),
    await teamNews(open(), sid, false, nested, above),
    await teamWaits(open(), own, str(data.prompt) ?? '', nested),
    await limitsNews(sid),
    await correctionNews(sid, str(data.prompt) ?? '', said),
    await settleNews(sid, str(data.prompt) ?? '', said),
  );
  const told = joined(first, await memoryNews(sid, first?.length ?? 0, above));
  const { started, running, typed } = attempts(sid);
  if (typed || running || started >= MAX_ATTEMPTS) return told;
  const text = str(data.prompt) ?? '';
  if (!isRealPrompt(text) || classifierOff(getSettings(open())) !== null || !claudeBinary()) {
    return told;
  }
  const session = getSession(open(), sid);
  const chosen = session?.taskTypeBy === 'agent' || session?.taskTypeBy === 'owner';
  if (session?.taskType || chosen) {
    claim(sid, attemptFile(started + 1), 'typed already');
    return told;
  }
  // A claude -p that a session or a subagent started is not the owner's session: no classifier.
  if (await nested()) return null;
  const attempt = started + 1;
  if (!claim(sid, attemptFile(attempt), JSON.stringify({ at: Date.now(), attempt }))) return told;
  writeState(sid, 'prompt.txt', text.slice(0, 4000));
  const cwd = str(data.cwd);
  const args = [
    ...selfCommand(),
    'classify',
    '--session',
    sid,
    '--attempt',
    String(attempt),
    ...(cwd ? ['--cwd', cwd] : []),
  ];
  const child = spawn(args[0] ?? 'vitrine', args.slice(1), {
    detached: true,
    stdio: 'ignore',
    // As the prompt's session: inside another one's environment (claude started from a session's
    // shell) --session would name a stranger (namedSession).
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid },
  });
  child.on('error', (error) => logError('classify', error));
  child.unref();
  return told;
}

export function reminder(fresh: Notice[]): string {
  const what = fresh
    .slice(0, 3)
    .map((n) => n.what)
    .join('; ');
  const where = fresh[0]?.where ?? '';
  return (
    `Vitrine: ${what}: a change outside git or Ansible? If it changed something, record it: ` +
    `vitrine untracked "<what changed>" --where "${where}" --undo "<how to undo it>"`
  );
}

/** The file just edited is also being changed by another session, once a file. */
function overlapNews(sid: string, data: Data): string | null {
  try {
    return overlapNote(sid, data);
  } catch (error) {
    logError('overlap', error);
    return null;
  }
}

async function postTool(data: Data): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid)) return null;
  // What was refused of this action before is lifted (docs/blocked.md).
  await quietly('blocked', async () => callRan(open(), data));
  const ctx = ruleContext(
    str(data.cwd) ?? process.cwd(),
    claudeDir(),
    homeDir(),
    str(data.scratchpad_dir),
  );
  const fresh = notices(data, ctx).filter((n) => claimNotice(sid, n));
  const ran = data.tool_name === 'Bash' ? (data.tool_input as Data | null)?.command : null;
  if (typeof ran === 'string' && !str(data.agent_id)) {
    await quietly('long', () => noteCommand(sid, ran, false));
  }
  // A subagent's context is not the session's: the type is told to the main conversation.
  const told = str(data.agent_id) ? null : pendingAnnouncement(sid);
  const said = [
    told,
    fresh.length > 0 ? reminder(fresh) : null,
    pullRequestSaid(sid, data),
    sectionsAfterPullRequest(sid, data),
    selfFromSubagent(sid, data),
    overlapNews(sid, data),
    str(data.agent_id) ? null : iconNews(sid, goalSet(data) ? 'goal' : 'tool'),
    str(data.agent_id) ? null : wakeSpend(sid),
    str(data.agent_id) ? null : longBudget(sid),
  ]
    .filter(Boolean)
    .join('\n');
  // Nothing for a claude started inside another session: that session records its own work.
  return said && !(await nestedCheck(sid)()) ? said : null;
}

/**
 * A Bash command failed (PostToolUseFailure): the improvements' word at the third failure of the
 * same command, once per session. Not for a subagent's command, nor one the owner interrupted.
 */
async function postToolFailure(data: Data): Promise<string | null> {
  const sid = str(data.session_id);
  if (!usableId(sid) || data.tool_name !== 'Bash') return null;
  await quietly('blocked', async () => callRan(open(), data, { failed: true }));
  if (str(data.agent_id)) return null;
  if (data.is_interrupt === true) return null;
  const input = data.tool_input;
  const command = input && typeof input === 'object' ? (input as Data).command : null;
  if (typeof command !== 'string') return null;
  await quietly('long', () => noteCommand(sid, command, true));
  let note: string | null;
  try {
    note = failureNote(open(), sid, command);
  } catch (error) {
    logError('improve', error);
    return null;
  }
  return note && !(await nestedCheck(sid)()) ? note : null;
}

/** The check of auto mode refused a call (PermissionDenied); the session is told by Claude Code. */
async function permissionDenied(data: Data): Promise<string | null> {
  if (usableId(str(data.session_id))) {
    await quietly('blocked', async () => checkRefused(open(), data));
  }
  return null;
}

/** The main conversation ran `vitrine goal` (a subagent's goal is not the session's). */
function goalSet(data: Data): boolean {
  if (data.tool_name !== 'Bash' || str(data.agent_id)) return false;
  const input = data.tool_input;
  const command = input && typeof input === 'object' ? (input as Data).command : null;
  return typeof command === 'string' && GOAL_SET.test(command);
}

/** The word after a pull request is opened: only for that command, once per session. */
function pullRequestSaid(sid: string, data: Data): string | null {
  if (data.tool_name !== 'Bash' || str(data.agent_id)) return null;
  const input = data.tool_input;
  const command = input && typeof input === 'object' ? (input as Data).command : null;
  if (typeof command !== 'string' || !PULL_REQUEST_OPENED.test(command)) return null;
  if (readState(sid, 'told-pr') !== null) return null;
  const note = pullRequestNote(buildCard(open(), sid));
  return note && claim(sid, 'told-pr') ? note : null;
}

/** What changed of a long-living session's memory; an error in it never costs the other notes. */
async function memoryNews(sid: string, said: number, above: Above): Promise<string | null> {
  try {
    return await longNews(open(), sid, said, above);
  } catch (error) {
    logError('long', error);
    return null;
  }
}

const EVENTS: Record<
  string,
  { name: string; run: (data: Data, above: Above) => Promise<string | null> }
> = {
  'session-start': { name: 'SessionStart', run: sessionStart },
  'long-start': { name: 'SessionStart', run: longStart },
  instructions: { name: 'SessionStart', run: instructionsNote },
  'subagent-start': { name: 'SubagentStart', run: async (data) => subagentNote(data) },
  prompt: { name: 'UserPromptSubmit', run: prompt },
  'post-tool': { name: 'PostToolUse', run: postTool },
  'post-tool-failure': { name: 'PostToolUseFailure', run: postToolFailure },
  'permission-denied': { name: 'PermissionDenied', run: permissionDenied },
  // Open items to settle (src/hooks/settle.ts); self-compaction's nudge (src/hooks/compact.ts).
  stop: { name: 'Stop', run: stop },
};

/** Claude Code takes what a PreCompact hook prints, as it is, among the summary's instructions. */
async function preCompact(): Promise<void> {
  try {
    const raw = await Bun.stdin.text();
    const data: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const text = await beforeCompact(data as Data);
    if (text) process.stdout.write(`${text}\n`);
  } catch (error) {
    logError('pre-compact', error);
  }
}

async function hook(input: Input): Promise<void> {
  const event = input.str('event') ?? '';
  // The copy of a session that answers an Ask (src/server/ask.ts): nothing of it is recorded, and
  // its tools meet the guard (src/hooks/ask-guard.ts).
  if (process.env[ASK_ENV]) return event === 'pre-tool' ? runSlotHook(event) : undefined;
  // The classifier's or the helper's own claude run, or anything it starts: never.
  if (process.env[CLASSIFIER_ENV] || process.env[HELPER_ENV]) return;
  if (event === 'pre-tool' || event === 'session-end') return runSlotHook(event);
  if (event === 'pre-compact') return preCompact();
  const handler = EVENTS[event];
  if (!handler) return;
  try {
    const raw = await Bun.stdin.text();
    const data: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const above = aboveHook();
    const context = joined(
      await handler.run(data as Data, above),
      await compactNote(event, data as Data, above).catch((error: unknown) => {
        logError('compact', error);
        return null;
      }),
    );
    if (context) {
      process.stdout.write(
        `${JSON.stringify({ hookSpecificOutput: { hookEventName: handler.name, additionalContext: context } })}\n`,
      );
    }
  } catch (error) {
    logError(event, error);
  }
}

// ----------------------------------------------------------------- classify

async function classify(input: Input): Promise<void> {
  const sid = sessionId(input);
  const text = input.str('text') ?? readState(sid, 'prompt.txt');
  if (!text?.trim()) die('classify: give the prompt, or let the prompt hook save it');
  const db = open();
  const result = await classifySession(db, sid, text, { cwd: input.str('cwd') ?? null });
  const attempt = input.num('attempt') ?? 1;
  writeState(sid, 'classified.json', `${JSON.stringify({ ...result, attempt, at: Date.now() })}\n`);
  const cost = result.costUsd === null ? '' : `, $${result.costUsd.toFixed(4)}`;
  const tokens =
    result.inputTokens === null ? '' : `, ${result.inputTokens} in / ${result.outputTokens} out`;
  console.log(
    `${result.error ? `failed: ${result.error}` : `verdict: ${result.verdict ?? 'unreadable'}`} ` +
      `(type ${result.type ?? 'unset'}, ${result.model}, ${result.ms} ms${cost}${tokens})`,
  );
}

// -------------------------------------------------------------------- hooks

async function hooksCommand(input: Input): Promise<void> {
  const action = input.str('action') ?? 'show';
  const file = input.str('settings') ?? join(claudeDir(), 'settings.json');
  try {
    if (action === 'show') {
      const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
      const events = [
        ...installedHooks(text),
        ...installedChatHooks(text).map((e) => `${e} (chat)`),
      ];
      console.log(
        events.length > 0
          ? `installed in ${file}: ${events.join(', ')}`
          : `not installed in ${file}`,
      );
      return;
    }
    const install = action === 'install';
    const bin = input.str('bin') ?? Bun.which('vitrine') ?? process.execPath;
    // The heavy slot's hooks follow "Coordinate heavy commands": in while it is on, out when not.
    const slot = readConfig().enabled;
    const plan = input.flag('plan');
    const dryRun = plan || input.flag('dry-run');
    // The chat view's http hooks post to this install's server (src/hooks/chat-hooks.ts). A plan or
    // a dry run makes no secret: install.sh asks before anything is written.
    const chat = chatHooksEdit(install, listenHost(), listenPort(), { dryRun });
    // The question tool (docs/questions.md): ask_owner for every session, and PreToolUse on
    // AskUserQuestion, while its setting is on (on by default: no store yet is not made here).
    const ask = install && (!existsSync(dbPath()) || getSettings(open()).questionTool !== false);
    // The vault's allow rule, while the vault is on (off by default: no store yet is off), and the
    // mailboxes' while reading them is on (off by default too).
    const stored = install && existsSync(dbPath()) ? getSettings(open()) : null;
    const vault = stored?.vault === true;
    const mail = stored?.mailboxes === true;
    // Composio's apps (docs/composio.md): their reading tools' allow rule, and the vitrine MCP
    // entry, which relays them, kept while Composio is on even with the question tool off.
    const composio = stored?.composio === true;
    // PreToolUse on Bash also without the slot: for the never-run list while a line is on it (the
    // default list has some), and for the guard while a session is long-living.
    const never = install && neverRunLines().length > 0;
    const guard = stored !== null && longMemories(open()).length > 0;
    const edit = install
      ? (t: string) =>
          chat(installHooks(t, bin, { slot, ask, never, guard, vault, mail, composio }))
      : (t: string) => chat(uninstallHooks(t));
    const mcp = await syncMcpEntry(ask || composio, bin, { dryRun });
    const backup = backupPath(file);
    if (plan) {
      // What would change, part by part, for install.sh to show before it asks.
      const before = existsSync(file) ? readFileSync(realpathSync(file), 'utf8') : '';
      const after = edit(before);
      const parts = settingsPlan(before, after, { bin, slot, ask, never, guard });
      if (parts.length > 0 && install && existsSync(file) && !existsSync(backup)) {
        parts.push(`copy ${file} to ${backup} first`);
      }
      if (!install && existsSync(backup)) parts.push(`remove ${backup}, the copy made at install`);
      if (mcp.did) parts.push(mcpPlanLine(mcp.did, bin));
      if (mcp.note)
        warn(`ask_owner not ${ask || composio ? 'registered' : 'taken out'}: ${mcp.note}`);
      for (const part of parts) console.log(part);
      if (install) sayMove(await moved(file, after, bin, true));
      return;
    }
    // First, so install.sh, which reads the first word, sees a change made only here.
    if (mcp.did) {
      console.log(
        `changed: ask_owner ${mcp.did === 'removed' ? 'taken out of' : `${mcp.did} in`} ` +
          `Claude Code's user-scope MCP servers (${claudeJsonPath()})`,
      );
    }
    if (mcp.note)
      warn(`ask_owner not ${ask || composio ? 'registered' : 'taken out'}: ${mcp.note}`);
    const result = editSettingsFile(file, edit, { dryRun });
    const copy = result.backup ? ` (copy of the old one: ${result.backup})` : '';
    console.log(`${result.changed ? 'changed' : 'unchanged'}: ${file}${copy}`);
    // The hooks carry what sessions are told, so the block an older version wrote goes, once they do.
    if (install) {
      const now = existsSync(file) ? readFileSync(file, 'utf8') : '';
      sayMove(await moved(file, now, bin, dryRun));
    }
    // Not refused: install.sh takes the hooks out by this, in a session too. The owner hears of it.
    if (!install && result.changed && !dryRun) tellOfAct('hooks-uninstall');
    // Uninstalling leaves nothing of the install behind, the copy it made included.
    if (!install && existsSync(backup)) {
      if (!dryRun) rmSync(backup, { force: true });
      console.log(`changed: ${backup} removed (the copy of the settings made at install)`);
    }
  } catch (error) {
    if (error instanceof SettingsError) die(`hooks: ${file}: ${error.message}`, 1);
    throw error;
  }
}

/** moveBlock for the instructions file beside the settings file `file`. */
const moved = (file: string, settings: string, bin: string, dryRun: boolean) =>
  moveBlock(join(dirname(file), 'CLAUDE.md'), {
    settings,
    answers: () => hookAnswers(bin),
    dryRun,
  });

/** One line each, with a word in front that install.sh reads. */
function sayMove({ did, kept }: Awaited<ReturnType<typeof moveBlock>>): void {
  if (did) console.log(`instructions: ${did}`);
  if (kept) console.log(`instructions kept: ${kept}`);
}

/** The plan's line for the ask_owner entry in Claude Code's user-scope MCP servers. */
function mcpPlanLine(did: 'added' | 'replaced' | 'removed', bin: string): string {
  const where = `user-scope MCP server vitrine in ${claudeJsonPath()}`;
  if (did === 'removed') return `remove the ask_owner tool (${where})`;
  return `${did === 'added' ? 'add' : 'update'} the ask_owner tool for every session (${where}, runs ${bin} mcp)`;
}

export const HOOK: CommandSpec[] = [
  {
    name: 'hooks',
    group: 'run',
    summary: "Add Vitrine's hooks to Claude Code's settings.json, or remove them",
    details: [
      'install.sh runs this. It writes command hooks, each running `vitrine hook <event>`: ' +
        "SessionStart (a typed session's card, also after " +
        "compaction, with the session's handoff; what Vitrine tells every session, see `vitrine " +
        "instructions`), SubagentStart (two sentences of that), UserPromptSubmit (the owner's answers that " +
        'wait for the next prompt; the task-type classifier on a real prompt, until a run finds ' +
        'a type), PostToolUse on Bash, file edits and MCP tools (a reminder to record changes ' +
        'outside version control; once, after a pull request is opened, a word on how the work ' +
        'was confirmed; once per session, a session without an icon is asked to pick one), ' +
        'PostToolUseFailure on Bash (the same command failing again and again) and Stop (a ' +
        'compaction reminder that went unanswered, docs/compaction.md). With them go allow ' +
        'rules for the vitrine commands a session runs by itself and for ask_owner, so those run without a ' +
        "permission prompt; `vitrine hooks install --plan` lists them all. The vault's rule " +
        '(vitrine vault) goes in only while the vault setting is on; installing with it off ' +
        'takes it out. While "Coordinate ' +
        'heavy commands" is on (Settings, or vitrine slot on), the heavy slot\'s hooks too ' +
        '(PreToolUse on Bash and SessionEnd); installing with it off takes them out. PreToolUse ' +
        'on Bash is there too while the never-run list has a line. While the ' +
        'questionTool setting is on, PreToolUse also sees AskUserQuestion (refused while ' +
        'questionToolOnly is on), and ask_owner is registered with Claude Code as a user-scope ' +
        'MCP server (claude mcp add --scope user vitrine -- <bin> mcp); off, or on uninstall, ' +
        "it is taken out (docs/questions.md). It also writes the chat view's http hooks, " +
        "MessageDisplay and PermissionRequest, posting to this install's server with the secret " +
        'in <data>/hooks/token (none when the server listens only beyond this machine); their ' +
        'marker is the X-Vitrine-Hook header. The marker of the others is the command text ' +
        "itself (the rule's own string): installing again changes nothing, uninstall (or " +
        'remove) removes only these. Formatting and every other setting stay; the first change ' +
        'keeps settings.json.vitrine-backup, which uninstall removes. Once the hooks are in and ' +
        'answer, install takes the block an older version wrote out of the CLAUDE.md beside the ' +
        'settings file, and nothing else in it, and keeps a copy of that file. --plan prints what would ' +
        'change, one line per part (add, update or remove), and nothing when nothing would.',
    ],
    args: [
      {
        name: 'action',
        count: '?',
        help: 'install, uninstall (or remove) or show (default: show)',
      },
    ],
    options: [
      {
        name: 'settings',
        type: 'string',
        metavar: 'FILE',
        help: 'the settings file (default: $CLAUDE_CONFIG_DIR/settings.json)',
      },
      {
        name: 'bin',
        type: 'string',
        metavar: 'PATH',
        help: 'the vitrine command the hooks run (default: vitrine on PATH)',
      },
      { name: 'dry-run', type: 'boolean', help: 'change nothing; say whether it would' },
      {
        name: 'plan',
        type: 'boolean',
        help: 'change nothing; list each part that would be added, updated or removed',
      },
    ],
    examples: [
      'vitrine hooks',
      'vitrine hooks install --plan --bin ~/.local/bin/vitrine',
      'vitrine hooks install --bin ~/.local/bin/vitrine',
      'vitrine hooks remove',
    ],
    run: (input) => {
      const action = input.str('action') ?? 'show';
      if (!['install', 'uninstall', 'remove', 'show'].includes(action)) {
        die('hooks: install, uninstall (or remove) or show');
      }
      return hooksCommand(input);
    },
  },
  {
    name: 'hook',
    group: 'run',
    summary: 'Run one of the hooks Claude Code calls (reads its JSON on stdin)',
    details: [
      'Called by Claude Code, not by hand. Never blocks and always exits 0; failures go to ' +
        '<data>/hooks/errors.log.',
    ],
    args: [
      {
        name: 'event',
        help: 'session-start, long-start, instructions, subagent-start, prompt, post-tool, post-tool-failure, permission-denied, pre-compact, stop, pre-tool or session-end',
      },
    ],
    run: hook,
  },
  {
    name: 'classify',
    group: 'run',
    summary: "Pick the session's task type from a prompt with a small model",
    details: [
      'The prompt hook runs it detached on the first real prompt, and on later ones while no ' +
        `run found a type (${MAX_ATTEMPTS} runs at most). It calls \`claude -p\` with ` +
        'the model from $VITRINE_CLASSIFIER_MODEL or classifierModel in data/config.json ' +
        '(default haiku; off turns the classifier off, as the classifier setting does for ' +
        'the hook), no tools, no hooks and no saved ' +
        'session, and sets the type as the classifier, which never overrides the agent or ' +
        'the owner.',
    ],
    session: true,
    args: [{ name: 'text', count: '?', help: 'the prompt (default: the one the hook saved)' }],
    options: [
      { name: 'cwd', type: 'string', help: "the session's folder, for a new session row" },
      {
        name: 'attempt',
        type: 'int',
        help: `which of the session's runs this is, 1 to ${MAX_ATTEMPTS} (the prompt hook says)`,
      },
    ],
    run: classify,
  },
];
