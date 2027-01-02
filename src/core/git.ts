// How the server runs git in a folder a session works in. git runs the programs a repository's own
// configuration names (a file watcher, hooks, filters, a signature check, a remote's helper), and
// what the server starts is below no `claude`: a request such a program makes would pass for the
// owner's (docs/sessions.md, "What a session is refused"). So a command that only reads runs none
// of them, nor does one that takes a worktree or its branch away (worktree-remove.ts). The two that
// bring something for the owner, a fetch and a new worktree, keep the repository's hooks, filters and
// remotes, which belong to that act.
import { runCommand } from './run.ts';

/** The owner's own act in a repository: a fetch, a new worktree. */
export const gitAct = (args: readonly string[]): string[] => [
  'git',
  '-c',
  'core.fsmonitor=false',
  '--no-pager',
  ...args,
];

/** A command that only reads, or that needs nothing the repository names. */
export const gitRead = (args: readonly string[]): string[] => [
  'git',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
  // Each would start a program for `git log` and `git diff`: a signature's check, a submodule's diff.
  '-c',
  'log.showSignature=false',
  '-c',
  'diff.submodule=short',
  '--no-pager',
  ...args,
];

/** git's environment: nothing that points it elsewhere, nothing that asks on a terminal. */
export function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('GIT_')) env[key] = value;
  }
  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_PAGER: 'cat',
    PAGER: 'cat',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    LC_ALL: 'C',
  };
}

/**
 * The same for a command that only reads: it writes no index, and fetches nothing. A repository can
 * say that an object it lacks is to be had from a remote, and which program reaches that.
 */
export const gitReadEnv = (): Record<string, string> => ({
  ...gitEnv(),
  GIT_OPTIONAL_LOCKS: '0',
  GIT_NO_LAZY_FETCH: '1',
  GIT_ALLOW_PROTOCOL: '',
});

/** Compares the working tree with a commit without looking into a submodule, whose own settings hold there. */
export const SUBMODULES_SHUT = '--ignore-submodules=dirty';

const CONFIG_MS = 5000;
/** A repository with more filters than this is not read: nobody has them. */
const MAX_FILTERS = 200;
/** git's exit when nothing in the configuration matches, and when it does not know an option. */
const NONE = 1;
const USAGE = 129;

export interface ConfigEntry {
  /** Where it is set: system, global, or the repository's own (local, worktree). */
  scope: string;
  key: string;
  value: string;
}

/** `git config --show-scope --null` output: a scope, then `key` and `value` with a line between. */
export function configEntries(text: string): ConfigEntry[] {
  const parts = text.split('\0');
  const out: ConfigEntry[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const entry = parts[i + 1] ?? '';
    const cut = entry.indexOf('\n');
    out.push({
      scope: parts[i] ?? '',
      key: cut < 0 ? entry : entry.slice(0, cut),
      value: cut < 0 ? '' : entry.slice(cut + 1),
    });
  }
  return out;
}

/**
 * The settings that put a repository's own filters out of use: each back to what the owner's
 * configuration says of it, else to nothing. One the owner set up for all their repositories (Git
 * LFS) stays.
 */
export function filtersOff(entries: readonly ConfigEntry[]): [key: string, value: string][] {
  const owners = new Map<string, string>();
  const names = new Set<string>();
  for (const { scope, key, value } of entries) {
    if (scope === 'system' || scope === 'global') owners.set(key, value);
    else names.add(key.slice(0, key.lastIndexOf('.')));
  }
  return [...names].flatMap((name): [string, string][] => [
    [`${name}.clean`, owners.get(`${name}.clean`) ?? ''],
    [`${name}.process`, owners.get(`${name}.process`) ?? ''],
    // Else git fails on a file whose filter does nothing.
    [`${name}.required`, 'false'],
  ]);
}

/**
 * The same for hooks a configuration names (`hook.<name>.command`, git 2.54 and later), which
 * `core.hooksPath` does not reach: none runs, the owner's own neither, as with the hooks in files.
 */
export const hooksOff = (entries: readonly ConfigEntry[]): [key: string, value: string][] =>
  [...new Set(entries.map(({ key }) => key.slice(0, key.lastIndexOf('.'))))].map((name) => [
    `${name}.enabled`,
    'false',
  ]);

/**
 * gitReadEnv for a command that reads the working tree's files (`status`, `diff`), which git puts
 * through the filters `.gitattributes` names, or that writes an index of its own, which a hook can
 * wait for. Null when the configuration cannot be read: then the command is not run. The settings
 * go in by the environment, since a filter's name may hold a `=`.
 */
export async function gitTreeEnv(cwd: string): Promise<Record<string, string> | null> {
  const env = gitReadEnv();
  const ran = await runCommand(
    gitRead([
      'config',
      '--show-scope',
      '--null',
      '--get-regexp',
      '^(filter\\..*\\.(clean|smudge|process|required)|hook\\..*\\.(command|event))$',
    ]),
    { cwd, env, timeoutMs: CONFIG_MS, stderr: 'ignore' },
  );
  // A git older than 2.26 names no scope: its filters stay as they are.
  if (ran.code === NONE || ran.code === USAGE) return env;
  if (ran.code !== 0) return null;
  const entries = configEntries(ran.out);
  const hook = ({ key }: ConfigEntry) => key.startsWith('hook.');
  const settings = [
    ...filtersOff(entries.filter((e) => !hook(e))),
    ...hooksOff(entries.filter(hook)),
  ];
  if (settings.length > 3 * MAX_FILTERS) return null;
  for (const [i, [key, value]] of settings.entries()) {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  }
  if (settings.length > 0) env.GIT_CONFIG_COUNT = String(settings.length);
  return env;
}
