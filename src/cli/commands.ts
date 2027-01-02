// The vitrine command: every command but the heavy slot's hooks (main.ts loads this module).
import { versionLine } from '../core/bun-version.ts';
import { sayHere, sayOutput } from '../core/say.ts';
import { ASK_ENV } from '../hooks/ask-guard.ts';
import { accessCommands } from './access.ts';
import { ACTIONS } from './actions.ts';
import { ADMIN } from './admin.ts';
import { CliError, type CommandSpec, commandHelp, mainHelp, parse } from './args.ts';
import { BATCH } from './batch.ts';
import { BLOCKED, keepOwnersRefusal } from './blocked.ts';
import { CAPTURE } from './capture.ts';
import { COMPACT } from './compact.ts';
import { CONNECTIONS_COMMANDS } from './connections.ts';
import { DAEMON } from './daemon.ts';
import { GUIDE } from './guide.ts';
import { HOOK } from './hook.ts';
import { ICON } from './icon.ts';
import { INSTRUCTIONS } from './instructions.ts';
import { LIMITS } from './limits.ts';
import { LONG } from './long.ts';
import { asksMailHelp, MAIL, mailHelp } from './mail.ts';
import { MASTER } from './master.ts';
import { MASTER_TALK } from './master-talk.ts';
import { MCP } from './mcp.ts';
import { NEXT } from './next.ts';
import { NOTIFY } from './notify.ts';
import { PRESENCE } from './presence.ts';
import { PUBLISH } from './publish.ts';
import { RECORDS } from './records.ts';
import { REMIND } from './remind.ts';
import { ROUTINE } from './routine.ts';
import { SECTION_COMMANDS } from './sections.ts';
import { SESSION } from './session.ts';
import { sessionMoveCommand } from './session-move.ts';
import { SETTINGS_COMMANDS } from './settings.ts';
import { SLOT } from './slot.ts';
import { SUGGEST } from './suggest.ts';
import { SYSTEM, systemHelp } from './system.ts';
import { TEAM } from './team.ts';
import { UNINSTALL } from './uninstall.ts';
import { UPDATE } from './update.ts';
import { USAGE } from './usage.ts';
import { VAULT } from './vault.ts';
import { WAKE } from './wake.ts';
import { WORKTREES } from './worktrees.ts';

/** The order the help lists the commands in; each has its place (tests/command-order.test.ts). */
// biome-ignore format: a list
export const ORDER = [
  'add', 'shot', 'record', 'batch', 'diagram', 'link', 'note', 'summary', 'set',
  'goal', 'criterion', 'decision', 'verify', 'untracked', 'question', 'blocked', 'action', 'action list',
  'action sweep', 'answer', 'answers', 'notify', 'human', 'mark', 'type', 'icon', 'verified', 'section', 'card',
  'ls', 'edit', 'rm', 'url', 'open', 'sql', 'issue-keys', 'guide', 'presence', 'limits', 'usage',
  'worktrees',
  'serve', 'sync', 'import-history', 'reindex', 'backup', 'restore', 'setup-browser', 'doctor',
  'update', 'uninstall',
  'settings', 'settings get', 'settings set', 'settings reset',
  'connections', 'connections add', 'connections test', 'connections remove', 'connections move',
  'hooks', 'hook', 'instructions', 'mcp',
  'slot status', 'slot queue', 'slot acquire', 'slot release', 'slot keep', 'slot unkeep',
  'slot count', 'slot on', 'slot off',
  'classify', 'compact', 'compact path', 'wake', 'wake-check', 'remind', 'routine', 'suggest',
  'access', 'vault run', 'vault code', 'vault find', 'vault list', 'vault get', 'vault add',
  'mail boxes', 'mail folders', 'mail list', 'mail search', 'mail read', 'mail code', 'mail link',
  'system open-url', 'system open-folder', 'system show-file', 'system run', 'system propose', 'system list', 'system log', 'system cancel',
  'master status', 'master on', 'master off', 'master tell', 'master ask', 'master answer',
  'session list', 'session new', 'session attach', 'session prompt', 'session keys',
  'session wait', 'session read', 'session review', 'session stop', 'session sleep', 'session archive', 'session unarchive', 'session switch', 'session branch', 'session move', 'session ask', 'session wake', 'session rename', 'session rm',
  'session mode', 'session memory', 'charter', 'lesson', 'next', 'team',
  'session import-herdr', 'session daemon', 'daemon status', 'daemon restart',
];
// biome-ignore format: a list
export const COMMANDS: CommandSpec[] = [
  ...PUBLISH, ...CAPTURE, ...BATCH, ...RECORDS, ...BLOCKED, ...ACTIONS, ...NOTIFY, ...ADMIN, ...HOOK, ...INSTRUCTIONS, ...SLOT,
  ...SESSION, ...DAEMON, sessionMoveCommand, ...LONG, ...NEXT, ...TEAM, ...SETTINGS_COMMANDS, ...CONNECTIONS_COMMANDS, ...COMPACT, ...SECTION_COMMANDS, ...ICON, ...WAKE, ...REMIND, ...ROUTINE, ...MCP, ...SUGGEST, ...MASTER, ...MASTER_TALK, ...VAULT, ...MAIL, ...UPDATE, ...UNINSTALL,
  ...GUIDE, ...PRESENCE, ...LIMITS, ...USAGE, ...SYSTEM, ...WORKTREES,
  ...accessCommands(() => COMMANDS),
].sort(
  (a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name),
);

