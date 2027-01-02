// What install.sh shows before it asks: `vitrine hooks install --plan` and the lines behind it name
// every hook and allow rule an install writes, and the README's list of what an install changes
// names the same ones. install.sh's question itself (the terminal, --yes, exit 2) has no test
// here: no test runs the installer. One of its functions does run alone: launchd_start, the
// agent's bootstrap tried again while launchd refuses it.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MIN_CLAUDE } from '../src/core/agent/claude.ts';
import { installChatHooks, uninstallChatHooks } from '../src/hooks/chat-hooks.ts';
import { installParts, settingsPlan } from '../src/hooks/install-plan.ts';
import {
  allowRules,
  HOOKS,
  installHooks,
  MAIL_RULE,
  RETIRED_RULES,
  uninstallHooks,
  VAULT_RULES,
} from '../src/hooks/settings.ts';
import { child, makeCli, stubClaude } from './run-cli.ts';

const BIN = '/Users/me/.local/bin/vitrine';
const CHAT = { base: 'http://127.0.0.1:4747', secret: 'secret' };
/**
 * A whole install's settings: every hook, the heavy slot's and the question tool's included, and
 * every allow rule (the vault's: `vault`; the mailboxes': `mail`; Composio's: `composio`).
 */
const full = (text: string, slot = true, vault = true, mail = true, composio = true) =>
  installChatHooks(installHooks(text, BIN, { slot, ask: true, vault, mail, composio }), CHAT);
/** Whether a plan line adds the hook of this event (PostToolUse is not PostToolUseFailure). */
const adds = (line: string, event: string) =>
  line.startsWith(`add hook ${event}:`) || line.startsWith(`add hook ${event} on `);

describe('settingsPlan', () => {
  test('a first install names every hook event and every allow rule it writes', () => {
    const lines = settingsPlan('', full(''), { bin: BIN, slot: true, ask: true });
    const { events, rules } = installParts();
    for (const event of events) {
      expect(lines.filter((l) => adds(l, event))).toHaveLength(1);
    }
    for (const rule of rules) expect(lines).toContain(`add allow rule ${rule}`);
    expect(lines).toHaveLength(events.length + rules.length);
    expect(lines).toContain(
      `add hook SessionStart: runs ${BIN} hook session-start, hook long-start and hook instructions`,
    );
    expect(lines).toContain(
      `add hook PreToolUse on Bash|Monitor|AskUserQuestion: runs ${BIN} hook pre-tool`,
    );
  });

  test('installing again changes nothing, so the plan is empty', () => {
    const text = full('{\n  "model": "opus"\n}\n');
    expect(settingsPlan(text, full(text), { bin: BIN, slot: true, ask: true })).toEqual([]);
  });

  test("the vault's rule only while the vault is on: an update with it off lists its removal", () => {
    const off = settingsPlan('', full('', true, false), { bin: BIN, slot: true, ask: true });
    for (const rule of VAULT_RULES) expect(off).not.toContain(`add allow rule ${rule}`);
    for (const rule of allowRules()) expect(off).toContain(`add allow rule ${rule}`);
    // An install from before the rule followed the setting, deployed again with the vault off.
    const before = full('');
    expect(settingsPlan(before, full(before, true, false), { bin: BIN, slot: true })).toEqual(
      VAULT_RULES.map((rule) => `remove allow rule ${rule}`),
    );
    expect(settingsPlan(full(before, true, false), before, { bin: BIN, slot: true })).toEqual(
      VAULT_RULES.map((rule) => `add allow rule ${rule}`),
    );
  });

  test('an update from a version that wrote a rule none writes now lists its removal', () => {
    const now = full('');
    for (const rule of RETIRED_RULES) {
      const before = now.replace('"mcp__vitrine__ask_owner"', `$&,\n      ${JSON.stringify(rule)}`);
      expect(settingsPlan(before, full(before), { bin: BIN, slot: true, ask: true })).toEqual([
        `remove allow rule ${rule}`,
      ]);
    }
  });

  test("the mailboxes' rule only while reading them is on: switched off, an update lists its removal", () => {
    const off = settingsPlan('', full('', true, true, false), { bin: BIN, slot: true, ask: true });
    expect(off).not.toContain(`add allow rule ${MAIL_RULE}`);
    for (const rule of VAULT_RULES) expect(off).toContain(`add allow rule ${rule}`);
    const before = full('');
    const without = full(before, true, true, false);
    expect(settingsPlan(before, without, { bin: BIN, slot: true })).toEqual([
      `remove allow rule ${MAIL_RULE}`,
    ]);
    expect(settingsPlan(without, before, { bin: BIN, slot: true })).toEqual([
      `add allow rule ${MAIL_RULE}`,
    ]);
  });

  test('an update lists only what changes', () => {
    const before = full('');
    // "Coordinate heavy commands" turned off: the slot's SessionEnd goes, PreToolUse narrows.
    const after = full(before, false);
    expect(settingsPlan(before, after, { bin: BIN, slot: false, ask: true })).toEqual([
      `update hook PreToolUse on AskUserQuestion: runs ${BIN} hook pre-tool`,
      'remove hook SessionEnd',
    ]);
  });

  test('an uninstall removes every hook and rule', () => {
    const before = full('');
    const lines = settingsPlan(before, uninstallChatHooks(uninstallHooks(before)), { bin: BIN });
    const { events, rules } = installParts();
    expect(lines).toEqual([
      ...events.map((event) => `remove hook ${event}`),
      ...rules.map((rule) => `remove allow rule ${rule}`),
    ]);
  });
});

