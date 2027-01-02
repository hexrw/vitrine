// The heavy slot's coordinator (src/core/slot.ts) and what counts as heavy
// (src/core/slot-config.ts), on a temporary folder with a clock and a process table the test
// controls. The command, the hook and real processes are in slot-cli.test.ts.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  holdsCommand,
  type Proc,
  parsePs,
  parseStart,
  Slot,
  type SlotDeps,
  span,
  type Who,
} from '../src/core/slot.ts';
import {
  classify,
  compile,
  defaultConfig,
  type Heavy,
  normalise,
  parseConfig,
  patchConfig,
  readConfig,
  type SlotConfig,
  SlotConfigError,
  type SlotKindId,
  writeConfig,
} from '../src/core/slot-config.ts';
import { simpleCommands } from '../src/shared/shell-line.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-slot-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** A folder of its own for each slot, always under the test's temporary folder. */
let n = 0;
function folder(): string {
  const dir = join(ROOT, `s${++n}`);
  if (!dir.startsWith(tmpdir()) && !dir.startsWith('/private/var') && !dir.startsWith('/tmp')) {
    throw new Error(`refusing a slot folder outside the temporary folder: ${dir}`);
  }
  return dir;
}

const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();
const MIN = 60_000;

/** A machine the test drives: its clock, its processes, which pids are alive, signals sent. */
class Machine implements SlotDeps {
  at = T0;
  procs: Proc[] = [];
  dead = new Set<number>();
  signals: [number, string][] = [];
  now = () => this.at;
  processes = async () => this.procs.map((p) => ({ ...p }));
  alive = (pid: number | null) =>
    pid !== null && !this.dead.has(pid) && (pid < 1000 || this.procs.some((p) => p.pid === pid));
  signal = (target: number, signal: 'SIGTERM' | 'SIGKILL') => {
    this.signals.push([target, signal]);
    const pgid = -target;
    this.procs = this.procs.filter((p) => p.pgid !== pgid);
  };
  sleep = async () => {};
}

function slotOn(machine = new Machine(), config: Partial<SlotConfig> = {}) {
  const dir = folder();
  const slot = new Slot({
    dir,
    deps: machine,
    config: () => ({ ...defaultConfig(), enabled: true, ...config }),
  });
  return { slot, machine, dir };
}

const who = (session: string, pid: number | null = 100): Who => ({
  session,
  label: session,
  cwd: `/work/${session}`,
  pid,
});
const BUILD: Heavy = { kind: 'build', phrase: 'a build' };
const SERVER: Heavy = { kind: 'server', phrase: 'a dev server' };

