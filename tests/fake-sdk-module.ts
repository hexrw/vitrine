// The Agent SDK a daemon process loads in tests ($VITRINE_SESSION_SDK, src/daemon/sdk-load.ts): a
// `query` that answers prompts as they come, with a child process of its own in place of `claude`.
// The messages are those of tests/sdk-fake.ts. A prompt says what the turn does:
//   ask CMD   asks to run Bash with CMD, says "answer: <behavior>" once it is answered
//   elicit    an MCP server asks for a size and whether to wrap it, says "elicited: <answer>"
//   elicit url   it asks to open an address
//   write F   writes the prompt into the file F of the folder; rewindFiles puts F back
//   refuse    the model refuses: another one's reply, the turn aborted or its error, as is chosen
//   log out   the login is gone: this turn and every later one is refused for it, until
//             .sdk-logged-out is gone from the folder and a new query opens
//   work      writes, and goes on until it is interrupted
//   reject    leaves a rejected promise nobody handles, then replies
//   throw     the query throws
//   die       the child exits 3
//   other     two deltas, "reply: <prompt>", the result
// What it was opened with goes to sdk.options.json in the session's folder. In a folder holding
// .sdk-throws the query does not open; in one holding .sdk-stubborn the child outlives the end of
// its input and SIGTERM.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  CanUseTool,
  OnElicitation,
  Options,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { type RuntimeClock, systemClock } from '../src/daemon/sdk.ts';
import { delta, init, result, said } from './sdk-fake.ts';

// $FAKE_SDK_DECLINE_MS: the 30 seconds after which this daemon declines an MCP server's question
// nobody shows are this many ms, so that a test does not wait them out.
const DECLINE_MS = Number(process.env.FAKE_SDK_DECLINE_MS);
if (DECLINE_MS > 0) {
  const { after } = systemClock;
  const clock: { after: RuntimeClock['after'] } = systemClock;
  clock.after = (ms, then) => after(ms === 30_000 ? DECLINE_MS : ms, then);
}

const CHILD = 'while IFS= read -r line; do [ "$line" = die ] && exit 3; done; exit 0';
const STUBBORN = "trap '' TERM HUP; while :; do sleep 1; done";

const textOf = ({ message: { content } }: SDKUserMessage): string =>
  typeof content === 'string'
    ? content
    : content.map((block) => (block.type === 'text' ? block.text : `[${block.type}]`)).join(' ');

