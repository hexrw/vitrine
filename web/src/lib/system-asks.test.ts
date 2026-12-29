import { describe, expect, test } from 'bun:test';
import { ruleWords } from '@shared/system-words';
import type { SessionCard, SystemAsk } from '@shared/types';
import { holdsUp, lineTitle, needsCards, needsLines } from './home';
import { needsYou } from './needs-you';
import {
  proposalOf,
  reachLine,
  readyLine,
  recordLine,
  systemChoices,
  systemDialog,
  systemEntries,
} from './system-asks';

const ask = (over: Partial<SystemAsk> = {}): SystemAsk => ({
  id: 'sys-1',
  sessionId: 'a',
  projectId: 'p-shop',
  action: 'open-url',
  place: null,
  target: 'http://localhost:5173/cart',
  folder: '',
  fixed: 'localhost:5173',
  why: 'the new cart',
  state: 'waiting',
  ready: false,
  decidedBy: null,
  reach: null,
  outcome: null,
  say: null,
  createdAt: 100,
  decidedAt: null,
  endedAt: null,
  lapsesAt: 200,
  session: { id: 'a', hostedId: 'h-a', project: 'Shop', title: 'Cart' },
  ...over,
});

describe('the answers an ask offers', () => {
  const ids = (over: Partial<SystemAsk> = {}) => systemChoices(ask(over)).map((c) => c.id);

  test('once, remembered for the session or its project, or no; never everywhere', () => {
    expect(ids()).toEqual(['once', 'session', 'project', 'deny']);
    expect(systemChoices(ask()).map((c) => c.answer)).toEqual([
      { allow: true, remember: 'once' },
      { allow: true, remember: 'session' },
      { allow: true, remember: 'project' },
      { allow: false },
    ]);
  });

  test('no project where the session has none; one a rule covers is opened or not', () => {
    expect(ids({ projectId: null })).toEqual(['once', 'session', 'deny']);
    expect(ids({ ready: true })).toEqual(['once', 'deny']);
    expect(systemChoices(ask({ ready: true }))[0]?.label).toBe('Open');
  });

  test('a saved action is shown by its name with every value, and waits for another reason', () => {
    const run = ask({
      action: 'run',
      target: JSON.stringify({ name: 'Say hello', values: [['to', 'a\n"b"']] }),
      fixed: 'a1:0f',
    });
    expect(systemDialog(run)).toMatchObject({
      tool: 'Run a saved action',
      action: 'Say hello (to: "a\\n\\"b\\"")',
    });
    expect(reachLine(run)).toContain('it may run “Say hello”, with any input without asking');
    expect(systemChoices({ ...run, ready: true })[0]?.label).toBe('Run');
    expect(readyLine({ ...run, ready: true })).toContain('you were away');
    expect(readyLine(ask({ ready: true }))).toContain('a moment ago');
    expect(readyLine(run)).toBeNull();
    const rule = { action: 'run', fixed: 'a1:0f', reach: 'project', name: 'Shop' } as const;
    expect(ruleWords({ ...rule, runs: 'Say hello' })).toBe(
      'Sessions of Shop may run “Say hello”, with any input',
    );
    expect(ruleWords({ ...rule, runs: null })).toContain('gone or was changed');
  });

  test('an action it proposes is saved or dismissed, read whole, and never remembered', () => {
    const text = `on run argv\n${'-- a line\n'.repeat(150)}end run`;
    const action = { name: 'Show it', kind: 'applescript', text };
    const args = [{ name: 'folder', type: 'path' }];
    const proposed = ask({ action: 'propose', target: JSON.stringify({ ...action, args }) });
    expect(systemChoices(proposed).map((c) => [c.label, c.answer])).toEqual([
      ['Save', { allow: true, remember: 'once' }],
      ['Dismiss', { allow: false }],
    ]);
    expect(reachLine(proposed)).toBeNull();
    expect(proposalOf(proposed)).toEqual({
      name: 'Show it',
      kind: 'AppleScript',
      inputs: 'folder (File or folder, by its path)',
      text,
    });
    expect(proposalOf(ask())).toBeNull();
    // A line has its name, never a part of its text.
    expect(systemDialog(proposed)).toMatchObject({
      tool: 'Save an action it wrote',
      action: 'Show it',
    });
    const [line] = needsLines(needsCards({ items: [], dialogs: [] }, [proposed]), [], []);
    if (!line) throw new Error('no line');
    expect(line.what).toBe('Proposed action');
    expect(holdsUp(line)).toBe(false);
    const over = { state: 'allowed', decidedBy: 'owner', outcome: 'done' } as const;
    expect(recordLine({ ...proposed, ...over }).stands).toBe('Saved, decided by you');
    expect(recordLine({ ...proposed, state: 'denied' }).stands).toBe('Dismissed');
  });

  test('how far a yes reaches is said in words', () => {
    expect(reachLine(ask())).toContain('it may open addresses on localhost:5173 without asking');
    expect(reachLine(ask({ ready: true }))).toBeNull();
    const rule = { action: 'open-url', fixed: 'localhost:5173' } as const;
    expect(ruleWords({ ...rule, reach: 'project', name: 'Shop' })).toBe(
      'Sessions of Shop may open addresses on localhost:5173',
    );
    // Which folder is a part of what is remembered.
    const cart = { reach: 'session', name: 'Cart' } as const;
    expect(ruleWords({ ...cart, action: 'open-folder', fixed: 'terminal:/srv/a:b' })).toBe(
      'The session “Cart” may open the folder /srv/a:b in the terminal',
    );
    expect(ruleWords({ ...cart, action: 'show-file', fixed: 'files:/srv/shop' })).toBe(
      'The session “Cart” may show files of /srv/shop in the file manager',
    );
  });
});