describe('what counts as heavy', () => {
  const kinds = compile({ ...defaultConfig(), enabled: true });
  const kind = (command: string) => classify(command, kinds)?.kind ?? null;

  test('common tools, through wrappers, prefixes and env assignments', () => {
    expect(kind('npm run dev')).toBe('server');
    expect(kind('cd web && PORT=3001 pnpm dev')).toBe('server');
    expect(kind('nohup npx vite --port 5173 > log 2>&1 &')).toBe('server');
    expect(kind('npm --prefix web run start')).toBe('server');
    expect(kind('./node_modules/.bin/next dev')).toBe('server');
    expect(kind('bunx playwright test tests/e2e/a.e2e.ts --project=chromium')).toBe('e2e');
    expect(kind('yarn test:e2e')).toBe('e2e');
    expect(kind('npm run test:integration -- --runInBand')).toBe('tests');
    expect(kind('vitest run tests/integration/orders.test.ts')).toBe('tests');
    expect(kind('bun run build:web')).toBe('build');
    expect(kind('vite build')).toBe('build');
    expect(kind('time cargo build --release')).toBe('build');
    expect(kind('CARGO_BUILD_JOBS=2 nice bunx --bun tauri build --bundles app')).toBe('build');
    expect(kind('cargo tauri build --debug')).toBe('build');
    expect(kind('tauri icon icon.png')).toBeNull();
    expect(kind('npm ci')).toBe('install');
    expect(kind('pip install -r requirements.txt')).toBe('install');
  });

  test("a project's own deploy and install scripts, by their common names", () => {
    expect(kind('./deploy')).toBe('deploy');
    expect(kind('./deploy --limit web')).toBe('deploy');
    expect(kind('scripts/deploy.sh production')).toBe('deploy');
    expect(kind('npm run deploy')).toBe('deploy');
    expect(kind('make deploy')).toBe('deploy');
    expect(kind('ansible-playbook -i inventory.yml site.yml')).toBe('deploy');
    expect(kind('/opt/locks/one-at-a-time ./deploy')).toBe('deploy');
    expect(kind('./install.sh')).toBe('install');
    expect(kind('sh install.sh --yes')).toBe('install');
    expect(kind('script/bootstrap')).toBe('install');
    expect(kind('./setup.sh')).toBe('install');
    expect(kind('make install')).toBe('install');
    expect(kind('desktop/build')).toBe('build');
    expect(kind('cd desktop && ./build')).toBe('build');
    // The system's install(1) copies files; a deploy's own help is light.
    expect(kind('install -m 755 build/tool ~/.local/bin/tool')).toBeNull();
    expect(kind('./deploy --help')).toBeNull();
    expect(kind('ls desktop/build')).toBeNull();
  });

  test('light commands, help, quoted text and here-documents are not heavy', () => {
    for (const light of [
      'git status',
      'npm test -- src/one.test.ts',
      'bun test tests/slot.test.ts',
      'npm run build --help',
      'echo "npm run dev"',
      "grep -n 'pnpm install' README.md",
      'cat <<EOF\nnpm run build\nEOF',
      'vitest run src/unit.test.ts',
    ]) {
      expect(kind(light)).toBeNull();
    }
  });

  test('inside sh -c, but not over ssh', () => {
    expect(kind(`bash -lc 'cd app && npm run build'`)).toBe('build');
    expect(kind(`ssh box 'npm run build'`)).toBeNull();
  });

  test('VITRINE_SLOT=light and VITRINE_SLOT=heavy decide one call', () => {
    expect(classify('VITRINE_SLOT=light npm run build', kinds)).toBeNull();
    expect(classify('VITRINE_SLOT=heavy ./scripts/load-test.sh', kinds)).toEqual({
      kind: null,
      phrase: 'a command marked heavy',
    });
  });

  test('past wrapper scripts given by path, and a runtime under another name', () => {
    expect(kind('scripts/pinned-bun run build:web')).toBe('build');
    expect(kind('/opt/tools/lock-script scripts/pinned-bun run build')).toBe('build');
    expect(kind('/opt/tools/lock-script scripts/pinned-bun test tests/integration/a.test.ts')).toBe(
      'tests',
    );
    expect(kind('/opt/tools/lock-script ./bin/my-node --watch server.js')).toBe('server');
    expect(kind('./tools/with-lock npm ci')).toBe('install');
    expect(kind('tools/local-pnpm install')).toBe('install');
    expect(kind('./node_modules/.bin/vite build')).toBe('build');
    // What the runtime does decides, as without the wrapper: one unit test file stays light.
    expect(kind('/opt/tools/lock-script scripts/pinned-bun test tests/x.test.ts')).toBeNull();
    expect(kind('/opt/tools/lock-script scripts/pinned-bun --version')).toBeNull();
    expect(kind('scripts/check git status')).toBeNull();
    expect(kind('/usr/bin/grep -rn "npm ci" scripts/x')).toBeNull();
    expect(kind('./bin/pinned-go build')).toBe('build');
    expect(kind('mongo build')).toBeNull();
    const mine = compile(
      parseConfig({ enabled: true, kinds: { tests: { patterns: ['^bun test( |$)'] } } }),
    );
    expect(
      classify('/opt/tools/lock-script scripts/pinned-bun test tests/x.test.ts', mine)?.kind,
    ).toBe('tests');
    expect(classify('VITRINE_SLOT=light scripts/pinned-bun run build', kinds)).toBeNull();
    expect(
      classify('VITRINE_SLOT=heavy scripts/pinned-bun test tests/x.test.ts', kinds)?.phrase,
    ).toBe('a command marked heavy');
    expect(normalise('scripts/pinned-bun run build')).toBe('bun run build');
  });

  test('through what a shell would expand: variables, env, wrappers, sh -c', () => {
    // A variable the line sets itself, for the program's folder, by $S and ${S}, quoted or not.
    expect(kind('S=/opt/locks; $S/one-at-a-time bun run build:web')).toBe('build');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell line, not a template
    expect(kind('export S=/opt/locks && ${S}/one-at-a-time bunx playwright test')).toBe('e2e');
    expect(kind('S=/opt/locks; "$S/one-at-a-time" ./deploy')).toBe('deploy');
    expect(kind('S=/opt/locks; "$S"/one-at-a-time npm ci')).toBe('install');
    // A variable set elsewhere: the program cannot be known, what follows it decides.
    expect(kind('$S/one-at-a-time bun run build:web')).toBe('build');
    expect(kind('"$LOCK" --wait 30 npm run dev')).toBe('server');
    expect(kind('$RUNNER bun test tests/integration/orders.test.ts')).toBe('tests');
    // env, its options and assignments; common wrappers and their options.
    expect(kind('env NODE_ENV=production bun run build')).toBe('build');
    expect(kind('env -i PATH=/usr/bin npm ci')).toBe('install');
    expect(kind('time nice -n 10 caffeinate -i bun run build')).toBe('build');
    expect(kind('nice ./deploy')).toBe('deploy');
    expect(kind('find . -name "*.ts" | xargs -n 1 bun run build')).toBe('build');
    // sh -c and eval strings, single or double quoted, a variable inside resolved the same way.
    expect(kind(`sh -c "bun run build"`)).toBe('build');
    expect(kind(`S=/opt/locks; bash -c "$S/one-at-a-time bun run build"`)).toBe('build');
    expect(kind(`eval 'npm run dev'`)).toBe('server');
    // Never a grant for words that only name a heavy command.
    for (const light of [
      'echo "bun test"',
      'echo "bun run build"',
      "S=/opt/locks; echo '$S/one-at-a-time bun run build'",
      'S=/opt/locks; $S/check git status',
      '$EDITOR notes.md',
      'printf "%s\\n" "npm ci"',
      'git commit -m "bun run build"',
    ]) {
      expect(kind(light)).toBeNull();
    }
  });

  test('through leading wrappers, in every command of a chain', () => {
    // The owner counts `bun test` as heavy here, as a kind's own patterns may.
    const mine = compile(
      parseConfig({ enabled: true, kinds: { tests: { patterns: ['^bun test( |$)'] } } }),
    );
    const table: [string, SlotKindId | null][] = [
      // A wrapper script given by any path outside the OS's own folders, and its own options.
      ['/opt/locks/one-at-a-time bun test tests/x.test.ts', 'tests'],
      ['/usr/local/bin/one-at-a-time bun run build:web', 'build'],
      ['/opt/homebrew/bin/one-at-a-time bun run build:web', 'build'],
      ['/opt/locks/one-at-a-time --name web bun run build:web', 'build'],
      ['/opt/locks/one-at-a-time --wait 30 --name web -q bun run build:web', 'build'],
      ['/opt/locks/one-at-a-time scripts/pinned-bun test tests/x.test.ts', 'tests'],
      // Known wrappers, by name or by path, with their options and those options' values.
      ['env FOO=1 bun run build:web', 'build'],
      ['/usr/bin/env FOO=1 bun run build:web', 'build'],
      ['env -u FOO -C web bun run build', 'build'],
      ['nice -n 10 bunx playwright test tests/e2e/a.e2e.ts --project=chromium', 'e2e'],
      ['/usr/bin/nice -n 10 bun run build', 'build'],
      ['time bun test tests/x.test.ts', 'tests'],
      ['/usr/bin/time -p bun run build', 'build'],
      ['command bun run build', 'build'],
      ['exec bun run build', 'build'],
      ['timeout -s KILL 600 bun run build', 'build'],
      ['sudo -u builder npm ci', 'install'],
      ['xargs -I {} bun run build', 'build'],
      ['npx -p @playwright/test playwright test', 'e2e'],
      // A quoted command given to a shell.
      ['sh -c "bun test tests/x.test.ts"', 'tests'],
      ["bash -c 'bun run build'", 'build'],
      ['zsh -c "cd web && bun run build"', 'build'],
      ['/bin/sh -c "bun run build"', 'build'],
      ['nohup sh -c "bun run build" > log 2>&1 &', 'build'],
      // After `cd dir &&`, inside a `;` or `&&` chain.
      ['cd web && /opt/locks/one-at-a-time bun run build:web', 'build'],
      ['cd web; env FOO=1 bun run build:web', 'build'],
      ['git status && nice bun run build', 'build'],
      ['cd web && ../scripts/pinned-bun test src/lib/x.test.ts', 'tests'],
      // Light look-alikes: a heavy command only named.
      ['git log --grep "bun test"', null],
      ['echo bun test', null],
      ['echo bun run build', null],
      ['grep -rn "playwright test" docs', null],
      ['grep -rn playwright test docs', null],
      ['/usr/bin/grep -rn npm ci scripts', null],
      ['/opt/homebrew/bin/rg -n "npm ci" src', null],
      ['./scripts/check --name web git status', null],
      ['cat package.json', null],
      ['which bun', null],
    ];
    for (const [command, expected] of table) {
      expect([command, classify(command, mine)?.kind ?? null]).toEqual([command, expected]);
    }
    // Without the owner's pattern one unit test file stays light, wrapped or not.
    expect(kind('/opt/locks/one-at-a-time bun test tests/x.test.ts')).toBeNull();
  });

  test('a script only named is light: data in quotes and here-documents, an argument, -n', () => {
    for (const light of [
      // A quoted here-document's body is data, whatever it names: backticks, sh -c, sh <<EOF.
      'cd /tmp/x && python3 - <<\'EOF\'\ntext = """Before `./install.sh` writes anything, run `sh install.sh --yes`."""\nopen(\'brief.md\', \'w\').write(text)\nEOF',
      "python3 - <<'PYEOF'\ntext = '''Read too: `sh -c \"./install.sh\"`, and\n`sh <<EOF ./install.sh EOF`.'''\nopen('notes.md', 'w').write(text)\nPYEOF",
      'cat > notes.md <<"EOF"\nRun `./setup.sh --yes` and $(./install.sh) first.\nEOF',
      'cat > notes.md <<\\EOF\nRun `./install.sh` first.\nEOF',
      'cat <<-\'EOF\' > notes.md\n\tbash -c "./install.sh"\n\tEOF',
      // Single quotes are data; double quotes too, but for their substitutions.
      `echo 'see sh -c "./install.sh" and eval "./setup.sh"'`,
      'git commit -m "Read install.sh with sh -n, not ./install.sh"',
      // A syntax check runs nothing.
      'sh -n install.sh',
      'bash -n setup.sh',
      'zsh -n ./install.sh && echo ok',
      'bash -n -c "./install.sh"',
      'for f in install.sh setup.sh; do bash -n "$f"; done',
      // A script as another program's argument: reading, searching, listing, copying, writing it.
      'grep -n "launchctl" install.sh | head -20',
      'grep -nE "(launchctl|plist)" install.sh',
      "rg -n 'launchctl|-w' install.sh",
      'wc -l install.sh README.md',
      'sed -n 1,40p install.sh',
      "sed -n '/^main()/,/^}/p' install.sh",
      'awk "NR<=40" setup.sh',
      'cat -n bootstrap.sh',
      'shellcheck install.sh setup.sh',
      'git diff origin/main -- install.sh',
      'ls -la install.sh && chmod +x install.sh',
      'cp install.sh /tmp/install.sh.bak',
      "cat > install.sh <<'EOF'\n#!/bin/sh\nnpm ci\nEOF",
      // A comment, and a shell over ssh.
      'ls # old: cd repo; ./install.sh',
      `ssh box "sh -c './install.sh'"`,
    ]) {
      expect(kind(light)).toBeNull();
    }
  });

  test('a script in a command’s place runs: directly, through a shell, fed to one', () => {
    expect(kind('./install.sh')).toBe('install');
    expect(kind('sh install.sh')).toBe('install');
    expect(kind('bash ./setup.sh --yes')).toBe('install');
    expect(kind('sh -e ./install.sh')).toBe('install');
    expect(kind('cd repo && ./install.sh')).toBe('install');
    expect(kind('VAR=1 ./install.sh')).toBe('install');
    expect(kind('ls -la install.sh && chmod +x install.sh && ./install.sh --yes')).toBe('install');
    expect(kind('if [ -x ./install.sh ]; then ./install.sh; fi')).toBe('install');
    expect(kind('{ ./install.sh; } 2>&1 | tee install.log')).toBe('install');
    // sh -c's text is a command line, quotes nested in it too; find -exec runs it here.
    expect(kind(`sh -c "./install.sh"`)).toBe('install');
    expect(kind('sh -c ./install.sh')).toBe('install');
    expect(kind(`bash -c 'cd repo && "./install.sh" --yes'`)).toBe('install');
    expect(kind(`find . -name install.sh -exec sh -c 'npm run build' \\;`)).toBe('build');
    // A here-document or here-string fed to a shell is its script, whatever the quoting.
    expect(kind('sh <<EOF\ncd repo\n./install.sh --yes\nEOF')).toBe('install');
    expect(kind("bash -s <<'EOF'\n./install.sh\nEOF")).toBe('install');
    expect(kind('bash <<< "./setup.sh --yes"')).toBe('install');
    // Substitutions run wherever they stand: an unquoted here-document, double quotes.
    expect(kind('cat <<EOF\nRun `./install.sh` first\nEOF')).toBe('install');
    expect(kind('cat > notes.md <<EOF\nResult: $(./setup.sh --yes)\nEOF')).toBe('install');
    expect(kind('echo "done: $(./install.sh --yes)"')).toBe('install');
    expect(kind('echo "done: `./install.sh`"')).toBe('install');
    // Only the program's folder is unknown: its name still counts.
    expect(kind('$(pwd)/node_modules/.bin/vite build')).toBe('build');
  });

  test('normalise drops wrappers, env, the folder and --prefix', () => {
    expect(normalise(' FOO=1 nohup /usr/local/bin/npm --prefix web run dev ')).toBe('npm run dev');
    expect(normalise('timeout 600 bun run build')).toBe('bun run build');
  });

  test('from the configuration: a kind turned off, the owner’s own patterns', () => {
    const config = parseConfig({
      enabled: true,
      kinds: { build: { on: false }, server: { patterns: ['^make up( |$)'] } },
    });
    const mine = compile(config);
    expect(classify('npm run build', mine)).toBeNull();
    expect(classify('npm run dev', mine)).toBeNull();
    expect(classify('make up', mine)?.kind).toBe('server');
    expect(classify('npm ci', mine)?.kind).toBe('install');
  });
});

