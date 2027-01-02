// The heavy slot's hooks (src/core/slot.ts), loaded on their own by main.ts so a shell command
// waits only for this module, not for the whole command:
//   pre-tool     PreToolUse on Bash and Monitor: a command on the never-run list is refused, whether
//                the slot is on or not and whatever the session's permission mode; then, slot or no
//                slot, what a long-living session may not do with nobody there (src/hooks/long-guard.ts); a
//                light one goes through untouched (three small files, a match and, for a test run,
//                the repository's list of heavy test files, nothing else); a heavy one is recorded
//                when its session holds a slot, granted when a slot is free, refused with what to
//                do otherwise
//   session-end  SessionEnd: frees the slot the ending session held (unless kept), stopping what
//                was recorded for it, and drops its place in the queue
// Both fail open: whatever goes wrong goes to <data>/hooks/errors.log and the command runs.

import { writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { neverRunLines } from '../core/never-run-file.ts';
import { commandDeps, logSlotError, Slot, whoIs } from '../core/slot.ts';
import { classify, compile, readConfig } from '../core/slot-config.ts';
import { ASK_ENV, askGuard } from '../hooks/ask-guard.ts';
import { longGuard, refusal } from '../hooks/long-guard.ts';
import { neverRunFound, neverRunRefusal } from '../shared/never-run.ts';
import { SHELL_TOOLS } from '../shared/shell-line.ts';

type Data = Record<string, unknown>;

/** Set in the classifier's own claude run (src/core/classify.ts): no hook acts there. */
const CLASSIFIER_ENV = 'VITRINE_CLASSIFIER';
const HELPER_ENV = 'VITRINE_HELPER';

const usableId = (sid: unknown): sid is string =>
  typeof sid === 'string' && /^[\w.-]+$/.test(sid) && !/^\.+$/.test(sid);

const denied = (reason: string): string =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  });

/** What the hook answers, and what is kept of it once that is said. */
interface Answer {
  text: string;
  keep?: () => Promise<void>;
}

/**
 * How long keeping a refusal waits for a store another process writes to. Claude Code ends a hook
 * after 10 seconds, and a hook it ends refuses nothing.
 */
const KEEP_MS = 1000;

/**
 * The refusal of a command on the never-run list, or null. The session's record and the Inbox are
 * written after it is said, by modules loaded only then; when they cannot be, it is refused all the
 * same.
 */
function neverRun(data: Data, tool: string, command: string): Answer | null {
  const cwd = typeof data.cwd === 'string' ? data.cwd : null;
  const place = { home: process.env.HOME || homedir(), cwd };
  const found = neverRunFound(command, neverRunLines(), place);
  if (!found) return null;
  const { line } = found;
  const text = denied(neverRunRefusal(found));
  return line === null ? { text } : { text, keep: () => keepNeverRun(data, tool, command, line) };
}

async function keepNeverRun(
  data: Data,
  tool: string,
  command: string,
  line: string,
): Promise<void> {
  try {
    if (usableId(data.session_id)) {
      const [{ open }, { hostedFor }, { tellNeverRun }] = await Promise.all([
        import('../core/db.ts'),
        import('../core/answers.ts'),
        import('../core/refusal-notices.ts'),
      ]);
      const db = open(undefined, KEEP_MS);
      const sessionId = data.session_id;
      const hostedId = hostedFor(db, sessionId)?.id ?? null;
      const call = { sessionId, hostedId, tool, input: { command }, callId: callOf(data) };
      tellNeverRun(db, call, line);
    }
  } catch (error) {
    logSlotError('never-run', error);
  }
}

const callOf = (data: Data): string | null =>
  typeof data.tool_use_id === 'string' ? data.tool_use_id : null;

/**
 * Keeps what one of Vitrine's guards refused (docs/blocked.md), once that is said and by modules
 * loaded only then; the command is refused all the same when that fails.
 */
async function keepRefusal(
  data: Data,
  tool: string,
  command: string,
  guard: 'long' | 'slot',
  reason: string,
): Promise<void> {
  const sessionId = data.session_id;
  if (!usableId(sessionId)) return;
  try {
    const [{ open }, { hostedFor }, { tellBlocked }] = await Promise.all([
      import('../core/db.ts'),
      import('../core/answers.ts'),
      import('../core/blocked-notices.ts'),
    ]);
    const db = open(undefined, KEEP_MS);
    tellBlocked(db, {
      sessionId,
      hostedId: hostedFor(db, sessionId)?.id ?? null,
      tool,
      input: { command },
      by: 'vitrine',
      guard,
      reason,
      callId: callOf(data),
      cwd: typeof data.cwd === 'string' ? data.cwd : null,
    });
  } catch (error) {
    logSlotError('blocked', error);
  }
}