describe('an ask among what waits', () => {
  test('says what would happen and with what, whole', () => {
    expect(systemDialog(ask())).toMatchObject({
      kind: 'permission',
      tool: 'Open an address',
      action: 'http://localhost:5173/cart',
      session: { id: 'a', hostedId: 'h-a', project: 'Shop' },
    });
    const folder = ask({
      action: 'open-folder',
      place: 'terminal',
      target: '',
      folder: '/srv/shop',
    });
    expect(systemDialog(folder)).toMatchObject({
      tool: 'Open its folder in the terminal',
      action: '/srv/shop',
    });
  });

  test('has a line of its own on the home pane, as many as Needs you counts', () => {
    const cards = [{ id: 'a', status: 'busy', archived: false, systemAsks: 2 }] as SessionCard[];
    const waiting = [ask(), ask({ id: 'sys-2' })];
    const lines = needsLines(needsCards({ items: [], dialogs: [] }, waiting), cards, []);
    expect(lines).toHaveLength(needsYou(cards, []).count);
    expect(lines[0]).toMatchObject({
      what: 'Open here',
      text: 'Open an address: http://localhost:5173/cart',
    });
  });
});

test('its line on the home pane names the act and what with, and holds its session up', () => {
  const [line] = needsLines(needsCards({ items: [], dialogs: [] }, [ask()]), [], []);
  if (!line) throw new Error('no line');
  expect(lineTitle(line)).toBe('Open an address: http://localhost:5173/cart');
  expect(holdsUp(line)).toBe(true);
});

test('the record says how each stands and who decided', () => {
  const stands = (over: Partial<SystemAsk>) => recordLine(ask(over)).stands;
  expect(stands({ state: 'allowed', decidedBy: 'owner', outcome: 'done' })).toBe(
    'Done, decided by you',
  );
  expect(stands({ state: 'allowed', decidedBy: 'rule', outcome: 'failed' })).toBe(
    'Not done, let through by what you allow',
  );
  expect(stands({ state: 'refused', decidedBy: 'vitrine' })).toBe('Refused, before you were asked');
  expect(stands({ state: 'lapsed', decidedBy: 'vitrine' })).toBe('Lapsed');
});

test('a session’s Activity has a line for each, with what became of it', () => {
  const failed = ask({
    state: 'allowed',
    decidedBy: 'owner',
    outcome: 'failed',
    say: 'Zed did not open.',
  });
  expect(systemEntries([failed])).toMatchObject([
    {
      kind: 'system',
      at: 100,
      detail:
        'Open an address: http://localhost:5173/cart · Not done, decided by you · Zed did not open.',
      failed: true,
    },
  ]);
  expect(systemEntries(undefined)).toEqual([]);
});
