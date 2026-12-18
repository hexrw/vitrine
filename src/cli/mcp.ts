// `vitrine mcp`: the stdio MCP server Claude Code starts for a session (docs/questions.md), with
// one tool, ask_owner. It records the session's questions through the same path as `vitrine
// question` (src/core/questions.ts), waits a bounded time for the answers (a setting, at most
// 100 s: Claude Code moves a call still running after two minutes to the background, where its
// result may be lost) with a progress notification every 15 s, and returns the answers or that
// they will arrive as a prompt. The session is the one Claude Code started this process for
// (CLAUDE_CODE_SESSION_ID in its environment), never anything the tool's input says.
//
// JSON-RPC 2.0, one message per line on standard input and output (the MCP stdio transport);
// written here rather than taken from a package, as it needs only these few methods.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { withAskLine } from '../core/access-ask.ts';
import { type Db, open } from '../core/db.ts';
import { RICH_LIMITS as L } from '../core/question-rich.ts';
import {
  ASK_MAX,
  type AskAttachment,
  AskError,
  type AskInput,
  askQuestions,
  outcomeText,
  WAIT_DEFAULT_S,
  WAIT_MAX_S,
  waitForAnswers,
} from '../core/questions.ts';
import { getSettings } from '../core/settings.ts';
import { ensureSession } from '../core/store.ts';
import type { CommandSpec } from './args.ts';
import { checkAsk } from './ask-check.ts';

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const TOOL = 'ask_owner';
const QUESTION_MAX = 2000;
const DEFAULT_MAX = 500;
const PATH_MAX = 1000;

/** Read by the model when it looks for a tool: when to use this one (about 60 words at most). */
export const ASK_DESCRIPTION =
  'Ask the owner a question only they can answer, with what they need to decide without the ' +
  'transcript: a description, options with tips and explanations, screenshots (item ids or ' +
  'files of this folder), Mermaid diagrams, small tables. Say what you do meanwhile. Waits ' +
  'briefly; a later answer arrives as a prompt. Not from a subagent.';

const INSTRUCTIONS =
  'Questions for the owner go through ask_owner (capture first, one decision per question).';

const text = (maxLength: number, description?: string) => ({
  type: 'string',
  maxLength,
  ...(description ? { description } : {}),
});
const attachment = {
  type: 'object',
  description: 'Exactly one of item, path, mermaid, table.',
  properties: {
    item: { type: 'integer', minimum: 1, description: "An item id of this session's page" },
    path: text(PATH_MAX, "A file in this session's folder: image, PDF, text, .mmd or .csv"),
    mermaid: text(L.mermaid, "A Mermaid diagram's source"),
    table: {
      type: 'object',
      properties: {
        columns: { type: 'array', maxItems: L.tableColumns, items: text(L.cell) },
        rows: {
          type: 'array',
          maxItems: L.tableRows,
          items: { type: 'array', maxItems: L.tableColumns, items: text(L.cell) },
        },
      },
      required: ['columns', 'rows'],
      additionalProperties: false,
    },
    title: text(L.title),
  },
  additionalProperties: false,
};

/** The tool's input: up to ASK_MAX questions, every string, count and size limited. */
export const ASK_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: ASK_MAX,
      items: {
        type: 'object',
        properties: {
          question: text(QUESTION_MAX, 'One decision, in a sentence'),
          default: text(DEFAULT_MAX, 'What you do if nobody answers'),
          detail: text(L.detail, 'Context in Markdown'),
          options: {
            type: 'array',
            maxItems: L.options,
            items: {
              type: 'object',
              properties: {
                label: text(L.label),
                tip: text(L.tip, 'One line'),
                explain: text(L.explain, 'Markdown'),
                attachments: { type: 'array', maxItems: L.optionAttachments, items: attachment },
              },
              required: ['label'],
              additionalProperties: false,
            },
          },
          multiple: { type: 'boolean', description: 'Several options may be chosen' },
          options_only: { type: 'boolean', description: 'No answer of their own' },
          attachments: { type: 'array', maxItems: L.attachments, items: attachment },
        },
        required: ['question', 'default'],
        additionalProperties: false,
      },
    },
    looked: {
      type: 'boolean',
      description:
        'You ran vitrine access for this in the last 30 minutes: a question for a login or a tool goes to the owner at once',
    },
  },
  required: ['questions'],
  additionalProperties: false,
} as const;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Input the schema allows, checked again here: a client may not check it. */
class InputError extends Error {}