/**
 * What the hook answers Claude Code (a PreToolUse hookSpecificOutput), or null for nothing. `say` is
 * given it before anything is kept of it. `only`: the never-run list alone is asked.
 */
export async function preTool(
  data: Data,
  say: (text: string) => void = () => {},
  only = false,
): Promise<string | null> {
  const answer = await answerTo(data, only);
  if (!answer) return null;
  say(answer.text);
  await answer.keep?.();
  return answer.text;
}

async function answerTo(data: Data, only: boolean): Promise<Answer | null> {
  const tool = data.tool_name;
  if (typeof tool !== 'string' || !SHELL_TOOLS.has(tool)) return null;
  const input = data.tool_input;
  const command =
    input && typeof input === 'object' ? (input as Data).command : (undefined as unknown);
  if (typeof command !== 'string' || !command.trim()) return null;
  const never = neverRun(data, tool, command);
  if (never || only) return never;
  // Whether the slot is on or not: what a long-living session may not do with nobody there.
  const held = longGuard(data);
  if (held) {
    return { text: refusal(held), keep: () => keepRefusal(data, tool, command, 'long', held) };
  }
  const config = readConfig();
  if (!config.enabled) return null;
  const cwd = typeof data.cwd === 'string' ? data.cwd : null;
  const heavy = classify(command, compile(config), cwd);
  if (!heavy || !usableId(data.session_id)) return null;
  const me = whoIs(data.session_id, cwd, null);
  const slot = new Slot({ deps: commandDeps() });
  try {
    // Another session's hold may have ended without a server to notice: a pass of the reaper
    // when one is due (at most every 30 s, whoever asks).
    const holds = slot.state().holds;
    if (holds.some((h) => h.session !== me.session) && slot.reapDue()) await slot.reap();
    // The automatic count needs what the machine has: measured once, then kept in the state.
    if (config.count === 'auto' && !holds.some((h) => h.session === me.session)) {
      await slot.measure();
    }
    const answer = slot.request(me, heavy, command);
    if (answer.outcome === 'held') return null;
    if (answer.outcome !== 'granted') {
      const { text } = answer;
      return { text: denied(text), keep: () => keepRefusal(data, tool, command, 'slot', text) };
    }
    const out = { hookEventName: 'PreToolUse', additionalContext: answer.text };
    return { text: JSON.stringify({ hookSpecificOutput: out }) };
  } finally {
    slot.close();
  }
}

/**
 * Whether a session said to have ended goes on: the hook was run in another one, and this one's
 * `claude` still runs. Its slot, and what runs on it, are left alone.
 */
async function goesOn(sid: string): Promise<boolean> {
  const [{ hookOfAnother }, { liveProcesses }] = await Promise.all([
    import('../core/vault/caller.ts'),
    import('../core/sessions.ts'),
  ]);
  return liveProcesses().some((rec) => rec.sessionId === sid) && (await hookOfAnother(sid));
}

export async function sessionEnd(data: Data): Promise<void> {
  if (!usableId(data.session_id) || data.reason === 'clear') return;
  if (await goesOn(data.session_id)) return;
  const slot = new Slot({ deps: commandDeps() });
  try {
    await slot.sessionEnded(data.session_id);
  } finally {
    slot.close();
  }
}

/** The copy of a session that answers an Ask: each tool but those that read is refused. */
async function guardAsk(): Promise<void> {
  let input: unknown = null;
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {
    // Not a call that can be read: refused.
  }
  const refused = askGuard(input);
  if (refused) process.stdout.write(`${refused}\n`);
}

/** `vitrine hook pre-tool|session-end`: reads the event's JSON on stdin; never fails the command. */
export async function runSlotHook(event: string): Promise<void> {
  if (process.env[ASK_ENV]) return event === 'pre-tool' ? guardAsk() : undefined;
  // A session's own environment may hold these too: the never-run list is asked in any.
  const only = Boolean(process.env[CLASSIFIER_ENV] || process.env[HELPER_ENV]);
  if (only && event !== 'pre-tool') return;
  try {
    const raw = await Bun.stdin.text();
    const data: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (event === 'pre-tool' && (data as Data).tool_name === 'AskUserQuestion') {
      if (only) return;
      // Claude Code's own question tool: refused while questionToolOnly is on (docs/questions.md).
      const [{ open }, { getSettings }, { askDenial }] = await Promise.all([
        import('../core/db.ts'),
        import('../core/settings.ts'),
        import('../hooks/question-tool.ts'),
      ]);
      if (getSettings(open()).questionToolOnly === true) process.stdout.write(`${askDenial()}\n`);
      return;
    }
    if (event === 'pre-tool') {
      // At once: what comes after it may wait, and a stream is written only when nothing does.
      await preTool(data as Data, (out) => writeSync(1, `${out}\n`), only);
    } else if (event === 'session-end') await sessionEnd(data as Data);
  } catch (error) {
    logSlotError(event, error);
  }
}
