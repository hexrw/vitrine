// The task-type classifier: one small-model call on a session's real prompt,
// through the `claude` command and the user's own Claude Code login (no API
// key). It runs detached from the UserPromptSubmit hook, so it never slows the
// session; when a run finds no type fits, a later real prompt tries again, three
// runs at most (src/cli/hook.ts). The call itself:
//   - turns every hook off (--settings disableAllHooks) and Vitrine's hooks
//     also return at once when VITRINE_CLASSIFIER is set, so it cannot recurse;
//   - saves no session (--no-session-persistence) and runs from an empty temp
//     folder with its own session id; a board row with that id, if a sync saw
//     the run while it was alive, is removed afterwards;
//   - has no tools, no MCP servers, no skills, no CLAUDE.md and a short system
//     prompt, so it costs a few hundred tokens.
// Anything that goes wrong leaves the type unset.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppSettings } from '../shared/types.ts';
import { claudeChildEnv } from './claude-env.ts';
import type { Db } from './db.ts';
import { homeDir } from './paths.ts';
import { sessionRemovedAt } from './removed.ts';
import * as t from './schema.ts';
import { ensureSession, setTaskType } from './store.ts';
import { TASK_TYPE_DEFS, TASK_TYPE_NAMES } from './task-types.ts';

/** Set in the classifier's environment; Vitrine's hooks return at once when they see it. */
export const CLASSIFIER_ENV = 'VITRINE_CLASSIFIER';

/** Set in the helper's environment (src/core/agent/): the hooks return at once on it too. */
export const HELPER_ENV = 'VITRINE_HELPER';

/** Set for the copy of a session that answers an Ask (src/server/ask.ts): nothing records it. */
export const ASK_ENV = 'VITRINE_ASK';

const DEFAULT_MODEL = 'haiku';
const PROMPT_MAX = 2000;
const TIMEOUT_MS = 90_000;

/** The model: $VITRINE_CLASSIFIER_MODEL, then classifierModel in data/config.json, then haiku. "off" turns it off. */
export function classifierModel(): string {
  const fromEnv = process.env.VITRINE_CLASSIFIER_MODEL?.trim();
  if (fromEnv) return fromEnv;
  try {
    const config: unknown = JSON.parse(readFileSync(join(homeDir(), 'config.json'), 'utf8'));
    if (config && typeof config === 'object') {
      const model = (config as Record<string, unknown>).classifierModel;
      if (typeof model === 'string' && model.trim()) return model.trim();
    }
  } catch {
    // no config: the default
  }
  return DEFAULT_MODEL;
}

/**
 * Why the classifier does not run, or null when it does: the model "off" ($VITRINE_CLASSIFIER_MODEL
 * or data/config.json, as install.sh saves it) keeps it off whatever the setting says; else the
 * `classifier` setting (on by default) decides.
 */
export function classifierOff(settings: Pick<AppSettings, 'classifier'>): string | null {
  if (classifierModel() === 'off') return 'off (VITRINE_CLASSIFIER_MODEL=off)';
  if (settings.classifier === false) return 'off (the classifier setting: Settings, Sessions)';
  return null;
}

/** The claude command: $VITRINE_CLAUDE_BIN (tests point it at a stub), else claude on PATH. */
export function claudeBinary(): string | null {
  const given = process.env.VITRINE_CLAUDE_BIN;
  if (given) return existsSync(given) ? given : null;
  return Bun.which('claude');
}

/**
 * True for a prompt worth classifying: not a slash command, not text Claude
 * Code adds on its own (it starts with a tag), and more than a word or two.
 */
export function isRealPrompt(prompt: string): boolean {
  const text = prompt.trim();
  if (!text || text.startsWith('/') || text.startsWith('<') || text.startsWith('!')) return false;
  return text.length >= 12 && text.split(/\s+/).length >= 3;
}

export function systemPrompt(): string {
  const lines = TASK_TYPE_DEFS.map((d) => `${d.name}: ${d.description}`);
  return [
    'You label the first message a developer sent to a coding agent with the kind of work it asks for.',
    'Answer with exactly one word from this list, nothing else:',
    ...lines,
    'none: a quick question, a greeting, chat, or nothing above fits',
    'A message that reports something broken or wrong is bugfix, even when it names a feature.',
  ].join('\n');
}

/** The type named by the model's answer, 'none', or null when the answer names nothing. */
export function parseVerdict(answer: string): string | null {
  const word = answer
    .trim()
    .toLowerCase()
    .match(/[a-z]+/)?.[0];
  if (!word) return null;
  if (word === 'none') return 'none';
  return TASK_TYPE_NAMES.includes(word) ? word : null;
}

