// install.sh as a whole on a Linux machine, against fakes: a temporary checkout whose built vitrine
// is a stub, a home folder of its own, and `uname`, `systemctl`, `launchctl`, `claude` and
// `tailscale` first on PATH. Nothing here builds, starts a service or touches this machine's own
// install. The desktop app (--desktop) with the real desktop/build and a Tauri command that is a
// stub: it writes the file a build would.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BLOCK_END, BLOCK_START } from '../src/hooks/instructions.ts';
import { child } from './run-cli.ts';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-install-')));
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

const program = (path: string, body: string) => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

/** A built checkout and a Linux machine whose user service manager answers, or does not. */
/** The block an older version wrote in Claude Code's CLAUDE.md. */
const OLD_BLOCK = `${BLOCK_START}\n## Vitrine: show the work\n\n- A rule.\n${BLOCK_END}\n`;

function machine(name: string, manager: 'answers' | 'silent') {
  const base = join(HOME, name);
  const root = join(base, 'vitrine');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  for (const dir of ['dist', 'web/dist', 'skills/demo']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  mkdirSync(home);
  mkdirSync(bin);
  mkdirSync(join(root, 'src/hooks'), { recursive: true });
  for (const file of ['install.sh', 'src/hooks/instructions.ts']) {
    copyFileSync(resolve(import.meta.dir, '..', file), join(root, file));
  }
  writeFileSync(join(root, 'web/dist/index.html'), '');
  // The built command: it keeps the setting of what sessions are told, and knows no other.
  const form = join(base, 'form');
  program(
    join(root, 'dist/vitrine'),
    `case "$*" in
  "settings get instructions") cat '${form}' 2>/dev/null || echo full ;;
  "settings set instructions "*) echo "$4" > '${form}' ;;
  "settings get "*) exit 2 ;;
  "doctor --server") cat '${join(base, 'server')}'; [ ! -f '${join(base, 'down')}' ] ;;
esac`,
  );
  const answers = (up: boolean) => {
    writeFileSync(
      join(base, 'server'),
      up ? 'Vitrine answers at http://localhost:4747\n' : 'Nothing answered there.\n',
    );
    if (up) rmSync(join(base, 'down'), { force: true });
    else writeFileSync(join(base, 'down'), '');
  };
  answers(true);
  symlinkSync(process.execPath, join(bin, 'bun'));
  program(join(bin, 'uname'), 'echo Linux');
  // Linux refuses a link to an empty path and a Mac makes it; here both refuse.
  program(
    join(bin, 'ln'),
    `for given; do
  [ -n "$given" ] || { echo 'ln: an empty path: No such file or directory' >&2; exit 1; }
done
exec /bin/ln "$@"`,
  );
  // Never reached here; no real one could be, whatever the script asks for.
  for (const real of ['launchctl', 'claude', 'tailscale']) {
    program(join(bin, real), `echo "${real} $*" >> '${join(base, 'real.log')}'\nexit 1`);
  }
  const asked = join(base, 'systemctl.log');
  program(
    join(bin, 'systemctl'),
    // A service runs once it was asked to (re)start.
    manager === 'answers'
      ? `echo "$*" >> '${asked}'
case "$*" in
  "--user is-active "*) for unit; do :; done; grep -qxF -e "--user restart $unit" '${asked}' ;;
esac`
      : `echo "$*" >> '${asked}'\necho 'Failed to connect to bus: No medium found' >&2\nexit 1`,
  );
  const units = join(home, '.config/systemd/user');
  const run = (...args: string[]) =>
    child(['/bin/sh', join(root, 'install.sh'), ...args], {
      cwd: base,
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
    });
  return {
    root,
    home,
    bin,
    units,
    /** What systemctl was asked, one line per call. */
    asked: () => (existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n') : []),
    /** The machine's own programs it reached for: none. */
    reached: () => existsSync(join(base, 'real.log')),
    // Without the hooks, and with sessions told nothing: the hooks need the real command.
    install: (...args: string[]) => run(...args, '--no-instructions', '--no-hooks'),
    run,
    /** Whether the server answers once its service was started, as `vitrine doctor --server` says it. */
    answers,
    /** Claude Code's global instructions on this machine. */
    memory: join(home, '.claude/CLAUDE.md'),
    /** What the setting "Instructions for Claude" holds, as the stub keeps it; null: unset. */
    form: () => (existsSync(form) ? readFileSync(form, 'utf8').trim() : null),
    /** The setting as the owner chose it, in a store that is there. */
    choose: (value: string) => {
      mkdirSync(join(root, 'data'), { recursive: true });
      writeFileSync(join(root, 'data/vitrine.db'), '');
      writeFileSync(form, `${value}\n`);
    },
  };
}

const linked = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

describe('install.sh on Linux', () => {
  test('a service manager that answers: both units are written and started', async () => {
    const m = machine('answers', 'answers');
    const ran = await m.install('--no-build', '--yes');
    expect(ran.err).not.toContain('install.sh:');
    expect(ran.code).toBe(0);
    expect(existsSync(join(m.units, 'vitrine.service'))).toBe(true);
    expect(existsSync(join(m.units, 'vitrine-sessions.service'))).toBe(true);
    expect(m.asked()[0]).toBe('--user show-environment');
    expect(m.asked()).toContain('--user restart vitrine.service');
    expect(m.reached()).toBe(false);
    // Ends with the way on: the address, the first step there, and the page with the next ones.
    expect(ran.out).toContain('Open Vitrine: http://localhost:4747 (or run vitrine open)');
    expect(ran.out).toContain('press New session and choose a folder of yours');
    expect(ran.out).toContain('Start here, the first page of the Guide');
    expect(ran.out).not.toMatch(/the board|Nothing was changed/);
    expect(ran.out).not.toContain('Run the server yourself');
    // The services of an account stop at its logout unless it lingers: said with the one command.
    // The account as the script asks for it: userInfo() has only what USER says, if it is set.
    const me = (await child(['/usr/bin/id', '-un'])).out.trim();
    expect(me).not.toBe('');
    const lingers = existsSync(`/var/lib/systemd/linger/${me}`);
    expect(ran.out.includes(`lingering is off for ${me}: `)).toBe(!lingers);
    expect(ran.out.includes(`\n  sudo loginctl enable-linger ${me}\n`)).toBe(!lingers);
    // Asked once the service was started, before the install says it is done.
    const lines = ran.out.split('\n');
    const answered = lines.indexOf('Vitrine answers at http://localhost:4747');
    expect(answered).toBeGreaterThan(-1);
    expect(answered).toBeLessThan(lines.findIndex((l) => l.startsWith('Vitrine is installed.')));
  }, 30_000);

  test('a first install starts the services; an update that rewrites a unit says so, and that sessions end', async () => {
    const m = machine('words', 'answers');
    const [server, daemon] = ['vitrine.service', 'vitrine-sessions.service'].map((unit) =>
      join(m.units, unit),
    ) as [string, string];
    const first = await m.install('--no-build', '--yes');
    expect(first.code).toBe(0);
    expect(first.out).toContain(`  the server: systemd user unit ${server}, started now; `);
    expect(first.out).toContain(`  the session daemon: systemd user unit ${daemon}, started now; `);
    expect(first.out).toContain('changed: server start (systemd user unit: vitrine.service)\n');
    expect(first.out).toContain(
      'changed: session daemon start (systemd user unit: vitrine-sessions.service)\n',
    );
    expect(first.out).not.toMatch(/sessions? .*\bend\b|restart|rewritten/);

    for (const unit of [server, daemon]) {
      writeFileSync(unit, `# from an older version\n${readFileSync(unit, 'utf8')}`);
    }
    const update = await m.install('--no-build', '--yes');
    expect(update.code).toBe(0);
    expect(update.out).toContain(
      `  the server's systemd user unit ${server} rewritten, and the server started again with it\n`,
    );
    expect(update.out).toContain(`  the session daemon's systemd user unit ${daemon} rewritten\n`);
    expect(update.out).toContain(
      '  restart the session daemon because its systemd unit changed: the sessions running in it end and come back sleeping\n',
    );
    expect(update.out).toContain('changed: server restart (systemd user unit: vitrine.service)\n');
    expect(update.out).toContain(
      'changed: session daemon restart (systemd user unit: vitrine-sessions.service) because its systemd unit changed; running sessions end and come back sleeping\n',
    );
    expect(update.out).not.toContain('started now');
  }, 60_000);

  test('the same words on a Mac, for its launchd agents', async () => {
    const m = machine('words-mac', 'answers');
    const loaded = join(m.home, 'loaded');
    mkdirSync(loaded);
    program(join(m.bin, 'uname'), 'echo Darwin');
    program(
      join(m.bin, 'launchctl'),
      `case "$1" in
  print) [ -f "${loaded}/\${2##*/}" ] ;;
  bootstrap) : > "${loaded}/$(basename "$3" .plist)" ;;
  bootout) rm "${loaded}/\${2##*/}" ;;
esac`,
    );
    const [server, daemon] = ['com.vitrine.server', 'com.vitrine.sessions'].map((label) =>
      join(m.home, 'Library/LaunchAgents', `${label}.plist`),
    ) as [string, string];
    const first = await m.install('--no-build', '--yes');
    expect(first.code).toBe(0);
    expect(first.out).toContain(
      `  the server: launchd agent ${server}, started now and at login; `,
    );
    expect(first.out).toContain(
      `  the session daemon: launchd agent ${daemon}, started now and at login; `,
    );
    expect(first.out).toContain('changed: server start (launchd: com.vitrine.server)\n');
    expect(first.out).toContain('changed: session daemon start (launchd: com.vitrine.sessions)\n');
    expect(first.out).not.toMatch(/sessions? .*\bend\b|restart|rewritten/);

    for (const agent of [server, daemon]) {
      writeFileSync(agent, `${readFileSync(agent, 'utf8')}<!-- from an older version -->\n`);
    }
    const update = await m.install('--no-build', '--yes');
    expect(update.code).toBe(0);
    expect(update.out).toContain(
      `  the server's launchd agent ${server} rewritten, and the server started again with it\n`,
    );
    expect(update.out).toContain(
      `  the session daemon's launchd agent ${daemon} rewritten\n  restart the session daemon because its launchd agent changed: the sessions running in it end and come back sleeping\n`,
    );
    expect(update.out).toContain(
      'changed: session daemon restart (launchd: com.vitrine.sessions) because its launchd agent changed; running sessions end and come back sleeping\n',
    );
    expect(m.reached()).toBe(false);
  }, 60_000);

  test('a server that does not answer: the install and an update say so and exit 3', async () => {
    const m = machine('no-answer', 'answers');
    m.answers(false);
    const ran = await m.install('--no-build', '--yes');
    expect(ran.code).toBe(3);
    expect(ran.err).toContain(
      "install.sh: the server's service was started, but Vitrine does not answer. Nothing answered there.",
    );
    expect(ran.out).not.toContain('Vitrine is installed');
    // All the rest is in place.
    expect(existsSync(join(m.units, 'vitrine-sessions.service'))).toBe(true);
    // Again with nothing to change: still said, never "all is well".
    const again = await m.install('--no-build', '--yes');
    expect(again.code).toBe(3);
    m.answers(true);
    const fixed = await m.install('--no-build', '--yes');
    expect(fixed.code).toBe(0);
    expect(fixed.out).toContain('Vitrine answers at http://localhost:4747');
  }, 60_000);

  test('a dry run only says that it would check; without a service nothing is checked', async () => {
    const m = machine('check-dry', 'answers');
    m.answers(false);
    const dry = await m.install('--no-build', '--dry-run');
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('would check that Vitrine answers at http://localhost:4747');
    // It ends with the way on, and offers no command that is not installed yet.
    expect(dry.out).toEndWith('Nothing was changed. To install: ./install.sh\n');
    expect(dry.out).not.toContain('vitrine setup-browser');
    const bare = await m.install('--no-build', '--yes', '--no-service');
    expect(bare.code).toBe(0);
    expect(`${bare.out}${bare.err}`).not.toMatch(/Vitrine (answers|does not answer)/);
  }, 60_000);

  test('systemctl with no user session: a whole install without services, saying why', async () => {
    const m = machine('silent', 'silent');
    const ran = await m.install('--no-build', '--yes');
    expect(ran.code).toBe(0);
    // Asked once, before anything is written, and never again.
    expect(m.asked()).toEqual(['--user show-environment']);
    expect(existsSync(m.units)).toBe(false);
    expect(linked(join(m.home, '.local/bin/vitrine'))).toBe(true);
    const lines = ran.out.split('\n');
    const server = lines.find((l) => l.includes('Run the server yourself: vitrine serve'));
    expect(server).toContain("your user's service manager does not answer");
    expect(ran.out).toContain('Run the session daemon yourself: vitrine session daemon');
    // Said in the list too, before the question.
    const listed = lines.findIndex((l) => l.startsWith('  no server or session daemon: '));
    expect(listed).toBeGreaterThan(-1);
    expect(listed).toBeLessThan(lines.findIndex((l) => l.startsWith('changed: ')));
    expect(ran.out).toContain('Start the server with vitrine serve');
  }, 30_000);

  test('an uninstall there removes the units and their start at login, and says what may still run', async () => {
    const m = machine('uninstall', 'silent');
    const wants = join(m.units, 'default.target.wants');
    mkdirSync(wants, { recursive: true });
    for (const unit of ['vitrine.service', 'vitrine-sessions.service']) {
      writeFileSync(join(m.units, unit), `ExecStart="${join(m.root, 'dist/vitrine')}" serve\n`);
      symlinkSync(join(m.units, unit), join(wants, unit));
    }
    const ran = await m.install('--uninstall', '--yes');
    expect(ran.code).toBe(0);
    expect(m.asked()).toEqual(['--user show-environment']);
    for (const unit of ['vitrine.service', 'vitrine-sessions.service']) {
      expect(existsSync(join(m.units, unit))).toBe(false);
      expect(linked(join(wants, unit))).toBe(false);
    }
    expect(ran.out).toContain('what still runs of vitrine.service and vitrine-sessions.service');
    expect(ran.out).toContain('it was not stopped');
  }, 30_000);

  test('without Claude Code the install says that ask_owner is not in, and what to run later', async () => {
    const m = machine('no-claude', 'silent');
    const note = 'ask_owner not registered: no claude command on PATH; run vitrine hooks install';
    program(
      join(m.root, 'dist/vitrine'),
      `case "$*" in
  *--plan*) ;;
  "hooks install "*) echo 'vitrine: ${note}' >&2; echo 'unchanged: settings.json' ;;
  "settings get "*) exit 2 ;;
esac`,
    );
    const ran = await m.run('--no-build', '--yes', '--no-instructions');
    expect(ran.code).toBe(0);
    expect(ran.err).toContain(`note: ${note}\n`);
  }, 30_000);

  test("the services' PATH: the folders of the person's tools and of snap, Linuxbrew and their own, never one open to everybody", async () => {
    const m = machine('path', 'answers');
    const folder = (path: string, tool?: string, mode = 0o755) => {
      const dir = join(m.home, path);
      mkdirSync(dir, { recursive: true });
      if (tool) program(join(dir, tool), 'exit 0');
      chmodSync(dir, mode);
      return dir;
    };
    const gh = folder('apps/gh', 'gh');
    const real = folder('versions/node-22/bin', 'node');
    // A version manager's link for this shell alone.
    symlinkSync(real, join(m.home, 'shell-1234'));
    const open = folder('open', 'glab', 0o777);
    const below = folder('open/below', 'ffmpeg');
    const plain = folder('unrelated', 'some-program');
    const own = [folder('.linuxbrew/bin'), folder('.cargo/bin'), folder('.bun/bin')];
    const PATH = [m.bin, gh, join(m.home, 'shell-1234'), open, below, plain, '/usr/bin', '/bin'];
    const install = (...args: string[]) =>
      child(
        [
          '/bin/sh',
          join(m.root, 'install.sh'),
          '--no-build',
          '--yes',
          '--no-instructions',
          '--no-hooks',
          ...args,
        ],
        { cwd: m.home, env: { HOME: m.home, PATH: PATH.join(':') } },
      );
    expect((await install()).code).toBe(0);
    for (const unit of ['vitrine.service', 'vitrine-sessions.service']) {
      const text = readFileSync(join(m.units, unit), 'utf8');
      const path = /^Environment="PATH=(.*)"$/m.exec(text)?.[1]?.split(':') ?? [];
      expect(path[0]).toBe(join(m.home, '.local/bin'));
      expect(path.slice(-3)).toEqual(['/usr/local/bin', '/usr/bin', '/bin']);
      for (const dir of [gh, real, ...own]) expect(path).toContain(dir);
      for (const dir of [open, below, plain, join(m.home, 'shell-1234')]) {
        expect(path).not.toContain(dir);
      }
      expect(new Set(path).size).toBe(path.length);
      // Folders that are not there are not named.
      expect(path.filter((dir) => !existsSync(dir) && dir !== '/usr/local/bin')).toEqual([]);
    }

    // Another PATH alone: the server restarts with it, the session daemon at its next start.
    rmSync(join(m.home, '.cargo'), { recursive: true });
    const count = (line: string) => m.asked().filter((l) => l === line).length;
    const daemons = count('--user restart vitrine-sessions.service');
    const servers = count('--user restart vitrine.service');
    const again = await install();
    expect(again.code).toBe(0);
    expect(again.out).toContain('rewritten: another PATH, which it takes at its next start\n');
    expect(readFileSync(join(m.units, 'vitrine-sessions.service'), 'utf8')).not.toContain('.cargo');
    expect(count('--user restart vitrine.service')).toBe(servers + 1);
    expect(count('--user restart vitrine-sessions.service')).toBe(daemons);
  }, 60_000);

  test('XDG_CONFIG_HOME: the units go there, one of an older install moves, an uninstall finds both', async () => {
    const m = machine('xdg', 'answers');
    const config = join(m.home, 'settings');
    const units = join(config, 'systemd/user');
    const names = ['vitrine.service', 'vitrine-sessions.service'];
    const run = (env: Record<string, string>, ...args: string[]) =>
      child(
        [
          '/bin/sh',
          join(m.root, 'install.sh'),
          '--yes',
          '--no-instructions',
          '--no-hooks',
          ...args,
        ],
        { cwd: m.home, env: { HOME: m.home, PATH: `${m.bin}:/usr/bin:/bin`, ...env } },
      );
    const there = (folder: string) => names.map((name) => existsSync(join(folder, name)));
    // As an install from before the variable was honoured left them.
    expect((await run({}, '--no-build')).code).toBe(0);
    expect(there(m.units)).toEqual([true, true]);
    const moved = await run({ XDG_CONFIG_HOME: config }, '--no-build');
    expect(moved.code).toBe(0);
    expect(moved.out).toContain(`remove the unit ${join(m.units, 'vitrine.service')}`);
    expect(there(units)).toEqual([true, true]);
    expect(there(m.units)).toEqual([false, false]);

    // Both places at once, and somebody else's unit under the same name.
    writeFileSync(join(m.units, 'vitrine.service'), readFileSync(join(units, 'vitrine.service')));
    writeFileSync(join(m.units, 'vitrine-sessions.service'), 'ExecStart="/opt/other/vitrine"\n');
    const gone = await run({ XDG_CONFIG_HOME: config }, '--uninstall');
    expect(gone.code).toBe(0);
    expect(there(units)).toEqual([false, false]);
    expect(there(m.units)).toEqual([false, true]);
  }, 60_000);

  test('a manager that looks in another folder gets a link to each unit; an uninstall follows it', async () => {
    const m = machine('xdg-manager', 'answers');
    // The manager's own XDG_CONFIG_HOME, which the shell does not have.
    const config = join(m.home, 'managers');
    const looks = join(config, 'systemd/user');
    const names = ['vitrine.service', 'vitrine-sessions.service'];
    mkdirSync(looks, { recursive: true });
    program(
      join(m.bin, 'systemctl'),
      `last=; for last; do :; done
unit='${looks}'/$(basename "$last")
case "$*" in
  *"--property=LoadState"*) if [ -f "$unit" ]; then echo loaded; else echo not-found; fi ;;
  "--user link "*) ln -s "$last" "$unit" ;;
  "--user disable "*) [ ! -L "$unit" ] || rm "$unit" ;;
  "--user restart "* | "--user is-enabled "*) [ -f "$unit" ] || { echo "Unit $last not found." >&2; exit 5; } ;;
esac`,
    );
    const run = (env: Record<string, string>, ...args: string[]) =>
      child(
        [
          '/bin/sh',
          join(m.root, 'install.sh'),
          '--yes',
          '--no-instructions',
          '--no-hooks',
          ...args,
        ],
        { cwd: m.home, env: { HOME: m.home, PATH: `${m.bin}:/usr/bin:/bin`, ...env } },
      );
    const there = (folder: string) => names.map((name) => existsSync(join(folder, name)));
    const first = await run({}, '--no-build');
    expect(first.err).not.toContain('not found');
    expect(first.code).toBe(0);
    for (const name of names) expect(readlinkSync(join(looks, name))).toBe(join(m.units, name));
    // A link that went missing comes back, with no unit to write.
    rmSync(join(looks, 'vitrine.service'));
    expect((await run({}, '--no-build')).code).toBe(0);
    expect(there(looks)).toEqual([true, true]);

    // From a shell that has the variable the links are met first: the units go with them.
    const gone = await run({ XDG_CONFIG_HOME: config }, '--uninstall');
    expect(gone.code).toBe(0);
    expect(there(looks)).toEqual([false, false]);
    expect(there(m.units)).toEqual([false, false]);
  }, 60_000);

  test('an uninstall takes what it left empty, and nothing with something of the person’s in it', async () => {
    /** An installed machine whose built command removes leftovers with the real code. */
    const installed = async (name: string) => {
      const m = machine(name, 'silent');
      const main = resolve(import.meta.dir, '../src/cli/main.ts');
      program(
        join(m.root, 'dist/vitrine'),
        `case "$*" in
  *--plan*) echo 'remove hook Stop' ;;
  "hooks "*) echo 'changed: settings.json' ;;
  "settings get "*) exit 2 ;;
  "uninstall "*) exec '${process.execPath}' '${main}' "$@" ;;
esac`,
      );
      expect((await m.run('--no-build', '--yes')).code).toBe(0);
      // What an install from before the hooks told sessions of Vitrine left behind.
      writeFileSync(m.memory, OLD_BLOCK);
      return m;
    };
    const bare = await installed('leftovers');
    const claude = join(bare.home, '.claude');
    writeFileSync(join(claude, 'settings.json'), '{}\n');
    const all = [
      bare.memory,
      join(claude, 'settings.json'),
      join(claude, 'skills'),
      join(bare.home, '.local/bin'),
    ];
    const dry = await bare.run('--uninstall', '--dry-run');
    expect(dry.out).toContain('would then remove those with nothing left in them: ');
    for (const path of all) expect(existsSync(path)).toBe(true);
    const gone = await bare.run('--uninstall', '--yes');
    expect(gone.code).toBe(0);
    for (const path of all) {
      expect(gone.out).toContain(`changed: ${path} removed: nothing was left in it\n`);
      expect(existsSync(path)).toBe(false);
    }
    expect(existsSync(claude)).toBe(true);

    const owned = await installed('leftovers-owned');
    const settings = join(owned.home, '.claude/settings.json');
    writeFileSync(settings, '{ "model": "opus" }\n');
    writeFileSync(owned.memory, `# Mine\n\n${readFileSync(owned.memory, 'utf8')}`);
    mkdirSync(join(owned.home, '.claude/skills/mine'));
    writeFileSync(join(owned.home, '.local/bin/tool'), '');
    const kept = await owned.run('--uninstall', '--yes');
    expect(kept.code).toBe(0);
    expect(kept.out).not.toContain('nothing was left in it');
    expect(readFileSync(settings, 'utf8')).toBe('{ "model": "opus" }\n');
    expect(readFileSync(owned.memory, 'utf8')).toBe('# Mine\n');
  }, 60_000);

  // By /proc, which only a real Linux has.
  test.if(process.platform === 'linux')(
    'a server and a session daemon started by hand are named: at an update, and as left by an uninstall',
    async () => {
      const m = machine('by-hand', 'silent');
      expect((await m.install('--no-build', '--yes')).code).toBe(0);
      // Programs whose file is dist/vitrine, run as `vitrine serve` and `vitrine session daemon`:
      // a shell on scripts of those names, which wait until they are stopped.
      const binary = join(m.root, 'dist/vitrine');
      const stub = readFileSync(binary);
      rmSync(binary);
      copyFileSync(realpathSync('/bin/sh'), binary);
      const wait = 'echo ready\nwhile read -r _; do :; done\n';
      for (const name of ['serve', 'session']) writeFileSync(join(m.home, name), wait);
      const start = async (...args: string[]) => {
        const proc = Bun.spawn([binary, ...args], { cwd: m.home, stdin: 'pipe', stdout: 'pipe' });
        await proc.stdout.getReader().read();
        return proc;
      };
      const server = await start('serve');
      const daemon = await start('session', 'daemon');
      try {
        rmSync(binary);
        writeFileSync(binary, stub);
        chmodSync(binary, 0o755);
        // Nothing new to run: nothing to say.
        const same = await m.install('--no-build', '--yes');
        expect(same.out).not.toContain('kill');
        const moved = await child(
          ['/bin/sh', join(m.root, 'install.sh'), '--no-build', '--yes', '--restart-sessions'],
          { env: { HOME: m.home, PATH: `${m.bin}:/usr/bin:/bin`, VITRINE_PORT: '4748' } },
        );
        expect(moved.code).toBe(0);
        expect(moved.out).toContain(`stop it (kill ${server.pid}), then run vitrine serve again`);
        expect(moved.out).toContain(
          `stop it (kill ${daemon.pid}), then run vitrine session daemon again`,
        );
        const gone = await m.install('--uninstall', '--yes');
        expect(gone.code).toBe(0);
        expect(gone.out).toContain(`the server, which still runs. Stop it: kill ${server.pid}\n`);
        expect(gone.out).toContain(`Stop it, which ends the sessions in it: kill ${daemon.pid}\n`);
      } finally {
        server.kill();
        daemon.kill();
      }
    },
    30_000,
  );
});

describe('the build where no Node is on the PATH', () => {
  /** The system's programs without a Node: its own folders, or links to all but that. */
  const system = (dir: string): string => {
    const folders = ['/usr/bin', '/bin'];
    if (!folders.some((from) => existsSync(join(from, 'node')))) return folders.join(':');
    mkdirSync(dir);
    for (const from of folders) {
      for (const name of readdirSync(from)) {
        if (/^node(js)?$/.test(name) || existsSync(join(dir, name))) continue;
        if (!linked(join(dir, name))) symlinkSync(join(from, name), join(dir, name));
      }
    }
    return dir;
  };

  /**
   * A checkout to build whose Bun and pinned Bun only note the `node` they are given. `stopped`: an
   * install before this one stopped in the script that links the pinned Bun, so it is missing until
   * an install with --force runs that script again.
   */
  function building(name: string, stopped = false) {
    const m = machine(name, 'answers');
    const base = join(m.root, '..');
    const log = join(base, 'nodes.log');
    const missing = join(base, 'pinned-missing');
    if (stopped) writeFileSync(missing, '');
    const note = (step: string) => `at=$(command -v node) || at=none
echo "${step} $at $(readlink "$at") $(ls -ld "$(dirname "$at")" | cut -c1-10)" >> '${log}'`;
    // A link to the Bun that runs this test: gone before a file takes its name.
    rmSync(join(m.bin, 'bun'));
    program(
      join(m.bin, 'bun'),
      `if [ "$1" = install ]; then
${note('install')}
case "$*" in *' --force'*) rm -f '${missing}' ;; esac
exit 0
fi
exec '${process.execPath}' "$@"`,
    );
    const pinned = join(base, 'pinned');
    program(pinned, 'exit 0');
    mkdirSync(join(m.root, 'scripts'));
    program(
      join(m.root, 'scripts/pinned-bun'),
      `[ ! -f '${missing}' ] || { echo 'pinned-bun: missing' >&2; exit 1; }
if [ "$1" = --path ]; then echo '${pinned}'; exit 0; fi
${note('build')}`,
    );
    const path = `${m.bin}:${system(join(base, 'system'))}`;
    return {
      ...m,
      pinned,
      build: () =>
        child(['/bin/sh', join(m.root, 'install.sh'), '--yes', '--no-instructions', '--no-hooks'], {
          cwd: base,
          env: { HOME: m.home, PATH: path, TMPDIR: base },
        }),
      nodes: () =>
        readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => line.split(' ')),
    };
  }

  test('its own Bun stands in for it, in a folder of this account’s that is gone afterwards', async () => {
    const m = building('no-node');
    const ran = await m.build();
    expect(ran.err).not.toContain('install.sh:');
    expect(ran.code).toBe(0);
    const nodes = m.nodes();
    expect(nodes.map(([step]) => step)).toEqual(['install', 'install', 'build']);
    for (const [, at, , mode] of nodes) {
      expect(at).toMatch(/\/vitrine-node\.[^/]+\/node$/);
      expect(mode).toBe('drwx------');
      expect(existsSync(at ?? '')).toBe(false);
    }
    const target = (at: number) => realpathSync(nodes[at]?.[2] ?? '');
    expect(target(0)).toBe(realpathSync(process.execPath));
    // The build's is the Bun that builds.
    expect(target(2)).toBe(realpathSync(m.pinned));
  }, 60_000);

  test('an install that stopped before it linked the pinned Bun is finished by the next', async () => {
    const m = building('stopped', true);
    const ran = await m.build();
    expect(ran.err).not.toContain('pinned-bun: missing');
    expect(ran.code).toBe(0);
    const nodes = m.nodes();
    expect(nodes.map(([step]) => step)).toEqual(['install', 'install', 'install', 'build']);
    // The one with --force too: that script needs a node.
    for (const [, at] of nodes) expect(at).toMatch(/\/vitrine-node\.[^/]+\/node$/);
  }, 60_000);

  test('a Node that is there stays the one', async () => {
    const m = building('with-node');
    program(join(m.bin, 'node'), 'exit 0');
    expect((await m.build()).code).toBe(0);
    expect(m.nodes().map(([, at]) => at)).toEqual(Array(3).fill(join(m.bin, 'node')));
  }, 60_000);
});

describe("the block an older version wrote in Claude Code's instructions", () => {
  const OWN = '# My rules\n\nKeep it short.\n';
  const args = ['--no-build', '--no-service', '--yes'];
  /** A machine whose owner has instructions of their own, with the block after them. */
  const owned = (name: string, text = `${OWN}\n${OLD_BLOCK}`) => {
    const m = machine(name, 'silent');
    mkdirSync(join(m.home, '.claude'), { recursive: true });
    writeFileSync(m.memory, text);
    return m;
  };
  const held = (m: { memory: string }) => readFileSync(m.memory, 'utf8');
  const listed = (out: string, words: string) =>
    out.split('\n').some((l) => l.startsWith('  ') && l.includes(words));

  test('the list says that it goes, before anything does; a plan and a dry run change nothing', async () => {
    const m = owned('block-listed');
    const goes = `take the Vitrine block out of ${m.memory}, and nothing else in it, once the hooks answer`;
    // No answer to its question: what it listed is all that happened.
    const asked = await m.run('--no-build', '--no-service');
    expect(asked.code).toBe(2);
    expect(listed(asked.out, goes)).toBe(true);
    for (const flag of ['--plan', '--dry-run']) {
      const ran = await m.run('--no-build', '--no-service', flag);
      expect(ran.out).toContain(`would change: the Vitrine block taken out of ${m.memory}`);
    }
    expect(held(m)).toBe(`${OWN}\n${OLD_BLOCK}`);
    // Without a block there is nothing to say of it.
    writeFileSync(m.memory, OWN);
    expect((await m.run('--no-build', '--no-service', '--plan')).out).not.toContain(
      'Vitrine block',
    );
  }, 30_000);

  test('the command that writes the hooks takes it out; what it says is passed on', async () => {
    const m = owned('block-moved');
    const command = join(m.root, 'dist/vitrine');
    const says = (line: string) =>
      program(
        command,
        `case "$*" in
  *--plan*) ;;
  "hooks install "*) echo 'changed: settings.json'; echo '${line}' ;;
  "settings get "*) exit 2 ;;
esac`,
      );
    says('instructions kept: the Vitrine block stays: no answer');
    const stays = await m.run(...args);
    expect(stays.code).toBe(0);
    expect(stays.err).toContain('note: the Vitrine block stays: no answer');
    says('instructions: the Vitrine block taken out');
    const goes = await m.run(...args);
    expect(goes.out).toContain('changed: the Vitrine block taken out');
    // The script itself touches the file in neither.
    expect(held(m)).toBe(`${OWN}\n${OLD_BLOCK}`);
  }, 30_000);

  test('no install writes a block, and --no-hooks keeps the one that is there', async () => {
    const without = owned('block-none', OWN);
    expect((await without.run(...args)).code).toBe(0);
    const told = await without.run(...args, '--no-hooks');
    expect(told.out).toContain('sessions are told nothing of Vitrine unless its hooks');
    expect(held(without)).toBe(OWN);
    const m = owned('block-kept-hooks');
    const ran = await m.run(...args, '--no-hooks');
    expect(ran.out).toContain(`kept the Vitrine block in ${m.memory}`);
    expect(listed(ran.out, 'the Vitrine block')).toBe(false);
    expect(held(m)).toBe(`${OWN}\n${OLD_BLOCK}`);
  }, 30_000);

  test('markers changed by hand: the file is left alone, and the install says so', async () => {
    const text = `${OWN}\n${OLD_BLOCK.replace('<!-- vitrine:end -->\n', '')}`;
    const m = owned('block-by-hand', text);
    const plan = await m.run('--no-build', '--no-service');
    expect(listed(plan.out, `leave ${m.memory} alone`)).toBe(true);
    const ran = await m.run(...args, '--no-instructions');
    expect(ran.code).toBe(0);
    expect(ran.err).toContain('were changed by hand');
    expect(held(m)).toBe(text);
  }, 30_000);

  test('--no-instructions turns the setting off and takes the block out, with a copy', async () => {
    const m = owned('block-gone');
    const asked = await m.run('--no-build', '--no-service', '--no-hooks', '--no-instructions');
    expect(asked.code).toBe(2);
    expect(listed(asked.out, `remove the Vitrine block from ${m.memory}`)).toBe(true);
    expect(held(m)).toContain('<!-- vitrine:start');
    expect(m.form()).toBeNull();
    const ran = await m.run(...args, '--no-hooks', '--no-instructions');
    expect(ran.code).toBe(0);
    expect(ran.out).toContain('changed: the setting "Instructions for Claude": off');
    expect(m.form()).toBe('off');
    expect(held(m)).toBe(OWN);
    expect(readFileSync(`${m.memory}.vitrine-backup`, 'utf8')).toBe(`${OWN}\n${OLD_BLOCK}`);
  }, 30_000);

  test('a dry run with --no-instructions changes neither the setting nor the file', async () => {
    const m = owned('block-dry');
    const ran = await m.run(
      '--no-build',
      '--no-service',
      '--no-hooks',
      '--dry-run',
      '--no-instructions',
    );
    expect(ran.out).toContain('would change: the setting "Instructions for Claude": off');
    expect(m.form()).toBeNull();
    expect(held(m)).toBe(`${OWN}\n${OLD_BLOCK}`);
  }, 30_000);

  test('--uninstall takes it out, and leaves it with --no-instructions', async () => {
    const m = owned('block-uninstall');
    const args = ['--uninstall', '--yes', '--no-service', '--no-hooks'];
    await m.run(...args, '--no-instructions');
    expect(held(m)).toBe(`${OWN}\n${OLD_BLOCK}`);
    const ran = await m.run(...args);
    expect(ran.out).toContain(`changed: Vitrine block removed from ${m.memory}`);
    expect(held(m)).toBe(OWN);
  }, 30_000);

  test('--uninstall keeps what the person added inside the block in a copy, and names it', async () => {
    const text = OLD_BLOCK.replace('<!-- vitrine:end -->', 'A line of mine.\n<!-- vitrine:end -->');
    const m = owned('block-with-mine', text);
    const copy = `${m.memory}.vitrine-backup`;
    const flags = ['--uninstall', '--no-service', '--no-hooks'];
    const plan = await m.run(...flags, '--plan');
    expect(plan.out).toContain('(a copy of the file is kept beside it)');
    expect(existsSync(copy)).toBe(false);
    const ran = await m.run(...flags, '--yes');
    expect(ran.code).toBe(0);
    expect(held(m)).toBe('');
    expect(readFileSync(copy, 'utf8')).toBe(text);
    expect(ran.out).toContain(`when Vitrine took its block out: ${copy}\n`);
  }, 30_000);
});

/** The folders a login may have moved, back at their defaults under the home folder. */
const XDG = { XDG_CONFIG_HOME: '', XDG_DATA_HOME: '', XDG_CACHE_HOME: '' };

/** A machine as above that can build the desktop app, or has no Rust; `mac`: a Mac without services. */
function desktopMachine(name: string, { rust = true, mac = false } = {}) {
  const m = machine(name, 'answers');
  const base = join(HOME, name);
  const bin = join(base, 'bin');
  const desktop = join(m.root, 'desktop');
  const cli = join(desktop, 'node_modules/@tauri-apps/cli');
  for (const dir of [cli, join(desktop, 'src-tauri/icons'), join(m.root, 'scripts')]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const file of ['build', 'package.json', 'src-tauri/Cargo.toml']) {
    copyFileSync(resolve(import.meta.dir, '../desktop', file), join(desktop, file));
  }
  writeFileSync(join(desktop, 'src-tauri/icons/icon.png'), 'icon');
  const pin = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
  const version = pin.devDependencies['@tauri-apps/cli'];
  writeFileSync(join(cli, 'package.json'), `${JSON.stringify({ version }, null, 2)}\n`);
  const builds = join(base, 'builds.log');
  writeFileSync(
    join(cli, 'tauri.js'),
    `const fs = require('node:fs');
const out = 'src-tauri/target/release';
const app = out + '/bundle/macos/Vitrine.app/Contents';
fs.appendFileSync(${JSON.stringify(builds)}, process.argv.slice(2).join(' ') + '\\n');
fs.mkdirSync(app, { recursive: true });
fs.writeFileSync(out + '/vitrine-desktop', 'app');
fs.writeFileSync(app + '/Info.plist', '<string>app.vitrine.desktop</string>');
`,
  );
  // The main build does nothing; every other use of Bun is the real one.
  rmSync(join(bin, 'bun'));
  program(join(bin, 'bun'), `[ "$1" != install ] || exit 0\nexec '${process.execPath}' "$@"`);
  program(join(m.root, 'scripts/pinned-bun'), `[ "$1" != --path ] || echo '${process.execPath}'`);
  program(join(bin, 'cargo'), 'exit 0');
  program(join(bin, 'rustc'), rust ? 'echo "rustc 1.94.0 (0123abcd 2026-03-05)"' : 'exit 1');
  program(join(bin, 'pkg-config'), 'exit 0');
  program(join(bin, 'cc'), 'exit 0');
  program(join(bin, 'xcode-select'), 'exit 0');
  if (mac) program(join(bin, 'uname'), 'echo Darwin');
  const applications = join(base, 'Applications');
  return {
    ...m,
    bin,
    desktop,
    applications,
    /** What the Tauri command was asked, one line per build. */
    builds: () => (existsSync(builds) ? readFileSync(builds, 'utf8').trim().split('\n') : []),
    config: () => JSON.parse(readFileSync(join(m.root, 'data/config.json'), 'utf8')),
    install: (...args: string[]) =>
      child(['/bin/sh', join(m.root, 'install.sh'), ...args, '--no-instructions', '--no-hooks'], {
        cwd: base,
        env: {
          HOME: m.home,
          PATH: `${bin}:/usr/bin:/bin`,
          VITRINE_APP_DIR: applications,
          CARGO_HOME: join(base, 'cargo'),
          ...XDG,
        },
      }),
  };
}

describe('install.sh --desktop', () => {
  const OFFER = './install.sh --desktop';

  test('a plain install builds no app, asks for nothing new and says it is there', async () => {
    const m = desktopMachine('plain', { rust: false });
    const ran = await m.install('--yes');
    expect(ran.code).toBe(0);
    expect(m.builds()).toEqual([]);
    expect(ran.out.split('\n').filter((l) => l.includes(OFFER))).toHaveLength(1);
    expect(`${ran.out}${ran.err}`).not.toContain('Rust 1');
    expect(m.config()).not.toHaveProperty('desktop');
  }, 30_000);

  test('builds and installs it, and an update builds again only when desktop/ changed', async () => {
    const m = desktopMachine('linux');
    const app = join(m.home, '.local/bin/vitrine-desktop');
    const first = await m.install('--desktop', '--yes');
    expect(first.err).not.toContain('note: the desktop app');
    expect(first.code).toBe(0);
    // In the list, before anything outside the folder is written.
    const lines = first.out.split('\n');
    const listed = lines.findIndex((l) => l.includes(`install it: ${app}`));
    expect(listed).toBeGreaterThan(-1);
    expect(listed).toBeLessThan(lines.findIndex((l) => l.startsWith('changed: link ')));
    expect(first.out).not.toContain(OFFER);
    expect(m.builds()).toEqual(['build --no-bundle']);
    expect(readFileSync(app, 'utf8')).toBe('app');
    const entry = join(m.home, '.local/share/applications/vitrine-desktop.desktop');
    expect(readFileSync(entry, 'utf8')).toContain(`Exec=${app} %u\n`);
    expect(readFileSync(entry, 'utf8')).toContain('MimeType=x-scheme-handler/vitrine;');
    const settings = join(m.home, '.config/app.vitrine.desktop/install.json');
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({
      address: 'http://localhost:4747',
      data: join(m.root, 'data'),
      root: m.root,
    });
    expect(m.config().desktop).toBe(true);

    // Remembered, and nothing to do.
    const again = await m.install('--yes');
    expect(again.code).toBe(0);
    expect(again.out).not.toContain('desktop app');
    expect(m.builds()).toHaveLength(1);

    writeFileSync(join(m.desktop, 'src-tauri/icons/icon.png'), 'another icon');
    const update = await m.install('--yes');
    expect(update.out).toContain(`changed: the desktop app (${app})`);
    expect(m.builds()).toHaveLength(2);

    // One the person removed stays removed until it is asked for again.
    rmSync(app);
    const gone = await m.install('--yes');
    expect(gone.out).toContain('not installed any more; ./install.sh --desktop');
    expect(existsSync(app)).toBe(false);
    expect((await m.install('--desktop', '--yes')).code).toBe(0);
    expect(existsSync(app)).toBe(true);
    expect(m.builds()).toHaveLength(2);

    const removed = await m.install('--uninstall', '--yes');
    expect(removed.code).toBe(0);
    expect(removed.out).toContain(`remove the desktop app ${app} and its settings folder`);
    for (const path of [app, entry, join(settings, '..')]) expect(existsSync(path)).toBe(false);
  }, 90_000);

  test('a version change alone builds it again, once', async () => {
    const m = desktopMachine('version');
    const write = (values: object) =>
      writeFileSync(join(m.root, 'package.json'), `${JSON.stringify(values, null, 2)}\n`);
    write({ version: '1.2.3' });
    expect((await m.install('--desktop', '--yes')).code).toBe(0);
    expect(m.builds()).toHaveLength(1);

    // Anything else in that file is not in the app.
    write({ version: '1.2.3', description: 'Said another way' });
    expect((await m.install('--yes')).out).not.toContain('desktop app');
    expect(m.builds()).toHaveLength(1);

    write({ version: '1.2.4' });
    expect((await m.install('--yes')).out).toContain('changed: the desktop app (');
    expect(m.builds()).toHaveLength(2);
    expect((await m.install('--yes')).out).not.toContain('desktop app');
    expect(m.builds()).toHaveLength(2);
  }, 60_000);

  test('without Rust it says what is missing, and the rest is installed', async () => {
    const m = desktopMachine('no-rust', { rust: false });
    const ran = await m.install('--desktop', '--yes');
    expect(ran.code).toBe(0);
    expect(ran.err).toContain('note: the desktop app was not built. It needs:');
    expect(ran.err).toContain('Rust 1.94 or newer');
    expect(m.builds()).toEqual([]);
    expect(linked(join(m.home, '.local/bin/vitrine'))).toBe(true);
    expect(m.asked()).toContain('--user restart vitrine.service');
  }, 30_000);

  test('the menu entry quotes the program only when its path needs it', async () => {
    const m = desktopMachine('entry');
    const folder = join(m.home, 'my programs');
    const ran = await child(['/bin/sh', join(m.desktop, 'build')], {
      cwd: m.home,
      env: { HOME: m.home, PATH: `${m.bin}:/usr/bin:/bin`, VITRINE_BIN_DIR: folder, ...XDG },
    });
    expect(ran.code).toBe(0);
    const entry = join(m.home, '.local/share/applications/vitrine-desktop.desktop');
    expect(readFileSync(entry, 'utf8')).toContain(`Exec="${folder}/vitrine-desktop" %u\n`);
  }, 30_000);

  test('on Linux it names what else is missing: a C compiler, a Rust that is new enough', async () => {
    const m = desktopMachine('no-compiler');
    const check = () =>
      child(['/bin/sh', join(m.desktop, 'build'), '--check'], {
        cwd: m.home,
        env: { HOME: m.home, PATH: `${m.bin}:/usr/bin:/bin`, CARGO_HOME: m.home, ...XDG },
      });
    expect((await check()).code).toBe(0);
    program(join(m.bin, 'cc'), 'exit 127');
    const bare = await check();
    expect(bare.code).toBe(1);
    expect(bare.out).toContain('A C compiler');
    expect(bare.out).toContain('sudo apt install');
    program(join(m.bin, 'rustc'), 'echo "rustc 1.75.0 (82e1608df 2023-12-21)"');
    const old = await check();
    expect(old.out).toContain('(this is 1.75.0): curl ');
    program(join(m.bin, 'rustup'), 'exit 0');
    expect((await check()).out).toContain('(this is 1.75.0): rustup update stable');
  }, 30_000);

  test('a dry run builds and writes nothing', async () => {
    const m = desktopMachine('dry');
    const ran = await m.install('--desktop', '--dry-run');
    expect(ran.code).toBe(0);
    expect(ran.out).toContain('would change: the desktop app');
    expect(m.builds()).toEqual([]);
    expect(existsSync(join(m.root, 'data/config.json'))).toBe(false);
  }, 30_000);

  test('on a Mac it goes into Applications, never over another program', async () => {
    const m = desktopMachine('mac', { mac: true });
    const app = join(m.applications, 'Vitrine.app');
    const info = join(app, 'Contents/Info.plist');
    mkdirSync(join(app, 'Contents'), { recursive: true });
    writeFileSync(info, '<string>com.example.vitrine</string>');
    const refused = await m.install('--desktop', '--no-service', '--yes');
    expect(refused.code).toBe(0);
    expect(refused.err).toContain('is another program, so it is left alone');
    expect(refused.err).toContain('note: the desktop app was not built or installed');
    expect(readFileSync(info, 'utf8')).toContain('com.example.vitrine');

    rmSync(app, { recursive: true });
    expect((await m.install('--desktop', '--no-service', '--yes')).code).toBe(0);
    expect(m.builds()).toEqual(['build --bundles app']);
    expect(readFileSync(info, 'utf8')).toContain('app.vitrine.desktop');
    const settings = join(m.home, 'Library/Application Support/app.vitrine.desktop');
    expect(existsSync(join(settings, 'install.json'))).toBe(true);
    // What the app wrote to start at login goes with it, and no other agent does.
    const agents = join(m.home, 'Library/LaunchAgents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, 'app.vitrine.desktop.plist'), '');
    writeFileSync(join(agents, 'com.example.other.plist'), '');

    expect((await m.install('--uninstall', '--no-service', '--yes')).code).toBe(0);
    expect(existsSync(app)).toBe(false);
    expect(readdirSync(agents)).toEqual(['com.example.other.plist']);
    expect(existsSync(settings)).toBe(false);
    expect(m.reached()).toBe(false);
  }, 60_000);
});
