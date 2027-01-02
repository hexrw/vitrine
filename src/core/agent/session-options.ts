// The Agent SDK's options for a hosted session with no terminal (HostedBacking 'chat'): one pure
// function from its record and its start options. Unlike the helper's turns (driver.ts), such a
// session is the owner's own Claude Code: it loads CLAUDE.md, the settings, skills, plugins and
// MCP servers as `claude` in a terminal does, so nothing here narrows what it loads.
import type { Options, PermissionMode, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { checkStartOptions, SDK_NO_BYPASS, StartOptionsError } from '../../shared/start-options.ts';
import type { HostedStartOptions, StartPermissionMode } from '../../shared/types.ts';

// Its words are shared with the page (New session); the daemon and the server read them from here.
export { SDK_NO_BYPASS };

export interface SessionStart {
  /** The hosted record: its folder, and the Claude session to go on with when there is one. */
  record: { cwd: string; claudeSessionId: string | null };
  startOptions: HostedStartOptions | null | undefined;
  /**
   * The child's whole environment: the SDK merges nothing into it. It carries $VITRINE_TERMINAL
   * as a terminal's does, by which the hooks and the command know the session.
   */
  env: Record<string, string>;
  /** The `claude` to run. */
  claude: string;
  /** The model for this start only; absent: Claude Code's own default. */
  model?: string | null;
  /** The first prompt; absent: the session waits for one. */
  prompt?: string | null;
}

export type SessionOptions =
  /** `first`: the message to send as it starts (the SDK takes prompts apart from its options). */
  { ok: true; options: Options; first: SDKUserMessage | null } | { ok: false; why: string };

/** `claude --permission-mode manual` is the SDK's 'default'; the other modes have one name. */
const modeOf = (mode: Exclude<StartPermissionMode, 'bypassPermissions'>): PermissionMode =>
  mode === 'manual' ? 'default' : mode;

export function sessionOptions(start: SessionStart): SessionOptions {
  let chosen: HostedStartOptions;
  try {
    chosen = checkStartOptions(start.startOptions);
  } catch (error) {
    if (!(error instanceof StartOptionsError)) throw error;
    return { ok: false, why: `start options: ${error.message}` };
  }
  const mode = chosen.permissionMode ?? 'manual';
  if (mode === 'bypassPermissions') return { ok: false, why: SDK_NO_BYPASS };
  const prompt = start.prompt?.trim();
  return {
    ok: true,
    options: {
      cwd: start.record.cwd,
      env: { ...start.env },
      pathToClaudeCodeExecutable: start.claude,
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      tools: { type: 'preset', preset: 'claude_code' },
      // Always named: left out, Claude Code picks one as for `claude -p`, which may not ask.
      permissionMode: modeOf(mode),
      includePartialMessages: true,
      // A copy of each file before Claude changes it, as in a terminal: Restore files puts them back.
      enableFileCheckpointing: true,
      ...(start.record.claudeSessionId ? { resume: start.record.claudeSessionId } : {}),
      ...(start.model ? { model: start.model } : {}),
      ...(chosen.effort ? { effort: chosen.effort } : {}),
      ...(chosen.addDirs?.length ? { additionalDirectories: [...chosen.addDirs] } : {}),
    },
    first: prompt
      ? { type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null }
      : null,
  };
}
