// Builders for transcript lines modelled on Claude Code 2.1.33x, trimmed to
// the fields that matter, for tests/transcript.test.ts and tests/activity.test.ts.

export const T0 = Date.UTC(2026, 10, 30, 10, 0);
export const at = (minute: number) => new Date(T0 + minute * 60_000).toISOString();

export interface Where {
  sessionId: string;
  cwd: string;
  branch?: string;
  sidechain?: boolean;
}

export function lines(where: Where) {
  const branch = where.branch ?? 'feat/SHOP-42-cart';
  const common = (minute: number) => ({
    parentUuid: null,
    isSidechain: where.sidechain ?? false,
    userType: 'external',
    entrypoint: 'cli',
    cwd: where.cwd,
    sessionId: where.sessionId,
    version: '2.1.330',
    gitBranch: branch,
    uuid: `u-${minute}`,
    timestamp: at(minute),
  });
  const typed = (minute: number, content: unknown, extra: Record<string, unknown> = {}) => ({
    ...common(minute),
    type: 'user',
    promptId: 'p1',
    message: { role: 'user', content },
    origin: { kind: 'human' },
    promptSource: 'typed',
    ...extra,
  });
  const assistant = (
    minute: number,
    msgId: string,
    block: Record<string, unknown>,
    { model = 'claude-opus-5-5', usage = { input_tokens: 2, output_tokens: 10 } as Usage } = {},
  ) => ({
    parentUuid: 'x',
    isSidechain: where.sidechain ?? false,
    message: {
      model,
      id: msgId,
      type: 'message',
      role: 'assistant',
      content: [block],
      stop_reason: null,
      usage,
    },
    requestId: 'req_1',
    type: 'assistant',
    uuid: `a-${minute}`,
    timestamp: at(minute),
    cwd: where.cwd,
    sessionId: where.sessionId,
    gitBranch: branch,
  });
  const said = (
    minute: number,
    msgId: string,
    text: string,
    opts?: { model?: string; usage?: Usage },
  ) => assistant(minute, msgId, { type: 'text', text }, opts);
  const tool = (minute: number, id: string, name: string, input: Record<string, unknown>) =>
    assistant(minute, `msg_${id}`, {
      type: 'tool_use',
      id,
      name,
      input,
      caller: { type: 'direct' },
    });
  const result = (minute: number, id: string, output: string, isError = false) => ({
    ...common(minute),
    type: 'user',
    promptId: 'p1',
    message: {
      role: 'user',
      content: [{ tool_use_id: id, type: 'tool_result', content: output, is_error: isError }],
    },
    toolUseResult: { stdout: output, stderr: '', interrupted: false, isImage: false },
    sourceToolAssistantUUID: 'a',
  });
  const queued = (minute: number, prompt: string) => ({
    ...common(minute),
    type: 'attachment',
    attachment: {
      type: 'queued_command',
      prompt,
      commandMode: 'prompt',
      origin: { kind: 'human' },
      timestamp: at(minute),
    },
  });
  const notification = (minute: number) =>
    typed(minute, '<task-notification> <task-id>b1</task-id> done </task-notification>', {
      origin: { kind: 'task-notification' },
      promptSource: 'system',
    });
  const turn = (minute: number, ms: number) => ({
    ...common(minute),
    type: 'system',
    subtype: 'turn_duration',
    durationMs: ms,
  });
  const apiRequest = (minute: number) => ({
    type: 'api-request',
    id: `r-${minute}`,
    sessionId: where.sessionId,
    timestamp: at(minute),
    params: { messages: [{ role: 'user', content: 'x'.repeat(4000) }] },
  });
  /** A tool result as Claude Code writes it, with the fields a decision or a structured result adds. */
  const answer = (
    minute: number,
    id: string,
    output: string,
    {
      isError = false,
      toolUseResult,
      permissionDecision,
      toolDenialKind,
    }: {
      isError?: boolean;
      toolUseResult?: unknown;
      permissionDecision?: Record<string, unknown>;
      toolDenialKind?: string;
    } = {},
  ) => ({
    ...common(minute),
    type: 'user',
    promptId: 'p1',
    message: {
      role: 'user',
      content: [{ tool_use_id: id, type: 'tool_result', content: output, is_error: isError }],
    },
    toolUseResult: toolUseResult ?? (isError ? `Error: ${output}` : output),
    ...(permissionDecision ? { permissionDecision } : {}),
    ...(toolDenialKind ? { toolDenialKind } : {}),
    sourceToolAssistantUUID: 'a',
  });
  /** The person pressed Esc: Claude Code writes this as a user line of its own. */
  const interrupt = (minute: number, forTool = false) => ({
    ...common(minute),
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          type: 'text',
          text: forTool
            ? '[Request interrupted by user for tool use]'
            : '[Request interrupted by user]',
        },
      ],
    },
  });
  return {
    common,
    typed,
    assistant,
    said,
    tool,
    result,
    answer,
    interrupt,
    queued,
    notification,
    turn,
    apiRequest,
  };
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

/** The text Claude Code sends back when the person refuses a tool call and says why. */
export const refused = (said: string) =>
  `The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n${said}`;

export const jsonl = (values: unknown[]) => values.map((v) => `${JSON.stringify(v)}\n`).join('');
