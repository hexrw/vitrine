// vitrine vault: logins and 2FA codes from Vitrine's vault, for a session or the owner's own shell
// (docs/vault.md, "For sessions"). The vault's key lives in the server's memory, so every command
// asks the server, on this machine, through /api/vault/agent with the terminal token. The server
// finds the calling session by its process; the session id sent here is only its fallback.
//
// Values never travel as arguments, which show in the process list and the transcript: `run` hands
// them to a program in its environment or on its standard input and prints its output with the
// values replaced by dots; `add` reads them on standard input or asks the server to make one.
import { basename } from 'node:path';
import { listenHost, listenPort, localUrl } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import { terminalToken } from '../daemon/paths.ts';
import { hookBase } from '../hooks/chat-hooks.ts';
import type {
  VaultAgentAmbiguous,
  VaultAgentCodeResponse,
  VaultAgentGetResponse,
  VaultAgentListResponse,
  VaultAgentRunResponse,
  VaultAgentUse,
  VaultAlsoMatched,
  VaultEntryResponse,
  VaultEntrySummary,
} from '../shared/types.ts';
import { type CommandSpec, die, type Input, type OptionSpec } from './args.ts';

/** The routes' SESSION_HEADER (src/server/vault-agent-routes.ts). */
export const SESSION_HEADER = 'x-vitrine-session';
const PREFIX = '/api/vault/agent';
const SESSION_ID = /^[\w.-]{1,128}$/;
/** What a value is replaced by in a program's output; the same length whatever the value's. */
export const DOTS = '••••••••';
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DEFAULT_TIMEOUT_S = 600;

/** The server on this machine: $VITRINE_URL when set, else the loopback address it listens on. */
export function base(): string {
  const explicit = process.env.VITRINE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  return hookBase(listenHost(), listenPort()) ?? localUrl();
}

/** The session id this shell names, sent as the fallback for the server's process walk. */
export function sentSession(): string | null {
  const sid = process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID || '';
  return SESSION_ID.test(sid) ? sid : null;
}

type Refusal = Partial<Pick<VaultAgentAmbiguous, 'matches'>> & { error?: string; code?: string };

