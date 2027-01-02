// A session's conversation as a chat (src/core/conversation.ts): each kind of item from invented
// transcripts (prompts with images, text, each tool drawn its way with its result, questions
// with their answers, compaction, /clear, a mode and a model change, a stop), lines Claude Code
// keeps for itself and unknown ones left out, the cursor answering only what changed, a result
// whose call came before the items read, an older page with its calls' results found after it, a
// subagent's own items, a transcript of many megabytes opened from its end and paged back, and
// an image read from the session's own transcript only.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUDGET,
  ConversationImageError,
  conversation,
  conversationImage,
  findInConversation,
  forgetConversations,
  MAX_ITEMS,
  olderConversation,
} from '../src/core/conversation.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import type { ChatCallItem, ChatItem, ConversationResponse } from '../src/shared/types.ts';
import { jsonl, lines } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-conversation-')));
const claude = join(root, 'claude');
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = claude;
afterAll(() => rmSync(root, { recursive: true, force: true }));

const CWD = '/srv/shop';
const SID = 'c0ffee00-0000-4000-8000-0000000000c1';
const dir = join(claude, 'projects', encodeCwd(CWD));
const MAIN = join(dir, `${SID}.jsonl`);
const locate = () => MAIN;
const L = lines({ sessionId: SID, cwd: CWD });

/** A 1×1 PNG. */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5e2d5b40000000049454e44ae426082',
  'hex',
).toString('base64');

const write = (values: unknown[]) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(MAIN, jsonl(values));
};
const append = (values: unknown[]) => appendFileSync(MAIN, jsonl(values));
const read = (after = 0) => conversation(SID, after, { locate });
const calls = (r: ConversationResponse) =>
  r.items.filter((i): i is ChatCallItem => i.kind === 'call');
const kinds = (items: ChatItem[]) =>
  items.map((i) => (i.kind === 'note' ? `note:${i.note}` : i.kind));

beforeEach(() => {
  forgetConversations();
  rmSync(dir, { recursive: true, force: true });
});