export function query({
  prompt,
  options,
}: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) {
  const cwd = options.cwd ?? '.';
  if (existsSync(join(cwd, '.sdk-throws'))) throw new Error('the fake SDK does not open here');
  writeFileSync(
    join(cwd, 'sdk.options.json'),
    JSON.stringify({
      resume: options.resume ?? null,
      model: options.model ?? null,
      permissionMode: options.permissionMode ?? null,
      claude: options.pathToClaudeCodeExecutable ?? null,
      env: options.env ?? {},
    }),
  );
  const fields = { session_id: options.resume ?? `sdk-${crypto.randomUUID()}` };

  /** What every turn's `init` says beside: its commands, and the mode and model once changed. */
  const says: { permissionMode?: string; model?: string; [key: string]: unknown } = {
    slash_commands: ['compact', 'context', 'notes-tidy', 'theme'],
    terminal_slash_commands: ['theme'],
  };

  const ended = Promise.withResolvers<never>();
  ended.promise.catch(() => {});
  const child = options.spawnClaudeCodeProcess?.({
    command: '/bin/sh',
    args: ['-c', existsSync(join(cwd, '.sdk-stubborn')) ? STUBBORN : CHILD],
    cwd,
    env: options.env ?? {},
    signal: options.abortController?.signal ?? new AbortController().signal,
  });
  child?.once('exit', (code, signal) => {
    ended.reject(new Error(`Claude Code process ended (${signal ?? code})`));
  });
  options.abortController?.signal.addEventListener('abort', () => {
    ended.reject(new Error('Claude Code process aborted by user'));
  });
  const orEnded = <T>(work: Promise<T>): Promise<T> => Promise.race([work, ended.promise]);

  let interrupted = Promise.withResolvers<void>();
  let asked = 0;
  // Read as it opens: the login it was refused with is the one it goes on with.
  const noLogin = join(cwd, '.sdk-logged-out');
  let loggedOut = existsSync(noLogin);

  // As the real one's: what each file held at each prompt, null where there was none.
  const checkpoints = new Map<string, Map<string, string | null>>();
  const held = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
  const write = (path: string, text: string) => {
    const now = held(path);
    for (const files of checkpoints.values()) if (!files.has(path)) files.set(path, now);
    writeFileSync(path, text);
  };
  const rewindFiles = async (at: string, { dryRun = false } = {}) => {
    const files = checkpoints.get(at);
    if (!files) return { canRewind: false, error: 'No file checkpoint found for this message.' };
    const other = [...files].filter(([path, text]) => held(path) !== text);
    if (dryRun) {
      const filesChanged = other.map(([path]) => path);
      return { canRewind: true, filesChanged, insertions: 1, deletions: 2 };
    }
    for (const [path, text] of other) {
      if (text === null) rmSync(path);
      else writeFileSync(path, text);
    }
    return { canRewind: true };
  };

  async function* turn(text: string): AsyncGenerator<SDKMessage, void> {
    yield init({ ...fields, ...says, cwd });
    if (text === 'throw') throw new Error('the fake SDK threw');
    if (text === 'reject') void Promise.reject(new Error('left behind by the fake SDK'));
    if (text === 'die') {
      child?.stdin.write('die\n');
      await ended.promise;
    }
    if (text === 'log out') {
      writeFileSync(noLogin, '');
      loggedOut = true;
    }
    if (loggedOut) {
      const why = 'Not logged in · Please run /login';
      yield said(why, { ...fields, error: 'authentication_failed' });
      yield result({ ...fields, is_error: true, result: why });
      return;
    }
    if (text === 'work') {
      interrupted = Promise.withResolvers<void>();
      yield delta('working', fields);
      await orEnded(interrupted.promise);
      yield result({
        ...fields,
        subtype: 'error_during_execution',
        terminal_reason: 'aborted_streaming',
      });
      return;
    }
    let reply = `reply: ${text}`;
    if (text.startsWith('write ')) write(join(cwd, text.slice(6)), `${text}\n`);
    if (text.startsWith('ask ')) {
      asked += 1;
      const controller = new AbortController();
      interrupted = Promise.withResolvers<void>();
      interrupted.promise.then(() => controller.abort());
      const said = await options.canUseTool?.('Bash', { command: text.slice(4) }, {
        signal: controller.signal,
        toolUseID: `toolu_${asked}`,
        requestId: `ask-${asked}`,
        title: `Claude wants to run ${text.slice(4)}`,
      } as Parameters<CanUseTool>[2]);
      reply = `answer: ${said?.behavior}`;
    }
    if (text === 'refuse') {
      const given = await options.onUserDialog?.(
        {
          dialogKind: 'refusal_fallback_prompt',
          payload: {
            originalModel: 'claude-opus-5-6',
            fallbackModel: 'claude-sonnet-5-6',
            servedNotice: { text: '{model} does not answer this.' },
          },
        },
        { signal: new AbortController().signal, requestId: 'refusal-1' },
      );
      const chosen = given?.behavior === 'completed' ? given.result : 'cancelled';
      if (chosen !== 'retry_fallback') {
        yield result({
          ...fields,
          subtype: 'error_during_execution',
          ...(chosen === 'edit_prompt'
            ? { terminal_reason: 'aborted_streaming' }
            : { is_error: true, errors: ['The model refused to answer.'] }),
        });
        return;
      }
      reply = 'reply: from another model';
    }
    if (text === 'elicit' || text === 'elicit url') {
      const given = await options.onElicitation?.(
        {
          serverName: 'shop',
          message: 'Which one goes in the parcel?',
          ...(text === 'elicit url'
            ? { mode: 'url' as const, url: 'https://shop.example.com/sign-in' }
            : {
                mode: 'form' as const,
                requestedSchema: {
                  type: 'object',
                  properties: {
                    size: { type: 'string', title: 'Size', enum: ['Small', 'Large'] },
                    wrap: { type: 'boolean', title: 'Wrap it' },
                    count: { type: 'integer', title: 'How many', minimum: 1 },
                  },
                  required: ['size', 'count'],
                },
              }),
        },
        { signal: new AbortController().signal } as Parameters<OnElicitation>[1],
      );
      reply = `elicited: ${JSON.stringify(given)}`;
    }
    yield delta(reply.slice(0, 5), fields);
    yield delta(reply.slice(5), fields);
    yield said(reply, fields);
    yield result({ ...fields, result: reply });
  }

  async function* run(): AsyncGenerator<SDKMessage, void> {
    const input = prompt[Symbol.asyncIterator]();
    try {
      for (;;) {
        const next = await orEnded(input.next());
        if (next.done) return;
        checkpoints.set(next.value.uuid ?? '', new Map());
        yield* turn(textOf(next.value));
      }
    } finally {
      child?.stdin.end();
    }
  }

  const nothing = async () => undefined;
  return Object.assign(run(), {
    interrupt: async () => {
      interrupted.resolve();
      return { still_queued: [] };
    },
    setPermissionMode: async (mode: string) => {
      says.permissionMode = mode;
    },
    setModel: async (model?: string) => {
      if (model === undefined) delete says.model;
      else says.model = model;
    },
    stopTask: nothing,
    supportedCommands: async () => [{ name: 'fake', description: 'a command', argumentHint: '' }],
    getContextUsage: nothing,
    rewindFiles,
    close: () => ended.reject(new Error('Claude Code process aborted by user')),
  });
}
