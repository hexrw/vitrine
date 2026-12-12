import { describe, expect, test } from 'bun:test';
import type { CallAgent, SessionCallsResponse, ToolCall } from '@shared/types';
import {
  browserView,
  callLine,
  callTree,
  mcpWords,
  mergeCalls,
  shortUrl,
  stepWords,
  tidyPath,
  took,
} from './activity';

const call = (id: string, over: Partial<ToolCall> = {}): ToolCall => ({
  id,
  name: 'Bash',
  at: 1000,
  endAt: 2000,
  state: 'done',
  target: 'ls',
  note: null,
  input: '{}',
  output: '',
  images: 0,
  agent: null,
  child: null,
  browser: null,
  seq: 1,
  ...over,
});

const answer = (over: Partial<SessionCallsResponse> = {}): SessionCallsResponse => ({
  sessionId: 's',
  seq: 10,
  now: 5000,
  live: true,
  reset: true,
  cut: false,
  calls: [],
  agents: [],
  missing: false,
  ...over,
});

describe('holding the calls as answers come', () => {
  test('a reset replaces, a later answer merges by id and keeps time order', () => {
    const first = mergeCalls(
      undefined,
      answer({ calls: [call('a', { at: 1 }), call('b', { at: 2, state: 'running' })] }),
      0,
    );
    expect(first.calls.map((c) => c.id)).toEqual(['a', 'b']);
    const second = mergeCalls(
      first,
      answer({
        reset: false,
        seq: 11,
        calls: [call('b', { at: 2, state: 'done' }), call('c', { at: 3 })],
      }),
      0,
    );
    expect(second.calls.map((c) => [c.id, c.state])).toEqual([
      ['a', 'done'],
      ['b', 'done'],
      ['c', 'done'],
    ]);
    expect(second.seq).toBe(11);
    const again = mergeCalls(second, answer({ calls: [call('z')] }), 0);
    expect(again.calls.map((c) => c.id)).toEqual(['z']);
  });

  test('who switched "Accept prompts by itself" is kept with the calls, for the panel', () => {
    const switches = [
      { at: 2, on: false, who: 'page' as const, via: 'row' as const, client: 'Chrome 131' },
      { at: 1, on: true, who: 'request' as const, via: null, client: 'curl/8.7.1' },
    ];
    const held = mergeCalls(undefined, answer({ autoAcceptSwitches: switches }), 0);
    expect(held.autoAcceptSwitches).toEqual(switches);
    expect(mergeCalls(held, answer({ reset: false }), 0).autoAcceptSwitches).toEqual([]);
  });

  test('the oldest go past the cap, and the panel says some are left out', () => {
    const many = Array.from({ length: 5 }, (_, i) => call(`c${i}`, { at: i }));
    const held = mergeCalls(undefined, answer({ calls: many }), 0, 3);
    expect(held.calls.map((c) => c.id)).toEqual(['c2', 'c3', 'c4']);
    expect(held.cut).toBe(true);
  });
});

describe('one readable line per call', () => {
  test('what it did, on what; paths from the session folder; never raw JSON', () => {
    expect(callLine(call('1', { target: 'git status' }))).toEqual({
      verb: 'Ran',
      what: 'git status',
      code: true,
    });
    expect(
      callLine(call('2', { name: 'Edit', target: '/srv/shop/src/cart.ts' }), '/srv/shop'),
    ).toEqual({
      verb: 'Edited',
      what: 'src/cart.ts',
      code: true,
    });
    expect(callLine(call('3', { name: 'Read', target: '/a/b/c/d/e.ts' })).what).toBe('…/c/d/e.ts');
    expect(
      callLine(call('4', { name: 'WebFetch', target: 'https://example.com/docs/' })).what,
    ).toBe('example.com/docs');
    expect(callLine(call('5', { name: 'Agent', target: 'Check the cart' })).verb).toBe(
      'Started a subagent:',
    );
    expect(callLine(call('6', { name: 'TodoWrite', target: '[{"content":"x"}]' }))).toEqual({
      verb: 'Updated the plan',
      what: null,
      code: false,
    });
    expect(
      callLine(call('7', { name: 'mcp__plugin_linear_linear__get_issue', target: 'x' })).verb,
    ).toBe('linear: get issue');
    // Scheduling and background tools say what they did in words.
    expect(callLine(call('9', { name: 'Monitor', target: 'tail -f app.log' }))).toEqual({
      verb: 'Watched',
      what: 'tail -f app.log',
      code: true,
    });
    expect(callLine(call('10', { name: 'ScheduleWakeup', target: 'CI still runs' })).verb).toBe(
      'Scheduled a wakeup:',
    );
    expect(callLine(call('11', { name: 'ExitWorktree', target: 'keep' })).what).toBeNull();
    expect(callLine(call('8', { name: 'NewTool', target: 'thing' }))).toEqual({
      verb: 'NewTool',
      what: 'thing',
      code: false,
    });
  });

  test('browser calls say the step', () => {
    const open = call('b', {
      name: 'mcp__chrome-devtools__navigate_page',
      browser: { action: 'open', url: 'https://shop.example/cart', label: null },
    });
    expect(callLine(open).verb).toBe('Opened shop.example/cart');
    expect(stepWords({ action: 'click', url: null, label: 'Pay now' })).toBe('Clicked “Pay now”');
    expect(stepWords({ action: 'type', url: null, label: null })).toBe('Typed into an element');
    expect(stepWords({ action: 'key', url: null, label: 'Enter' })).toBe('Pressed Enter');
    expect(stepWords({ action: 'screenshot', url: null, label: null })).toBe('Took a screenshot');
    // A browser command keeps the command's own line.
    const shot = call('s', {
      target: 'vitrine shot http://localhost:4747',
      browser: {
        action: 'command',
        url: 'http://localhost:4747',
        label: 'vitrine shot http://localhost:4747',
      },
    });
    expect(callLine(shot)).toEqual({
      verb: 'Ran',
      what: 'vitrine shot http://localhost:4747',
      code: true,
    });
  });

  test('how long it took, or has run so far', () => {
    expect(took(call('a', { at: 0, endAt: 400 }), 0)).toBe('0.4 s');
    expect(took(call('a', { at: 0, endAt: 12_000 }), 0)).toBe('12 s');
    expect(took(call('a', { at: 0, endAt: null, state: 'running' }), 185_000)).toBe('3 min 05 s');
    expect(took(call('a', { at: 0, endAt: null, state: 'stopped' }), 9_000)).toBe(null);
    expect(took(call('a', { at: 0, endAt: 3_720_000 }), 0)).toBe('1 h 02 min');
  });

  test('small helpers', () => {
    expect(tidyPath('/srv/shop/a.ts', '/srv/shop/')).toBe('a.ts');
    expect(tidyPath('/x/y.ts', '/srv/shop')).toBe('/x/y.ts');
    expect(shortUrl('http://localhost:4747/')).toBe('localhost:4747');
    expect(mcpWords('Bash')).toBe(null);
    expect(mcpWords('mcp__playwright__browser_click')).toBe('playwright: browser click');
  });
});