describe('items', () => {
  test('prompts, text and a tool call with its result, in the order of the transcript', () => {
    write([
      { type: 'permission-mode', permissionMode: 'default', sessionId: SID },
      L.typed(1, 'Make the cart total include tax'),
      L.said(2, 'msg_1', 'I will look at **the cart** first.'),
      L.tool(3, 'toolu_bash', 'Bash', {
        command: 'bun test cart',
        description: 'Run the cart tests',
      }),
      L.result(4, 'toolu_bash', 'line 1\nline 2\n3 pass\n'),
      { type: 'ai-title', aiTitle: 'Cart tax', sessionId: SID },
      L.apiRequest(5),
      { type: 'something-new', sessionId: SID },
      L.said(6, 'msg_2', 'Done.'),
    ]);
    const r = read();
    expect(r.missing).toBe(false);
    expect(r.reset).toBe(true);
    expect(r.from).toBeNull();
    expect(kinds(r.items)).toEqual(['prompt', 'text', 'call', 'text']);
    const [prompt, text] = r.items;
    expect(prompt).toMatchObject({
      kind: 'prompt',
      text: 'Make the cart total include tax',
      images: 0,
    });
    expect(text).toMatchObject({
      kind: 'text',
      text: 'I will look at **the cart** first.',
      messageId: 'msg_1',
    });
    const call = calls(r)[0];
    expect(call).toMatchObject({
      id: 'toolu_bash',
      tool: 'bash',
      target: 'bun test cart',
      note: 'Run the cart tests',
      state: 'done',
      output: 'line 1\nline 2\n3 pass\n',
      outputLines: 3,
    });
  });

  test('each tool drawn its way: an edit as a diff, a write, a read, a search, a fetch, tasks, a plan', () => {
    write([
      L.typed(1, 'go'),
      L.tool(2, 't_edit', 'Edit', {
        file_path: `${CWD}/src/cart.ts`,
        old_string: 'const total = sum;',
        new_string: 'const total = sum * 1.2;',
      }),
      L.answer(3, 't_edit', 'The file has been updated.', {
        toolUseResult: {
          filePath: `${CWD}/src/cart.ts`,
          structuredPatch: [
            {
              oldStart: 10,
              oldLines: 2,
              newStart: 10,
              newLines: 2,
              lines: [' function total() {', '-const total = sum;', '+const total = sum * 1.2;'],
            },
          ],
        },
      }),
      L.tool(4, 't_write', 'Write', { file_path: `${CWD}/notes.md`, content: 'a\nb\nc' }),
      L.tool(5, 't_read', 'Read', { file_path: '/etc/hosts', offset: 10, limit: 50 }),
      L.tool(6, 't_grep', 'Grep', { pattern: 'TODO', path: 'src' }),
      L.tool(7, 't_fetch', 'WebFetch', {
        url: 'https://example.com/docs',
        prompt: 'Find the limits',
      }),
      L.tool(8, 't_todo', 'TodoWrite', {
        todos: [
          { content: 'Read the cart', status: 'completed', activeForm: 'Reading' },
          { content: 'Add tax', status: 'in_progress', activeForm: 'Adding' },
        ],
      }),
      L.tool(9, 't_plan', 'ExitPlanMode', { plan: '# Plan\n\n1. Tax' }),
      L.tool(10, 't_mcp', 'mcp__shop__orders', {
        limit: 3,
        token: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
      }),
    ]);
    const byId = new Map(calls(read()).map((c) => [c.id, c]));
    const edit = byId.get('t_edit');
    expect(edit).toMatchObject({
      tool: 'edit',
      target: 'src/cart.ts',
      added: 1,
      removed: 1,
      state: 'done',
    });
    expect(edit?.diff).toContain('@@ -10,2 +10,2 @@');
    expect(edit?.diff).toContain('+const total = sum * 1.2;');
    expect(edit?.diff?.startsWith('diff --git a/src/cart.ts b/src/cart.ts')).toBe(true);
    expect(byId.get('t_write')).toMatchObject({
      tool: 'write',
      target: 'notes.md',
      body: 'a\nb\nc',
      added: 3,
    });
    expect(byId.get('t_read')).toMatchObject({
      tool: 'read',
      target: '/etc/hosts',
      lines: { from: 10, count: 50 },
    });
    expect(byId.get('t_grep')).toMatchObject({ tool: 'search', target: 'TODO', note: 'src' });
    expect(byId.get('t_fetch')).toMatchObject({
      tool: 'fetch',
      target: 'https://example.com/docs',
    });
    expect(byId.get('t_todo')?.todos).toEqual([
      { text: 'Read the cart', status: 'completed' },
      { text: 'Add tax', status: 'in_progress' },
    ]);
    expect(byId.get('t_plan')).toMatchObject({ tool: 'plan', body: '# Plan\n\n1. Tax' });
    const other = byId.get('t_mcp');
    expect(other?.tool).toBe('other');
    expect(other?.body).toContain('"limit": 3');
    expect(other?.body).not.toContain('abcdefghijklmnop');
    // No result yet: still running.
    expect(byId.get('t_write')?.state).toBe('running');
  });

  test('a question with its answers, a denied call, a failed one', () => {
    write([
      L.typed(1, 'ask me'),
      L.tool(2, 't_ask', 'AskUserQuestion', {
        questions: [
          {
            question: 'Which fruits?',
            header: 'Fruits',
            multiSelect: true,
            options: [{ label: 'Apple' }, { label: 'Plum', description: 'Purple' }],
          },
        ],
      }),
      L.answer(3, 't_ask', 'Your questions have been answered', {
        toolUseResult: { questions: [], answers: { 'Which fruits?': 'Apple, Plum' } },
      }),
      L.tool(4, 't_rm', 'Bash', { command: 'rm -rf build' }),
      L.answer(5, 't_rm', "The user doesn't want to proceed with this tool use.", {
        isError: true,
      }),
      L.tool(6, 't_bad', 'Bash', { command: 'false' }),
      L.result(7, 't_bad', 'exit 1', true),
    ]);
    const byId = new Map(calls(read()).map((c) => [c.id, c]));
    const ask = byId.get('t_ask');
    expect(ask?.tool).toBe('question');
    expect(ask?.questions?.[0]).toMatchObject({
      question: 'Which fruits?',
      multiSelect: true,
      answer: 'Apple, Plum',
      options: [
        { label: 'Apple', description: null },
        { label: 'Plum', description: 'Purple' },
      ],
    });
    expect(byId.get('t_rm')?.state).toBe('stopped');
    expect(byId.get('t_bad')?.state).toBe('failed');
  });

  test('quiet lines: a mode change, a model change, a stop, a compaction, /clear', () => {
    write([
      L.typed(
        1,
        '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>',
      ),
      { type: 'permission-mode', permissionMode: 'default', sessionId: SID },
      L.typed(2, 'first'),
      L.said(3, 'msg_a', 'one', { model: 'claude-haiku-5-5' }),
      { type: 'permission-mode', permissionMode: 'default', sessionId: SID },
      { type: 'permission-mode', permissionMode: 'acceptEdits', sessionId: SID },
      L.said(4, 'msg_b', 'two', { model: 'claude-opus-5-5' }),
      L.interrupt(5),
      {
        ...L.common(6),
        type: 'system',
        subtype: 'compact_boundary',
        compactMetadata: { trigger: 'manual', postTokens: 15169 },
      },
      L.typed(7, '/skill-x'),
      // Claude Code's own words after a turn that was cut off: no reply of anyone's.
      L.said(8, 'msg_c', 'No response requested.', { model: '<synthetic>' }),
    ]);
    const r = read();
    expect(kinds(r.items)).toEqual([
      'note:clear',
      'prompt',
      'text',
      'note:mode',
      'note:model',
      'text',
      'note:interrupt',
      'note:compact',
      'prompt',
    ]);
    const notes = r.items.filter((i) => i.kind === 'note');
    expect(notes.map((n) => (n.kind === 'note' ? n.value : null))).toEqual([
      null,
      'acceptEdits',
      'claude-opus-5-5',
      null,
      '15169',
    ]);
  });

  test('a prompt typed as a paste reads as written, without Claude Code’s paste markers', () => {
    const asked = 'Sort the notes into groups\n\n1. Shared\n2. Per project';
    write([
      L.typed(1, `\n\n<pasted_content id="a1b2">\n${asked}\n</pasted_content id="a1b2">`),
      L.typed(2, 'Plain <pasted_content> talk, no closing marker'),
    ]);
    const [pasted, plain] = read().items;
    expect(pasted).toMatchObject({ kind: 'prompt', text: asked });
    expect(plain).toMatchObject({
      kind: 'prompt',
      text: 'Plain <pasted_content> talk, no closing marker',
    });
  });

  test('text that only looks like a paste marker, typed inside a message, stays as typed', () => {
    const typed = [
      'Why do `<pasted_content>` and `</pasted_content>` show up here?',
      'Inline <pasted_content id="x1">kept</pasted_content id="x1"> as typed',
      '<pasted_content id="a1">\nIds that differ\n</pasted_content id="b2">',
    ];
    write(typed.map((text, i) => L.typed(i + 1, text)));
    expect(read().items.map((item) => (item.kind === 'prompt' ? item.text : null))).toEqual(typed);
  });

  test('a prompt with a pasted image, and the image read from the line it is in', () => {
    write([
      L.typed(1, [
        { type: 'text', text: 'What colour is this? [Image #1]' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
      ]),
    ]);
    const prompt = read().items[0];
    expect(prompt).toMatchObject({
      kind: 'prompt',
      text: 'What colour is this? [Image #1]',
      images: 1,
    });
    const image = conversationImage(SID, prompt?.pos ?? -1, 0, null, locate);
    expect(image.type).toBe('image/png');
    expect(image.bytes.equals(Buffer.from(PNG, 'base64'))).toBe(true);
    // Not a line start, no such image, a transcript outside Claude Code's projects folder.
    expect(() => conversationImage(SID, (prompt?.pos ?? 0) + 3, 0, null, locate)).toThrow(
      ConversationImageError,
    );
    expect(() => conversationImage(SID, prompt?.pos ?? 0, 1, null, locate)).toThrow(
      ConversationImageError,
    );
    const outside = join(root, `${SID}.jsonl`);
    writeFileSync(
      outside,
      jsonl([
        L.typed(1, [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
        ]),
      ]),
    );
    expect(() => conversationImage(SID, 0, 0, null, () => outside)).toThrow(ConversationImageError);
  });

  test('a prompt of images alone shows with no words; what Claude Code adds by itself does not', () => {
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } };
    write([L.typed(1, [image, image]), { ...L.typed(2, [image]), isMeta: true }]);
    const { items } = read();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'prompt', text: '', images: 2 });
  });

  test('a branch: what was copied from its original is marked, what it did itself is not', () => {
    const original = 'c0ffee00-0000-4000-8000-0000000000c9';
    const from = (line: object, uuid: string) => ({
      ...line,
      forkedFrom: { sessionId: original, messageUuid: uuid },
    });
    const copied = () => read().items.map((i) => [i.kind, i.copied ?? false]);
    // Made through the Agent SDK: every copied line says so.
    write([
      from(L.typed(1, 'Lay out the cart'), 'u1'),
      from(L.tool(2, 'toolu_b1', 'Bash', { command: 'ls' }), 'a1'),
      from(L.result(3, 'toolu_b1', 'cart.ts'), 'u2'),
      from(L.said(4, 'msg_b1', 'Laid out.'), 'a2'),
      L.typed(5, 'Try another way'),
      L.said(6, 'msg_b2', 'Trying.'),
    ]);
    expect(copied()).toEqual([
      ['prompt', true],
      ['call', true],
      ['text', true],
      ['prompt', false],
      ['text', false],
    ]);
    // Made on the command line: the copied replies alone; its own name their own session.
    write([
      L.typed(1, 'Lay out the cart again'),
      { ...L.said(2, 'msg_b3', 'Laid out.'), requestSessionId: original },
      L.typed(3, 'Try another way'),
      { ...L.said(4, 'msg_b4', 'Trying.'), requestSessionId: SID },
    ]);
    expect(copied()).toEqual([
      ['prompt', false],
      ['text', true],
      ['prompt', false],
      ['text', false],
    ]);
  });

  test('no transcript', () => {
    expect(read()).toMatchObject({ missing: true, items: [] });
  });
});

