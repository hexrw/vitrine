// What the hooks tell a session of Vitrine (docs/architecture.md, "What a session is told"):
//   `vitrine hook instructions` (SessionStart)   the text for the session's kind, at its start, after
//                 /clear and after a compaction, which took it away; when a session is resumed only
//                 if the text is another one than the conversation holds
//   `vitrine hook subagent-start`                two sentences for a subagent
// The text is composed in src/core/instructions/compose.ts. While an older install's block is still
// in Claude Code's global instructions (src/hooks/instructions.ts), sessions read it there, so the
// hooks stay quiet: nobody is told twice, and there is no moment without either.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CLASSIFIER_ENV, HELPER_ENV } from '../core/classify.ts';
import { open } from '../core/db.ts';
import { nestedSession, TERMINAL_ENV } from '../core/hosted.ts';
import {
  type Composed,
  composeInstructions,
  markOf,
  type SessionKind,
  type TextSettings,
} from '../core/instructions/compose.ts';
import { claudeDir, dbPath } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import { getSettings } from '../core/settings.ts';
import { readConfig } from '../core/slot-config.ts';
import { ASK_ENV } from './ask-guard.ts';
import { blockIn } from './instructions.ts';
import { readState, writeState } from './state.ts';

type Data = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The state file with the mark of the text a session was told last (markOf). */
const TOLD = 'told-instructions';

/** The `source` the install asks with: the full text, whatever the settings and the block say. */
export const INSTALL_CHECK = 'install-check';

/** Above a text that is not the one the conversation holds. */
export const REPLACES =
  'These are Vitrine’s instructions now. They replace the ones this session was given before.';

/** Claude Code's own read-only subagents: they look things up and have no use for a login. */
const LOOKERS = new Set(['Explore', 'Plan']);

/**
 * The settings as they are now. A store that is not there yet, or cannot be read, counts as one
 * with nothing set: the text matters more than which of its parts are on.
 */
export function currentSettings(): TextSettings {
  try {
    return existsSync(dbPath()) ? getSettings(open()) : {};
  } catch {
    return {};
  }
}

const compose = (kind: SessionKind, hosted?: boolean): Composed =>
  composeInstructions(kind, currentSettings(), { slot: readConfig().enabled, hosted });

/** What to print for a text, by how the session starts and the mark of the text it holds already. */
export function toPrint(source: string | null, text: string, held: string | null): string | null {
  if (text === '') return null;
  if (source !== 'resume' || held === null) return text;
  return held === markOf(text) ? null : `${REPLACES}\n\n${text}`;
}

/** Whether Vitrine runs the session a hook runs for: never a claude started from inside another. */
async function isHosted(sid: string | null, env = process.env): Promise<boolean> {
  return !!env[TERMINAL_ENV] && !(sid !== null && (await nestedSession(sid, env)));
}

/** Whether sessions read a block of Vitrine's in Claude Code's global instructions. */
const readsBlock = () => blockIn(join(claudeDir(), 'CLAUDE.md')) === 'whole';

/** `vitrine hook instructions`. */
export async function instructionsNote(data: Data): Promise<string | null> {
  const source = str(data.source);
  if (source === INSTALL_CHECK) return checkText();
  if (str(data.agent_id) || readsBlock()) return null;
  const id = str(data.session_id);
  const sid = id !== null && /^[\w.-]+$/.test(id) && !/^\.+$/.test(id) ? id : null;
  const { text } = compose((await isHosted(sid)) ? 'hosted' : 'outside');
  const print = toPrint(source, text, sid === null ? null : readState(sid, TOLD));
  if (print !== null && sid !== null) writeState(sid, TOLD, markOf(text));
  return print;
}

/** `vitrine hook subagent-start`. */
export function subagentNote(data: Data): string | null {
  if (LOOKERS.has(str(data.agent_type) ?? '') || readsBlock()) return null;
  return compose('subagent', !!process.env[TERMINAL_ENV]).text || null;
}

/** What the installed command must answer to INSTALL_CHECK: the full text, by the same rules. */
const checkText = (): string =>
  composeInstructions(
    'hosted',
    { ...currentSettings(), instructions: 'full' },
    { slot: readConfig().enabled },
  ).text;

/**
 * Runs the command the hooks run and compares its answer with this build's own text, as Claude Code
 * would read it. Null when it answers, else why it does not.
 */
export async function hookAnswers(bin: string, timeoutMs = 10_000): Promise<string | null> {
  const ran = await runCommand([bin, 'hook', 'instructions'], {
    timeoutMs,
    // None of what makes the hooks quiet: this asks whether they can speak.
    env: {
      ...process.env,
      [ASK_ENV]: undefined,
      [CLASSIFIER_ENV]: undefined,
      [HELPER_ENV]: undefined,
    },
    stdin: Buffer.from(JSON.stringify({ hook_event_name: 'SessionStart', source: INSTALL_CHECK })),
  });
  if (ran.timedOut) return `${bin} hook instructions did not answer in ${timeoutMs / 1000} seconds`;
  if (ran.failed) return `${bin} could not be started: ${ran.failed}`;
  try {
    const said = (JSON.parse(ran.out) as { hookSpecificOutput?: { additionalContext?: unknown } })
      .hookSpecificOutput?.additionalContext;
    if (said === checkText()) return null;
  } catch {
    // nothing, or not what a hook prints
  }
  return `${bin} hook instructions does not answer with this version's text`;
}
