// `vitrine uninstall`: the checkout's own uninstall (install.sh --uninstall), from wherever the
// command is linked, so a person need not find the checkout. The script lists what it removes and
// what stays and asks; afterwards this says what is left, with the command that removes each, and
// with --delete-data removes the data folder once its name is typed. The owner's command: refused
// inside a Claude Code session, like the other owner-only verbs.
import { existsSync, realpathSync } from 'node:fs';
import { lstat, readdir, readFile, rm, rmdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { homeDir, listenPort, rootDir } from '../core/paths.ts';
import { releaseAt } from '../core/release.ts';
import { runCommand } from '../core/run.ts';
import type { Outcome, WayIn } from '../server/remote/way-in.ts';
import { type CommandSpec, die, type Input } from './args.ts';

const EXIT_REFUSED = 2;

const OWNER_ONLY =
  'vitrine uninstall is for the owner, in their own terminal: inside a Claude Code session it is refused.';

const insideSession = () => !!(process.env.CLAUDE_CODE_SESSION_ID || process.env.VITRINE_TERMINAL);

/** How long the script may take: it stops two services and edits Claude Code's settings. */
const SCRIPT_MS = 15 * 60_000;

/** What the command meets: a terminal or not, the person's answer, the script's run, its output. */
export interface UninstallIo {
  /** A person can answer here: standard input is a terminal. */
  terminal: boolean;
  /** Asks on the terminal; the line typed. */
  ask(prompt: string): Promise<string>;
  /** Runs the script with the terminal shared; its exit code. */
  run(argv: string[]): Promise<number>;
  say(line: string): void;
}

export interface UninstallOptions {
  /** The checkout: its install.sh runs. */
  root: string;
  /** The data folder. */
  data: string;
  yes: boolean;
  deleteData: boolean;
  /** Playwright's browser cache. */
  browsers?: string;
}

/** Where vitrine setup-browser's Chromium is, as install.sh says it. */
export function playwrightCache(env = process.env, platform = process.platform): string {
  if (env.PLAYWRIGHT_BROWSERS_PATH) return env.PLAYWRIGHT_BROWSERS_PATH;
  if (platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright');
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'ms-playwright');
}

/** A path as one shell word. */
export const shellWord = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;

/** The bytes under a folder, links not followed; 0 for one that cannot be read. */
export async function folderSize(path: string): Promise<number> {
  let total = 0;
  const walk = async (at: string): Promise<void> => {
    const stat = await lstat(at).catch(() => null);
    if (!stat) return;
    total += stat.size;
    if (!stat.isDirectory()) return;
    const names = await readdir(at).catch(() => [] as string[]);
    for (const name of names) await walk(join(at, name));
  };
  await walk(path);
  return total;
}

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Inside `folder`, or the folder itself. */
const within = (path: string, folder: string) => path === folder || path.startsWith(folder + sep);

/** The folder a release's versions are in (~/.vitrine/versions, get.sh), or null for any other. */
function versionsOf(root: string): string | null {
  const above = dirname(root);
  return releaseAt(root) && basename(above) === 'versions' ? above : null;
}

/** Why the folder must not be deleted as Vitrine's data, or null. */
function unsafeToDelete(data: string, root: string): string | null {
  const home = resolve(homedir());
  if (data === sep || within(home, data)) return 'it holds your home folder';
  if (within(root, data)) return 'it holds the checkout';
  return null;
}

/** What is left after the script, with the command that removes each. */
async function leftLines({ root, data, browsers }: UninstallOptions): Promise<string[]> {
  const lines: string[] = [];
  if (existsSync(data)) {
    const inside = within(data, root) ? ', inside the checkout' : '';
    lines.push(
      `  your data (database, files, settings), ${sizeText(await folderSize(data))}${inside}: rm -rf ${shellWord(data)}`,
    );
  }
  const versions = versionsOf(root);
  lines.push(
    versions
      ? `  the program, each version of it: rm -rf ${shellWord(versions)} ${shellWord(join(dirname(versions), 'current'))}`
      : `  the ${releaseAt(root) ? 'release' : 'checkout'}, with the vitrine binary: rm -rf ${shellWord(root)}`,
  );
  if (browsers && existsSync(browsers)) {
    lines.push(
      `  Playwright's browsers (other projects that use Playwright share them): rm -rf ${shellWord(browsers)}`,
    );
  }
  return lines;
}

/** The uninstall; its exit code. Refuses (2) where nobody can answer a question it must ask. */
export async function uninstall(opts: UninstallOptions, io: UninstallIo): Promise<number> {
  const script = join(opts.root, 'install.sh');
  if (!existsSync(script)) {
    die(`no install.sh in ${opts.root}: this vitrine is not run from a checkout`, 1);
  }
  if (!io.terminal && opts.deleteData) {
    die(
      '--delete-data needs a terminal: the data folder is deleted only once you type its name. Nothing was changed.',
      EXIT_REFUSED,
    );
  }
  if (!io.terminal && !opts.yes) {
    die(
      'there is no terminal to ask on. Nothing was changed. Run it again with --yes to go ahead.',
      EXIT_REFUSED,
    );
  }
  const code = await io.run(['/bin/sh', script, '--uninstall', ...(opts.yes ? ['--yes'] : [])]);
  if (code !== 0) return code;
  io.say('');
  io.say('To remove what is left:');
  for (const line of await leftLines(opts)) io.say(line);
  if (!opts.deleteData || !existsSync(opts.data)) return 0;
  const unsafe = unsafeToDelete(opts.data, opts.root);
  if (unsafe) {
    io.say(`Kept ${opts.data}: ${unsafe}, so it is not deleted as Vitrine's data.`);
    return 1;
  }
  const name = basename(opts.data);
  io.say('');
  const typed = await io.ask(
    `Delete your data, ${opts.data} (${sizeText(await folderSize(opts.data))})? It cannot be undone. Type the folder's name, ${name}, to delete it: `,
  );
  if (typed.trim() !== name) {
    io.say(`Kept ${opts.data}: the name typed was not ${name}.`);
    return 1;
  }
  await rm(opts.data, { recursive: true, force: true });
  io.say(`Deleted ${opts.data}.`);
  return 0;
}

/** install.sh's line once remote access is off, after its "changed: ". */
export const REMOTE_OFF_LINE = 'remote access turned off (Tailscale no longer serves Vitrine)';

/**
 * Remote access at an uninstall, through the Off that Settings has (RemoteAccess.turnOff): null
 * when it was off already, else whether the way in stopped, with why not. The server is stopped by
 * then, so the switch is worked here, on its file.
 */
export async function remoteOff({
  way,
  file,
}: {
  way?: WayIn;
  file?: string;
} = {}): Promise<Outcome<null> | null> {
  const [{ readStored, RemoteAccess, remoteFile }, { tailscale }, { RemoteSwitch }] =
    await Promise.all([
      import('../server/remote/switch.ts'),
      import('../server/remote/tailscale.ts'),
      import('../server/gate.ts'),
    ]);
  const kept = file ?? remoteFile();
  const { on, name, login } = readStored(kept);
  if (!on || !name || !login) return null;
  const real = way ?? tailscale();
  // The switch's answer also says whether it could be turned on again; only Off's own counts here.
  let stopped: Outcome<null> = { ok: true, value: null };
  const watched: WayIn = {
    ...real,
    async off(port) {
      stopped = await real.off(port);
      return stopped;
    },
  };
  const gate = new RemoteSwitch({ name, login });
  await new RemoteAccess({ way: watched, gate, port: listenPort, file: kept }).turnOff();
  return stopped;
}

/**
 * Whether a file of Claude Code's holds nothing once Vitrine's parts were taken out of it: an empty
 * text, or for a settings file `{}` with nothing in it. A comment, a key or a word is somebody's.
 */
export function onlyLeftover(path: string, text: string): boolean {
  const said = text.replace(/\s+/g, '');
  return said === '' || (path.endsWith('.json') && said === '{}');
}

/**
 * Removes those of `paths` that the uninstall left with nothing in them: a file by onlyLeftover, a
 * folder without an entry. Returns the removed ones. A link stays, and so does what cannot be read:
 * both are the person's.
 */
export async function removeLeftovers(paths: readonly string[]): Promise<string[]> {
  const removed: string[] = [];
  for (const path of paths) {
    try {
      const stat = await lstat(path);
      if (stat.isDirectory()) {
        // Refused by the system itself for a folder that holds anything.
        await rmdir(path);
      } else if (stat.isFile() && onlyLeftover(path, await readFile(path, 'utf8'))) {
        await unlink(path);
      } else continue;
      removed.push(path);
    } catch {
      // not there, not empty or not readable: left as it is
    }
  }
  return removed;
}

/** A folder as it is on disk: data/ in the checkout may be a link to VITRINE_HOME's. */
function onDisk(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

async function run(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_ONLY, EXIT_REFUSED);
  if (input.flag('remote-only')) {
    const off = await remoteOff();
    if (off && !off.ok) die(off.refusal.words, 1);
    if (off) console.log(REMOTE_OFF_LINE);
    return;
  }
  const leftovers = input.strs('leftover');
  if (leftovers.length > 0) {
    for (const path of await removeLeftovers(leftovers)) console.log(path);
    return;
  }
  const io: UninstallIo = {
    terminal: process.stdin.isTTY === true,
    async ask(prompt) {
      const lines = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await lines.question(prompt);
      } finally {
        lines.close();
      }
    },
    async run(argv) {
      // The terminal is shared, so the script asks on it and Ctrl-C reaches it.
      const ran = await runCommand(argv, {
        timeoutMs: SCRIPT_MS,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
        group: false,
      });
      if (ran.failed) die(`could not run ${argv[1]}: ${ran.failed}`, 1);
      if (ran.timedOut) die(`${argv[1]} had not finished after ${SCRIPT_MS / 60_000} minutes`, 1);
      return ran.code ?? 1;
    },
    say: (line) => console.log(line),
  };
  process.exitCode = await uninstall(
    {
      root: onDisk(rootDir()),
      data: onDisk(homeDir()),
      yes: input.flag('yes'),
      deleteData: input.flag('delete-data'),
      browsers: playwrightCache(),
    },
    io,
  );
}