describe('what a prompt hook added', () => {
  const context = (minute: number, hookEvent: string, content: string[], extra = {}) => ({
    type: 'attachment',
    uuid: `ctx-${minute}-${hookEvent}`,
    sessionId: SID,
    cwd: CWD,
    isSidechain: false,
    timestamp: `2026-12-16T10:${String(minute).padStart(2, '0')}:00.000Z`,
    attachment: { type: 'hook_additional_context', content, hookName: hookEvent, hookEvent },
    ...extra,
  });

  test('a UserPromptSubmit hook’s words are a context note right after the prompt; others are not', () => {
    const words =
      'Vitrine, from the owner: an answer to your question, sent with this prompt.\n- q1 (record r-1), "Ship it?": yes';
    write([
      context(0, 'SessionStart', ['A card for the session']),
      L.typed(1, 'Carry on'),
      context(1, 'UserPromptSubmit', [words]),
      context(1, 'UserPromptSubmit', ['   ']),
      context(1, 'UserPromptSubmit', ['In a subagent'], { isSidechain: true }),
      L.said(2, 'msg_1', 'Shipping it.'),
    ]);
    const { items } = read();
    expect(kinds(items)).toEqual(['prompt', 'note:context', 'text']);
    const note = items[1];
    expect(note?.kind === 'note' ? note.value : null).toBe(words);
    expect(note?.at).toBe(Date.parse('2026-12-16T10:01:00.000Z'));
  });
});