describe('a shell line read as the shell reads it', () => {
  const words = (line: string) => simpleCommands(line).map((c) => c.words);

  test('quotes removed, redirections out, substitutions as commands of their own', () => {
    expect(words(`a 'b c' "d $(e f)" g\\ h 2>&1 > out | i`)).toEqual([
      ['e', 'f'],
      ['a', 'b c', 'd $_', 'g h'],
      ['i'],
    ]);
    expect(words('x=$((1 + 2)); echo `date` && (cd sub; make) # make install')).toEqual([
      ['x=$_'],
      ['date'],
      ['echo', '$_'],
      ['cd', 'sub'],
      ['make'],
    ]);
  });

  test("a here-document's body is input; only an unquoted one's substitutions run", () => {
    expect(simpleCommands("cat <<'EOF' > x\n$(rm y)\nEOF\nnext")).toEqual([
      { words: ['cat'], input: ['$(rm y)'] },
      { words: ['next'], input: [] },
    ]);
    expect(words('cat <<EOF\n$(make)\nEOF')).toEqual([['cat'], ['make']]);
    expect(simpleCommands('cat <<-EOF\n\tone\n\tEOF')[0]?.input).toEqual(['one']);
    expect(simpleCommands('bash <<< "a b"')[0]).toEqual({ words: ['bash'], input: ['a b'] });
  });
});

