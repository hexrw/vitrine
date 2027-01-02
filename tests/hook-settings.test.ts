// Vitrine's hooks in Claude Code's settings.json: install, install again,
// uninstall, next to the user's own hooks and in oddly formatted files.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { VAULT } from '../src/cli/vault.ts';
import { followSettings } from '../src/hooks/follow-settings.ts';
import { installCheck } from '../src/hooks/install-check.ts';
import { BLOCK_END, BLOCK_START } from '../src/hooks/instructions.ts';
import {
  ALLOW_RULES,
  allowRules,
  argsOf,
  COMPOSIO_RULE,
  HOOKS,
  hookCommand,
  installedHooks,
  installedRules,
  installHooks,
  isVitrineCommand,
  MAIL_RULE,
  RETIRED_RULES,
  removeAt,
  ruleEdit,
  SLOT_HOOKS,
  uninstallHooks,
  VAULT_RULES,
  vaultRuleEdit,
  wholeHooks,
} from '../src/hooks/settings.ts';
import { makeCli } from './run-cli.ts';

// The command tests await vitrine as a child process, several per test: more than the default
// 5 s on a slow machine.
setDefaultTimeout(30_000);

const BIN = '/home/me/.local/bin/vitrine';
const cli = makeCli('vitrine-settings-', 'unused');
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

const USERS = `{
  "model": "opus",
  "permissions": { "allow": ["Bash(git status)"] },
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "prettier --write \\"$FILE\\"" }]
      }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "say done" }] }]
  },
  "statusLine": { "type": "command", "command": "~/bin/status" }
}
`;

/** A settings file as Claude Code reads it: hook groups of command handlers. */
interface Handler {
  type: string;
  command: string;
  timeout?: number;
}
type Settings = Record<string, unknown> & {
  hooks?: Record<string, { matcher?: string; hooks: Handler[] }[]>;
};
const parsed = (text: string) => JSON.parse(text) as Settings;

