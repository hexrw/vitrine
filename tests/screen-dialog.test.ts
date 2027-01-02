// A screen of Claude Code's own in place of its input box (src/core/screen-dialog.ts), read from
// screens captured from the real Claude Code 2.1.346 (tests/claude-screens/, a folder and the
// account's details replaced): each slash command's panel, its name and keys, whether Esc leaves
// it; nothing while the input box shows; the trust question never offers Esc.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readScreenDialog } from '../src/core/screen-dialog.ts';

const screen = (name: string) =>
  readFileSync(join(import.meta.dir, 'claude-screens', `${name}.txt`), 'utf8');

describe('readScreenDialog', () => {
  test('the input box shows: no screen of its own, idle or working', () => {
    expect(readScreenDialog(screen('idle'))).toBeNull();
    expect(readScreenDialog(screen('working'))).toBeNull();
  });

  test.each([
    ['config', 'Settings', 'Settings  Status   Config   Usage   Stats', /esc to go back$/],
    ['status', 'Settings', 'Settings  Status   Config   Usage   Stats', /esc to close$/],
    ['usage', 'Settings', 'Settings  Status   Config   Usage   Stats', null],
    ['stats', 'Settings', 'Settings  Status   Config   Usage   Stats', /n to close$/],
    ['help', 'Help', 'Help  General   Commands   Custom commands', /esc to close$/],
    ['resume', 'Resume session', 'Resume session', /esc to close$/],
    ['model', 'Select model', 'Select model', /enter to save · esc to cancel$/],
    ['permissions', 'Permissions', null, /n to close$/],
    ['hooks', 'Hooks', 'Hooks', /n to close$/],
    ['mcp', 'MCP servers', 'MCP servers', /n to close$/],
    ['theme', 'Theme', 'Theme', /n to cancel$/],
    ['export', 'Export conversation', 'Export conversation', /n to cancel$/],
    ['rewind', 'Rewind', 'Rewind', /n to cancel$/],
    ['memory', 'Memory', 'Memory', /n to close$/],
    ['plugin', 'Plugins', null, /n to close$/],
    ['ide', 'Connect to an IDE', 'Connect to an IDE', /n to close$/],
    ['add-dir', 'Add directory to workspace', 'Add directory to workspace', /enter to add$/],
  ])('/%s opens a panel named %p that Esc leaves', (file, name, title, keys) => {
    const dialog = readScreenDialog(screen(file));
    expect(dialog?.kind).toBe('other');
    expect(dialog?.name).toBe(name);
    if (title) expect(dialog?.title).toBe(title);
    if (keys) expect(dialog?.keys ?? '').toMatch(keys);
    expect(dialog?.escCloses).toBe(true);
  });

  // The foot of the screen in Claude Code 2.1.358, after a turn in auto mode.
  test('an offer of Claude Code’s own after a turn, which it shows while it is idle', () => {
    const dialog = readScreenDialog(screen('auto-mode-offer'));
    expect(dialog).toMatchObject({ kind: 'other', keys: 'enter to confirm · n to cancel' });
  });

  test('the folder trust question: never Esc, which exits Claude Code', () => {
    const trust = [
      ' /w',
      '',
      ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a',
      ' well-known open source project, or work from your team).',
      '',
      ' ❯ No, exit',
      '   Yes, I trust this folder',
      '',
      ' Enter to confirm · Esc to cancel',
    ].join('\n');
    expect(readScreenDialog(trust)).toEqual({
      kind: 'trust',
      title: null,
      name: null,
      keys: null,
      escCloses: false,
    });
  });

  test('Claude Code’s question dialog is the question kind, named by its header', () => {
    const ask = [
      '────────────────────────────────────────',
      '  Ask · Sign colour',
      '',
      '  Which colour for the sign?',
      '  ❯ 1. Teal',
      '    2. Amber',
      '    3. Type something else',
      '',
      '  ↑/↓ to navigate · enter to select · esc to cancel',
    ].join('\n');
    expect(readScreenDialog(ask)).toMatchObject({ kind: 'question', name: 'Sign colour' });
  });

  test('a screen that waits for Enter, and one that shows nothing known', () => {
    const enter = ['', '  Your settings were updated.', '', '  Press Enter to continue…'].join(
      '\n',
    );
    expect(readScreenDialog(enter)).toMatchObject({ kind: 'continue', escCloses: false });
    expect(readScreenDialog('$ ls\nREADME.md\n$ ')).toBeNull();
    expect(readScreenDialog('')).toBeNull();
  });
});