function fields(value: unknown, name: string, allowed: readonly string[]): Json {
  if (!isObject(value)) throw new InputError(`${name}: expected an object`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new InputError(`${name}: unknown field ${key}`);
  }
  return value;
}

function str(value: unknown, name: string, max: number, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || (required && value.trim() === '')) {
    throw new InputError(`${name}: expected text`);
  }
  if (value.length > max) throw new InputError(`${name}: at most ${max} characters`);
  return value;
}

function list(value: unknown, name: string, max: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InputError(`${name}: expected a list`);
  if (value.length > max) throw new InputError(`${name}: at most ${max}`);
  return value;
}

function attachmentOf(value: unknown, name: string): AskAttachment {
  const a = fields(value, name, ['item', 'path', 'mermaid', 'table', 'title']);
  const given = ['item', 'path', 'mermaid', 'table'].filter((k) => a[k] !== undefined);
  if (given.length !== 1)
    throw new InputError(`${name}: exactly one of item, path, mermaid, table`);
  const title = str(a.title, `${name}.title`, L.title) ?? null;
  if (a.item !== undefined) {
    if (typeof a.item !== 'number' || !Number.isSafeInteger(a.item) || a.item < 1) {
      throw new InputError(`${name}.item: an item id`);
    }
    return { kind: 'item', itemId: a.item, title };
  }
  if (a.path !== undefined) {
    return { kind: 'file', path: str(a.path, `${name}.path`, PATH_MAX, true) ?? '', title };
  }
  if (a.mermaid !== undefined) {
    return {
      kind: 'mermaid',
      source: str(a.mermaid, `${name}.mermaid`, L.mermaid, true) ?? '',
      title,
    };
  }
  const t = fields(a.table, `${name}.table`, ['columns', 'rows']);
  return {
    kind: 'table',
    columns: list(t.columns, `${name}.table.columns`, L.tableColumns) as string[],
    rows: list(t.rows, `${name}.table.rows`, L.tableRows) as string[][],
    title,
  };
}

/** The tool's arguments as questions to ask; InputError says which part does not fit. */
/** The tool's `looked`: the session ran `vitrine access` for this already. */
export function lookedOf(args: unknown): boolean {
  const looked = isObject(args) ? args.looked : undefined;
  if (looked !== undefined && typeof looked !== 'boolean') {
    throw new InputError('looked: true or false');
  }
  return looked === true;
}

export function askInputOf(args: unknown): AskInput[] {
  const body = fields(args, 'input', ['questions', 'looked']);
  const questions = list(body.questions, 'questions', ASK_MAX);
  if (questions.length === 0) throw new InputError('questions: at least one');
  return questions.map((value, n) => {
    const name = `questions[${n}]`;
    const q = fields(value, name, [
      'question',
      'default',
      'detail',
      'options',
      'multiple',
      'options_only',
      'attachments',
    ]);
    const options = list(q.options, `${name}.options`, L.options).map((o, i) => {
      const at = `${name}.options[${i}]`;
      const option = fields(o, at, ['label', 'tip', 'explain', 'attachments']);
      return {
        label: str(option.label, `${at}.label`, L.label, true) ?? '',
        tip: str(option.tip, `${at}.tip`, L.tip) ?? null,
        detail: str(option.explain, `${at}.explain`, L.explain) ?? null,
        attachments: list(option.attachments, `${at}.attachments`, L.optionAttachments).map(
          (a, k) => attachmentOf(a, `${at}.attachments[${k}]`),
        ),
      };
    });
    for (const flag of ['multiple', 'options_only'] as const) {
      if (q[flag] !== undefined && typeof q[flag] !== 'boolean') {
        throw new InputError(`${name}.${flag}: true or false`);
      }
    }
    return {
      text: str(q.question, `${name}.question`, QUESTION_MAX, true) ?? '',
      defaultAction: str(q.default, `${name}.default`, DEFAULT_MAX, true) ?? null,
      detail: str(q.detail, `${name}.detail`, L.detail) ?? null,
      options,
      multiple: q.multiple === true,
      freeText: q.options_only !== true,
      attachments: list(q.attachments, `${name}.attachments`, L.attachments).map((a, k) =>
        attachmentOf(a, `${name}.attachments[${k}]`),
      ),
    };
  });
}