/** The command and its arguments; two-word commands (`session list`) take the second word too. */
function lookup(name: string, rest: string[]): { spec: CommandSpec | undefined; args: string[] } {
  const word = rest[0];
  const two = word && !word.startsWith('-') ? `${name} ${word}` : null;
  const spec = two ? COMMANDS.find((c) => c.name === two) : undefined;
  if (spec) return { spec, args: rest.slice(1) };
  return { spec: COMMANDS.find((c) => c.name === name), args: rest };
}

/**
 * The commands whose output is Vitrine's own words alone, said with the word for this computer
 * (src/core/say.ts), as every command's help and failures are. The others print what a person or a
 * session wrote, a value or JSON, and print it as it is; `guide` reads pages already said so.
 */
const OWN_WORDS = new Set(['doctor', 'presence']);

async function main(argv: string[]): Promise<void> {
  const [name, ...rest] = argv;
  if (!name || name === '-h' || name === '--help') {
    console.log(sayHere(mainHelp(COMMANDS)));
    return;
  }
  if (name === '--version' || name === '-V') {
    console.log(versionLine());
    return;
  }
  if (name === 'help') {
    const { spec } = lookup(rest[0] ?? '', rest.slice(1));
    if (!spec && rest[0] === 'mail' && rest.length === 1) console.log(sayHere(mailHelp()));
    else if (!spec && rest[0] === 'system') console.log(sayHere(systemHelp()));
    else console.log(sayHere(spec ? commandHelp(spec) : mainHelp(COMMANDS)));
    return;
  }
  // `vitrine mail --help`, `-h` or `help`: its own help, whatever the settings.
  if (name === 'mail' && asksMailHelp(rest)) {
    console.log(sayHere(mailHelp()));
    return;
  }
  // `vitrine system` alone: what it is for.
  if (name === 'system' && (!rest[0] || ['-h', '--help', 'help'].includes(rest[0]))) {
    console.log(sayHere(systemHelp()));
    return;
  }
  // `vitrine slot`, `vitrine master` and `vitrine daemon` alone: their status.
  const bare = (name === 'slot' || name === 'master' || name === 'daemon') && rest.length === 0;
  // `vitrine mail` alone, or with options only: the mailboxes in reach.
  const mailBoxes =
    name === 'mail' && (rest.length === 0 || (rest[0]?.startsWith('--') && rest[0] !== '--help'));
  const { spec, args } = lookup(name, bare ? ['status'] : mailBoxes ? ['boxes', ...rest] : rest);
  const grouped =
    name === 'session' ||
    name === 'slot' ||
    name === 'daemon' ||
    name === 'master' ||
    name === 'vault' ||
    name === 'system' ||
    name === 'mail';
  if (!spec && grouped && (!rest[0] || rest[0] === '-h' || rest[0] === '--help')) {
    console.log(sayHere(mainHelp(COMMANDS)));
    return;
  }
  if (!spec) {
    const what = grouped ? `${name} command '${rest[0] ?? ''}'` : `command '${name}'`;
    throw new CliError(`unknown ${what} (vitrine --help lists them)`, 2, null);
  }
  const input = parse(spec, args);
  if (input === 'help') {
    console.log(sayHere(commandHelp(spec)));
    return;
  }
  // The copy of a session that answers an Ask (src/server/ask.ts) records and changes nothing:
  // its hooks return at once, and its tool server only lists its tools, as the session's does.
  if (process.env[ASK_ENV] && spec.name !== 'hook' && spec.name !== 'mcp') {
    throw new CliError('not available while a question is asked of a copy of a session', 2, null);
  }
  if (OWN_WORDS.has(spec.name) && !input.flag('json')) sayOutput();
  await spec.run(input);
}

/**
 * Runs one command line, printing a failure and setting the exit code. Called by main.ts, not on
 * import: code that needs the list (`vitrine access`, the check as a session asks the owner)
 * imports this module while a command runs, and an import that ran the command would wait on
 * itself.
 */
export async function runMain(argv: string[]): Promise<void> {
  try {
    await main(argv);
  } catch (error) {
    if (error instanceof CliError) {
      if (error.usage) process.stderr.write(`${sayHere(error.usage)}\n`);
      process.stderr.write(`vitrine: ${sayHere(error.message)}\n`);
      process.exitCode = error.code;
      keepOwnersRefusal(argv, error.message);
    } else {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`vitrine: ${sayHere(message)}\n`);
      if (process.env.VITRINE_DEBUG && error instanceof Error) {
        process.stderr.write(`${error.stack}\n`);
      }
      process.exitCode = 1;
    }
  }
}