describe('the cursor', () => {
  test('answers only what is new or changed, and starts over for a cursor not its own', () => {
    write([L.typed(1, 'go'), L.tool(2, 't1', 'Bash', { command: 'sleep 1' })]);
    const first = read();
    expect(first.items).toHaveLength(2);
    expect(read(first.seq).items).toEqual([]);
    append([L.result(3, 't1', 'slept'), L.said(4, 'msg_1', 'Slept.')]);
    const second = read(first.seq);
    expect(second.reset).toBe(false);
    expect(second.items.map((i) => i.id)).toEqual(['t1', expect.stringMatching(/:1$/)]);
    expect(calls(second)[0]?.state).toBe('done');
    expect(read(12345).reset).toBe(true);
  });

  test('a line still being written waits until it ends', () => {
    write([L.typed(1, 'go')]);
    const first = read();
    const line = JSON.stringify(L.said(2, 'msg_1', 'half'));
    appendFileSync(MAIN, line.slice(0, 40));
    expect(read(first.seq).items).toEqual([]);
    appendFileSync(MAIN, `${line.slice(40)}\n`);
    expect(read(first.seq).items.map((i) => i.kind)).toEqual(['text']);
  });

  test('a transcript replaced (rewritten) is read again from the start', () => {
    write([L.typed(1, 'one')]);
    const first = read();
    write([{ ...L.typed(1, 'two'), uuid: 'u-new' }, L.said(2, 'msg_x', 'again')]);
    const again = read(first.seq);
    expect(again.reset).toBe(true);
    expect(again.items.map((i) => (i.kind === 'prompt' ? i.text : i.kind))).toEqual([
      'two',
      'text',
    ]);
  });
});

