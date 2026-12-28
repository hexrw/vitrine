// One turn of a Claude conversation through the Agent SDK, pointed at the machine's own claude
// (claude.ts), with tools that run in this process. The helper (src/server/helper/) and the master
// agent (src/server/master/) are its users: one turn per owner message, resumed by session id, the
// claude process closed when the answer ends. Everything that differs between uses is in TurnOptions, so a full chat view could drive a
// session the same way with other options.
//
// The lean set-up keeps the context small and the owner's own set-up out: no setting sources (no
// CLAUDE.md, hooks, plugins, skills or permission rules of the user or a project), a system prompt
// of its own instead of Claude Code's, no built-in tools, only the given ones, MCP servers only
// from here (strictMcpConfig), auto memory and claude.ai connectors off, and permissions that deny
// anything not allowed (dontAsk). The SDK loads on first use, so the command and the hooks never
// parse it.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import type { ZodRawShape, z } from 'zod';
import { HELPER_ENV } from '../classify.ts';
import { claudeChildEnv } from '../claude-env.ts';
import { type LimitInfo, limitInfoOf } from './limits.ts';

type SdkModule = typeof import('@anthropic-ai/claude-agent-sdk');

/** What the driver uses of the SDK: the real module, or a fake in tests. */
export interface AgentSdk {
  query: SdkModule['query'];
  tool: SdkModule['tool'];
  createSdkMcpServer: SdkModule['createSdkMcpServer'];
}

export const loadSdk = (): Promise<AgentSdk> => import('@anthropic-ai/claude-agent-sdk');

/** A tool the model may call; `run` answers with a small JSON value, or throws ToolRefusal. */
export interface AgentTool<S extends ZodRawShape = ZodRawShape> {
  name: string;
  description: string;
  input: S;
  /** Reads only: Claude may call it alongside others. */
  readOnly: boolean;
  run(args: z.infer<z.ZodObject<S>>): Promise<unknown>;
}

/** A tool declines (bad input, not allowed): the model reads the message and tells the owner. */
export class ToolRefusal extends Error {}

export type TurnEvent =
  | { t: 'session'; id: string }
  | { t: 'text'; text: string }
  | { t: 'tool'; name: string; input: unknown }
  /** A rate_limit_event (limits.ts, limitInfoOf): the status, the window and its share used. */
  | ({ t: 'limit' } & LimitInfo)
  | {
      t: 'result';
      ok: boolean;
      /** success, or why it stopped early (error_max_turns, error_during_execution...). */
      subtype: string;
      text: string;
      errors: string[];
      /** The session's running total, list price; a resumed session's includes earlier turns. */
      totalCostUsd: number | null;
      inputTokens: number | null;
      outputTokens: number | null;
      turns: number | null;
    };

export interface TurnOptions {
  sdk: AgentSdk;
  /** The claude to run. */
  claude: string;
  cwd: string;
  prompt: string;
  /** The Claude session to continue; null starts one. */
  resume: string | null;
  systemPrompt: string;
  /** A Claude Code model alias or name. */
  model: string;
  effort?: 'low' | 'medium' | 'high';
  /** The MCP server's name: tools are mcp__<name>__<tool> to Claude. */
  server: string;
  tools: AgentTool[];
  /**
   * This turn's tools, by name, when not every one of `tools`: the others are neither offered nor
   * allowed (a turn the owner did not start gets fewer). Absent: all of them.
   */
  only?: readonly string[];
  /**
   * The turn reads files itself: Claude Code's own Read, Glob and Grep and none of its other
   * tools, in `cwd` and `folders` and the single `files`, never what `never` names (Claude Code's
   * path patterns). Anything else is refused, as everything not allowed is. Absent: no built-in
   * tool at all.
   */
  reads?: { folders: readonly string[]; files: readonly string[]; never: readonly string[] };
  maxTurns: number;
  maxBudgetUsd: number;
  /**
   * The session's title. Given, Claude Code skips the title it would otherwise ask a model for, a
   * second request carrying the prompt. Absent: Claude Code makes one.
   */
  title?: string;
  /**
   * A short turn the owner waits on: claude starts with an application's scheduling
   * (foregroundSpawn), not in the background state the server's launchd job hands every process it
   * starts, and a turn with no tools gets no MCP server, whose start is a round trip through this
   * process before the model is asked. Absent: as for every other turn.
   */
  quick?: boolean;
  env: Record<string, string>;
  /** Claude Code's standard error, for the log. */
  stderr?: (text: string) => void;
}

