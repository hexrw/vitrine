// A fake Bitwarden command (`bw`) for the Vaultwarden tests (src/core/vault/warden.ts): answers
// the calls Vitrine makes from a JSON fixture, keeps its login state in the app-data folder it is
// given (BITWARDENCLI_APPDATA_DIR, as the real one does), and writes one log line per call: its
// arguments, the NAMES of the environment variables it got and the app-data folder. Never a value
// of a variable. Run as `bun fake-bw.ts <fixture.json> <bw's arguments...>` (tests/bw-stub.ts
// writes the wrapper that does so).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface FakeBwFixture {
  /** Where each call is logged, one JSON line each. */
  log: string;
  version: string;
  clientId: string;
  clientSecret: string;
  password: string;
  /** The session key `bw unlock --raw` answers. */
  session: string;
  email: string;
  /** What `bw list items` answers: Bitwarden's item objects. */
  items: unknown[];
  /** The code `bw get totp <id>` answers, by item id. */
  totp: Record<string, string>;
  /** The login asks for a second step. */
  twoStep?: boolean;
  /** A command (its first word) that fails with these words on standard error. */
  fail?: Record<string, string>;
  /** A command (its first word) that waits this long before answering. */
  slow?: Record<string, number>;
}

/** One line of the fake's log. */
export interface FakeBwCall {
  args: string[];
  env: string[];
  appDir: string | null;
}

const [fixturePath = '', ...args] = process.argv.slice(2);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as FakeBwFixture;
const appDir = process.env.BITWARDENCLI_APPDATA_DIR ?? null;
appendFileSync(
  fixture.log,
  `${JSON.stringify({ args, env: Object.keys(process.env).sort(), appDir } satisfies FakeBwCall)}\n`,
);

interface State {
  server: string | null;
  loggedIn: boolean;
  unlocked: boolean;
}
const dir = appDir ?? join(process.env.HOME ?? '/tmp', '.fake-bw-default');
mkdirSync(dir, { recursive: true });
const statePath = join(dir, 'fake-state.json');
const state: State = existsSync(statePath)
  ? (JSON.parse(readFileSync(statePath, 'utf8')) as State)
  : { server: null, loggedIn: false, unlocked: false };
const save = () => writeFileSync(statePath, JSON.stringify(state));

function fail(words: string): never {
  process.stderr.write(`${words}\n`);
  process.exit(1);
}

const words = args.filter((a) => !a.startsWith('--'));
const [command = '', object = '', id = ''] = words;
const flag = (name: string) => args.indexOf(name);

const wait = fixture.slow?.[command];
if (wait) await Bun.sleep(wait);
const failing = fixture.fail?.[command];
if (failing) fail(failing);

const unlocked = () => {
  if (!state.unlocked || process.env.BW_SESSION !== fixture.session) fail('Vault is locked.');
};

if (args.includes('--version')) {
  console.log(fixture.version);
} else if (command === 'config' && object === 'server') {
  if (state.loggedIn) fail('Logout required before server config update.');
  state.server = id;
  save();
  console.log('Saved setting `config`.');
} else if (command === 'login') {
  if (state.loggedIn) fail(`You are already logged in as ${fixture.email}.`);
  if (!args.includes('--apikey')) fail('Only --apikey logins are faked.');
  if (fixture.twoStep) fail('Two-step login is required for this account.');
  if (
    process.env.BW_CLIENTID !== fixture.clientId ||
    process.env.BW_CLIENTSECRET !== fixture.clientSecret
  ) {
    fail('client_id or client_secret is incorrect. Try again.');
  }
  state.loggedIn = true;
  state.unlocked = false;
  save();
  console.log('You are logged in!\n\nTo unlock your vault, use the `unlock` command.');
} else if (command === 'unlock') {
  if (!state.loggedIn) fail('You are not logged in.');
  const at = flag('--passwordenv');
  const name = at >= 0 ? (args[at + 1] ?? '') : '';
  if (!name || process.env[name] !== fixture.password) fail('Invalid master password.');
  state.unlocked = true;
  save();
  process.stdout.write(args.includes('--raw') ? fixture.session : `export BW_SESSION="…"\n`);
} else if (command === 'sync') {
  unlocked();
  console.log('Syncing complete.');
} else if (command === 'list' && object === 'items') {
  unlocked();
  console.log(JSON.stringify(fixture.items));
} else if (command === 'get' && object === 'item') {
  unlocked();
  const item = fixture.items.find(
    (i) => typeof i === 'object' && i !== null && (i as { id?: unknown }).id === id,
  );
  if (!item) fail('Not found.');
  console.log(JSON.stringify(item));
} else if (command === 'get' && object === 'totp') {
  unlocked();
  const code = fixture.totp[id];
  if (!code) fail('No TOTP available for this login.');
  console.log(code);
} else if (command === 'lock') {
  state.unlocked = false;
  save();
  console.log('Your vault is locked.');
} else if (command === 'logout') {
  if (!state.loggedIn) fail('You are not logged in.');
  state.loggedIn = false;
  state.unlocked = false;
  save();
  console.log('You have logged out.');
} else {
  fail(`Unknown command: ${args.join(' ')}`);
}