describe('a long transcript', () => {
  const filler = (n: number, from: number, size = 2000) =>
    Array.from({ length: n }, (_, i) => [
      L.typed(from + i, `prompt ${from + i}`),
      L.said(from + i, `msg_${from + i}`, `reply ${from + i} ${'x'.repeat(size)}`),
    ]).flat();

  test("opens near its end, pages back, and finds an older call's result after the page", () => {
    write([
      L.typed(0, 'the very first'),
      ...filler(400, 1),
      L.tool(500, 't_long', 'Bash', { command: 'make all' }),
      ...filler(400, 501, 6000),
      L.result(999, 't_long', 'built'),
      ...filler(30, 1000),
    ]);
    const first = read();
    expect(first.from).not.toBeNull();
    expect(first.items.length).toBeGreaterThanOrEqual(40);
    expect(first.items.length).toBeLessThan(400);
    // The result of a call an older page holds: a result item, for the page to put on it.
    expect(first.items.filter((i) => i.kind === 'result')).toEqual([
      expect.objectContaining({ callId: 't_long', output: 'built' }),
    ]);
    let from = first.from;
    const seen: ChatItem[] = [];
    let pages = 0;
    while (from !== null && pages < 100) {
      const older = olderConversation(SID, from, { locate });
      expect(older.items.every((i) => i.pos < (from ?? 0))).toBe(true);
      seen.push(...older.items);
      from = older.from;
      pages++;
    }
    expect(from).toBeNull();
    expect(seen.some((i) => i.kind === 'prompt' && i.text === 'the very first')).toBe(true);
    const long = seen.find((i): i is ChatCallItem => i.kind === 'call' && i.id === 't_long');
    // 400 turns of 6 kB lie between the call and its result: past what is looked ahead.
    expect(long?.state).toBe('running');
    // Nothing twice, and nothing lost between pages.
    const prompts =
      seen.filter((i) => i.kind === 'prompt').length +
      first.items.filter((i) => i.kind === 'prompt').length;
    expect(prompts).toBe(831);
  });

  test('a result just after an older page is found and put on its call', () => {
    write([L.typed(0, 'go'), L.tool(1, 't_near', 'Bash', { command: 'ls' }), ...filler(5, 2)]);
    const raw = jsonl([L.typed(0, 'go'), L.tool(1, 't_near', 'Bash', { command: 'ls' })]);
    append([L.result(9, 't_near', 'a\nb')]);
    const older = olderConversation(SID, Buffer.byteLength(raw), { locate });
    const near = older.items.find((i): i is ChatCallItem => i.kind === 'call');
    expect(near).toMatchObject({ id: 't_near', state: 'done', output: 'a\nb' });
    expect(older.items.every((i) => i.pos < Buffer.byteLength(raw))).toBe(true);
  });

  test('a result whose call is not held comes as a result item', () => {
    write([L.typed(0, 'go'), L.tool(1, 't_old', 'Bash', { command: 'ls' }), ...filler(300, 2)]);
    const first = read();
    expect(first.items.some((i) => i.id === 't_old')).toBe(false);
    append([L.result(400, 't_old', 'listed')]);
    const next = read(first.seq);
    expect(next.items).toEqual([
      expect.objectContaining({ kind: 'result', callId: 't_old', state: 'done', output: 'listed' }),
    ]);
  });

  test('a huge file: the first open reads a bounded part, fast; a giant line is glanced at', () => {
    const big = 'y'.repeat(9 << 20);
    write([
      L.typed(0, 'start'),
      ...filler(50, 1),
      L.tool(60, 't_big', 'Read', { file_path: '/srv/shop/big.json' }),
      L.result(61, 't_big', big),
      ...filler(60, 62),
    ]);
    const t = performance.now();
    const first = read();
    const ms = performance.now() - t;
    expect(first.items.length).toBeLessThanOrEqual(MAX_ITEMS);
    expect(first.from).not.toBeNull();
    expect(ms).toBeLessThan(2000);
    // Paging back reaches past the giant line: its call shows done, with no output.
    let from = first.from;
    let big_: ChatCallItem | undefined;
    for (let i = 0; i < 20 && from !== null && !big_; i++) {
      const older = olderConversation(SID, from, { locate });
      big_ = older.items.find((x): x is ChatCallItem => x.kind === 'call' && x.id === 't_big');
      from = older.from;
    }
    expect(big_).toMatchObject({ state: 'done', output: '' });
    expect(BUDGET).toBeGreaterThan(0);
  });
});