describe('the configuration file', () => {
  test('missing or not JSON: the defaults, off', () => {
    const dir = folder();
    expect(readConfig(join(dir, 'config.json'))).toEqual(defaultConfig());
    writeConfig(defaultConfig(), join(dir, 'config.json'));
    writeFileSync(join(dir, 'config.json'), '{ not json');
    expect(readConfig(join(dir, 'config.json')).enabled).toBe(false);
  });

  test('a bad field in the file falls back to its default; in a request it is refused', () => {
    const odd = { enabled: true, kinds: { build: { patterns: ['(unclosed', '^ok$'] } } };
    expect(parseConfig(odd).kinds.find((k) => k.id === 'build')?.patterns).toEqual(['^ok$']);
    expect(() => patchConfig(defaultConfig(), { kinds: { build: { patterns: ['('] } } })).toThrow(
      SlotConfigError,
    );
    expect(() => patchConfig(defaultConfig(), { limits: { capMinutes: 1 } })).toThrow(/capMinutes/);
    expect(() => patchConfig(defaultConfig(), { colour: 'red' })).toThrow(/unknown field/);
  });

  test('written and read back; patterns null means the defaults', () => {
    const path = join(folder(), 'config.json');
    const next = patchConfig(defaultConfig(), {
      enabled: true,
      kinds: { install: { patterns: ['^uv sync$'] } },
    });
    writeConfig(next, path);
    const back = readConfig(path);
    expect(back.enabled).toBe(true);
    expect(back.kinds.find((k) => k.id === 'install')?.patterns).toEqual(['^uv sync$']);
    expect(back.kinds.find((k) => k.id === 'server')?.patterns).toBeNull();
  });
});