describe('the text edits', () => {
  test('adds the hooks and keeps everything else, in place', () => {
    const out = installHooks(USERS, BIN);
    const s = parsed(out);
    expect(s.model).toBe('opus');
    expect(s.statusLine).toEqual({ type: 'command', command: '~/bin/status' });
    expect(s.hooks?.Stop).toEqual([
      { hooks: [{ type: 'command', command: 'say done' }] },
      { hooks: [{ type: 'command', command: `${BIN} hook stop || true`, timeout: 10 }] },
    ]);
    expect(s.hooks?.PostToolUse?.[0]?.matcher).toBe('Edit|Write');
    expect(s.hooks?.PostToolUse?.[1]).toEqual({
      matcher: 'Bash|Edit|Write|MultiEdit|NotebookEdit|mcp__.*',
      hooks: [{ type: 'command', command: `${BIN} hook post-tool || true`, timeout: 10 }],
    });
    // Three commands: a long-living session's memory and the instructions are answers of their own.
    expect(s.hooks?.SessionStart).toEqual([
      {
        hooks: [
          { type: 'command', command: `${BIN} hook session-start || true`, timeout: 10 },
          { type: 'command', command: `${BIN} hook long-start || true`, timeout: 10 },
          { type: 'command', command: `${BIN} hook instructions || true`, timeout: 10 },
        ],
      },
    ]);
    expect(s.hooks?.SubagentStart).toEqual([
      { hooks: [{ type: 'command', command: `${BIN} hook subagent-start || true`, timeout: 10 }] },
    ]);
    expect(s.hooks?.UserPromptSubmit?.[0]?.hooks[0]?.command).toBe(`${BIN} hook prompt || true`);
    // The compaction, wake-up, own sleep and archive, reminder, routine, suggestion and access commands' rules join the user's own, which stay as they were; the vault's only while the vault is on.
    expect(s.permissions).toEqual({
      allow: [
        'Bash(git status)',
        'Bash(vitrine compact *)',
        'Bash(vitrine wake *)',
        'Bash(vitrine session sleep *)',
        'Bash(vitrine session archive --why *)',
        'Bash(vitrine remind *)',
        'Bash(vitrine routine *)',
        'mcp__vitrine__ask_owner',
        'Bash(vitrine suggest *)',
        'Bash(vitrine access *)',
        'Bash(vitrine presence *)',
        'Bash(vitrine lesson *)',
        'Bash(vitrine blocked *)',
        'Bash(vitrine next *)',
        'Bash(vitrine charter propose *)',
        'Bash(vitrine team)',
        'Bash(vitrine team list *)',
        'Bash(vitrine team on *)',
        'Bash(vitrine team blocked *)',
        'Bash(vitrine team done *)',
        'Bash(vitrine system *)',
      ],
    });
    expect(out).toStartWith(
      '{\n  "model": "opus",\n  "permissions": { "allow": ["Bash(git status)","Bash(vitrine compact *)","Bash(vitrine wake *)","Bash(vitrine session sleep *)","Bash(vitrine session archive --why *)","Bash(vitrine remind *)","Bash(vitrine routine *)","mcp__vitrine__ask_owner","Bash(vitrine suggest *)","Bash(vitrine access *)","Bash(vitrine presence *)","Bash(vitrine lesson *)","Bash(vitrine blocked *)","Bash(vitrine next *)","Bash(vitrine charter propose *)","Bash(vitrine team)","Bash(vitrine team list *)","Bash(vitrine team on *)","Bash(vitrine team blocked *)","Bash(vitrine team done *)","Bash(vitrine system *)"] },',
    );
    expect(out).toContain(
      '"hooks": [{ "type": "command", "command": "prettier --write \\"$FILE\\"" }]',
    );
    expect(installedHooks(out)).toEqual([
      'SessionStart',
      'SubagentStart',
      'UserPromptSubmit',
      'PostToolUse',
      'PostToolUseFailure',
      'PermissionDenied',
      'PreCompact',
      'Stop',
    ]);
  });

  test('installing again changes nothing; a new binary path replaces the old entries', () => {
    const once = installHooks(USERS, BIN);
    expect(installHooks(once, BIN)).toBe(once);
    const moved = installHooks(once, '/opt/vitrine/dist/vitrine');
    const s = parsed(moved);
    expect(s.hooks?.PostToolUse).toHaveLength(2);
    expect(s.hooks?.PostToolUse?.[1]?.hooks[0]?.command).toBe(
      '/opt/vitrine/dist/vitrine hook post-tool || true',
    );
    expect(installHooks(moved, '/opt/vitrine/dist/vitrine')).toBe(moved);
  });

  test('uninstall removes exactly its own entries and gives back the original', () => {
    expect(uninstallHooks(installHooks(USERS, BIN))).toBe(USERS);
    expect(uninstallHooks(USERS)).toBe(USERS);
    const bare = '{\n  "model": "opus"\n}\n';
    expect(uninstallHooks(installHooks(bare, BIN))).toBe(bare);
  });

  test('the allow rules for vitrine compact, vitrine wake, vitrine session sleep and archive --why, vitrine remind, vitrine routine, the question tool, vitrine suggest, vitrine vault (with the vault on) and vitrine access: added once, removed by uninstall, nothing else touched', () => {
    const ON = { vault: true };
    expect(ALLOW_RULES).toEqual([
      'Bash(vitrine compact *)',
      'Bash(vitrine wake *)',
      'Bash(vitrine session sleep *)',
      'Bash(vitrine session archive --why *)',
      'Bash(vitrine remind *)',
      'Bash(vitrine routine *)',
      'mcp__vitrine__ask_owner',
      'Bash(vitrine suggest *)',
      'Bash(vitrine vault code *)',
      'Bash(vitrine vault find *)',
      'Bash(vitrine vault list *)',
      'Bash(vitrine vault get *)',
      'Bash(vitrine vault add *)',
      'Bash(vitrine access *)',
      'Bash(vitrine presence *)',
      'Bash(vitrine lesson *)',
      'Bash(vitrine blocked *)',
      'Bash(vitrine next *)',
      'Bash(vitrine charter propose *)',
      'Bash(vitrine team)',
      'Bash(vitrine team list *)',
      'Bash(vitrine team on *)',
      'Bash(vitrine team blocked *)',
      'Bash(vitrine team done *)',
      'Bash(vitrine system *)',
      'Bash(vitrine mail *)',
      'mcp__vitrine__app_read_*',
    ]);
    // Of the session commands, only the two forms that end the session running them.
    expect(ALLOW_RULES.filter((rule) => rule.includes('vitrine session'))).toEqual([
      'Bash(vitrine session sleep *)',
      'Bash(vitrine session archive --why *)',
    ]);
    const bare = '{\n  "model": "opus"\n}\n';
    const once = installHooks(bare, BIN, ON);
    expect(parsed(once).permissions).toEqual({
      allow: [
        'Bash(vitrine compact *)',
        'Bash(vitrine wake *)',
        'Bash(vitrine session sleep *)',
        'Bash(vitrine session archive --why *)',
        'Bash(vitrine remind *)',
        'Bash(vitrine routine *)',
        'mcp__vitrine__ask_owner',
        'Bash(vitrine suggest *)',
        ...VAULT_RULES,
        'Bash(vitrine access *)',
        'Bash(vitrine presence *)',
        'Bash(vitrine lesson *)',
        'Bash(vitrine blocked *)',
        'Bash(vitrine next *)',
        'Bash(vitrine charter propose *)',
        'Bash(vitrine team)',
        'Bash(vitrine team list *)',
        'Bash(vitrine team on *)',
        'Bash(vitrine team blocked *)',
        'Bash(vitrine team done *)',
        'Bash(vitrine system *)',
      ],
    });
    expect(installHooks(once, BIN, ON)).toBe(once);
    expect(uninstallHooks(once)).toBe(bare);
    // Beside the user's own rules: theirs keep their place, deny and ask are not touched.
    const own = `{
  "permissions": {
    "allow": [
      "Bash(npm test)"
    ],
    "deny": ["Bash(vitrine compact --run *)"],
    "defaultMode": "default"
  }
}
`;
    const mixed = installHooks(own, BIN, ON);
    expect(mixed).toContain(
      '"allow": [\n      "Bash(npm test)",\n      "Bash(vitrine compact *)",\n      "Bash(vitrine wake *)",\n      "Bash(vitrine session sleep *)",\n      "Bash(vitrine session archive --why *)",\n      "Bash(vitrine remind *)",\n      "Bash(vitrine routine *)",\n      "mcp__vitrine__ask_owner",\n      "Bash(vitrine suggest *)",\n      "Bash(vitrine vault code *)",\n      "Bash(vitrine vault find *)",\n      "Bash(vitrine vault list *)",\n      "Bash(vitrine vault get *)",\n      "Bash(vitrine vault add *)",\n      "Bash(vitrine access *)",\n      "Bash(vitrine presence *)",\n      "Bash(vitrine lesson *)",\n      "Bash(vitrine blocked *)",\n      "Bash(vitrine next *)",\n      "Bash(vitrine charter propose *)",\n      "Bash(vitrine team)",\n      "Bash(vitrine team list *)",\n      "Bash(vitrine team on *)",\n      "Bash(vitrine team blocked *)",\n      "Bash(vitrine team done *)",\n      "Bash(vitrine system *)"\n    ],',
    );
    expect(parsed(mixed).permissions).toEqual({
      allow: [
        'Bash(npm test)',
        'Bash(vitrine compact *)',
        'Bash(vitrine wake *)',
        'Bash(vitrine session sleep *)',
        'Bash(vitrine session archive --why *)',
        'Bash(vitrine remind *)',
        'Bash(vitrine routine *)',
        'mcp__vitrine__ask_owner',
        'Bash(vitrine suggest *)',
        ...VAULT_RULES,
        'Bash(vitrine access *)',
        'Bash(vitrine presence *)',
        'Bash(vitrine lesson *)',
        'Bash(vitrine blocked *)',
        'Bash(vitrine next *)',
        'Bash(vitrine charter propose *)',
        'Bash(vitrine team)',
        'Bash(vitrine team list *)',
        'Bash(vitrine team on *)',
        'Bash(vitrine team blocked *)',
        'Bash(vitrine team done *)',
        'Bash(vitrine system *)',
      ],
      deny: ['Bash(vitrine compact --run *)'],
      defaultMode: 'default',
    });
    expect(uninstallHooks(mixed)).toBe(own);
    // A rule the user already has is not written twice.
    const had = '{"permissions":{"allow":["Bash(vitrine compact *)"]}}';
    expect(parsed(installHooks(had, BIN, ON)).permissions).toEqual({
      allow: [
        'Bash(vitrine compact *)',
        'Bash(vitrine wake *)',
        'Bash(vitrine session sleep *)',
        'Bash(vitrine session archive --why *)',
        'Bash(vitrine remind *)',
        'Bash(vitrine routine *)',
        'mcp__vitrine__ask_owner',
        'Bash(vitrine suggest *)',
        ...VAULT_RULES,
        'Bash(vitrine access *)',
        'Bash(vitrine presence *)',
        'Bash(vitrine lesson *)',
        'Bash(vitrine blocked *)',
        'Bash(vitrine next *)',
        'Bash(vitrine charter propose *)',
        'Bash(vitrine team)',
        'Bash(vitrine team list *)',
        'Bash(vitrine team on *)',
        'Bash(vitrine team blocked *)',
        'Bash(vitrine team done *)',
        'Bash(vitrine system *)',
      ],
    });
    expect(() => installHooks('{"permissions": []}', BIN)).toThrow(
      /"permissions" is not an object/,
    );
    expect(() => installHooks('{"permissions": {"allow": "x"}}', BIN)).toThrow(
      /"permissions.allow" is not a list/,
    );
  });

  test("the vault's rule only while the vault is on: an install with it off takes it out, a switch adds or removes it", () => {
    const noMail = ALLOW_RULES.filter((rule) => rule !== MAIL_RULE && rule !== COMPOSIO_RULE);
    expect(allowRules()).toEqual(noMail.filter((rule) => !VAULT_RULES.includes(rule)));
    expect(allowRules({ vault: true })).toEqual(noMail);
    expect(allowRules({ vault: true, mail: true, composio: true })).toEqual([...ALLOW_RULES]);
    const bare = '{\n  "model": "opus"\n}\n';
    const off = installHooks(bare, BIN);
    expect(installedRules(off)).toEqual(allowRules());
    const on = installHooks(off, BIN, { vault: true });
    expect(installedRules(on)).toEqual(noMail);
    // An install made while the rule went in for everyone, run again with the vault off.
    expect(installHooks(on, BIN)).toBe(off);
    expect(uninstallHooks(on)).toBe(bare);
    // A switch of the setting: the rule alone goes in or out, where Vitrine's hooks are.
    expect(vaultRuleEdit(true)(off)).toBe(on);
    expect(vaultRuleEdit(true)(on)).toBe(on);
    expect(vaultRuleEdit(false)(on)).toBe(off);
    expect(vaultRuleEdit(false)(off)).toBe(off);
    // A file without Vitrine's hooks (an install with --no-hooks) is left as it is.
    const theirs =
      '{"permissions":{"allow":["Bash(vitrine vault *)","Bash(vitrine vault get *)"]}}';
    expect(vaultRuleEdit(false)(theirs)).toBe(theirs);
    expect(vaultRuleEdit(true)(bare)).toBe(bare);
  });

  test('no allow rule covers vitrine vault run, which starts any command; every other vault command has one', () => {
    /** Whether Claude Code's rule covers a command line: the words before ` *`, then anything. */
    const covers = (rule: string, line: string) => {
      const start = /^Bash\((.*) \*\)$/.exec(rule)?.[1];
      return start !== undefined && (line === start || line.startsWith(`${start} `));
    };
    const free = (line: string) => ALLOW_RULES.some((rule) => covers(rule, line));
    expect(free('vitrine vault run --env A="staging.password" -- sh -c "echo hi"')).toBe(false);
    expect(free('vitrine vault run')).toBe(false);
    // A command added to `vitrine vault` is decided here before a session runs it unasked.
    const names = VAULT.map((spec) => spec.name);
    expect(names).toContain('vault run');
    expect(names.filter((name) => !free(`vitrine ${name} "staging admin"`))).toEqual(['vault run']);
  });

  test("the vault's old rule, which covered vault run, goes at an install, a switch and an uninstall", () => {
    const old = 'Bash(vitrine vault *)';
    expect(RETIRED_RULES).toEqual([old]);
    const bare = '{\n  "model": "opus"\n}\n';
    const now = installHooks(bare, BIN, { vault: true });
    // As an earlier version left the file: the one broad rule where the five are now.
    const five = VAULT_RULES.map((rule) => `      ${JSON.stringify(rule)}`).join(',\n');
    const before = now.replace(five, `      ${JSON.stringify(old)}`);
    expect(installedRules(before, RETIRED_RULES)).toEqual([old]);
    const allowed = (text: string) => installedRules(text, [...ALLOW_RULES, ...RETIRED_RULES]);
    for (const on of [installHooks(before, BIN, { vault: true }), vaultRuleEdit(true)(before)]) {
      expect(allowed(on)).not.toContain(old);
      for (const rule of VAULT_RULES) expect(allowed(on)).toContain(rule);
    }
    for (const off of [installHooks(before, BIN), vaultRuleEdit(false)(before)]) {
      expect(off).toBe(installHooks(bare, BIN));
    }
    // The switch of another setting with a rule takes it out as well.
    expect(allowed(ruleEdit([MAIL_RULE], true)(before))).not.toContain(old);
    expect(uninstallHooks(before)).toBe(bare);
    expect(uninstallHooks(now)).toBe(bare);
  });

  test("the mailboxes' rule only while reading them is on, as the vault's follows the vault", () => {
    const bare = '{\n  "model": "opus"\n}\n';
    const off = installHooks(bare, BIN);
    expect(installedRules(off)).not.toContain(MAIL_RULE);
    const on = installHooks(off, BIN, { mail: true });
    expect(installedRules(on)).toEqual(allowRules({ mail: true }));
    expect(installedRules(on)).toContain(MAIL_RULE);
    for (const rule of VAULT_RULES) expect(installedRules(on)).not.toContain(rule);
    // Run again with the setting off: the rule goes; with both on: both are in.
    expect(installHooks(on, BIN)).toBe(off);
    expect(installedRules(installHooks(on, BIN, { vault: true, mail: true }))).toEqual(
      ALLOW_RULES.filter((rule) => rule !== COMPOSIO_RULE),
    );
    expect(uninstallHooks(on)).toBe(bare);
    expect(ruleEdit([MAIL_RULE], true)(off)).toBe(on);
    expect(ruleEdit([MAIL_RULE], true)(on)).toBe(on);
    expect(ruleEdit([MAIL_RULE], false)(on)).toBe(off);
    const theirs = '{"permissions":{"allow":["Bash(vitrine mail *)"]}}';
    expect(ruleEdit([MAIL_RULE], false)(theirs)).toBe(theirs);
    expect(ruleEdit([MAIL_RULE], true)(bare)).toBe(bare);
  });

  test("the relayed reading tools' rule only while Composio is on, as the mailboxes' follows theirs", () => {
    const bare = '{\n  "model": "opus"\n}\n';
    const off = installHooks(bare, BIN);
    expect(installedRules(off)).not.toContain(COMPOSIO_RULE);
    const on = installHooks(off, BIN, { composio: true });
    expect(installedRules(on)).toEqual(allowRules({ composio: true }));
    expect(installedRules(on)).toContain('mcp__vitrine__app_read_*');
    expect(installedRules(on)).not.toContain('mcp__vitrine__app_write_*');
    expect(installHooks(on, BIN)).toBe(off);
    expect(uninstallHooks(on)).toBe(bare);
    expect(ruleEdit([COMPOSIO_RULE], true)(off)).toBe(on);
    expect(ruleEdit([COMPOSIO_RULE], false)(on)).toBe(off);
    expect(ruleEdit([COMPOSIO_RULE], true)(bare)).toBe(bare);
  });

  test('a handler of ours that shares a group with the user’s keeps the user’s', () => {
    const shared = JSON.stringify({
      hooks: {
        PostToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              { type: 'command', command: 'audit-log' },
              { type: 'command', command: '/x/vitrine hook post-tool' },
            ],
          },
        ],
      },
    });
    expect(parsed(uninstallHooks(shared)).hooks?.PostToolUse).toEqual([
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'audit-log' }] },
    ]);
  });

  test('an install from before the second SessionStart command gets it, and is not whole until then', () => {
    const now = installHooks('{\n  "model": "opus"\n}\n', BIN);
    const before = JSON.parse(now) as Settings;
    before.hooks?.SessionStart?.[0]?.hooks.pop();
    const old = `${JSON.stringify(before, null, 2)}\n`;
    expect(installedHooks(old)).toContain('SessionStart');
    expect(wholeHooks(old)).not.toContain('SessionStart');
    const updated = installHooks(old, BIN);
    expect(wholeHooks(updated)).toContain('SessionStart');
    expect(parsed(updated).hooks?.SessionStart).toEqual(parsed(now).hooks?.SessionStart);
    expect(installHooks(updated, BIN)).toBe(updated);
    expect(parsed(uninstallHooks(updated))).toEqual({ model: 'opus' });
  });

  test('an empty file, tabs, CRLF and a one-line file keep their style', () => {
    expect(parsed(installHooks('', BIN)).hooks?.SessionStart).toHaveLength(1);
    const tabs = '{\n\t"model": "opus"\n}\n';
    const tabbed = installHooks(tabs, BIN);
    expect(tabbed).toContain('\n\t"hooks": {\n\t\t"SessionStart": [');
    expect(uninstallHooks(tabbed)).toBe(tabs);
    const crlf = '{\r\n    "model": "opus"\r\n}\r\n';
    const windows = installHooks(crlf, BIN);
    expect(windows.replace(/\r\n/g, '')).not.toContain('\n');
    expect(windows).toContain('\r\n        "SessionStart": [');
    expect(uninstallHooks(windows)).toBe(crlf);
    const line =
      '{"model":"opus","hooks":{"Stop":[{"hooks":[{"type":"command","command":"say done"}]}]}}';
    const added = installHooks(line, BIN);
    // The user's own Stop hook, then Vitrine's.
    expect(parsed(added).hooks?.Stop).toHaveLength(2);
    expect(uninstallHooks(added)).toBe(line);
  });

  test('refuses a file that is not JSON, or hooks that are not what Claude Code reads', () => {
    expect(() => installHooks('{ "model": ', BIN)).toThrow(/not valid JSON/);
    expect(() => installHooks('[]', BIN)).toThrow(/not a JSON object/);
    expect(() => installHooks('{"hooks": []}', BIN)).toThrow(/"hooks" is not an object/);
    expect(() => installHooks('{"hooks": {"SessionStart": {}}}', BIN)).toThrow(/is not a list/);
  });

  test('the marker is the command, and a path with spaces is quoted', () => {
    expect(hookCommand('/Users/Jo Doe/bin/vitrine', 'prompt')).toBe(
      "'/Users/Jo Doe/bin/vitrine' hook prompt || true",
    );
    expect(isVitrineCommand("'/Users/Jo Doe/bin/vitrine' hook prompt || true")).toBe(true);
    expect(isVitrineCommand('vitrine hook post-tool')).toBe(true);
    expect(isVitrineCommand('vitrine hook post-tool-failure || true')).toBe(true);
    expect(isVitrineCommand('vitrine hook permission-denied || true')).toBe(true);
    expect(isVitrineCommand('myvitrine hook prompt')).toBe(false);
    expect(isVitrineCommand('vitrine add x')).toBe(false);
    expect(isVitrineCommand('vitrine hook stop || true')).toBe(true);
    // One it did not know for its own would stay behind after an uninstall.
    for (const spec of [...HOOKS, ...SLOT_HOOKS])
      for (const one of argsOf(spec)) expect(isVitrineCommand(hookCommand(BIN, one))).toBe(true);
    expect(HOOKS.map((h) => h.event)).toEqual([
      'SessionStart',
      'SubagentStart',
      'UserPromptSubmit',
      'PostToolUse',
      'PostToolUseFailure',
      'PermissionDenied',
      'PreCompact',
      'Stop',
    ]);
  });
});