/** Asks the server; a refusal exits with its line (2 for an ambiguous name, else 1). */
async function call<T>(method: 'GET' | 'POST', path: string, payload?: object): Promise<T> {
  const headers: Record<string, string> = { 'x-vitrine-token': terminalToken() };
  const sid = sentSession();
  if (sid) headers[SESSION_HEADER] = sid;
  if (payload) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${base()}${PREFIX}${path}`, {
      method,
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    die(`cannot reach Vitrine at ${base()}: is its server running? (vitrine doctor)`, 1);
  }
  const answer = (await res.json().catch(() => ({}))) as T & Refusal;
  if (res.ok) return answer;
  if (answer.code === 'ambiguous' && Array.isArray(answer.matches)) {
    const names = answer.matches.map(
      (m) =>
        `  ${m.name}  (${m.store === 'vaultwarden' ? `Vaultwarden ${m.vault}` : m.vault}, id ${m.id})`,
    );
    die([answer.error ?? 'That name fits several entries.', ...names].join('\n'), 2);
  }
  die(answer.error ?? `Vitrine answered ${res.status}`, 1);
}

/** `<entry>.<field>`, split at the last dot: entry names may hold dots, field names do not. */
export function useOf(ref: string): VaultAgentUse {
  const at = ref.lastIndexOf('.');
  const entry = at > 0 ? ref.slice(0, at).trim() : '';
  const field = at > 0 ? ref.slice(at + 1).trim() : '';
  if (!entry || !field) {
    die(`'${ref}' is not <entry>.<field> (an entry and password, username, notes or a field)`);
  }
  return { entry, field };
}

/**
 * The shortest value masked. Dots for every match of a shorter one would garble the output and,
 * by where they fall, show the value; a value that short is guessed in moments anyway.
 */
export const MIN_MASKED = 4;

/** Every exact match of a value (MIN_MASKED characters or more) replaced by dots, the longest first. */
export function masked(text: string, values: readonly string[]): string {
  let out = text;
  const long = values.filter((value) => value.length >= MIN_MASKED);
  for (const value of long.sort((a, b) => b.length - a.length)) {
    out = out.split(value).join(DOTS);
  }
  return out;
}

/**
 * On standard error, the entries of the same name the order passed over (docs/vault.md, "When a
 * name is in both"): which one was used is said, never a value.
 */
export function alsoLines(
  used: string,
  also: readonly VaultAlsoMatched[] | null | undefined,
): string[] {
  if (!also || also.length === 0) return [];
  return [
    `vitrine: "${used}" is also in ${also
      .map((a) => (a.store === 'vaultwarden' ? `Vaultwarden ${a.vault}` : `the ${a.vault} vault`))
      .join(
        ', ',
      )}; used the one the order picks (the project's before Global, then Vitrine's own before Vaultwarden). Name another by its id: ${also.map((a) => a.id).join(', ')}`,
  ];
}

function sayAlso(used: string, also: readonly VaultAlsoMatched[] | null | undefined): void {
  for (const line of alsoLines(used, also)) process.stderr.write(`${line}\n`);
}

/** What an entry holds, by field name: never a value. */
function holds(e: VaultEntrySummary): string {
  const names = [
    e.hasPassword ? 'password' : null,
    e.username ? 'username' : null,
    e.totp ? '2FA' : null,
    e.hasNotes ? 'notes' : null,
    ...(e.fieldNames ?? []),
  ].filter(Boolean);
  return names.join(', ') || 'nothing yet';
}

async function find(input: Input): Promise<void> {
  const words = input.strs('words').join(' ').trim();
  const query = words ? `?q=${encodeURIComponent(words)}` : '';
  const found = await call<VaultAgentListResponse>('GET', query);
  if (input.flag('json')) {
    console.log(JSON.stringify(found, null, 2));
    return;
  }
  const label = (v: { name: string; store?: string | null }) =>
    v.store === 'vaultwarden' ? `Vaultwarden ${v.name}` : v.name;
  const vaultName = new Map(found.vaults.map((v) => [v.id, label(v)]));
  const scope = found.caller.sessionId ? 'this session may use' : 'Global alone, outside a session';
  console.log(`Vaults (${scope}): ${found.vaults.map(label).join(', ')}`);
  for (const note of found.notes ?? []) process.stderr.write(`vitrine: ${note}\n`);
  if (found.entries.length === 0) {
    die(
      words
        ? `no entry's name or site holds "${words}" (vitrine vault list shows them all)`
        : 'no entries yet',
      1,
    );
  }
  for (const e of found.entries) {
    const parts = [e.name, e.site || '-', e.username || '-', holds(e), vaultName.get(e.vaultId)];
    console.log(`${parts.join('  ·  ')}  ·  id ${e.id}`);
  }
}

async function code(input: Input): Promise<void> {
  const entry = input.str('entry') ?? '';
  const answer = await call<VaultAgentCodeResponse>('POST', '/code', { entry });
  sayAlso(answer.entry?.name ?? entry, answer.also);
  if (input.flag('json')) {
    console.log(JSON.stringify(answer));
    return;
  }
  console.log(`${answer.code}  (good for ${answer.secondsLeft} more seconds)`);
}

async function get(input: Input): Promise<void> {
  const entry = input.str('entry') ?? '';
  const field = input.str('field') ?? 'password';
  const answer = await call<VaultAgentGetResponse>('POST', '/get', { entry, field });
  sayAlso(answer.entry?.name ?? entry, answer.also);
  process.stdout.write(`${answer.value}\n`);
}

