// `vitrine hook EVENT`: what the hooks install.sh adds to Claude Code run,
// with the hook's JSON on stdin. Each one is cheap, blocks nothing and always
// exits 0; what it has to say goes back as additionalContext:
//   session-start  a typed session's short card (after compaction too)
//   prompt         starts the classifier on the first real prompt, detached
//   post-tool      a reminder, once per target, to record a change made
//                  outside version control
// The next prompt or tool call after the classifier finished says once which
// type it chose.
// `vitrine classify` is the detached classifier run; `vitrine hooks` adds the
// hooks to settings.json, or removes them.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { briefCard, buildCard } from '../core/card.ts';
import {
  CLASSIFIER_ENV,
  classifierModel,
  classifySession,
  claudeBinary,
  isRealPrompt,
} from '../core/classify.ts';
import { open } from '../core/db.ts';
import { claudeDir, homeDir } from '../core/paths.ts';
import { getSession } from '../core/store.ts';
import { taskTypeDef } from '../core/task-types.ts';
import { type Notice, notices, ruleContext } from '../hooks/rules.ts';
import {
  editSettingsFile,
  installedHooks,
  installHooks,
  SettingsError,
  uninstallHooks,
} from '../hooks/settings.ts';
import {
  claim,
  claimNotice,
  hooksDir,
  pruneStates,
  readState,
  writeState,
} from '../hooks/state.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { sessionId } from './common.ts';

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

/** The command that runs this same vitrine: the binary, or bun with the script. */
export function selfCommand(): string[] {
  const compiled = Bun.main.startsWith('/$bunfs') || Bun.main.startsWith('B:\\~BUN');
  return compiled ? [process.execPath] : [process.execPath, Bun.main];
}

// --------------------------------------------------------------- the events

function sessionStart(data: Data): string | null {
  const sid = str(data.session_id);
  if (!usableId(sid)) return null;
  if (data.source === 'startup') pruneStates();
  const db = open();
  if (!getSession(db, sid)?.taskType) return null;
  return briefCard(buildCard(db, sid));
}

/**
 * The type the classifier chose, said once, on the first prompt or tool call
 * after it finished; null when there is nothing (new) to say.
 */