describe('granting and refusing', () => {
  test('free: granted, with what to do; the holder’s next heavy command goes through', () => {
    const { slot } = slotOn();
    const first = slot.request(who('a'), BUILD, 'npm run build');
    expect(first.outcome).toBe('granted');
    if (first.outcome === 'granted') {
      expect(first.text).toContain('because this starts a build');
      expect(first.text).toContain('vitrine slot release');
    }
    expect(slot.request(who('a'), SERVER, 'npm run dev').outcome).toBe('held');
    expect(slot.state().runs.map((r) => r.command)).toEqual(['npm run build', 'npm run dev']);
  });

  test('another session is refused with who holds it and what to run', () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), BUILD, 'npm run build');
    machine.at += 12 * MIN;
    const answer = slot.request(who('b', 200), SERVER, 'npm run dev');
    expect(answer.outcome).toBe('refused');
    if (answer.outcome === 'refused') {
      expect(answer.text).toContain('This starts a dev server');
      expect(answer.text).toContain('held by a (session a) for 12m');
      expect(answer.text).toContain('run `vitrine slot acquire` with run_in_background: true');
      expect(answer.text).toContain('`VITRINE_SLOT=light `');
    }
    expect(slot.state().events.map((e) => e.what)).toEqual(['refused', 'granted']);
  });

  test('subagents run under their session’s id: they share its hold', () => {
    const { slot } = slotOn();
    slot.request(who('a'), BUILD, 'npm run build');
    // A subagent of session a: same session id, another agent.
    expect(slot.request({ ...who('a'), label: 'a / reviewer' }, BUILD, 'npm ci').outcome).toBe(
      'held',
    );
  });

  test('free but someone waits: the queue goes first', () => {
    const { slot } = slotOn();
    const ticket = slot.enqueue(who('w'), 424);
    expect(slot.request(who('b'), BUILD, 'npm run build').outcome).toBe('refused');
    expect(slot.take(ticket, who('w')).take).toBe('granted');
  });
});