async function run(input: Input): Promise<void> {
  const argv = input.strs('command');
  const [program] = argv;
  if (!program) die('name the command to run after --');
  const envs = input.strs('env').map((pair) => {
    const eq = pair.indexOf('=');
    const name = eq > 0 ? pair.slice(0, eq) : '';
    if (!ENV_NAME.test(name)) die(`--env takes NAME=<entry>.<field>, got '${pair}'`);
    return { name, use: useOf(pair.slice(eq + 1)) };
  });
  const stdinRef = input.str('stdin');
  const uses = [...envs.map((e) => e.use), ...(stdinRef ? [useOf(stdinRef)] : [])];
  if (uses.length === 0) die('name a value to hand over: --env NAME=<entry>.<field> or --stdin');
  const timeout = input.num('timeout') ?? DEFAULT_TIMEOUT_S;
  if (!Number.isInteger(timeout) || timeout < 1) die('--timeout takes whole seconds, 1 or more');

  const { values, also } = await call<VaultAgentRunResponse>('POST', '/run', {
    program: basename(program),
    uses,
  });
  if (!Array.isArray(values) || values.length !== uses.length) {
    die('Vitrine answered fewer values than asked', 1);
  }
  for (const other of also ?? []) sayAlso(other.name, [other]);
  const env: Record<string, string | undefined> = { ...process.env };
  for (const [i, e] of envs.entries()) env[e.name] = values[i];
  const piped = stdinRef ? values[envs.length] : undefined;
  const ran = await runCommand(argv, {
    timeoutMs: timeout * 1000,
    env,
    stdin: piped === undefined ? 'inherit' : Buffer.from(`${piped}\n`),
  });
  if (ran.failed) die(`could not start ${basename(program)}`, 127);
  process.stdout.write(masked(ran.out, values));
  process.stderr.write(masked(ran.err, values));
  if (values.some((value) => value !== '' && value.length < MIN_MASKED)) {
    process.stderr.write(
      `vitrine: a value under ${MIN_MASKED} characters is not masked in the output above\n`,
    );
  }
  if (ran.timedOut) {
    process.stderr.write(`vitrine: ${basename(program)} was stopped after ${timeout} s\n`);
    process.exitCode = 124;
    return;
  }
  process.exitCode = ran.code ?? 1;
}

/** Standard input, split for --password-stdin and --totp-stdin: one line each, in that order. */
async function fromStdin(input: Input): Promise<{ password?: string; totp?: string }> {
  const wantPassword = input.flag('password-stdin');
  const wantTotp = input.flag('totp-stdin');
  if (!wantPassword && !wantTotp) return {};
  const text = await Bun.stdin.text();
  const lines = text.split(/\r?\n/);
  const [first = '', second = ''] = lines;
  const out: { password?: string; totp?: string } = {};
  if (wantPassword) out.password = wantTotp ? first : text.replace(/\r?\n$/, '');
  if (wantTotp) out.totp = (wantPassword ? second : first).trim();
  if (out.password === '') die('--password-stdin: standard input held no password');
  if (out.totp === '') die('--totp-stdin: standard input held no 2FA secret');
  return out;
}

async function add(input: Input): Promise<void> {
  if (input.str('password') !== undefined || input.str('totp') !== undefined) {
    die(
      'values never go on the command line (the process list and the transcript show it): ' +
        'use --password-stdin, --totp-stdin or --generate',
    );
  }
  const generate = input.flag('generate');
  if (generate && input.flag('password-stdin')) {
    die('--generate and --password-stdin: one or the other');
  }
  const length = input.num('length');
  if (length !== undefined && !generate) die('--length goes with --generate');
  const secrets = await fromStdin(input);
  const { entry } = await call<VaultEntryResponse>('POST', '/add', {
    name: input.str('name') ?? '',
    site: input.str('site') ?? null,
    username: input.str('user') ?? null,
    password: secrets.password ?? null,
    totp: secrets.totp ?? null,
    generate: generate ? (length ?? true) : false,
    vault: input.str('vault') ?? null,
  });
  const made = generate ? ' with a generated password, which was not shown' : '';
  console.log(`Stored "${entry.name}" (id ${entry.id})${made}.`);
  if (entry.hasPassword) {
    console.log(
      `Use it without printing it: vitrine vault run --env PASSWORD="${entry.name}.password" -- <command>`,
    );
  }
}

