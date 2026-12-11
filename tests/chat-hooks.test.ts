// The chat view's http hooks in Claude Code's settings.json (src/hooks/chat-hooks.ts): exactly
// these entries written beside Vitrine's command hooks and the user's own, again changes nothing,
// a new address or secret replaces them, uninstall removes exactly them; where they post; the
// hook secret's file; and `vitrine hooks` writing them with this install's port and secret.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHAT_HOOKS,
  chatHooksEdit,
  HOOK_HEADER,
  hookBase,
  installChatHooks,
  installedChatHooks,
  isChatHandler,
  uninstallChatHooks,
} from '../src/hooks/chat-hooks.ts';
import { installedHooks, installHooks, uninstallHooks } from '../src/hooks/settings.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const BIN = '/home/me/.local/bin/vitrine';
const BASE = 'http://127.0.0.1:4747';
const SECRET = 'a'.repeat(64);
const cli = makeCli('vitrine-chat-hooks-', 'unused');
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

const USERS = `{
  "model": "opus",
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "http", "url": "https://hooks.example.com/stop", "headers": { "Authorization": "Bearer $TOKEN" } }] }
    ]
  }
}
`;

describe('the text edits', () => {
  test('writes exactly the chat hooks, each in a group of its own, beside the others', () => {
    const withCommands = installHooks(USERS, BIN);
    const out = installChatHooks(withCommands, { base: BASE, secret: SECRET });
    const hooks = JSON.parse(out).hooks as Record<string, { matcher?: string; hooks: unknown[] }[]>;
    for (const spec of CHAT_HOOKS) {
      const mine = (hooks[spec.event] ?? []).filter((g) => g.hooks.some(isChatHandler));
      expect(mine).toEqual([
        {
          hooks: [
            {
              type: 'http',
              url: `${BASE}/api/hooks/${spec.event}`,
              headers: { [HOOK_HEADER]: SECRET },
              timeout: spec.timeout,
            },
          ],
        },
      ]);
    }
    expect(CHAT_HOOKS.map((h) => `${h.event} ${h.timeout}`)).toEqual([
      'MessageDisplay 2',
      'PermissionRequest 600',
    ]);
    // The user's own Stop hook and Vitrine's command hooks are still there.
    expect(hooks.Stop?.[0]).toEqual({
      hooks: [
        {
          type: 'http',
          url: 'https://hooks.example.com/stop',
          headers: { Authorization: 'Bearer $TOKEN' },
        },
      ],
    });
    expect(installedHooks(out)).toEqual(installedHooks(withCommands));
    expect(installedChatHooks(out)).toEqual(CHAT_HOOKS.map((h) => h.event));
  });

  test('again changes nothing; a new port or secret replaces the entries', () => {
    const once = installChatHooks(USERS, { base: BASE, secret: SECRET });
    expect(installChatHooks(once, { base: BASE, secret: SECRET })).toBe(once);
    const moved = installChatHooks(once, { base: 'http://127.0.0.1:5000', secret: 'b'.repeat(64) });
    expect(moved).not.toContain('4747');
    expect(moved).not.toContain(SECRET);
    expect(installedChatHooks(moved)).toHaveLength(CHAT_HOOKS.length);
    expect(JSON.parse(moved).hooks.MessageDisplay).toHaveLength(1);
    expect(Object.keys(JSON.parse(moved).hooks)).toEqual([
      'Stop',
      'MessageDisplay',
      'PermissionRequest',
    ]);
  });

  test('uninstall removes exactly its own entries, in either order with the command hooks', () => {
    const all = installChatHooks(installHooks(USERS, BIN), { base: BASE, secret: SECRET });
    expect(uninstallHooks(uninstallChatHooks(all))).toBe(USERS);
    expect(uninstallChatHooks(uninstallHooks(all))).toBe(USERS);
    expect(uninstallChatHooks(USERS)).toBe(USERS);
    expect(installedChatHooks(uninstallChatHooks(all))).toEqual([]);
  });

  test('where the hooks post: this machine, or nowhere when the server listens beyond it', () => {
    expect(hookBase('127.0.0.1', 4747)).toBe('http://127.0.0.1:4747');
    expect(hookBase('0.0.0.0', 4800)).toBe('http://127.0.0.1:4800');
    expect(hookBase('localhost', 1)).toBe('http://127.0.0.1:1');
    expect(hookBase('::', 2)).toBe('http://[::1]:2');
    expect(hookBase('100.64.0.7', 4747)).toBeNull();
    // Off for such a server: install takes them out.
    const once = installChatHooks(USERS, { base: BASE, secret: SECRET });
    expect(chatHooksEdit(true, '100.64.0.7', 4747)(once)).toBe(USERS);
    expect(chatHooksEdit(false, '127.0.0.1', 4747)(once)).toBe(USERS);
  });
});

describe('vitrine hooks', () => {
  const settings = join(cli.claude, 'settings.json');

  test('install writes them with the install port and secret; show lists them; uninstall', async () => {
    writeFileSync(settings, USERS, { mode: 0o600 });
    writeFileSync(join(cli.home, 'config.json'), JSON.stringify({ port: 4999 }));
    await cli.run(['hooks', 'install', '--bin', BIN]);
    const secretFile = join(cli.home, 'hooks', 'token');
    const secret = readFileSync(secretFile, 'utf8').trim();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(secretFile).mode & 0o777).toBe(0o600);
    const text = readFileSync(settings, 'utf8');
    const handler = JSON.parse(text).hooks.MessageDisplay[0].hooks[0];
    expect(handler).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:4999/api/hooks/MessageDisplay',
      headers: { [HOOK_HEADER]: secret },
      timeout: 2,
    });
    expect(JSON.parse(text).hooks.PermissionRequest).toEqual([
      {
        hooks: [
          {
            type: 'http',
            url: 'http://127.0.0.1:4999/api/hooks/PermissionRequest',
            headers: { [HOOK_HEADER]: secret },
            timeout: 600,
          },
        ],
      },
    ]);
    expect((await cli.run(['hooks', 'show'])).out).toContain('MessageDisplay (chat)');
    expect((await cli.run(['hooks', 'install', '--bin', BIN])).out).toBe(
      `unchanged: ${settings}\n`,
    );
    await cli.run(['hooks', 'uninstall']);
    expect(readFileSync(settings, 'utf8')).toBe(USERS);
  });
});