export interface McpIo {
  input: Readable;
  /** Writes one message (a line, without its newline). */
  write: (line: string) => void;
  /** The calling session, from this process's environment. */
  sessionId: string | undefined;
  /** Where relative paths start: the session's folder, as Claude Code starts the server there. */
  cwd: string;
  /** Overrides the questionWaitSeconds setting (tests). */
  waitSeconds?: number;
  progressMs?: number;
  pollMs?: number;
  /** The commands the check as a session asks searches; Vitrine's own by default (tests). */
  commands?: readonly CommandSpec[];
}

const SESSION_ID = /^[\w.-]+$/;

/** Serves MCP over the given lines until the input ends; calls still waiting stop then. */
export async function serveMcp(io: McpIo): Promise<void> {
  let db: Db | null = null;
  const calls = new Map<string | number, AbortController>();
  const pending = new Set<Promise<void>>();
  const send = (message: Json) => io.write(JSON.stringify({ jsonrpc: '2.0', ...message }));
  const reply = (id: unknown, result: Json) => send({ id, result });
  const failure = (id: unknown, code: number, message: string) =>
    send({ id, error: { code, message } });
  const toolText = (id: unknown, text: string, isError = false) =>
    reply(id, { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });

  async function call(id: string | number, params: Json): Promise<void> {
    if (params.name !== TOOL) return failure(id, -32602, `no tool ${String(params.name)}`);
    const sid = io.sessionId;
    if (!sid || !SESSION_ID.test(sid) || /^\.+$/.test(sid)) {
      return toolText(
        id,
        'Refused: this process has no Claude Code session id (CLAUDE_CODE_SESSION_ID), so the ' +
          'question would belong to no session. Ask with vitrine question --session ID instead.',
        true,
      );
    }
    let questions: AskInput[];
    let looked: boolean;
    try {
      questions = askInputOf(params.arguments ?? {});
      looked = lookedOf(params.arguments);
    } catch (error) {
      if (error instanceof InputError) return toolText(id, `Not asked: ${error.message}`, true);
      throw error;
    }
    db ??= open();
    ensureSession(db, sid, { cwd: io.cwd });
    // A question that reads like a missing login or tool: Vitrine looks first (ask-check.ts).
    // One turned back is left out and said; the others are asked as usual.
    const turnedBack: string[] = [];
    const notes: string[] = [];
    const asked: AskInput[] = [];
    for (const q of questions) {
      const checked = await checkAsk(db, sid, q.text, {
        from: 'question',
        looked,
        lookedName: 'looked',
        ...(io.commands ? { commands: io.commands } : {}),
      });
      if (checked && !checked.pass) {
        turnedBack.push(checked.text);
        continue;
      }
      if (checked?.text) notes.push(checked.text);
      const detail = withAskLine(q.detail, checked?.line ?? null);
      asked.push(detail === (q.detail ?? null) ? q : { ...q, detail });
    }
    if (asked.length === 0) return toolText(id, turnedBack.join('\n\n'));
    let records: Awaited<ReturnType<typeof askQuestions>>;
    try {
      records = await askQuestions(db, sid, asked, io.cwd);
    } catch (error) {
      if (error instanceof AskError) return toolText(id, `Not asked: ${error.message}`, true);
      throw error;
    }
    const setting = getSettings(db).questionWaitSeconds ?? WAIT_DEFAULT_S;
    const seconds = Math.max(1, Math.min(io.waitSeconds ?? setting, WAIT_MAX_S));
    const meta = isObject(params._meta) ? params._meta : {};
    const token = meta.progressToken;
    const stop = new AbortController();
    calls.set(id, stop);
    try {
      const outcomes = await waitForAnswers(
        db,
        records.map((r) => r.id),
        {
          seconds,
          signal: stop.signal,
          ...(io.pollMs ? { pollMs: io.pollMs } : {}),
          ...(io.progressMs ? { progressMs: io.progressMs } : {}),
          ...(typeof token === 'string' || typeof token === 'number'
            ? {
                onProgress: (waited: number, total: number) =>
                  send({
                    method: 'notifications/progress',
                    params: {
                      progressToken: token,
                      progress: waited,
                      total,
                      message: 'Waiting for the owner’s answer',
                    },
                  }),
              }
            : {}),
        },
      );
      // A cancelled call gets no answer (MCP): its questions stay recorded.
      if (!stop.signal.aborted) {
        toolText(id, [...turnedBack, ...notes, outcomeText(outcomes)].join('\n\n'));
      }
    } finally {
      calls.delete(id);
    }
  }

  function handle(message: Json) {
    const { id, method } = message;
    const params = isObject(message.params) ? message.params : {};
    const isRequest = typeof id === 'string' || typeof id === 'number';
    switch (method) {
      case 'initialize': {
        const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        return reply(id, {
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'vitrine', version: '1' },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return reply(id, {});
      case 'tools/list':
        return reply(id, {
          tools: [{ name: TOOL, description: ASK_DESCRIPTION, inputSchema: ASK_SCHEMA }],
        });
      case 'tools/call': {
        if (!isRequest) return;
        const done = call(id, params)
          .catch((error) =>
            failure(id, -32603, error instanceof Error ? error.message : String(error)),
          )
          .finally(() => pending.delete(done));
        pending.add(done);
        return;
      }
      case 'notifications/cancelled': {
        const target = params.requestId;
        if (typeof target === 'string' || typeof target === 'number') calls.get(target)?.abort();
        return;
      }
      default:
        if (isRequest) failure(id, -32601, `no method ${String(method)}`);
    }
  }

  const lines = createInterface({ input: io.input, crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of lines) {
    if (line.trim() === '') continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      failure(null, -32700, 'not JSON');
      continue;
    }
    if (isObject(message)) handle(message);
    else failure(null, -32600, 'expected one JSON-RPC message per line');
  }
  // Claude Code went away: the waits end and give their questions back to the usual way.
  for (const stop of calls.values()) stop.abort();
  await Promise.allSettled([...pending]);
  db?.sqlite.close();
}

export const MCP: CommandSpec[] = [
  {
    name: 'mcp',
    group: 'records',
    summary: 'The ask_owner tool server Claude Code starts for each session (stdio MCP)',
    details: [
      'Not run by hand: vitrine hooks install registers it with Claude Code (user scope) while ' +
        'the questionTool setting is on. Its one tool, ask_owner, records questions with their ' +
        'supporting material as vitrine question does, for the session in ' +
        '$CLAUDE_CODE_SESSION_ID, and waits up to questionWaitSeconds (at most 100) for the ' +
        'answers; later answers arrive as a prompt.',
    ],
    run: () =>
      serveMcp({
        input: process.stdin,
        write: (line) => process.stdout.write(`${line}\n`),
        sessionId: process.env.CLAUDE_CODE_SESSION_ID,
        cwd: process.cwd(),
      }),
  },
];