describe('the queue', () => {
  test('waiters get it in the order they came, each once the one before releases', async () => {
    const { slot } = slotOn();
    slot.request(who('h'), BUILD, 'npm run build');
    const tickets = ['w1', 'w2', 'w3'].map((s, i) => [s, slot.enqueue(who(s), 500 + i)] as const);
    for (const [s, t] of tickets) expect(slot.take(t, who(s)).take).toBe('waiting');
    expect(slot.take(tickets[2]?.[1] ?? 0, who('w3')).text).toContain('ahead in the queue: w1, w2');
    const order: string[] = [];
    let holder = 'h';
    for (let round = 0; round < 3; round++) {
      await slot.release({ session: holder }, 'by its session');
      // Every waiter tries; only the first in line gets it.
      const got = tickets.filter(
        ([s, t]) => !order.includes(s) && slot.take(t, who(s)).take === 'granted',
      );
      expect(got).toHaveLength(1);
      holder = got[0]?.[0] ?? '';
      order.push(holder);
    }
    expect(order).toEqual(['w1', 'w2', 'w3']);
  });

  test('a waiter whose process is gone is dropped', () => {
    const { slot, machine } = slotOn();
    slot.request(who('h'), BUILD, 'npm run build');
    slot.enqueue(who('gone'), 777);
    machine.dead.add(777);
    expect(slot.state().queue).toEqual([]);
  });
});

describe('release, keep and unkeep', () => {
  test('only the holder releases, unless forced', async () => {
    const { slot } = slotOn();
    slot.request(who('a'), BUILD, 'npm run build');
    const refused = await slot.release({ session: 'b' }, 'by its session');
    expect(refused.released).toBe(false);
    expect(refused.holder?.session).toBe('a');
    expect((await slot.release(null, 'by the owner')).released).toBe(true);
    expect(slot.state().hold).toBeNull();
    expect((await slot.release({ session: 'a' }, 'again')).released).toBe(false);
  });

  test('keep pauses the cap and the idle rules; unkeep resumes them', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), BUILD, 'npm run build');
    expect(slot.keep(null)?.keepUntil).toBeGreaterThan(machine.at + 50 * 365 * 24 * 60 * MIN);
    machine.at += 4 * 60 * MIN;
    expect(await slot.reap({ force: true })).toBeNull();
    slot.unkeep();
    expect(await slot.reap({ force: true })).toBe('the 3h00m cap was reached');
    expect(slot.keep(30)).toBeNull();
  });
});

/** Claude Code's shell for a command: a child of claude (pid 100), leading its own group. */
function shell(pid: number, command: string, start: number, cpu = 0): Proc {
  return {
    pid,
    ppid: 100,
    pgid: pid,
    start: Math.floor(start / 1000) * 1000,
    cpu,
    command: `/bin/zsh -c source snap.sh && eval '${command.replaceAll("'", `'"'"'`)}' < /dev/null`,
  };
}
const child = (pid: number, pgid: number, start: number, command: string, cpu = 0): Proc => ({
  pid,
  ppid: pgid,
  pgid,
  start: Math.floor(start / 1000) * 1000,
  cpu,
  command,
});