describe('the heavy slot’s hooks', () => {
  const MINE = `{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "/home/me/bin/check-command" }] }
    ]
  }
}
`;

  test('in only with slot: PreToolUse on the shell tools and SessionEnd, beside the user’s own', () => {
    const on = installHooks(MINE, BIN, { slot: true });
    expect(installedHooks(on)).toEqual([
      'SessionStart',
      'SubagentStart',
      'UserPromptSubmit',
      'PostToolUse',
      'PostToolUseFailure',
      'PermissionDenied',
      'PreCompact',
      'Stop',
      'PreToolUse',
      'SessionEnd',
    ]);
    const pre = (JSON.parse(on) as { hooks: { PreToolUse: { hooks: { command: string }[] }[] } })
      .hooks.PreToolUse;
    expect(pre.map((g) => g.hooks[0]?.command)).toEqual([
      '/home/me/bin/check-command',
      `${BIN} hook pre-tool || true`,
    ]);
    expect(installHooks(on, BIN, { slot: true })).toBe(on);
    expect(isVitrineCommand(`${BIN} hook pre-tool || true`)).toBe(true);
    expect(isVitrineCommand('/home/me/bin/check-command')).toBe(false);
    // Off again: an install takes the slot's two out and leaves the user's.
    const off = installHooks(on, BIN);
    expect(installedHooks(off)).toEqual([
      'SessionStart',
      'SubagentStart',
      'UserPromptSubmit',
      'PostToolUse',
      'PostToolUseFailure',
      'PermissionDenied',
      'PreCompact',
      'Stop',
    ]);
    expect(off).toContain('/home/me/bin/check-command');
    expect(uninstallHooks(on)).toBe(MINE);
  });
});

