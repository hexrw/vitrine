// What the hooks tell a session of Vitrine (src/hooks/instructions-note.ts): by where the session was
// started, again after a compaction, on a resume only when the text is another one, and nothing
// while the block of an older install still says it. Temporary folders only.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { markOf, textFlags, textOf } from '../src/core/instructions/compose.ts';
import { setSettings } from '../src/core/settings.ts';
import { BLOCK_END, BLOCK_START } from '../src/hooks/instructions.ts';
import {
  INSTALL_CHECK,
  instructionsNote,
  REPLACES,
  subagentNote,
  toPrint,
} from '../src/hooks/instructions-note.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-told-'));
const KEYS = ['VITRINE_HOME', 'CLAUDE_CONFIG_DIR', 'VITRINE_TERMINAL'] as const;
const before = KEYS.map((key) => [key, process.env[key]] as const);
const claude = join(HOME, 'claude');

const DEFAULTS = textFlags({}, false);
const FULL = textOf('full', DEFAULTS);
const SHORT = textOf('short', DEFAULTS);
const POINTER = textOf('pointer', DEFAULTS);
const SUBAGENT = textOf('subagent', DEFAULTS);

let n = 0;
/** A hook's input for a new session, or for the one named. */
const start = (source: string, session_id = `s-${++n}`, more = {}) =>
  instructionsNote({ hook_event_name: 'SessionStart', session_id, source, ...more });
const hosted = (on = true) => {
  if (on) process.env.VITRINE_TERMINAL = 'term-1';
  else delete process.env.VITRINE_TERMINAL;
};

beforeEach(() => {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(claude, { recursive: true });
  process.env.VITRINE_HOME = join(HOME, 'data');
  process.env.CLAUDE_CONFIG_DIR = claude;
  hosted();
});
afterAll(() => {
  for (const [key, value] of before) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(HOME, { recursive: true, force: true });
});

describe('a session', () => {
  test('one Vitrine runs is told the rules, one started elsewhere the pointer', async () => {
    expect(await start('startup')).toBe(FULL);
    hosted(false);
    expect(await start('startup')).toBe(POINTER);
  });

  test('again after a compaction and after /clear, which took the text away', async () => {
    await start('startup', 'one');
    expect(await start('compact', 'one')).toBe(FULL);
    expect(await start('clear', 'two')).toBe(FULL);
  });

  test('resumed: nothing while the text is the same, the new one once when it changed', async () => {
    await start('startup', 'one');
    expect(await start('resume', 'one')).toBeNull();
    setSettings(open(), { instructions: 'short' });
    expect(await start('resume', 'one')).toBe(`${REPLACES}\n\n${SHORT}`);
    expect(await start('resume', 'one')).toBeNull();
    // One that began under the block of an older install was told nothing by a hook.
    expect(await start('resume', 'older')).toBe(SHORT);
    expect(await start('resume', 'older')).toBeNull();
  });

  test('the settings decide, also for the sessions started elsewhere', async () => {
    setSettings(open(), { instructionsOutside: 'off' });
    expect(await start('startup')).toBe(FULL);
    hosted(false);
    expect(await start('startup')).toBeNull();
    setSettings(open(), { instructionsOutside: 'full' });
    expect(await start('startup')).toBe(FULL);
    setSettings(open(), { instructions: 'off' });
    expect(await start('startup')).toBeNull();
  });

  test('a store that cannot be read costs no session its rules', async () => {
    mkdirSync(join(HOME, 'data', 'vitrine.db'), { recursive: true });
    expect(await start('startup')).toBe(FULL);
  });

  test('without an id it is told, and nothing is kept', async () => {
    expect(await instructionsNote({ source: 'startup' })).toBe(FULL);
    expect(await start('startup', '../up')).toBe(FULL);
  });

  test('what is printed, by the source and the mark of the text it holds', () => {
    expect(toPrint('startup', 'a', markOf('a'))).toBe('a');
    expect(toPrint(null, 'a', null)).toBe('a');
    expect(toPrint('resume', 'a', markOf('a'))).toBeNull();
    expect(toPrint('resume', 'a', markOf('b'))).toBe(`${REPLACES}\n\na`);
    expect(toPrint('compact', '', markOf('b'))).toBeNull();
  });
});

describe('a subagent', () => {
  test('two sentences, none for the two that only look things up', () => {
    expect(subagentNote({ agent_type: 'general-purpose' })).toBe(SUBAGENT);
    expect(subagentNote({})).toBe(SUBAGENT);
    for (const agent_type of ['Explore', 'Plan']) expect(subagentNote({ agent_type })).toBeNull();
  });

  test('it follows the setting of its session', () => {
    setSettings(open(), { instructionsOutside: 'off' });
    expect(subagentNote({})).toBe(SUBAGENT);
    hosted(false);
    expect(subagentNote({})).toBeNull();
  });
});

describe('beside the block of an older install', () => {
  const memory = join(claude, 'CLAUDE.md');
  const block = `${BLOCK_START}\n- A rule.\n${BLOCK_END}\n`;

  test('quiet while it is there, and the text once it is gone', async () => {
    writeFileSync(memory, block);
    expect(await start('startup', 'one')).toBeNull();
    expect(subagentNote({})).toBeNull();
    writeFileSync(memory, '# Mine\n');
    expect(await start('compact', 'one')).toBe(FULL);
  });

  test('with its markers changed by hand nobody knows what is left of it: told', async () => {
    writeFileSync(memory, block.replace(BLOCK_END, ''));
    expect(await start('startup')).toBe(FULL);
  });

  test('the install’s question is answered with the full text, whatever is set', async () => {
    writeFileSync(memory, block);
    hosted(false);
    setSettings(open(), { instructions: 'off' });
    expect(await instructionsNote({ source: INSTALL_CHECK })).toBe(FULL);
  });
});