export interface Turn extends AsyncIterable<TurnEvent> {
  /** Stops the answer; a `result` (not ok) still follows. */
  interrupt(): Promise<void>;
  /** Ends the claude process. */
  close(): void;
}

/**
 * The claude process's environment (the SDK replaces, never merges): this one's, as claude-env.ts
 * builds it for every claude Vitrine starts, plus the helper's own switches. An API key given here
 * is used; otherwise claude uses the machine's login.
 */
export function agentEnv(
  base: Record<string, string | undefined> = process.env,
  apiKey?: string | null,
): Record<string, string> {
  return claudeChildEnv(base, {
    [HELPER_ENV]: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
    ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}),
  });
}

/** macOS's command that starts a program under other scheduling policies, taskpolicy(8). */
export const TASKPOLICY = '/usr/sbin/taskpolicy';

/**
 * How to start claude with an application's scheduling: through `taskpolicy -a`. It matters only
 * on an install whose server job is still of ProcessType Background (install.sh wrote that before
 * it wrote Standard; the next install rewrites the job): every process such a server starts
 * inherits that state, which neither setpriority nor `taskpolicy -B` lifts, so a claude runs only
 * when the efficiency cores have nothing else to do and on a busy machine one short turn takes 20 s
 * or more where it takes 2. Under Standard it changes nothing. Null without taskpolicy (not
 * macOS): claude starts as the SDK starts it.
 */