describe('vitrine hooks', () => {
  const settings = join(cli.claude, 'settings.json');
  const hooks = (...args: string[]) => cli.run(['hooks', ...args, '--bin', BIN]);

  test('show, install (with one backup), again, uninstall', async () => {
    writeFileSync(settings, USERS, { mode: 0o600 });
    expect((await cli.run(['hooks'])).out).toBe(`not installed in ${settings}\n`);
    expect((await hooks('install', '--dry-run')).out).toBe(`changed: ${settings}\n`);
    expect(readFileSync(settings, 'utf8')).toBe(USERS);
    const first = await hooks('install');
    // The copy sits next to the real file (the temp folder is behind a link on macOS).
    expect(first.out).toBe(
      `changed: ${settings} (copy of the old one: ${realpathSync(settings)}.vitrine-backup)\n`,
    );
    expect(readFileSync(`${settings}.vitrine-backup`, 'utf8')).toBe(USERS);
    expect(statSync(settings).mode & 0o777).toBe(0o600);
    expect((await cli.run(['hooks', 'show'])).out).toBe(
      `installed in ${settings}: SessionStart, SubagentStart, UserPromptSubmit, PostToolUse, PostToolUseFailure, PermissionDenied, PreCompact, Stop, PreToolUse, MessageDisplay (chat), PermissionRequest (chat)\n`,
    );
    expect((await hooks('install')).out).toBe(`unchanged: ${settings}\n`);
    // Uninstalling also removes the copy the install made.
    const copy = `${realpathSync(settings)}.vitrine-backup`;
    expect((await hooks('uninstall')).out).toBe(
      `changed: ${settings}\nchanged: ${copy} removed (the copy of the settings made at install)\n`,
    );
    expect(readFileSync(settings, 'utf8')).toBe(USERS);
    expect(existsSync(copy)).toBe(false);
    expect((await hooks('uninstall')).out).toBe(`unchanged: ${settings}\n`);
  });

  test('no settings file yet: one is made; uninstall then leaves nothing behind', async () => {
    const fresh = join(cli.home, 'fresh', 'settings.json');
    expect((await cli.run(['hooks', 'uninstall', '--settings', fresh])).out).toBe(
      `unchanged: ${fresh}\n`,
    );
    expect(existsSync(fresh)).toBe(false);
    await cli.run(['hooks', 'install', '--settings', fresh, '--bin', BIN]);
    expect(installedHooks(readFileSync(fresh, 'utf8'))).toHaveLength(9);
    await cli.run(['hooks', 'uninstall', '--settings', fresh]);
    expect(JSON.parse(readFileSync(fresh, 'utf8'))).toEqual({});
  });

  test('taken out inside a session: the owner is told, and a store that cannot be opened holds nothing up', async () => {
    const file = join(cli.home, 'told', 'settings.json');
    const home = join(cli.home, 'told', 'data');
    const env = { VITRINE_HOME: home };
    const out = () => cli.run(['hooks', 'uninstall', '--settings', file], { env });
    const told = async () =>
      (
        await cli.run(['sql', "SELECT title FROM notifications WHERE kind = 'session-sent'"], {
          env,
        })
      ).out;
    await cli.run(['hooks', 'install', '--settings', file, '--bin', BIN], { env });
    await cli.run(['settings', 'get', 'advancedMode'], { env });
    expect(await out()).toMatchObject({ code: 0, err: '' });
    expect(await told()).toContain('took Vitrine’s hooks out of Claude Code');

    await cli.run(['hooks', 'install', '--settings', file, '--bin', BIN], { env });
    for (const name of ['vitrine.db-wal', 'vitrine.db-shm'])
      rmSync(join(home, name), { force: true });
    writeFileSync(join(home, 'vitrine.db'), 'no database '.repeat(400));
    const broken = await out();
    expect(broken.err).toContain('the owner was not told');
    expect(broken.code).toBe(0);
    expect(broken.out).toContain('removed (the copy of the settings made at install)');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({});
  });

  test('a linked settings file is edited where it lives', async () => {
    const dotfiles = join(cli.home, 'dotfiles');
    mkdirSync(dotfiles, { recursive: true });
    const real = join(dotfiles, 'claude-settings.json');
    writeFileSync(real, '{\n  "model": "opus"\n}\n');
    const link = join(cli.home, 'linked-settings.json');
    symlinkSync(real, link);
    await cli.run(['hooks', 'install', '--settings', link, '--bin', BIN]);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(installedHooks(readFileSync(real, 'utf8'))).toHaveLength(9);
  });

  test('a broken file is left alone and the command says why', async () => {
    const broken = join(cli.home, 'broken.json');
    writeFileSync(broken, '{ "model": ');
    const r = await cli.run(['hooks', 'install', '--settings', broken, '--bin', BIN]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('not valid JSON');
    expect(readFileSync(broken, 'utf8')).toBe('{ "model": ');
    expect((await cli.run(['hooks', 'frob'])).err).toContain(
      'install, uninstall (or remove) or show',
    );
  });
});

/**
 * Every part of a settings file, as paths: each item of a list (a hook group, a rule) and each
 * value outside lists. Taken out one at a time, each is something an install wrote.
 */
function parts(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(value)) return value.map((_, i) => [...path, i]);
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, v]) => parts(v, [...path, key]));
  }
  return [path];
}

