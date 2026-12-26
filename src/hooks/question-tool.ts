// Vitrine's question tool in Claude Code (docs/questions.md): the user-scope MCP entry that starts
// `vitrine mcp` for every session (kept while the question tool or Composio is on: it also relays
// Composio's apps' tools, docs/composio.md), added and removed through Claude Code's own command (`claude
// mcp add --scope user`, `claude mcp remove`) rather than by editing its file, and read back from
// that file (`.claude.json`) to know whether it is there and matches; and the PreToolUse refusal
// of Claude Code's own question tool while questionToolOnly is on.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { claudeBinary } from '../core/classify.ts';
import { claudeChildEnv, isDefaultClaudeDir } from '../core/claude-env.ts';
import { runCommand } from '../core/run.ts';

/** The entry's name: its tools reach the model as mcp__vitrine__ask_owner. */
export const MCP_NAME = 'vitrine';

/**
 * Where Claude Code keeps user-scope MCP servers: .claude.json in its config folder, else home.
 * A CLAUDE_CONFIG_DIR that names the default folder counts as none: Claude Code would then keep a
 * second .claude.json inside ~/.claude, which a session started without the variable (a terminal,
 * a hosted session: src/core/claude-env.ts) never reads.
 */
export function claudeJsonPath(env: Record<string, string | undefined> = process.env): string {
  const home = env.HOME || homedir();
  const dir = env.CLAUDE_CONFIG_DIR;
  return dir && !isDefaultClaudeDir(dir, home)
    ? join(dir, '.claude.json')
    : join(home, '.claude.json');
}

export interface McpEntry {
  command: string;
  args: string[];
}

/** The user-scope entry named MCP_NAME as Claude Code stored it; null when there is none. */
export function readMcpEntry(path = claudeJsonPath()): McpEntry | null {
  if (!existsSync(path)) return null;
  let root: unknown;
  try {
    root = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  const servers = (root as { mcpServers?: Record<string, unknown> } | null)?.mcpServers;
  const entry = servers?.[MCP_NAME] as { command?: unknown; args?: unknown } | undefined;
  if (!entry || typeof entry.command !== 'string') return null;
  const args = Array.isArray(entry.args) ? entry.args.filter((a) => typeof a === 'string') : [];
  return { command: entry.command, args };
}

/** Whether an entry starts `bin mcp`. */
export const entryMatches = (entry: McpEntry | null, bin: string): boolean =>
  entry !== null && entry.command === bin && entry.args.length === 1 && entry.args[0] === 'mcp';

export interface McpSync {
  /** What was done (or, in a dry run, would be): null when the entry was already as wanted. */
  did: 'added' | 'replaced' | 'removed' | null;
  /** Why nothing could be done, when it could not. */
  note: string | null;
}

/**
 * Makes the user-scope entry start `bin mcp` (want) or takes it out (not want), through the
 * `claude` command; nothing when it already is so, which makes installing again a no-op.
 */
export async function syncMcpEntry(
  want: boolean,
  bin: string,
  { dryRun = false, claude = claudeBinary() } = {},
): Promise<McpSync> {
  const entry = readMcpEntry();
  if (want ? entryMatches(entry, bin) : entry === null) return { did: null, note: null };
  const did = !want ? 'removed' : entry ? 'replaced' : 'added';
  if (!claude) {
    const later = '; once Claude Code is installed, run vitrine hooks install';
    return { did: null, note: `no claude command on PATH${want ? later : ''}` };
  }
  if (dryRun) return { did, note: null };
  const run = async (args: string[]) => {
    // With the environment a hosted `claude` gets, so the entry lands in the file sessions read.
    const ran = await runCommand([claude, 'mcp', ...args], {
      timeoutMs: 30_000,
      env: claudeChildEnv(process.env, {}),
    });
    if (ran.code !== 0) {
      throw new Error(`claude mcp ${args[0]} failed: ${(ran.err || ran.out).trim().slice(0, 200)}`);
    }
  };
  try {
    if (entry) await run(['remove', '--scope', 'user', MCP_NAME]);
    if (want) await run(['add', '--scope', 'user', MCP_NAME, '--', bin, 'mcp']);
  } catch (error) {
    return { did: null, note: error instanceof Error ? error.message : String(error) };
  }
  return { did, note: null };
}

/**
 * `vitrine doctor`'s line: the setting, and whether the entry is there and starts `vitrine mcp`.
 * The entry stays while Composio is on (`composio`), for its apps' tools.
 */
export function questionToolLine(
  on: boolean,
  only: boolean,
  entry: McpEntry | null,
  composio = false,
): string {
  const runs =
    entry !== null &&
    entry.args.length === 1 &&
    entry.args[0] === 'mcp' &&
    existsSync(entry.command);
  const tail = only ? "; Claude Code's own question tool refused" : '';
  if (!on) {
    if (composio) {
      return entry
        ? "off; the vitrine MCP server stays registered for Composio's apps"
        : "off; the vitrine MCP server NOT registered for Composio's apps (vitrine hooks install)";
    }
    return entry
      ? 'off; ask_owner still registered (vitrine hooks install takes it out)'
      : 'off (questionTool)';
  }
  if (!entry) return `on; ask_owner NOT registered (vitrine hooks install)${tail}`;
  if (!runs) {
    return `on; ask_owner registered but starts ${entry.command} ${entry.args.join(' ')} (vitrine hooks install)${tail}`;
  }
  return `on; ask_owner registered for every session (user scope, ${entry.command} mcp)${tail}`;
}

/** What the refusal tells the session, in one line. */
export const ASK_REFUSAL =
  'Vitrine: ask the owner with the ask_owner tool instead (it carries descriptions, screenshots ' +
  'and diagrams); without that tool, run vitrine question.';

/** The PreToolUse output that refuses AskUserQuestion with ASK_REFUSAL. */
export const askDenial = (): string =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: ASK_REFUSAL,
    },
  });
