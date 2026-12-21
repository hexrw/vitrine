// The Agent SDK as the e2e server hands it to the master (tests/e2e/server.ts): no model, no
// claude. A few rules on the owner's words stand in for the model; the master's tools run for real
// on the seeded store and the e2e daemon, through the in-process tool server the master hands over.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentSdk } from '../../src/core/agent/driver.ts';

type Answer = { content: { type: string; text: string }[]; isError?: boolean };
interface FakeTool {
  name: string;
  handler: (args: unknown, extra: unknown) => Promise<Answer>;
}

type Call = (tool: string, args: unknown) => Promise<unknown>;

/** What the fake model writes for a check-in (tests/e2e/master.e2e.ts looks for it). */
export const CHECK_IN_TEXT = 'Needs you: nothing urgent. Finished: two sessions went idle.';

/** What the fake model does with a message: tools it calls, then its answer. */
async function answer(prompt: string, call: Call): Promise<string> {
  // A check-in (src/server/master/checkins.ts): its fixed instruction, then the facts as data.
  if (prompt.startsWith('[Scheduled check-in')) return CHECK_IN_TEXT;
  const words = (prompt.split('\n').at(-1) ?? '').toLowerCase();
  const picked = /The owner picked with @: .*?\[([^\]]+)\]/.exec(prompt)?.[1] ?? null;
  if (words.includes('markdown')) {
    return [
      '## Tax in the cart',
      '',
      '- Read the rate from `taxRate()`',
      '- Add it to the total',
      '',
      '```ts',
      'const total = subtotal * (1 + taxRate());',
      '```',
    ].join('\n');
  }
  // The memory (tests/e2e/master-memory.e2e.ts): the owner's words after a phrase, as written.
  const said = (prompt.split('\n').at(-1) ?? '').replace(/^The owner writes: /, '');
  const after = (phrase: string) =>
    said.slice(said.toLowerCase().indexOf(phrase) + phrase.length).replace(/^[\s:,]+/, '');
  if (words.includes('remember that')) {
    await call('remember', { kind: 'preference', scope: 'install', text: after('remember that') });
    return 'I will remember that.';
  }
  if (words.includes('as a rule')) {
    await call('remember', { kind: 'rule', scope: 'install', text: after('as a rule') });
    return 'Press Keep to keep it as a rule.';
  }
  if (words.includes('forget that')) {
    const found = (await call('recall', { query: after('forget that') })) as {
      memories?: { id: string }[];
    } | null;
    const id = found?.memories?.[0]?.id;
    if (id) await call('forget', { id });
    return id ? 'Forgotten.' : 'I remember nothing like that.';
  }
  if (words.includes('how should you answer')) {
    const pinned = /^- \[[^\]]+\] [a-z]+ · [^\n]*?· pinned: (.+)$/m.exec(prompt)?.[1];
    return pinned ? `As you asked: ${pinned}` : 'Nothing is pinned.';
  }
  // Send when idle (tests/e2e/master.e2e.ts): the picked session, working, gets "busy 1" once its
  // turn ends, unless someone writes to it first.
  if (words.includes('when its turn ends') && picked) {
    await call('send_when_idle', {
      session: picked,
      text: 'busy 1',
      why: 'You asked for it after this turn.',
    });
    return 'It waits for the turn to end.';
  }
  if (words.includes('tell both')) {
    await call('send_message', {
      sessions: ['Master notes', 'Docs pass'],
      // The e2e claude reads what follows the master's first line: "busy 5" keeps it working long
      // enough for the watch to see its turn begin and end.
      text: 'busy 5',
      why: 'You asked both to rebase.',
    });
    return 'A card for both: tick and press.';
  }
  if (words.includes('permission')) {
    await call('answer_permission', {
      request: 'Master notes',
      decision: 'allow',
      reason: 'the build folder is made again',
    });
    return 'A card to answer it.';
  }
  if (words.includes('waiting')) {
    await call('list_sessions', { view: 'waiting' });
    return 'Nothing waits on you right now.';
  }
  if (words.includes('working')) {
    await call('list_sessions', { view: 'working' });
    return 'No session is working.';
  }
  if (words.includes('start')) {
    const projects = (await call('list_projects', { text: 'shop' })) as {
      folders?: { path: string }[];
    };
    const folder = projects.folders?.[0]?.path;
    await call('start_session', {
      folder,
      title: 'Cart tax',
      prompt: 'Add tax to the cart total.',
      model: 'haiku',
    });
    return 'Here it is: press Start it.';
  }
  if (words.includes('awake') && picked) {
    await call('keep_awake', { session: picked, on: true });
    return 'Keep awake is on.';
  }
  if (words.includes('rename') && picked) {
    await call('rename_session', { session: picked, title: 'Notes, renamed' });
    return 'Renamed.';
  }
  if (words.includes('sleep')) {
    await call('sleep', { session: 'Master notes' });
    return 'A card to put it to sleep.';
  }
  return 'Ask me about your sessions.';
}

export const fakeMasterSdk = {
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
    async function* run() {
      const input = prompt[Symbol.asyncIterator]();
      const first = await input.next();
      const dir = join(
        process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
        'projects',
        options.cwd.replace(/[^A-Za-z0-9-]/g, '-'),
      );
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${session}.jsonl`), '{}\n');
      yield { type: 'system', subtype: 'init', session_id: session };
      const tools = Object.values(options.mcpServers)[0]?.instance.tools ?? [];
      const calls: [string, unknown][] = [];
      const call: Call = async (name, args) => {
        calls.push([name, args]);
        const out = await tools.find((t) => t.name === name)?.handler(args, {});
        try {
          return JSON.parse(out?.content[0]?.text ?? 'null');
        } catch {
          return null;
        }
      };
      // The closing pass over a conversation (src/server/master/memory-pass.ts) keeps nothing here.
      const said = String(options.systemPrompt ?? '').includes('at most three')
        ? 'NONE'
        : await answer(first.value?.message.content ?? '', call);
      for (const [name, args] of calls) {
        yield {
          type: 'assistant',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_use', name: `mcp__vitrine__${name}`, input: args }] },
        };
      }
      yield {
        type: 'stream_event',
        parent_tool_use_id: null,
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: said } },
      };
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: '',
        total_cost_usd: 0.02,
        num_turns: 1 + calls.length,
        usage: { input_tokens: 3000, cache_read_input_tokens: 9000, output_tokens: 40 },
        errors: [],
      };
      await input.next();
    }
    return Object.assign(run(), { interrupt: async () => {}, close: () => {} });
  },
} as unknown as AgentSdk;