describe('vitrine doctor expects what an install writes', () => {
  const own = makeCli('vitrine-doctor-hooks-', 'unused');
  afterAll(() => rmSync(own.home, { recursive: true, force: true }));
  const settings = join(own.claude, 'settings.json');
  // No server is reached.
  const QUIET = { VITRINE_PORT: '9', VITRINE_URL: 'http://127.0.0.1:9' };
  const hooksLine = async () =>
    (await own.run(['doctor'], { env: QUIET })).out.split('\n').find((l) => l.startsWith('hooks '));

  test('the mailboxes: off by default, said on a line of their own', async () => {
    const out = (await own.run(['doctor'], { env: QUIET })).out;
    expect(out).toMatch(/^mailboxes +off \(vitrine settings set mailboxes true\)$/m);
  });

  test('installed after an install; any one part of it taken out is missed', async () => {
    await own.run(['hooks', 'install', '--bin', BIN], { env: QUIET });
    expect(await hooksLine()).toBe(`hooks      installed in ${settings}`);
    const text = readFileSync(settings, 'utf8');
    expect(installCheck(text).missing).toEqual([]);
    // A hook (or anything else) added to the install without the doctor knowing fails here.
    const written = parts(JSON.parse(text));
    expect(written.length).toBeGreaterThanOrEqual(HOOKS.length);
    for (const path of written) {
      const missed = installCheck(removeAt(text, path)).missing.length > 0;
      expect({ path, missed }).toEqual({ path, missed: true });
    }
    // The routine command's rule: a session proposes a routine without a permission prompt.
    const settingsJson = JSON.parse(text);
    settingsJson.permissions.allow = settingsJson.permissions.allow.filter(
      (rule: string) => rule !== 'Bash(vitrine routine *)',
    );
    writeFileSync(settings, JSON.stringify(settingsJson));
    expect(await hooksLine()).toBe(
      `hooks      allow Bash(vitrine routine *) missing in ${settings} (vitrine hooks install)`,
    );
    writeFileSync(settings, removeAt(text, ['hooks', 'Stop']));
    expect(await hooksLine()).toBe(
      `hooks      Stop missing in ${settings} (vitrine hooks install)`,
    );
    writeFileSync(settings, '{}\n');
    expect(await hooksLine()).toBe(
      `hooks      NOT installed in ${settings} (vitrine hooks install)`,
    );
  });

  test("the vault's rule is expected only while the vault is on", () => {
    const off = installHooks('', BIN);
    const on = installHooks(off, BIN, { vault: true });
    // Only the hooks installHooks writes: the chat view's and the question tool's are left out.
    const only = { chat: false, ask: false };
    const named = VAULT_RULES.map((rule) => `allow ${rule}`);
    for (const part of named) expect(installCheck(off, only).expected).not.toContain(part);
    expect(installCheck(off, only).missing).toEqual([]);
    expect(installCheck(off, { ...only, vault: true }).missing).toEqual(named);
    expect(installCheck(on, { ...only, vault: true }).missing).toEqual([]);
  });

  test("the mailboxes' rule is expected only while reading them is on", () => {
    const off = installHooks('', BIN);
    const on = installHooks(off, BIN, { mail: true });
    const only = { chat: false, ask: false };
    expect(installCheck(off, only).expected).not.toContain(`allow ${MAIL_RULE}`);
    expect(installCheck(off, { ...only, mail: true }).missing).toEqual([`allow ${MAIL_RULE}`]);
    expect(installCheck(on, { ...only, mail: true }).missing).toEqual([]);
  });
});