function pendingAnnouncement(sid: string): string | null {
  if (readState(sid, 'announced') !== null) return null;
  const classified = readState(sid, 'classified.json');
  if (classified === null || !claim(sid, 'announced')) return null;
  return announcement(sid, classified);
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

function prompt(data: Data): string | null {
  const sid = str(data.session_id);
  if (!usableId(sid) || str(data.agent_id)) return null;
  if (readState(sid, 'classify') !== null) return pendingAnnouncement(sid);
  const text = str(data.prompt) ?? '';
  if (!isRealPrompt(text) || classifierModel() === 'off' || !claudeBinary()) return null;
  const session = getSession(open(), sid);
  if (session?.taskType || session?.taskTypeBy) {
    claim(sid, 'classify', 'typed already');
    return null;
  }
  if (!claim(sid, 'classify', JSON.stringify({ at: Date.now() }))) return null;
  writeState(sid, 'prompt.txt', text.slice(0, 4000));
  const cwd = str(data.cwd);
  const args = [...selfCommand(), 'classify', '--session', sid, ...(cwd ? ['--cwd', cwd] : [])];
  const child = spawn(args[0] ?? 'vitrine', args.slice(1), {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.on('error', (error) => logError('classify', error));
  child.unref();
  return null;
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

function postTool(data: Data): string | null {
  const sid = str(data.session_id);
  if (!usableId(sid)) return null;
  const ctx = ruleContext(
    str(data.cwd) ?? process.cwd(),
    claudeDir(),
    homeDir(),
    str(data.scratchpad_dir),
  );
  const fresh = notices(data, ctx).filter((n) => claimNotice(sid, n));
  // A subagent's context is not the session's: the type is told to the main conversation.
  const told = str(data.agent_id) ? null : pendingAnnouncement(sid);
  const said = [told, fresh.length > 0 ? reminder(fresh) : null];
  return said.filter(Boolean).join('\n') || null;
}

const EVENTS: Record<string, { name: string; run: (data: Data) => string | null }> = {
  'session-start': { name: 'SessionStart', run: sessionStart },
  prompt: { name: 'UserPromptSubmit', run: prompt },
  'post-tool': { name: 'PostToolUse', run: postTool },
};

async function hook(input: Input): Promise<void> {
  const event = input.str('event') ?? '';
  // The classifier's own claude run, or anything it starts: never.
  if (process.env[CLASSIFIER_ENV]) return;
  const handler = EVENTS[event];
  if (!handler) return;
  try {
    const raw = await Bun.stdin.text();
    const data: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const context = handler.run(data as Data);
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
  writeState(sid, 'classified.json', `${JSON.stringify({ ...result, at: Date.now() })}\n`);
  const cost = result.costUsd === null ? '' : `, $${result.costUsd.toFixed(4)}`;
  const tokens =
    result.inputTokens === null ? '' : `, ${result.inputTokens} in / ${result.outputTokens} out`;
  console.log(
    `${result.error ? `failed: ${result.error}` : `verdict: ${result.verdict ?? 'unreadable'}`} ` +
      `(type ${result.type ?? 'unset'}, ${result.model}, ${result.ms} ms${cost}${tokens})`,
  );
}

// -------------------------------------------------------------------- hooks

function hooksCommand(input: Input): void {
  const action = input.str('action') ?? 'show';
  const file = input.str('settings') ?? join(claudeDir(), 'settings.json');
  try {
    if (action === 'show') {
      const events = existsSync(file) ? installedHooks(readFileSync(file, 'utf8')) : [];
      console.log(
        events.length > 0
          ? `installed in ${file}: ${events.join(', ')}`
          : `not installed in ${file}`,
      );
      return;
    }
    const bin = input.str('bin') ?? Bun.which('vitrine') ?? process.execPath;
    const edit = action === 'install' ? (t: string) => installHooks(t, bin) : uninstallHooks;
    const result = editSettingsFile(file, edit, { dryRun: input.flag('dry-run') });
    const backup = result.backup ? ` (copy of the old one: ${result.backup})` : '';
    console.log(`${result.changed ? 'changed' : 'unchanged'}: ${file}${backup}`);
  } catch (error) {
    if (error instanceof SettingsError) die(`hooks: ${file}: ${error.message}`, 1);
    throw error;
  }
}

export const HOOK: CommandSpec[] = [
  {
    name: 'hooks',
    group: 'run',
    summary: "Add Vitrine's hooks to Claude Code's settings.json, or remove them",
    details: [
      'install.sh runs this. Three command hooks call `vitrine hook`: SessionStart (a typed ' +
        "session's card, also after compaction), UserPromptSubmit (the task-type classifier " +
        'on the first real prompt) and PostToolUse on Bash, file edits and MCP tools (a ' +
        'reminder to record changes outside version control). The marker is the command text ' +
        'itself: installing again changes nothing, uninstall removes only these. Formatting ' +
        'and every other setting stay; the first change keeps settings.json.vitrine-backup.',
    ],
    args: [
      {
        name: 'action',
        count: '?',
        help: 'install, uninstall or show (default: show)',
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
    ],
    examples: ['vitrine hooks', 'vitrine hooks install --bin ~/.local/bin/vitrine'],
    run: (input) => {
      const action = input.str('action') ?? 'show';
      if (!['install', 'uninstall', 'show'].includes(action)) {
        die('hooks: install, uninstall or show');
      }
      hooksCommand(input);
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
    args: [{ name: 'event', help: 'session-start, prompt or post-tool' }],
    run: hook,
  },
  {
    name: 'classify',
    group: 'run',
    summary: "Pick the session's task type from a prompt with a small model",
    details: [
      'The prompt hook runs it detached on the first real prompt. It calls `claude -p` with ' +
        'the model from $VITRINE_CLASSIFIER_MODEL or classifierModel in data/config.json ' +
        '(default haiku; off turns the classifier off), no tools, no hooks and no saved ' +
        'session, and sets the type as the classifier, which never overrides the agent or ' +
        'the owner.',
    ],
    session: true,
    args: [{ name: 'text', count: '?', help: 'the prompt (default: the one the hook saved)' }],
    options: [{ name: 'cwd', type: 'string', help: "the session's folder, for a new session row" }],
    run: classify,
  },
];