describe('the reaper', () => {
  test('a hold with nothing heavy running ends after 5 minutes, and the session is told', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), BUILD, 'npm run build');
    machine.at += 4 * MIN;
    expect(await slot.reap({ force: true })).toBeNull();
    machine.at += 2 * MIN;
    expect(await slot.reap({ force: true })).toMatch(/^nothing heavy was running for 6m/);
    expect(slot.state().hold).toBeNull();
    const again = slot.request(who('a'), BUILD, 'npm run build');
    expect(again.outcome === 'granted' && again.text).toContain(
      'earlier hold of the heavy slot was ended',
    );
  });

  test('a dev server that uses no CPU for 15 minutes is stopped', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), SERVER, 'npm run dev');
    machine.procs = [
      shell(1000, 'npm run dev', machine.at + 500),
      child(1001, 1000, machine.at + 600, 'node next dev', 20),
    ];
    machine.at += 30_000;
    await slot.reap({ force: true });
    expect(slot.state().runs[0]?.members.map((m) => m.pid)).toEqual([1000, 1001]);
    // Busy for ten minutes: CPU goes up between passes.
    for (let i = 1; i <= 20; i++) {
      machine.at += 30_000;
      const next = machine.procs[1];
      if (next) next.cpu += 2;
      expect(await slot.reap({ force: true })).toBeNull();
    }
    // Then idle: still up after 14 minutes, stopped after 15.
    machine.at += 14 * MIN;
    expect(await slot.reap({ force: true })).toBeNull();
    machine.at += 2 * MIN;
    expect(await slot.reap({ force: true })).toMatch(/^the dev server was idle for 16m/);
    expect(machine.signals).toContainEqual([-1000, 'SIGTERM']);
  });

  test('a running test run keeps the hold busy', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), { kind: 'e2e', phrase: 'an end-to-end run' }, 'npx playwright test');
    machine.procs = [shell(1100, 'npx playwright test', machine.at + 200)];
    for (let i = 0; i < 20; i++) {
      machine.at += MIN;
      expect(await slot.reap({ force: true })).toBeNull();
    }
    // It ends, and nobody looked for six minutes: it may have ended just now.
    machine.procs = [];
    machine.at += 6 * MIN;
    expect(await slot.reap({ force: true })).toBeNull();
    machine.at += 5 * MIN;
    expect(await slot.reap({ force: true })).toBeNull();
    machine.at += MIN;
    expect(await slot.reap({ force: true })).toMatch(/^nothing heavy was running for 6m/);
  });

  test('a command of several lines, as ps prints it, keeps the hold while it runs', async () => {
    const { slot, machine } = slotOn();
    const loop = "for f in a b; do\n\techo 'file — ž'\n\tbun test $f\ndone";
    slot.request(who('a'), { kind: 'tests', phrase: 'a test run' }, loop);
    const mine = shell(1150, loop, machine.at + 200);
    // What macOS prints for it under LC_ALL=C.
    mine.command = mine.command
      .replaceAll('\n', '\\012')
      .replaceAll('\t', '\\011')
      .replace('—', 'M-bM^@M^T')
      .replace('ž', 'M-EM->');
    machine.procs = [mine];
    for (let i = 0; i < 20; i++) {
      machine.at += MIN;
      expect(await slot.reap({ force: true })).toBeNull();
    }
    expect(slot.state().runs[0]?.pgid).toBe(1150);
  });

  test('file after file never loses the hold, however long each runs and whoever asks between', async () => {
    const { slot, machine } = slotOn();
    const run: Heavy = { kind: 'tests', phrase: 'a test run' };
    for (let i = 0; i < 6; i++) {
      const command = `bun test tests/${i}.test.ts`;
      expect(slot.request(who('a'), run, command).outcome).toBe(i === 0 ? 'granted' : 'held');
      machine.procs = [shell(1160 + i, command, machine.at + 200)];
      machine.at += MIN / 2;
      await slot.reap({ force: true });
      // No pass while it runs on: no server, and nobody else asks for eleven minutes.
      machine.at += 11 * MIN;
      machine.procs = [];
      await slot.reap({ force: true });
      expect(slot.request(who('b', 300), BUILD, 'npm run build').outcome).toBe('refused');
      machine.at += 2 * MIN;
    }
    expect(slot.state().hold?.session).toBe('a');
  });

  test('without its claude process known, a running command keeps the hold and is not stopped', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a', null), { kind: 'e2e', phrase: 'an end-to-end run' }, 'playwright test');
    machine.procs = [shell(1180, 'playwright test', machine.at + 200)];
    for (let i = 0; i < 10; i++) {
      machine.at += MIN;
      expect(await slot.reap({ force: true })).toBeNull();
    }
    expect(slot.state().runs[0]?.pgid).toBeNull();
    const done = await slot.release({ session: 'a' }, 'by its session');
    expect([done.stopped, machine.signals]).toEqual([[], []]);
  });

  test('a session started again goes on with its hold under its new process', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a', 300), BUILD, 'npm run build');
    machine.dead.add(300);
    expect(slot.request(who('a', 100), BUILD, 'npm run build').outcome).toBe('held');
    expect(await slot.reap({ force: true })).toBeNull();
    expect(slot.request(who('a', null), BUILD, 'npm run build').outcome).toBe('held');
    expect(slot.state().hold?.pid).toBe(100);
  });

  test('any hold ends at 3 hours; one whose session is gone ends at once', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), SERVER, 'npm run dev');
    machine.procs = [shell(1200, 'npm run dev', machine.at + 100, 0)];
    for (let i = 0; i <= 180 / 5; i++) {
      machine.at += 5 * MIN;
      machine.procs[0] = { ...(machine.procs[0] as Proc), cpu: i * 10 };
      const ended = await slot.reap({ force: true });
      if (ended) {
        expect(ended).toBe('the 3h00m cap was reached');
        break;
      }
    }
    expect(slot.state().hold).toBeNull();
    slot.request(who('b', 300), BUILD, 'npm run build');
    machine.dead.add(300);
    expect(await slot.reap({ force: true })).toBe('its session was gone');
  });

  test('passes run at most every 30 s unless forced', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), BUILD, 'npm run build');
    machine.at += 10 * MIN;
    expect(await slot.reap({ force: true })).toMatch(/^nothing heavy/);
    slot.request(who('a'), BUILD, 'npm run build');
    machine.at += 10_000;
    expect(slot.reapDue()).toBe(false);
    expect(await slot.reap()).toBeNull();
  });
});