describe('the vault setting, switched: its allow rules', () => {
  const claude = join(cli.home, 'switch-claude');
  mkdirSync(claude, { recursive: true });
  const settings = join(claude, 'settings.json');
  const follow = (was: boolean, now: boolean) =>
    followSettings({ vault: was }, { vault: now }, { claude, slot: false });

  test('switching it on adds them, off takes them out; an unchanged setting touches nothing', () => {
    const offSettings = installHooks(USERS, BIN);
    writeFileSync(settings, offSettings);
    expect(follow(false, false)).toEqual([]);
    expect(follow(true, true)).toEqual([]);
    expect(readFileSync(settings, 'utf8')).toBe(offSettings);
    expect(follow(false, true)).toHaveLength(1);
    for (const rule of VAULT_RULES) {
      expect(installedRules(readFileSync(settings, 'utf8'))).toContain(rule);
    }
    follow(true, false);
    expect(readFileSync(settings, 'utf8')).toBe(offSettings);
    // No block of Vitrine's instructions is made: the hooks compose the text.
    expect(existsSync(join(claude, 'CLAUDE.md'))).toBe(false);
  });

  test('a settings file without Vitrine hooks stays as it is', () => {
    writeFileSync(settings, USERS);
    expect(follow(false, true)).toEqual([]);
    expect(readFileSync(settings, 'utf8')).toBe(USERS);
  });
});