describe('subagent calls under the Agent call that started them', () => {
  const agents: CallAgent[] = [{ id: 'q1', parent: 'ag', description: 'Check', type: 'qa' }];
  test('nested by the meta, newest first, the Agent call in its own place', () => {
    const calls = [
      call('b1', { at: 1 }),
      call('ag', { name: 'Agent', at: 2, state: 'running' }),
      call('s1', { at: 3, agent: 'q1' }),
      call('s2', { at: 5, agent: 'q1' }),
      call('b2', { at: 4 }),
    ];
    const tree = callTree(calls, agents);
    expect(tree.map((n) => n.call?.id)).toEqual(['b2', 'ag', 'b1']);
    const agent = tree[1];
    expect(agent?.agent?.description).toBe('Check');
    expect(agent?.children.map((c) => c.id)).toEqual(['s2', 's1']);
  });

  test("by the Agent call's result when the meta says nothing, and alone when the Agent call is not held", () => {
    const tree = callTree(
      [
        call('ag', { name: 'Agent', at: 2, child: 'q2' }),
        call('x1', { at: 3, agent: 'q2' }),
        call('y1', { at: 9, agent: 'lost' }),
      ],
      [],
    );
    expect(
      tree.map((n) => [n.call?.id ?? null, n.agent?.id ?? null, n.children.map((c) => c.id)]),
    ).toEqual([
      [null, 'lost', ['y1']],
      ['ag', 'q2', ['x1']],
    ]);
  });
});

describe("the browser's part", () => {
  test('pages newest first and once each, steps, and captures from browser calls and screenshots read', () => {
    const calls = [
      call('n1', { at: 1, browser: { action: 'open', url: 'https://a.example/', label: null } }),
      call('c1', { at: 2, browser: { action: 'click', url: null, label: 'Go' } }),
      call('n2', { at: 3, browser: { action: 'open', url: 'https://b.example/', label: null } }),
      call('n3', { at: 4, browser: { action: 'open', url: 'https://a.example/', label: null } }),
      call('p1', { at: 5, images: 2, browser: { action: 'screenshot', url: null, label: null } }),
      call('r1', { at: 6, name: 'Read', target: '/srv/shop/shots/cart.png', images: 1 }),
      call('r2', { at: 7, name: 'Read', target: '/srv/shop/notes.md', images: 1 }),
      call('v1', {
        at: 8,
        note: 'Screenshot the cart',
        browser: { action: 'command', url: null, label: 'vitrine shot http://x' },
      }),
      call('v2', {
        at: 9,
        browser: { action: 'command', url: null, label: 'npx playwright test' },
      }),
    ];
    const view = browserView(calls, '/srv/shop');
    expect(view.pages.map((p) => p.url)).toEqual(['https://a.example/', 'https://b.example/']);
    expect(view.steps.map((s) => s.words)).toEqual([
      'Ran npx playwright test',
      'Screenshot the cart',
      'Took a screenshot',
      'Opened a.example',
      'Opened b.example',
      'Clicked “Go”',
      'Opened a.example',
    ]);
    expect(view.captures.map((c) => [c.callId, c.n, c.label])).toEqual([
      ['r1', 0, 'shots/cart.png'],
      ['p1', 0, 'Took a screenshot'],
      ['p1', 1, 'Took a screenshot'],
    ]);
  });
});