export function foregroundSpawn(
  stderr?: (text: string) => void,
  taskpolicy: string | null = process.platform === 'darwin' && existsSync(TASKPOLICY)
    ? TASKPOLICY
    : null,
): ((o: SpawnOptions) => SpawnedProcess) | null {
  if (!taskpolicy) return null;
  return ({ command, args, cwd, env, signal }) => {
    // taskpolicy runs claude in its own place (exec): the process is claude's, as the SDK expects.
    const child = spawn(taskpolicy, ['-a', command, ...args], {
      cwd,
      env,
      signal,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stderr.on('data', (chunk: Buffer) => stderr?.(chunk.toString('utf8')));
    return child;
  };
}

/** The built-in tools a turn with `reads` gets. */
export const READ_TOOLS = ['Read', 'Glob', 'Grep'];

/** A permission rule for an absolute path or pattern: Claude Code writes those with two slashes. */
const readRule = (path: string): string => `Read(/${path})`;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The tool's own name from Claude's (mcp__vitrine__find_sessions). */
const toolName = (name: string, server: string) =>
  name.startsWith(`mcp__${server}__`) ? name.slice(`mcp__${server}__`.length) : name;

/** What an SDK message means for the caller; null for the many it does not need. */
export function turnEvent(message: unknown, server: string): TurnEvent[] {
  if (!message || typeof message !== 'object') return [];
  const m = message as Record<string, unknown>;
  switch (m.type) {
    case 'system':
      return m.subtype === 'init' && typeof m.session_id === 'string'
        ? [{ t: 'session', id: m.session_id }]
        : [];
    case 'stream_event': {
      if (m.parent_tool_use_id) return [];
      const e = m.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
      if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) {
        return [{ t: 'text', text: e.delta.text }];
      }
      return [];
    }
    case 'assistant': {
      const content = (m.message as { content?: unknown } | undefined)?.content;
      if (!Array.isArray(content)) return [];
      return content
        .filter(
          (b): b is { type: 'tool_use'; name: string; input: unknown } =>
            !!b && typeof b === 'object' && b.type === 'tool_use' && typeof b.name === 'string',
        )
        .map((b) => ({ t: 'tool', name: toolName(b.name, server), input: b.input }));
    }
    case 'rate_limit_event': {
      // resetsAt in seconds since the epoch, as Claude Code sends it; milliseconds pass as they are.
      const info = limitInfoOf(m.rate_limit_info);
      return info ? [{ t: 'limit', ...info }] : [];
    }
    case 'result': {
      const usage = (m.usage ?? {}) as Record<string, unknown>;
      const input =
        (num(usage.input_tokens) ?? 0) +
        (num(usage.cache_creation_input_tokens) ?? 0) +
        (num(usage.cache_read_input_tokens) ?? 0);
      return [
        {
          t: 'result',
          ok: m.subtype === 'success' && m.is_error !== true,
          subtype: String(m.subtype ?? 'unknown'),
          text: typeof m.result === 'string' ? m.result : '',
          errors: Array.isArray(m.errors)
            ? m.errors.filter((e): e is string => typeof e === 'string')
            : [],
          totalCostUsd: num(m.total_cost_usd),
          inputTokens: m.usage ? input : null,
          outputTokens: num(usage.output_tokens),
          turns: num(m.num_turns),
        },
      ];
    }
    default:
      return [];
  }
}

/**
 * Who hears of every turn's open Query and its rate-limit events, whichever service runs it: the
 * plan limits (src/server/limits.ts), which ask the Query while its claude runs anyway.
 */
export interface TurnWatcher {
  /**
   * The turn's claude has started (its init message); `query` answers control requests until the
   * turn ends. `apiKey`: the turn runs on an Anthropic API key, not the machine's login.
   */
  opened?(query: object, turn: { apiKey: boolean }): void;
  limit?(event: LimitInfo): void;
}

let watcher: TurnWatcher | null = null;

/** Sets the one watcher (null: none); the server sets it as it starts. */
export function watchTurns(next: TurnWatcher | null): void {
  watcher = next;
}

/** A watcher's failure never reaches the turn. */
function tell(fn: () => void): void {
  try {
    fn();
  } catch (error) {
    console.error('vitrine: a turn watcher failed:', error);
  }
}

/** Starts one turn: the prompt goes in, events come out until the result. */
export function startTurn(o: TurnOptions): Turn {
  const only = o.only ? new Set(o.only) : null;
  const tools = only ? o.tools.filter((t) => only.has(t.name)) : o.tools;
  const server = o.sdk.createSdkMcpServer({
    name: o.server,
    version: '1',
    alwaysLoad: true,
    tools: tools.map((t) =>
      o.sdk.tool(
        t.name,
        t.description,
        t.input,
        async (args) => {
          try {
            const value = await t.run(args as never);
            return { content: [{ type: 'text', text: JSON.stringify(value) }] };
          } catch (error) {
            const text =
              error instanceof ToolRefusal
                ? error.message
                : `failed: ${error instanceof Error ? error.message : String(error)}`;
            return { content: [{ type: 'text', text }], isError: true };
          }
        },
        { annotations: { readOnlyHint: t.readOnly } },
      ),
    ),
  });

  // Streaming input, so interrupt() works: the message, then the input stays open until the
  // result arrives; its end lets claude exit.
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  async function* input() {
    yield {
      type: 'user' as const,
      message: { role: 'user' as const, content: o.prompt },
      parent_tool_use_id: null,
    };
    await finished;
  }

  const spawnClaude = o.quick ? foregroundSpawn(o.stderr) : null;
  const reads = o.reads;
  const q = o.sdk.query({
    prompt: input(),
    options: {
      pathToClaudeCodeExecutable: o.claude,
      cwd: o.cwd,
      env: o.env,
      model: o.model,
      effort: o.effort ?? 'low',
      systemPrompt: o.systemPrompt,
      settingSources: [],
      // A turn that reads keeps Claude Code's bundled skills: /doctor prompt-audit is one.
      ...(reads
        ? {
            tools: READ_TOOLS,
            additionalDirectories: [...reads.folders],
            disallowedTools: reads.never.map(readRule),
          }
        : { tools: [], skills: [] }),
      // A quick turn with no tools has no server: its start is a round trip through this process.
      mcpServers: (o.quick || reads) && tools.length === 0 ? {} : { [o.server]: server },
      strictMcpConfig: true,
      allowedTools: [
        ...tools.map((t) => `mcp__${o.server}__${t.name}`),
        ...(reads?.files ?? []).map(readRule),
      ],
      permissionMode: 'dontAsk',
      includePartialMessages: true,
      maxTurns: o.maxTurns,
      maxBudgetUsd: o.maxBudgetUsd,
      ...(o.title ? { title: o.title } : {}),
      ...(o.resume ? { resume: o.resume } : {}),
      ...(o.stderr ? { stderr: o.stderr } : {}),
      ...(spawnClaude ? { spawnClaudeCodeProcess: spawnClaude } : {}),
    },
  });

  let opened = false;
  return {
    async *[Symbol.asyncIterator]() {
      try {
        for await (const message of q) {
          for (const event of turnEvent(message, o.server)) {
            if (event.t === 'session' && !opened) {
              opened = true;
              const apiKey = !!o.env.ANTHROPIC_API_KEY;
              tell(() => watcher?.opened?.(q, { apiKey }));
            } else if (event.t === 'limit') {
              const { t: _t, ...info } = event;
              tell(() => watcher?.limit?.(info));
            }
            yield event;
            if (event.t === 'result') finish();
          }
        }
      } finally {
        finish();
        q.close();
      }
    },
    async interrupt() {
      try {
        await q.interrupt();
      } catch {
        // already ended
      }
    },
    close() {
      finish();
      q.close();
    },
  };
}
