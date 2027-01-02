// The block Vitrine kept in Claude Code's global instructions: taken out with every byte around it
// as it was (src/hooks/instructions.ts), only once the hooks carry the text
// (src/hooks/instructions-move.ts), and written again only where one is or the owner keeps it
// (src/hooks/follow-settings.ts). Every file is in a temporary folder.
import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import * as fs from 'node:fs';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { followSettings, followSlot } from '../src/hooks/follow-settings.ts';
import {
  BLOCK_END,
  BLOCK_START,
  blockState,
  putBlock,
  takeOutBlock,
  withBlock,
  withoutBlock,
} from '../src/hooks/instructions.ts';
import {
  blockBody,
  keepAsBlock,
  keptAsBlock,
  moveBlock,
  toldLine,
} from '../src/hooks/instructions-move.ts';
import { editSettingsFile, installHooks } from '../src/hooks/settings.ts';

const ROOT = join(import.meta.dir, '..');
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-block-'));
const was = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = join(HOME, 'data');
const claude = join(HOME, 'claude');
const memory = join(claude, 'CLAUDE.md');
const copy = `${memory}.vitrine-backup`;
const settings = installHooks('', '/opt/vitrine');

const OWN = '# My rules\n\nKeep it short.\n';
/** What an older install wrote. */
const OLD = `${BLOCK_START}\n## Vitrine: show the work\n\n- A rule.\n${BLOCK_END}\n`;
const held = () => readFileSync(memory, 'utf8');
const files = () => readdirSync(claude).sort();