describe('find', () => {
  const filler = (n: number, from: number, size = 2000) =>
    Array.from({ length: n }, (_, i) => [
      L.typed(from + i, `prompt ${from + i}`),
      L.said(from + i, `msg_${from + i}`, `reply ${from + i} ${'x'.repeat(size)}`),
    ]).flat();
  const find = (q: string, before?: number, budget?: number) =>
    findInConversation(SID, q, before, { locate, budget });

  test('words in prompts, replies, commands and outputs, newest first, with the words around them', () => {
    write([
      L.typed(0, 'Where is the Sourdough starter kept?'),
      L.said(1, 'msg_a', 'The sourdough starter sits in "the fridge", top shelf.'),
      L.tool(2, 't_grep', 'Bash', { command: 'grep -rn sourdough recipes/' }),
      L.result(3, 't_grep', 'recipes/bread.md:12: feed the sourdough daily'),
      ...filler(3, 10),
    ]);
    const found = find('SOURDOUGH');
    expect(found.found.map((f) => [f.kind, f.id])).toEqual([
      ['output', 't_grep'],
      ['call', 't_grep'],
      ['text', expect.any(String)],
      ['prompt', expect.any(String)],
    ]);
    const text = found.found[2];
    expect(text?.snippet.slice(text.from, text.from + text.length).toLowerCase()).toBe('sourdough');
    expect(found.next).toBeNull();
    // The page before a find's line end holds its item last: the words around it.
    const around = olderConversation(SID, found.found[2]?.end ?? 0, { locate });
    expect(around.items.at(-1)?.id).toBe(found.found[2]?.id);
    // What JSON escapes in the file is found as written: a quote, a line break.
    expect(find('"the fridge"').found.map((f) => f.kind)).toEqual(['text']);
    // Bookkeeping and the JSON's own words are not the conversation.
    expect(find('assistant').found).toEqual([]);
    expect(find('x').found).toEqual([]);
  });

  test('a long transcript: read back from the end in steps, and on from where it stopped', () => {
    // 12 MB, read back 4 MB an answer.
    write([
      L.typed(0, 'needle at the start'),
      ...filler(400, 1, 30_000),
      L.typed(9000, 'needle at the end'),
    ]);
    const budget = 4 << 20;
    const t = performance.now();
    const first = find('needle', undefined, budget);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(first.scanned).toBeLessThanOrEqual(budget + (1 << 20));
    expect(first.found.map((f) => f.kind)).toEqual(['prompt']);
    expect(first.found[0]?.snippet).toContain('at the end');
    // Not the whole file at once: a later ask goes on from where it stopped.
    expect(first.next).not.toBeNull();
    let next = first.next;
    const later: string[] = [];
    for (let i = 0; i < 10 && next !== null; i++) {
      const more = find('needle', next, budget);
      later.push(...more.found.map((f) => f.snippet));
      next = more.next;
    }
    expect(next).toBeNull();
    expect(later).toEqual([expect.stringContaining('at the start')]);
  });
});

describe('a subagent', () => {
  test("its own items, found by its Agent call's id", () => {
    const agents = join(dir, SID, 'subagents');
    write([
      L.typed(1, 'look around'),
      L.tool(2, 't_agent', 'Agent', {
        description: 'Survey the repo',
        subagent_type: 'Explore',
        prompt: 'List the folders',
      }),
    ]);
    mkdirSync(agents, { recursive: true });
    const A = lines({ sessionId: SID, cwd: CWD, sidechain: true });
    writeFileSync(
      join(agents, 'agent-a1.jsonl'),
      jsonl([
        A.typed(2, 'List the folders'),
        A.tool(3, 't_ls', 'Bash', { command: 'ls' }),
        A.result(4, 't_ls', 'src\ntests'),
        A.said(5, 'msg_s', 'Two folders.'),
      ]),
    );
    writeFileSync(
      join(agents, 'agent-a1.meta.json'),
      JSON.stringify({ toolUseId: 't_agent', agentType: 'Explore' }),
    );
    const main = read();
    expect(calls(main)[0]).toMatchObject({
      tool: 'agent',
      target: 'Survey the repo',
      note: 'Explore',
      body: 'List the folders',
    });
    // The main conversation leaves the subagent's lines out; its own read has them.
    expect(main.items.some((i) => i.id === 't_ls')).toBe(false);
    const sub = conversation(SID, 0, { locate, call: 't_agent' });
    expect(sub.items.map((i) => i.kind)).toEqual(['call', 'text']);
    expect(calls(sub)[0]).toMatchObject({ id: 't_ls', state: 'done', inAgent: true });
    expect(conversation(SID, 0, { locate, call: 'nope' }).missing).toBe(true);
    expect(conversation(SID, 0, { locate, call: '../x' }).missing).toBe(true);
  });
});