describe('what a hold records, and what release stops', () => {
  test('the shell of the heavy command, a child of the session’s claude, is recorded', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), SERVER, "npm run dev -- --host 'x y'");
    machine.procs = [
      // Another session's shell with the same command: its parent is another claude.
      { ...shell(2000, "npm run dev -- --host 'x y'", machine.at + 100), ppid: 999 },
      // A shell of this session from before the command.
      shell(2100, "npm run dev -- --host 'x y'", machine.at - 60_000),
      // This session's shell for another command.
      shell(2200, 'git log', machine.at + 100),
      // The one.
      shell(2300, "npm run dev -- --host 'x y'", machine.at + 300),
      child(2301, 2300, machine.at + 400, 'node vite'),
    ];
    await slot.reap({ force: true });
    const run = slot.state().runs[0];
    expect(run?.pgid).toBe(2300);
    expect(run?.members.map((m) => m.pid)).toEqual([2300, 2301]);
    const done = await slot.release({ session: 'a' }, 'by its session');
    expect(done.stopped.sort()).toEqual([2300, 2301]);
    expect(machine.signals).toEqual([[-2300, 'SIGTERM']]);
  });

  test('a group whose recorded processes are all gone is not stopped (its id may be reused)', async () => {
    const { slot, machine } = slotOn();
    slot.request(who('a'), SERVER, 'npm run dev');
    machine.procs = [shell(2400, 'npm run dev', machine.at + 100)];
    await slot.reap({ force: true });
    // The group ended; a new, unrelated process now leads group 2400.
    machine.procs = [{ ...shell(2400, 'something else', machine.at + 90_000), ppid: 1 }];
    const done = await slot.release({ session: 'a' }, 'by its session');
    expect(done.stopped).toEqual([]);
    expect(machine.signals).toEqual([]);
  });

  test('holdsCommand knows a command in the characters ps prints for it', () => {
    const command = "cd x &&\n\tbun test 'é — \u00a0\u001b\u007f'\nls";
    const mac =
      "zsh -c eval 'cd x &&\\012\\011bun test '\"'\"'M-CM-) M-bM^@M^T M-B\\240^[^?'\"'\"'\\012ls' < /dev/null";
    const linux = "zsh -c eval 'cd x &&??bun test '\"'\"'?? ??? ????'\"'\"'?ls' < /dev/null";
    expect(holdsCommand(mac, command)).toBe(true);
    expect(holdsCommand(linux, command)).toBe(true);
    expect(holdsCommand(mac.replace('bun test', 'bun lint'), command)).toBe(false);
    expect(holdsCommand(linux.replace('?ls', '?cd'), command)).toBe(false);
  });

  test('holdsCommand knows how Claude Code quotes the command', () => {
    expect(holdsCommand(`zsh -c eval 'echo '"'"'hi'"'"''`, "echo 'hi'")).toBe(true);
    expect(holdsCommand(`sh -c eval 'echo '\\''hi'\\'''`, "echo 'hi'")).toBe(true);
    expect(holdsCommand('zsh -c eval npm run dev', 'npm run build')).toBe(false);
    expect(holdsCommand('zsh -c npm run dev', 'npm run dev')).toBe(true);
    // A short command's word in another one's is not that command.
    expect(holdsCommand("zsh -c eval 'grep make Makefile' < /dev/null", 'make')).toBe(false);
    expect(holdsCommand("zsh -c eval 'make' < /dev/null", 'make')).toBe(true);
  });
});

describe('the state file', () => {
  test('one that is not a database is moved aside and started afresh', () => {
    const dir = folder();
    new Slot({ dir }).close();
    writeFileSync(join(dir, 'slot.db'), 'this is not a database'.repeat(200));
    rmSync(join(dir, 'slot.db-wal'), { force: true });
    rmSync(join(dir, 'slot.db-shm'), { force: true });
    const slot = new Slot({ dir, config: () => ({ ...defaultConfig(), enabled: true }) });
    expect(slot.request(who('a'), BUILD, 'npm run build').outcome).toBe('granted');
    expect(readdirSync(dir).some((f) => f.startsWith('slot.db.corrupt-'))).toBe(true);
    slot.close();
  });

  test('missing: made on first use', () => {
    const dir = folder();
    expect(existsSync(join(dir, 'slot.db'))).toBe(false);
    const slot = new Slot({ dir });
    expect(slot.state().hold).toBeNull();
    slot.close();
  });
});

describe('reading ps', () => {
  test('pid, parent, group, start, cpu and the whole command line', () => {
    const out = [
      "  501     1   501 Mon Dec  7 09:05:01 2026   1:02.50 /bin/zsh -c eval 'npm run dev'",
      ' 1200   501   501 Mon Dec  7 09:05:02 2026 2-01:00:00 node   next dev',
      'garbage',
    ].join('\n');
    const procs = parsePs(out);
    expect(procs).toHaveLength(2);
    expect(procs[0]).toMatchObject({ pid: 501, ppid: 1, pgid: 501, cpu: 62.5 });
    expect(procs[0]?.start).toBe(parseStart('Mon Dec  7 09:05:01 2026'));
    expect(procs[1]?.command).toBe('node   next dev');
    expect(procs[1]?.cpu).toBe(2 * 86_400 + 3600);
    expect(span(3 * 3600_000 + 5 * MIN)).toBe('3h05m');
  });
});