describe("the README's list of what an install changes", () => {
  const readme = readFileSync(resolve(import.meta.dir, '../README.md'), 'utf8');
  /** The text of a `###` section, up to the next heading. */
  const section = (title: string): string => {
    const start = readme.indexOf(`\n### ${title}\n`);
    expect(start).toBeGreaterThan(-1);
    const rest = readme.slice(start + title.length + 6);
    return rest.slice(0, rest.search(/\n#{2,3} /));
  };
  /** The first cell of each row of the table whose header starts with `header`, unquoted. */
  const column = (text: string, header: string): string[] => {
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l.startsWith(`| ${header} |`));
    expect(at).toBeGreaterThan(-1);
    const rows: string[] = [];
    for (const line of lines.slice(at + 2)) {
      if (!line.startsWith('|')) break;
      rows.push(/^\| `([^`]+)` \|/.exec(line)?.[1] ?? line);
    }
    return rows;
  };

  test('names every hook event and allow rule of the code, and no other', () => {
    const text = section('What it changes on your machine');
    const { events, rules } = installParts();
    expect(column(text, 'Hook').sort()).toEqual([...events].sort());
    expect(column(text, 'Allow rule').sort()).toEqual([...rules].sort());
  });

  test('names the Claude Code version the code requires', () => {
    expect(section('Before you start')).toContain(`Claude Code ${MIN_CLAUDE} or newer`);
  });
});

describe('vitrine hooks install --plan', () => {
  const cli = makeCli('vitrine-install-plan-', 'unused');
  afterAll(() => rmSync(cli.home, { recursive: true, force: true }));
  const settings = join(cli.claude, 'settings.json');
  const USERS = '{\n  "model": "opus"\n}\n';
  // A claude command that is there but never run: a plan changes nothing.
  const stub = join(cli.home, 'bin');
  const env = { VITRINE_CLAUDE_BIN: stubClaude(stub, '') };
  const hooks = (...args: string[]) => cli.run(['hooks', ...args, '--bin', BIN], { env });

  test('lists every part, writes nothing, then nothing once installed', async () => {
    writeFileSync(settings, USERS);
    const copy = `${realpathSync(settings)}.vitrine-backup`;
    const plan = await hooks('install', '--plan');
    expect(plan.code).toBe(0);
    const lines = plan.out.trim().split('\n');
    for (const event of [...HOOKS.map((s) => s.event), 'MessageDisplay', 'PermissionRequest']) {
      expect(lines.some((l) => adds(l, event))).toBe(true);
    }
    // The vault is off in a new store: its rules are not written.
    for (const rule of allowRules()) expect(lines).toContain(`add allow rule ${rule}`);
    for (const rule of VAULT_RULES) expect(lines).not.toContain(`add allow rule ${rule}`);
    // Nor the mailboxes': reading them is off in a new store.
    expect(lines).not.toContain(`add allow rule ${MAIL_RULE}`);
    expect(lines).toContain(`copy ${settings} to ${copy} first`);
    expect(lines.some((l) => l.startsWith('add the ask_owner tool for every session'))).toBe(true);
    expect(readFileSync(settings, 'utf8')).toBe(USERS);
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(join(stub, 'claude.args'))).toBe(false);
    // Nor the chat hooks' secret: install.sh asks before anything is made.
    expect(existsSync(join(cli.home, 'hooks', 'token'))).toBe(false);
  });

  test('after an install it lists nothing; an uninstall plan lists the removals', async () => {
    writeFileSync(settings, USERS);
    // Without a claude command: the hooks and rules alone.
    await cli.run(['hooks', 'install', '--bin', BIN]);
    expect((await cli.run(['hooks', 'install', '--plan', '--bin', BIN])).out).toBe('');
    const installed = readFileSync(settings, 'utf8');
    const lines = (await cli.run(['hooks', 'uninstall', '--plan', '--bin', BIN])).out
      .trim()
      .split('\n');
    for (const rule of allowRules()) expect(lines).toContain(`remove allow rule ${rule}`);
    expect(lines).toContain('remove hook SessionStart');
    expect(lines).toContain(
      `remove ${realpathSync(settings)}.vitrine-backup, the copy made at install`,
    );
    expect(readFileSync(settings, 'utf8')).toBe(installed);
  });
});

describe("install.sh's keep_store", () => {
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-keep-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(resolve(import.meta.dir, '../install.sh'), 'utf8');
  const fn = /^keep_store\(\) \{\n[\s\S]*?\n\}\n/m.exec(source)?.[0] ?? '';
  const data = join(dir, 'data');
  mkdirSync(data);
  // A vitrine that notes its arguments and answers as the test says.
  writeFileSync(
    join(dir, 'vitrine'),
    `#!/bin/sh\necho "$@" > "${dir}/args"\necho "$SAYS"\nexit "$EXITS"\n`,
  );
  chmodSync(join(dir, 'vitrine'), 0o755);
  writeFileSync(
    join(dir, 'keep.sh'),
    [
      'set -eu',
      `ROOT=${dir} DATA=${data} BINARY=${dir}/vitrine KEPT= KEPT_OUTSIDE=`,
      'change() { echo "changed: $1"; }',
      `${fn}keep_store "$BINARY"`,
      'echo "went on: $KEPT"',
      '',
    ].join('\n'),
  );
  const keep = async (says: string, exits: number, dry = '') => {
    rmSync(join(dir, 'args'), { force: true });
    const ran = await child(['/bin/sh', join(dir, 'keep.sh')], {
      env: { PATH: '/usr/bin:/bin', SAYS: says, EXITS: String(exits), DRY: dry },
    });
    const args = join(dir, 'args');
    return { ...ran, args: existsSync(args) ? readFileSync(args, 'utf8').trim() : null };
  };

  test('runs before the build puts the new binary in place, and before the plan', () => {
    const build = source.indexOf('scripts/pinned-bun run build) >&2');
    const kept = source.lastIndexOf('keep_store "$ROOT/scripts/pinned-bun"', build);
    expect(kept).toBeGreaterThan(source.indexOf('install --cwd "$ROOT/web" --frozen-lockfile'));
    expect(build).toBeGreaterThan(kept);
    expect(source.indexOf('|| keep_store "$BINARY"')).toBeGreaterThan(build);
    expect(source.indexOf('PLANNED=$(plan_of setup_steps)')).toBeGreaterThan(
      source.indexOf('|| keep_store "$BINARY"'),
    );
  });

  test('without a store it asks nothing; with one it says the copy, or nothing when none is due', async () => {
    const first = await keep('never', 1);
    expect(first).toMatchObject({ code: 0, out: 'went on: \n', args: null });
    writeFileSync(join(data, 'vitrine.db'), '');
    const due = await keep('a copy of the database, /x.db', 0);
    expect(due.args).toBe('backup --before-update');
    expect(due.out).toBe(
      'changed: a copy of the database, /x.db\nwent on: a copy of the database, /x.db\n',
    );
    expect(await keep('', 0)).toMatchObject({ code: 0, out: 'went on: \n' });
  });

  test('a failed copy stops the install with one line; a dry run only says so', async () => {
    writeFileSync(join(data, 'vitrine.db'), '');
    const failed = await keep('vitrine: the database could not be copied', 1);
    expect(failed.code).toBe(1);
    expect(failed.out).toBe('');
    expect(failed.err).toBe(
      'install.sh: stopped, and the server was not restarted: the database could not be copied\n',
    );
    const dry = await keep('vitrine: the database could not be copied', 1, '1');
    expect(dry.args).toBe('backup --before-update --dry-run');
    expect(dry).toMatchObject({ code: 0, out: 'went on: \n' });
    expect(dry.err).toContain('the database could not be copied');
  });

  test('a binary from before the option is noted and the install goes on', async () => {
    writeFileSync(join(data, 'vitrine.db'), '');
    const old = await keep('unknown option --before-update', 2);
    expect(old).toMatchObject({ code: 0, out: 'went on: \n' });
    expect(old.err).toContain('older than this folder');
  });
});

describe("install.sh's claude_warning", () => {
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-claude-warning-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(resolve(import.meta.dir, '../install.sh'), 'utf8');
  const fn = /^claude_warning\(\) \{\n[\s\S]*?\n\}\n/m.exec(source)?.[0] ?? '';
  const bin = join(dir, 'vitrine');
  const warn = async (body: string) => {
    writeFileSync(bin, `#!/bin/sh\n${body}\n`);
    chmodSync(bin, 0o755);
    const script = join(dir, 'warn.sh');
    writeFileSync(
      script,
      `set -eu\nDATA='${dir}' BINARY='${bin}'\n${fn}claude_warning "  "\necho on\n`,
    );
    return child(['/bin/sh', script], { env: { PATH: '/usr/bin:/bin' } });
  };

  test('one line when something is wrong, none when not, and the install goes on either way', async () => {
    expect(await warn('exit 0')).toMatchObject({ code: 0, out: 'on\n' });
    const old = await warn('echo "Claude Code 2.0.1 is too old ($*)"; exit 1');
    expect(old).toMatchObject({
      code: 0,
      out: '  warning: Claude Code 2.0.1 is too old (doctor --claude)\non\n',
    });
    // A binary from before the option: its usage goes to stderr.
    expect(await warn('echo usage >&2; exit 2')).toMatchObject({ code: 0, out: 'on\n', err: '' });
  });

  test('is said in the list before the question, and in a dry run', () => {
    const list = source.indexOf('PLANNED=$(plan_of setup_steps)');
    const said = source.indexOf('claude_warning "  "', list);
    expect(said).toBeGreaterThan(list);
    expect(source.indexOf('\n    confirm\n', list)).toBeGreaterThan(said);
    expect(source).toContain('[ -z "$DRY" ] || claude_warning\n');
  });
});

describe("install.sh's launchd_start", () => {
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-launchd-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(resolve(import.meta.dir, '../install.sh'), 'utf8');
  const fn = /^launchd_start\(\) \{\n[\s\S]*?\n\}\n/m.exec(source)?.[0] ?? '';
  // A launchctl that refuses the first `refusals` bootstraps as launchd does right after a
  // bootout, and a sleep that only counts: the test waits for neither.
  const stub = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub(
    'launchctl',
    [
      `n=$(cat "${dir}/tries" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "${dir}/tries"`,
      `[ "$n" -gt "$(cat "${dir}/refusals")" ] || { echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; }`,
    ].join('\n'),
  );
  stub('sleep', `echo "$1" >> "${dir}/slept"`);
  writeFileSync(join(dir, 'run.sh'), `set -eu\n${fn}launchd_start "$1"\necho started\n`);
  const run = async (refusals: number) => {
    for (const f of ['tries', 'slept']) rmSync(join(dir, f), { force: true });
    writeFileSync(join(dir, 'refusals'), String(refusals));
    const ran = await child(['/bin/sh', join(dir, 'run.sh'), '/Users/me/agent.plist'], {
      env: { ...process.env, PATH: `${dir}:/usr/bin:/bin` },
    });
    const read = (f: string) =>
      existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '';
    return {
      ...ran,
      tries: Number(read('tries')),
      slept: read('slept').trim().split('\n').filter(Boolean),
    };
  };

  test('is in install.sh, and both agents start through it', () => {
    expect(fn).toContain('launchctl bootstrap');
    expect(source).toContain('launchd_start "$PLIST" || exit 1');
    expect(source).toContain('launchd_start "$SPLIST" || exit 1');
  });

  test('a refusal or three: tried again, two seconds apart, and the agent starts', async () => {
    const once = await run(1);
    expect(once.code).toBe(0);
    expect(once.out).toBe('started\n');
    expect(once.tries).toBe(2);
    expect(once.slept).toEqual(['2']);
    const thrice = await run(3);
    expect(thrice.code).toBe(0);
    expect(thrice.tries).toBe(4);
  });

  test("four refusals stop it loudly with launchd's words and how to start it by hand", async () => {
    const ran = await run(4);
    expect(ran.code).toBe(1);
    expect(ran.out).toBe('');
    expect(ran.tries).toBe(4);
    expect(ran.err).toContain('launchd did not start /Users/me/agent.plist after 4 tries');
    expect(ran.err).toContain('Bootstrap failed: 5');
    expect(ran.err).toContain('launchctl bootstrap gui/');
  });
});