beforeEach(() => {
  rmSync(claude, { recursive: true, force: true });
  mkdirSync(claude, { recursive: true });
  keepAsBlock(false);
});
afterAll(() => {
  if (was === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = was;
  rmSync(HOME, { recursive: true, force: true });
});

describe('the block in a text', () => {
  test('taken out: what stands around it stays as it was, to the byte', () => {
    // As an install wrote it: after an empty line, at the end.
    expect(withoutBlock(`${OWN}\n${OLD}`)).toBe(OWN);
    // Lines added after it, with their own empty lines.
    expect(withoutBlock(`${OWN}\n${OLD}\n\n## Later\n`)).toBe(`${OWN}\n\n\n## Later\n`);
    expect(withoutBlock(`${OLD}mine`)).toBe('mine');
    expect(withoutBlock(OLD)).toBe('');
    // Windows line ends, and no line end after the block.
    const crlf = `a\r\n\r\n${OLD.trimEnd()}\r\nb\r\n`;
    expect(withoutBlock(crlf)).toBe('a\r\n\r\nb\r\n');
    expect(withoutBlock(`a\n\n${OLD.trimEnd()}`)).toBe('a\n');
  });

  test('a text without one, or with markers changed by hand, is left as it is', () => {
    expect(blockState(OWN)).toBe('none');
    expect(blockState(`${OWN}\n${OLD}`)).toBe('whole');
    for (const text of [
      OLD.replace(BLOCK_END, ''),
      OLD.replace(BLOCK_START, ''),
      OLD.replace(BLOCK_START, '<!-- vitrine:start mine -->'),
      OLD.replace(BLOCK_END, '<!--vitrine:end-->'),
      `${BLOCK_END}\n${BLOCK_START}\n`,
      `${OLD}${OLD}`,
      `${OLD}${BLOCK_END}\n`,
    ]) {
      expect(blockState(text)).toBe('changed');
      expect(withoutBlock(text)).toBe(text);
      expect(withBlock(text, 'new')).toBe(text);
    }
  });

  test('written and taken out again leaves the text it began with', () => {
    for (const text of ['', OWN, `${OWN}\n\n`, 'a\r\n']) {
      const on = withBlock(text, 'one\n');
      expect(blockState(on)).toBe('whole');
      expect(on).toEndWith(`${BLOCK_START}\none\n${BLOCK_END}\n`);
      expect(withoutBlock(on)).toBe(text);
    }
    // One that is there is written in its place.
    expect(withBlock(`a\n\n${OLD}b\n`, 'two')).toBe(`a\n\n${BLOCK_START}\ntwo\n${BLOCK_END}\nb\n`);
  });
});

describe('the block in the file', () => {
  test('taken out with a copy beside it first; bytes that are no text, the mode and a link kept', () => {
    const mine = Buffer.concat([Buffer.from('caf\u00e9 \u2026 '), Buffer.from([0xff, 0xfe, 0x0a])]);
    const before = Buffer.concat([mine, Buffer.from(`\n${OLD}`), mine]);
    const real = join(HOME, 'dotfiles.md');
    writeFileSync(real, before);
    chmodSync(real, 0o600);
    symlinkSync(real, memory);
    const done = takeOutBlock(memory);
    expect(done).toMatchObject({ state: 'whole', changed: true });
    expect(readFileSync(real).equals(Buffer.concat([mine, Buffer.from('\n'), mine]))).toBe(true);
    expect(readFileSync(done.copy ?? '').equals(before)).toBe(true);
    expect(done.copy).toEndWith('dotfiles.md.vitrine-backup');
    expect(statSync(real).mode & 0o777).toBe(0o600);
    expect(statSync(done.copy ?? '').mode & 0o777).toBe(0o600);
    expect(files()).toEqual(['CLAUDE.md']);
  });

  test('what is written beside a file first is this account’s alone; then the file’s mode holds', () => {
    const settingsFile = join(claude, 'settings.json');
    writeFileSync(memory, OWN);
    writeFileSync(settingsFile, '{}\n');
    for (const path of [memory, settingsFile]) chmodSync(path, 0o640);
    const before: number[] = [];
    const setMode = fs.chmodSync;
    const seen = spyOn(fs, 'chmodSync').mockImplementation((path, mode) => {
      before.push(statSync(path).mode & 0o777);
      setMode(path, mode);
    });
    try {
      putBlock(memory, 'A rule.');
      editSettingsFile(settingsFile, () => '{ "model": "opus" }');
    } finally {
      seen.mockRestore();
    }
    expect(before).toEqual([0o600, 0o600]);
    for (const path of [memory, settingsFile]) expect(statSync(path).mode & 0o777).toBe(0o640);
    expect(held()).toContain('A rule.');
    expect(readFileSync(settingsFile, 'utf8')).toBe('{ "model": "opus" }\n');
  });

  test('an earlier copy is never written over', () => {
    writeFileSync(copy, 'words kept nowhere else');
    writeFileSync(memory, OLD);
    expect(takeOutBlock(memory).copy).toEndWith('CLAUDE.md.vitrine-backup-2');
    writeFileSync(memory, OLD);
    expect(takeOutBlock(memory).copy).toEndWith('CLAUDE.md.vitrine-backup-2');
    expect(readFileSync(copy, 'utf8')).toBe('words kept nowhere else');
  });

  test('a missing file, one without a block and a dry run write nothing', () => {
    expect(takeOutBlock(memory)).toEqual({ state: 'none', changed: false, copy: null });
    expect(files()).toEqual([]);
    writeFileSync(memory, OWN);
    expect(takeOutBlock(memory).changed).toBe(false);
    writeFileSync(memory, OLD);
    expect(takeOutBlock(memory, { dryRun: true }).changed).toBe(true);
    expect(held()).toBe(OLD);
    expect(files()).toEqual(['CLAUDE.md']);
    // The uninstall keeps no copy.
    expect(takeOutBlock(memory, { copy: false })).toMatchObject({ changed: true, copy: null });
    expect(files()).toEqual(['CLAUDE.md']);
  });
});

describe('from the block to the hooks', () => {
  const yes = async () => null;
  const never = async () => {
    throw new Error('asked');
  };

  test('the block goes once the hooks are in and answer', async () => {
    writeFileSync(memory, `${OWN}\n${OLD}`);
    const { did, kept } = await moveBlock(memory, { settings, answers: yes });
    expect(did).toContain(`the Vitrine block taken out of ${memory}`);
    expect(did).toContain(`copy of the file before: `);
    expect(kept).toBeNull();
    expect(held()).toBe(OWN);
    expect(readFileSync(copy, 'utf8')).toBe(`${OWN}\n${OLD}`);
    // Again: nothing to do, and nobody is asked.
    expect(await moveBlock(memory, { settings, answers: never })).toEqual({
      did: null,
      kept: null,
    });
  });

  test('it stays, and says why, while the hooks cannot carry the text', async () => {
    writeFileSync(memory, `${OWN}\n${OLD}`);
    const off = settings.replace('{', '{ "disableAllHooks": true,');
    const older = settings.replaceAll('hook instructions', 'hook something-else');
    for (const [text, answers, why] of [
      ['', never, 'are not installed'],
      [older, never, 'are not installed'],
      [off, never, 'disableAllHooks'],
      [settings, async () => 'no answer', 'no answer'],
    ] as const) {
      const { did, kept } = await moveBlock(memory, { settings: text, answers });
      expect(did).toBeNull();
      expect(kept).toContain(why);
    }
    expect(held()).toBe(`${OWN}\n${OLD}`);
    expect(files()).toEqual(['CLAUDE.md']);
  });

  test('a dry run says so and writes nothing; markers changed by hand are left alone', async () => {
    writeFileSync(memory, OLD);
    const dry = await moveBlock(memory, { settings: '', answers: never, dryRun: true });
    expect(dry.did).toContain('a copy of the file is kept beside it');
    const changed = OLD.replace(BLOCK_END, '');
    writeFileSync(memory, changed);
    const { did, kept } = await moveBlock(memory, { settings, answers: never });
    expect(did).toBeNull();
    expect(kept).toContain('were changed by hand');
    expect(held()).toBe(changed);
    expect(files()).toEqual(['CLAUDE.md']);
  });

  test('a block the owner keeps is written by every install, and never taken out', async () => {
    keepAsBlock(true);
    expect(keptAsBlock()).toBe(true);
    writeFileSync(memory, `${OWN}\n${OLD}`);
    expect((await moveBlock(memory, { settings, answers: never })).did).toContain('written');
    expect(held()).toBe(withBlock(OWN, blockBody()));
    expect((await moveBlock(memory, { settings, answers: never })).did).toBeNull();
  });

  test('the doctor says where the text comes from, and what to do about an old block', () => {
    const line = (given: Partial<Parameters<typeof toldLine>[0]>) =>
      toldLine({
        memory: '/c/CLAUDE.md',
        state: 'none',
        asBlock: false,
        notCarried: null,
        settings: {},
        ...given,
      });
    expect(line({})).toBe(
      'from the hooks: full for sessions Vitrine runs, pointer for those started elsewhere; no block in /c/CLAUDE.md',
    );
    expect(line({ settings: { instructionsOutside: 'off' } })).toContain('nothing for those');
    expect(line({ state: 'whole' })).toContain('take it out (vitrine hooks install)');
    expect(line({ state: 'whole', asBlock: true })).toContain('as you chose');
    expect(line({ state: 'changed' })).toContain('were changed by hand');
    expect(line({ settings: { instructions: 'off' } })).toStartWith('off: ');
    expect(line({ notCarried: 'no hooks' })).toStartWith('NONE: no hooks (vitrine hooks install)');
  });
});

describe('a switch of a setting, where a block still stands', () => {
  const places = { claude, root: ROOT, slot: false };
  const block = (one: Parameters<typeof blockBody>[0], slot = false) =>
    withBlock(OWN, Buffer.from(blockBody(one, slot, ROOT)).toString('latin1'));
  const read = () => readFileSync(memory, 'latin1');
  const wrote = [`the Vitrine block in ${memory} written`];

  test('the block follows the features and the form, and goes when the text is switched off', () => {
    putBlock(memory, blockBody({}, false, ROOT));
    writeFileSync(memory, `${OWN}\n${held()}`);
    expect(followSettings({}, { improvements: true }, places)).toEqual([]);
    expect(followSettings({}, { improvements: false }, places)).toEqual(wrote);
    expect(read()).toBe(block({ improvements: false }));
    expect(followSettings({ improvements: false }, { instructions: 'short' }, places)).toEqual(
      wrote,
    );
    expect(read()).toBe(block({ instructions: 'short' }));
    // The short form has no line about the heavy slot.
    expect(followSlot(true, { instructions: 'short' }, places)).toEqual([]);
    followSettings({ instructions: 'short' }, {}, places);
    expect(followSlot(true, {}, places)).toEqual(wrote);
    expect(read()).toBe(block({}, true));
    expect(followSettings({}, { instructions: 'off' }, places)).toEqual([
      `the Vitrine block taken out of ${memory}`,
    ]);
    expect(held()).toBe(OWN);
  });

  test('a file without a block stays as it is, and a missing one is not made', () => {
    expect(followSettings({}, { improvements: false }, places)).toEqual([]);
    expect(existsSync(memory)).toBe(false);
    writeFileSync(memory, OWN);
    expect(followSlot(true, {}, places)).toEqual([]);
    expect(followSettings({ instructions: 'off' }, {}, places)).toEqual([]);
    expect(held()).toBe(OWN);
  });

  test('the block the owner keeps comes back when the text is switched on again', () => {
    keepAsBlock(true);
    writeFileSync(memory, OWN);
    expect(followSettings({ instructions: 'off' }, {}, places)).toEqual(wrote);
    expect(read()).toBe(block({}));
  });
});