export const UNINSTALL: CommandSpec[] = [
  {
    name: 'uninstall',
    group: 'run',
    summary:
      'Take Vitrine off this machine: the links, the instructions, the hooks and the services',
    details: [
      'Runs the uninstall of the checkout or the release this vitrine is from (install.sh --uninstall): it ' +
        'lists what it will remove outside the checkout and what stays, asks "Continue? [y/N]", ' +
        'then removes the command link, the skill links, the Vitrine block in CLAUDE.md, the hooks ' +
        'and allow rules, the ask_owner tool, the server and the session daemon (its sessions end; ' +
        'their records stay in your data). Remote access, when it is on, is turned off as ' +
        'Settings does; when that fails, the command that does it is printed. A CLAUDE.md, a ' +
        'settings.json, a skills folder and a command folder with nothing left in them go too.',
      'Afterwards it says what is left, with the command that removes each: your data folder ' +
        '(its path and size), the checkout, and Playwright’s browsers when vitrine setup-browser ' +
        'downloaded them. --delete-data also deletes the data folder, once you type its name; ' +
        '--yes never answers that.',
      'The owner’s command: refused inside a Claude Code session. Exit status: 0 done, 1 stopped ' +
        'or failed, 2 refused (inside a session, or no terminal without --yes, or --delete-data ' +
        'without a terminal).',
    ],
    options: [
      { name: 'yes', type: 'boolean', help: 'go ahead without asking (no terminal needed)' },
      {
        name: 'delete-data',
        type: 'boolean',
        help: 'also delete the data folder, after you type its name (needs a terminal)',
      },
      {
        name: 'remote-only',
        type: 'boolean',
        help: 'only turn remote access off, as install.sh --uninstall does; nothing when it is off',
      },
      {
        name: 'leftover',
        type: 'string',
        metavar: 'PATH',
        multiple: true,
        help:
          'only remove this file or folder when it holds nothing (a settings file: {}), as ' +
          'install.sh --uninstall does at its end; prints what it removed',
      },
    ],
    examples: ['vitrine uninstall', 'vitrine uninstall --yes', 'vitrine uninstall --delete-data'],
    run,
  },
];