// ------------------------------------------------------------------------------ the specs

const ABOUT =
  'Logins and 2FA codes the owner keeps in Vitrine’s vault, and in the Vaultwarden accesses the ' +
  'owner added to it (read-only: Vitrine never writes to Vaultwarden). A session uses the Global ' +
  'vault and its project’s, and the accesses for every session and its project’s; a shell outside ' +
  'any session, Global and the every-session accesses alone. Every use is recorded (who, when, ' +
  'which entry, what was done; never a value). The vault must be on (Settings, Vault) and ' +
  'unlocked: when it is locked the command says so and the owner is asked in their Inbox.';
const NAMING =
  'An entry is named by its name (any case) or its id. A name in both Vitrine’s vault and ' +
  'Vaultwarden is picked by the order (the project’s before Global, then Vitrine’s own before ' +
  'Vaultwarden) and the others are named on standard error. A name that fits several entries ' +
  'otherwise lists them and exits 2; no such entry exits 1: check the spelling with vitrine vault find.';

const JSON_OPTION: OptionSpec = { name: 'json', type: 'boolean', help: 'as JSON' };

export const VAULT: CommandSpec[] = [
  {
    name: 'vault run',
    group: 'run',
    summary: 'Run a command with a login from the vault in its environment: the value stays unseen',
    details: [
      'The recommended way to use a login: the value goes only into the command’s environment ' +
        '(--env NAME=<entry>.<field>) or its standard input (--stdin <entry>.<field>), never into ' +
        'this transcript. The command’s output comes back with every exact match of a value ' +
        `replaced by dots (values of ${MIN_MASKED} characters or more), and its exit status is ` +
        'this one’s. A program that prints its ' +
        'environment, or the value in another form, still shows it. It starts a command, so ' +
        'Claude Code asks before it as before any command; the other vault commands run unasked.',
      `Fields: password, username, notes or a custom field’s name; write the field always (an entry's name may hold dots). ${NAMING}`,
      ABOUT,
      'Exit status: the command’s; 124 when --timeout stopped it, 127 when it could not start, 2 ' +
        'for a bad option or an ambiguous name, 1 when the vault refused.',
    ],
    args: [{ name: 'command', count: '+', help: 'the command and its arguments, after --' }],
    options: [
      {
        name: 'env',
        type: 'string',
        multiple: true,
        metavar: 'NAME=ENTRY.FIELD',
        help: 'put a value in the command’s environment as NAME (repeatable)',
      },
      {
        name: 'stdin',
        type: 'string',
        metavar: 'ENTRY.FIELD',
        help: 'write a value, and a newline, to the command’s standard input',
      },
      {
        name: 'timeout',
        type: 'int',
        metavar: 'SECONDS',
        help: `stop the command after this long (default ${DEFAULT_TIMEOUT_S})`,
      },
    ],
    examples: [
      'vitrine vault run --env PASSWORD="staging admin.password" -- node login.mjs',
      'vitrine vault run --env API_USER="billing api.username" --env API_KEY="billing api.key" -- ./sync.sh',
      'vitrine vault run --stdin "registry.password" -- docker login -u ci --password-stdin registry.example.com',
    ],
    run,
  },
  {
    name: 'vault code',
    group: 'run',
    summary: 'The current 2FA code of a vault entry, and how long it is still good for',
    details: [
      'Computed by Vitrine from the entry’s 2FA secret (by bw get totp for a Vaultwarden entry), which is never shown. A code is good for ' +
        'the rest of its 30-second step (or the entry’s own period); ask again when it is nearly ' +
        `over. ${NAMING}`,
      ABOUT,
    ],
    args: [{ name: 'entry', help: 'the entry’s name or id' }],
    options: [JSON_OPTION],
    examples: ['vitrine vault code "staging admin"'],
    run: code,
  },
  {
    name: 'vault find',
    group: 'run',
    summary:
      'Vault entries whose name or site holds the words: names, sites, user names, never a value',
    details: [
      'Look here before asking the owner for a login or a 2FA code. Each line: name, site, user ' +
        'name, the fields it holds, its vault and its id. Exit status 1 when nothing matches.',
      ABOUT,
    ],
    args: [{ name: 'words', count: '+', help: 'part of a name or a site' }],
    options: [JSON_OPTION],
    examples: ['vitrine vault find staging', 'vitrine vault find github.com'],
    run: find,
  },
  {
    name: 'vault list',
    group: 'run',
    summary: 'Every vault entry this session may use: names, sites, user names, never a value',
    details: [ABOUT],
    options: [JSON_OPTION],
    examples: ['vitrine vault list'],
    run: find,
  },
  {
    name: 'vault get',
    group: 'run',
    summary: 'Print one value of a vault entry (prefer vault run or vault code)',
    details: [
      'Prints the value, so it stays in this transcript and in what is sent to the model: prefer ' +
        'vitrine vault run, which hands it to a program unseen, and vitrine vault code for 2FA. ' +
        `Recorded as a reveal. ${NAMING}`,
      ABOUT,
    ],
    args: [{ name: 'entry', help: 'the entry’s name or id' }],
    options: [
      {
        name: 'field',
        type: 'string',
        metavar: 'FIELD',
        help: 'password (default), username, notes or a custom field’s name',
      },
    ],
    examples: ['vitrine vault get "staging admin" --field username'],
    run: get,
  },
  {
    name: 'vault add',
    group: 'run',
    summary:
      'Store a login this session made or was given; values on standard input, never as arguments',
    details: [
      'The password comes on standard input (--password-stdin) or is made by Vitrine (--generate, ' +
        'never shown: use it with vitrine vault run); a 2FA secret (base32 or an otpauth:// ' +
        'address) on standard input too (--totp-stdin; with both, the password is the first line ' +
        'and the secret the second). Values given as arguments are refused: the process list and ' +
        'the transcript would show them.',
      'It goes into this session’s project vault, else Global (--vault global, project or a ' +
        'vault’s name). The owner hears of it in their Inbox. A name already in that vault is ' +
        'refused. Vitrine’s own vault only: Vitrine never writes to Vaultwarden.',
      ABOUT,
    ],
    args: [{ name: 'name', help: 'the entry’s name, e.g. "staging admin"' }],
    options: [
      { name: 'site', type: 'string', metavar: 'URL', help: 'the site it logs in to' },
      { name: 'user', type: 'string', metavar: 'NAME', help: 'the user name' },
      { name: 'password-stdin', type: 'boolean', help: 'read the password on standard input' },
      { name: 'generate', type: 'boolean', help: 'let Vitrine make the password (never shown)' },
      { name: 'length', type: 'int', help: 'with --generate: 12 to 128 characters (default 24)' },
      { name: 'totp-stdin', type: 'boolean', help: 'read a 2FA secret on standard input' },
      {
        name: 'vault',
        type: 'string',
        metavar: 'VAULT',
        help: 'global, project or a vault’s name (default: the project’s, else Global)',
      },
      {
        name: 'password',
        type: 'string',
        help: 'refused: a value on the command line shows in the process list; use --password-stdin',
      },
      {
        name: 'totp',
        type: 'string',
        help: 'refused: a value on the command line shows in the process list; use --totp-stdin',
      },
    ],
    examples: [
      'vitrine vault add "staging admin" --site https://staging.example.com --user admin --generate',
      'printf "%s\\n" "$NEW_PASSWORD" | vitrine vault add "billing api" --user ci --password-stdin',
    ],
    run: add,
  },
];