describe('vitrine hooks install and the block of an older version', () => {
  const claude = join(cli.home, 'move-claude');
  mkdirSync(claude, { recursive: true });
  const [settings, memory] = [join(claude, 'settings.json'), join(claude, 'CLAUDE.md')];
  const QUIET = { VITRINE_PORT: '9', VITRINE_URL: 'http://127.0.0.1:9' };
  const OWN = '# My rules\n';
  const old = `${OWN}\n${BLOCK_START}\n- A rule.\n${BLOCK_END}\n`;
  /** A command the hooks run: this version's, started from source. */
  const real = join(cli.home, 'vitrine-from-source', 'vitrine');
  mkdirSync(join(cli.home, 'vitrine-from-source'), { recursive: true });
  const main = join(import.meta.dir, '../src/cli/main.ts');
  writeFileSync(real, `#!/bin/sh\nexec '${process.execPath}' '${main}' "$@"\n`, { mode: 0o755 });
  const install = (bin: string, ...more: string[]) =>
    cli.run(['hooks', 'install', '--settings', settings, '--bin', bin, ...more], { env: QUIET });

  test('a command that does not answer: the hooks go in and the block stays', async () => {
    writeFileSync(memory, old);
    const ran = await install(BIN);
    expect(ran.out).toContain(`instructions kept: the Vitrine block in ${memory} stays: ${BIN}`);
    expect(installedHooks(readFileSync(settings, 'utf8'))).toContain('SubagentStart');
    expect(readFileSync(memory, 'utf8')).toBe(old);
  });

  test('the installed command answers: the block goes, with a copy, and nothing else', async () => {
    const plan = await install(real, '--plan');
    expect(plan.out).toContain(`instructions: take the Vitrine block out of ${memory}`);
    expect(readFileSync(memory, 'utf8')).toBe(old);
    const ran = await install(real);
    expect(ran.out).toContain(`instructions: the Vitrine block taken out of ${memory}`);
    expect(readFileSync(memory, 'utf8')).toBe(OWN);
    expect(readFileSync(`${memory}.vitrine-backup`, 'utf8')).toBe(old);
    expect((await install(real)).out).not.toContain('instructions');
  });
});