export interface Classified {
  /** The type set, or null (none fits, or the call failed). */
  type: string | null;
  /** The model's word: a type, 'none', or null when it gave none. */
  verdict: string | null;
  model: string;
  ms: number;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** The session id the call ran under. */
  callSession: string;
  error: string | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The environment of the call: the user's own, without this session's markers (claude-env.ts). */
function callEnv(): Record<string, string> {
  return claudeChildEnv(process.env, {
    [CLASSIFIER_ENV]: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    MAX_THINKING_TOKENS: '0',
  });
}

/** Runs the model on a prompt. Never throws: failures come back in `error`. */
export async function runClassifier(
  prompt: string,
  { model = classifierModel(), claude = claudeBinary(), timeoutMs = TIMEOUT_MS } = {},
): Promise<Omit<Classified, 'type'>> {
  const callSession = randomUUID();
  const started = Date.now();
  const result = (fields: Partial<Omit<Classified, 'type'>>): Omit<Classified, 'type'> => ({
    verdict: null,
    model,
    ms: Date.now() - started,
    costUsd: null,
    inputTokens: null,
    outputTokens: null,
    callSession,
    error: null,
    ...fields,
  });
  if (!claude) return result({ error: 'no claude command on PATH' });
  const cwd = join(tmpdir(), 'vitrine-classifier');
  try {
    mkdirSync(cwd, { recursive: true });
    const proc = Bun.spawn(
      [
        claude,
        '-p',
        '--model',
        model,
        '--output-format',
        'json',
        '--no-session-persistence',
        '--session-id',
        callSession,
        '--settings',
        '{"disableAllHooks":true}',
        '--strict-mcp-config',
        '--tools',
        '',
        '--disallowedTools',
        'mcp__*',
        '--disable-slash-commands',
        '--max-turns',
        '1',
        '--system-prompt',
        systemPrompt(),
      ],
      {
        cwd,
        env: callEnv(),
        stdin: Buffer.from(prompt.slice(0, PROMPT_MAX)),
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    const timer = setTimeout(() => proc.kill(), timeoutMs);
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timer);
    let parsed: Record<string, unknown> = {};
    try {
      const value: unknown = JSON.parse(out);
      if (value && typeof value === 'object') parsed = value as Record<string, unknown>;
    } catch {
      // not JSON: an error message
    }
    const usage =
      parsed.usage && typeof parsed.usage === 'object'
        ? (parsed.usage as Record<string, unknown>)
        : {};
    const inputTokens =
      (num(usage.input_tokens) ?? 0) +
      (num(usage.cache_creation_input_tokens) ?? 0) +
      (num(usage.cache_read_input_tokens) ?? 0);
    const answer = typeof parsed.result === 'string' ? parsed.result : '';
    const failed = code !== 0 || parsed.is_error === true;
    return result({
      verdict: failed ? null : parseVerdict(answer),
      costUsd: num(parsed.total_cost_usd),
      inputTokens: parsed.usage ? inputTokens : null,
      outputTokens: num(usage.output_tokens),
      error: failed ? (answer || err || out).trim().slice(0, 300) || `exit ${code}` : null,
    });
  } catch (error) {
    return result({ error: error instanceof Error ? error.message : String(error) });
  }
}

/** Removes a board row the classifier's own run may have left (see the top of this file). */
export function forgetCallSession(db: Db, callSession: string): void {
  db.delete(t.sessions).where(eq(t.sessions.id, callSession)).run();
}

/**
 * Classifies a session from its first prompt and sets its type as the
 * classifier: a type when one fits, no type (left alone) when the model says
 * none fits. A failed call sets nothing. A type the agent or owner chose is
 * kept (setTaskType ranks them).
 */
export async function classifySession(
  db: Db,
  sessionId: string,
  prompt: string,
  { cwd = null, ...options }: { cwd?: string | null } & Parameters<typeof runClassifier>[1] = {},
): Promise<Classified> {
  const run = await runClassifier(prompt, options);
  try {
    forgetCallSession(db, run.callSession);
  } catch {
    // nothing to forget
  }
  let type: string | null = null;
  if (run.verdict) {
    type = run.verdict === 'none' ? null : run.verdict;
    // A session removed for good meanwhile stays gone.
    if (sessionRemovedAt(db, sessionId) === null) ensureSession(db, sessionId, { cwd });
    if (setTaskType(db, sessionId, type, 'classifier') !== 'set') type = null;
  }
  return { ...run, type };
}
