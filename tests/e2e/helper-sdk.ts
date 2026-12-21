// The Agent SDK as the e2e server hands it to the helper (tests/e2e/server.ts): no model, no
// claude. A few rules on the owner's words stand in for the model; the helper's tools run for real
// on the seeded store, through the in-process tool server the helper hands over, as Claude Code
// would call them. Its messages are shaped like the SDK's own. The New routine form's When box
// reaches it too (src/server/routine-when.ts): one rule stands in for that model.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentSdk } from '../../src/core/agent/driver.ts';
import { NOT_UNDERSTOOD, whenSystemPrompt } from '../../src/server/routine-when.ts';

type Answer = { content: { type: string; text: string }[]; isError?: boolean };
interface FakeTool {
  name: string;
  handler: (args: unknown, extra: unknown) => Promise<Answer>;
}

/**
 * What the fake model does with a message: the tools it calls, then its answer in pieces, a pause
 * before each ("slowly": long enough to write the next message, or press Undo, meanwhile).
 */
function plan(words: string): { calls: [string, unknown][]; answer: string[]; pauseMs?: number } {
  const w = words.toLowerCase();
  const pauseMs = w.includes('slowly') ? 1500 : 250;
  if (w.includes('pair')) {
    // A how-to question: the guide searched, its page read, the answer in the page's steps.
    return {
      calls: [
        ['search_guide', { query: words }],
        ['read_guide', { id: 'remote/pair-a-device', heading: 'Pair it' }],
      ],
      answer: [
        'From the guide, Pair a phone or another device:\n',
        '1. On the Mac, open Settings, Remote access.\n',
        '2. Press Pair a device.\n',
        '3. On the phone, open the address and type the code.',
      ],
    };
  }
  if (w.includes('dark')) {
    return {
      calls: [['change_settings', { changes: [{ key: 'theme', value: 'dark' }] }]],
      answer: ['The theme is ', 'dark now.'],
      pauseMs,
    };
  }
  if (w.includes('slowly')) {
    return { calls: [], answer: ['Taking ', 'my time.'], pauseMs };
  }
  if (w.includes('cart')) {
    return {
      calls: [['find_sessions', { text: 'cart' }]],
      answer: ['One session matches: ', 'the cart total fix.'],
    };
  }
  if (w.includes('start')) {
    return {
      calls: [
        [
          'propose_new_session',
          {
            project: 'shop',
            title: 'Fix refund rounding',
            prompt: 'Fix the rounding of refunds paid with a coupon.',
          },
        ],
      ],
      answer: ['Proposed it; ', 'press the button to start it.'],
    };
  }
  return { calls: [], answer: ['Ask me about ', 'your sessions.'] };
}

const text = (words: string) => ({
  type: 'stream_event',
  parent_tool_use_id: null,
  event: { type: 'content_block_delta', delta: { type: 'text_delta', text: words } },
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const fakeHelperSdk = {
  tool: (name: string, _description: string, _input: unknown, handler: FakeTool['handler']) => ({
    name,
    handler,
  }),
  createSdkMcpServer: (o: { name: string; tools: FakeTool[] }) => ({
    type: 'sdk',
    name: o.name,
    instance: { tools: o.tools },
  }),
  query({
    prompt,
    options,
  }: {
    prompt: AsyncIterable<{ message: { content: string } }>;
    options: {
      cwd: string;
      resume?: string;
      systemPrompt?: string;
      mcpServers: Record<string, { instance: { tools: FakeTool[] } }>;
    };
  }) {
    const session = options.resume ?? crypto.randomUUID();
    let stopped = false;
    async function* run() {
      const input = prompt[Symbol.asyncIterator]();
      const first = await input.next();
      const words = (first.value?.message.content ?? '').split('\n').at(-1) ?? '';
      // Claude Code keeps the conversation's transcript, which the next message resumes.
      const dir = join(
        process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
        'projects',
        options.cwd.replace(/[^A-Za-z0-9-]/g, '-'),
      );
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${session}.jsonl`), '{}\n');
      yield { type: 'system', subtype: 'init', session_id: session };
      if (options.systemPrompt === whenSystemPrompt()) {
        // The When box's model: one schedule it knows, else not understood.
        const typed = /<typed>(.*)<\/typed>/.exec(first.value?.message.content ?? '')?.[1] ?? '';
        await pause(250);
        yield text(/half past eight/.test(typed) ? 'every weekday 8:30' : NOT_UNDERSTOOD);
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: '',
          total_cost_usd: 0.0001,
          num_turns: 1,
          usage: { input_tokens: 700, cache_read_input_tokens: 0, output_tokens: 6 },
          errors: [],
        };
        await input.next();
        return;
      }
      const { calls, answer, pauseMs = 250 } = plan(words);
      const tools = Object.values(options.mcpServers)[0]?.instance.tools ?? [];
      for (const [name, args] of calls) {
        yield {
          type: 'assistant',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_use', name: `mcp__vitrine__${name}`, input: args }] },
        };
        await tools.find((t) => t.name === name)?.handler(args, {});
      }
      for (const piece of answer) {
        await pause(pauseMs);
        if (stopped) break;
        yield text(piece);
      }
      yield {
        type: 'result',
        subtype: stopped ? 'error_during_execution' : 'success',
        is_error: stopped,
        result: '',
        total_cost_usd: 0.0004,
        num_turns: 1 + calls.length,
        usage: { input_tokens: 900, cache_read_input_tokens: 1200, output_tokens: 30 },
        errors: [],
      };
      await input.next();
    }
    return Object.assign(run(), {
      interrupt: async () => {
        stopped = true;
      },
      close: () => {},
    });
  },
} as unknown as AgentSdk;