describe('a rewound conversation', () => {
  let n = 0;
  const uuid = () => `beef0000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  /** Lines each naming the one it goes on from, as Claude Code chains them. */
  const says = (parent: Line | null, words: string, size = 0) =>
    link(L.said(++n, `msg_${n}`, words + 'x'.repeat(size)), parent);
  const asks = (parent: Line | null, words: string) => link(L.typed(++n, words), parent);
  type Line = Record<string, unknown> & { uuid: string };
  const link = (line: Record<string, unknown>, parent: Line | null): Line => ({
    ...line,
    uuid: uuid(),
    parentUuid: parent?.uuid ?? null,
  });
  const leaf = (line: Line) => ({
    type: 'last-prompt',
    lastPrompt: 'say it',
    leafUuid: line.uuid,
    sessionId: SID,
  });
  const words = (items: ChatItem[]) =>
    items.map((i) =>
      i.kind === 'prompt' || i.kind === 'text'
        ? i.text.replace(/x{2,}$/, '')
        : i.kind === 'note'
          ? `${i.note} ${i.value}`
          : i.kind,
    );
  /** ALPHA, then GAMMA in the place of BETA, as `/rewind` leaves the file. */
  const rewound = (size = 0) => {
    const alpha = asks(null, 'say ALPHA');
    const first = says(alpha, 'ALPHA');
    const measured = link({ ...L.apiRequest(1), type: 'system', subtype: 'turn_duration' }, first);
    const beta = asks(measured, 'say BETA');
    const second = says(beta, 'BETA', size);
    // The next prompt may name the reply, or the turn's measured time after it.
    const gamma = asks(first, 'say GAMMA');
    const third = says(gamma, 'GAMMA');
    return { alpha, first, measured, beta, second, gamma, third };
  };

  test('the chat follows the live path, with one note where the rest was', () => {
    const r = rewound();
    write([...Object.values(r), leaf(r.third)]);
    const got = read();
    expect(words(got.items)).toEqual(['say ALPHA', 'ALPHA', 'rewound 2', 'say GAMMA', 'GAMMA']);
    expect(got.from).toBeNull();
    // Words that were rewound are not found either.
    const find = (q: string) => findInConversation(SID, q, undefined, { locate }).found.length;
    expect(find('BETA')).toBe(0);
    expect(find('GAMMA')).toBe(2);
  });

  test('a rewind while the chat is open: every page starts over without the abandoned part', () => {
    const r = rewound();
    write([r.alpha, r.first, r.measured, r.beta, r.second, leaf(r.second)]);
    const before = read();
    expect(words(before.items)).toEqual(['say ALPHA', 'ALPHA', 'say BETA', 'BETA']);
    append([r.gamma]);
    const after = read(before.seq);
    expect(after.reset).toBe(true);
    expect(words(after.items)).toEqual(['say ALPHA', 'ALPHA', 'rewound 2', 'say GAMMA']);
    append([r.third, leaf(r.third)]);
    const next = read(after.seq);
    expect(next.reset).toBe(false);
    expect(words(next.items)).toEqual(['GAMMA']);
    // Back once more, to the same place: one stretch, counted whole.
    append([asks(r.first, 'say DELTA')]);
    expect(words(read(next.seq).items)).toEqual(['say ALPHA', 'ALPHA', 'rewound 4', 'say DELTA']);
  });

  test('results of calls made at once, a compaction and a stale leaf hide nothing', () => {
    const go = asks(null, 'go');
    const one = link(L.tool(++n, 't_one', 'Bash', { command: 'ls' }), go);
    const two = link(L.tool(++n, 't_two', 'Bash', { command: 'pwd' }), one);
    const oneDone = link(L.result(++n, 't_one', 'a'), one);
    const twoDone = link(L.result(++n, 't_two', 'b'), two);
    const done = says(twoDone, 'done');
    const more = asks(done, 'more');
    const compact = {
      ...link({ ...L.apiRequest(1), type: 'system', subtype: 'compact_boundary' }, null),
      logicalParentUuid: go.uuid,
      compactMetadata: { trigger: 'manual', postTokens: 900 },
    };
    const next = asks(compact, 'and on');
    write([go, one, two, oneDone, twoDone, done, more, compact, next, leaf(compact)]);
    const got = read();
    expect(kinds(got.items)).toEqual([
      'prompt',
      'call',
      'call',
      'text',
      'prompt',
      'note:compact',
      'prompt',
    ]);
    expect(calls(got).map((c) => c.state)).toEqual(['done', 'done']);
  });

  test('a path that cannot be followed reads in the order of the file, and ends', () => {
    const gone = { uuid: 'beef0000-0000-4000-8000-ffffffffffff' } as Line;
    const all = ['one', 'reply', 'two', 'reply two'];
    const chat = (from: Line | null) => {
      const one = asks(from, 'one');
      const reply = says(one, 'reply');
      const two = asks(reply, 'two');
      return { one, reply, two, last: says(two, 'reply two') };
    };
    const shown = (lines: Record<string, unknown>[]) => {
      write(lines);
      return words(read().items);
    };
    // A leaf the file does not hold, and none at all.
    const plain = Object.values(chat(null));
    expect(shown([...plain, leaf(gone)])).toEqual(all);
    expect(shown([...plain, { type: 'last-prompt', lastPrompt: 'two', sessionId: SID }])).toEqual(
      all,
    );
    // A parent the file does not hold: at the start, and in the middle.
    expect(shown(Object.values(chat(gone)))).toEqual(all);
    const cut = chat(null);
    expect(shown(Object.values({ ...cut, two: { ...cut.two, parentUuid: gone.uuid } }))).toEqual(
      all,
    );
    // Parents that go round, one that is its own, and one further on in the file.
    const round = chat(null);
    round.one.parentUuid = round.last.uuid;
    expect(shown([...Object.values(round), leaf(round.two)])).toEqual(all);
    const self = chat(null);
    self.two.parentUuid = self.two.uuid;
    expect(shown(Object.values(self))).toEqual(all);
    const ahead = chat(null);
    ahead.reply.parentUuid = ahead.last.uuid;
    expect(shown(Object.values(ahead))).toEqual(all);
    // No ids at all, as an older transcript.
    const bare = Object.values(chat(null)).map(({ uuid: _, parentUuid: __, ...line }) => line);
    expect(shown(bare)).toEqual(all);
  });

  test('the leaf Claude Code names wins over a line written late on the old path', () => {
    const r = rewound();
    const late = link({ ...L.apiRequest(1), type: 'system', subtype: 'turn_duration' }, r.second);
    write([...Object.values(r), late, leaf(r.third)]);
    expect(words(read().items)).toEqual(['say ALPHA', 'ALPHA', 'rewound 2', 'say GAMMA', 'GAMMA']);
  });

  test('a long abandoned part is passed over whole: the page before it comes with the first read', () => {
    const start = Array.from({ length: 5 }).reduce<Line[]>((all) => {
      const q = asks(all.at(-1) ?? null, `early ${all.length}`);
      return [...all, q, says(q, `answer ${all.length}`)];
    }, []);
    const kept = start.at(-1) as Line;
    const left: Line[] = [];
    for (let i = 0; i < 200; i++) {
      const q = asks(left.at(-1) ?? kept, `left ${i}`);
      left.push(q, says(q, `left too ${i} `, 9000));
    }
    const back = asks(kept, 'again');
    write([...start, ...left, back, says(back, 'better')]);
    const got = read();
    expect(got.from).toBeNull();
    expect(words(got.items).slice(-4)).toEqual(['answer 8', 'rewound 400', 'again', 'better']);
    expect(got.items.length).toBe(13);
    // A page asked for in the middle of it begins before it.
    const [prompt] = got.items.slice(-2);
    const older = olderConversation(SID, (prompt?.pos ?? 0) - 1, { locate });
    expect(words(older.items).at(-1)).toBe('rewound 400');
    expect(words(older.items).some((w) => w.startsWith('left'))).toBe(false);
  });

  test('an abandoned part in an older page is left out of that page', () => {
    const r = rewound();
    const all: Line[] = [...Object.values(r)];
    for (let i = 0; i < 300; i++) {
      const q = asks(all.at(-1) as Line, `later ${i}`);
      all.push(q, says(q, `reply ${i} `, 4000));
    }
    write(all);
    let got = read();
    const seen = [...got.items];
    while (got.from !== null) {
      got = olderConversation(SID, got.from, { locate });
      seen.unshift(...got.items);
    }
    expect(words(seen).slice(0, 5)).toEqual([
      'say ALPHA',
      'ALPHA',
      'rewound 2',
      'say GAMMA',
      'GAMMA',
    ]);
    expect(seen.length).toBe(605);
  });
});
