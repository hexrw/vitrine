// `vitrine connections ...`: every GitHub, GitLab and Jira login Vitrine reads, from the command
// line, as Settings' Connections shows them (src/core/connection-list.ts): list, add, test,
// remove, and move (Move into Vitrine). A token is read from standard input, or typed at a prompt
// that does not show it; never taken as an argument, and never printed.
import {
  allLogins,
  checkLogin,
  connectionView,
  keepLogin,
  type Login,
  projectsUsing,
  variablesOf,
  whereText,
} from '../core/connection-list.ts';
import {
  type ConnectionKind,
  checkJiraLogin,
  checkTokenLogin,
  connectionsFile,
  jiraLoginInput,
  removeLogin,
  saveGitHubLogin,
  saveGitLabLogin,
  saveJiraSite,
  tokenLoginInput,
} from '../core/connections.ts';
import { open } from '../core/db.ts';
import { machineCredentials } from '../core/providers/credentials.ts';
import { hostOf } from '../core/secrets.ts';
import { CliError, type CommandSpec, type Input } from './args.ts';

const KINDS: readonly string[] = ['github', 'gitlab', 'jira'];
const isKind = (p: string | undefined): p is ConnectionKind => !!p && KINDS.includes(p);
const NAME: Record<ConnectionKind, string> = { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira' };

/** The token: standard input when it is not a terminal, else typed at a prompt that hides it. */
async function readToken(): Promise<string> {
  if (!process.stdin.isTTY) return (await Bun.stdin.text()).trim();
  process.stderr.write('Token (not shown): ');
  const stdin = process.stdin;
  return await new Promise<string>((resolve) => {
    let typed = '';
    const done = (value: string) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stderr.write('\n');
      resolve(value);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return done(typed);
        if (ch === '\u0003') return done('');
        typed = ch === '\u007f' ? typed.slice(0, -1) : typed + ch;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    stdin.on('data', onData);
  });
}

/** A host from what was typed: a host, or any address on it. */
const hostTyped = (site: string) =>
  (site.includes('://') ? hostOf(site) : site.trim().toLowerCase().replace(/\/.*$/, '')) ?? '';

const kindOption = {
  name: 'provider',
  type: 'string',
  help: 'github, gitlab or jira, when two logins share the host',
} as const;

async function loginsAt(input: Input, site: string | undefined): Promise<Login[]> {
  const kind = input.str('provider');
  if (kind !== undefined && !isKind(kind)) throw new CliError(`No provider called ${kind}.`, 2);
  const host = site ? hostTyped(site) : null;
  return (await allLogins(open(), machineCredentials())).filter(
    (l) => (!host || l.host === host) && (!kind || l.provider === kind),
  );
}

async function list(input: Input): Promise<void> {
  const db = open();
  const using = projectsUsing(db);
  const views = (await allLogins(db, machineCredentials())).map((l) => connectionView(l, using));
  if (input.flag('json')) {
    console.log(JSON.stringify({ connections: views, file: connectionsFile() }, null, 2));
    return;
  }
  if (views.length === 0) {
    console.log('No login. Add one with vitrine connections add, or in Settings, Connections.');
    return;
  }
  for (const c of views) {
    const copied = c.copied
      ? ' (kept in Vitrine too: the environment wins until it is deleted)'
      : '';
    console.log(`${NAME[c.provider]} ${c.host}`);
    console.log(`  from     ${whereText(c)}${copied}`);
    console.log(`  account  ${c.account ?? 'not tested yet'}${c.email ? ` (${c.email})` : ''}`);
    console.log(`  used by  ${c.projects.map((p) => p.name).join(', ') || 'no project'}`);
  }
}

async function add(input: Input): Promise<void> {
  const kind = input.str('provider');
  if (!isKind(kind)) throw new CliError('Say which: github, gitlab or jira.', 2);
  const site = input.str('site') ?? '';
  if (kind === 'jira' && !site) throw new CliError('Give the Jira site: example.atlassian.net.', 2);
  const token = await readToken();
  const body = { site, email: input.str('email') ?? '', token };
  const parsed = kind === 'jira' ? jiraLoginInput(body) : tokenLoginInput(kind, body);
  if ('problem' in parsed) throw new CliError(parsed.problem, 2);
  const { host } = parsed.login;
  const outside = (await loginsAt(input, host)).find(
    (l) => l.provider === kind && (l.credential.source === 'env' || l.credential.source === 'file'),
  );
  if (outside) {
    const where = whereText({ source: outside.credential.source, variables: [] }).split(':')[0];
    throw new CliError(
      `${host} has a ${NAME[kind]} login from ${where}: change it there, or run vitrine connections move ${host}.`,
      1,
    );
  }
  const checked =
    'email' in parsed.login
      ? await checkJiraLogin(parsed.login)
      : await checkTokenLogin(parsed.login);
  if (!checked.ok) throw new CliError(`Not added: ${checked.problem}`, 1);
  const stamp = { token: parsed.login.token, account: checked.account, connectedAt: Date.now() };
  if ('email' in parsed.login) {
    saveJiraSite({ url: parsed.login.url, email: parsed.login.email, ...stamp });
  } else if (kind === 'github') saveGitHubLogin({ host, ...stamp });
  else saveGitLabLogin({ url: parsed.login.url, ...stamp });
  console.log(`${NAME[kind]} ${host}: added, as ${checked.account}.`);
}

async function test(input: Input): Promise<void> {
  const site = input.str('site');
  const logins = await loginsAt(input, site);
  if (logins.length === 0) {
    throw new CliError(site ? `No login is read for ${hostTyped(site)}.` : 'No login to test.', 1);
  }
  let failed = 0;
  for (const login of logins) {
    const checked = await checkLogin(login);
    if (!checked.ok) failed++;
    console.log(
      `${NAME[login.provider]} ${login.host}: ${checked.ok ? `works, as ${checked.account}` : checked.problem}`,
    );
  }
  if (failed > 0) process.exitCode = 1;
}

async function remove(input: Input): Promise<void> {
  const site = input.str('site') ?? '';
  const logins = await loginsAt(input, site);
  const here = logins.filter((l) => l.credential.source === 'settings');
  if (here.length > 1) throw new CliError('Two logins share that host: add --provider.', 2);
  const login = here[0];
  if (!login) {
    const other = logins[0];
    throw new CliError(
      other
        ? `${other.host}'s ${NAME[other.provider]} login comes from ${whereText({ source: other.credential.source, variables: variablesOf(other.provider, other.credential) })}: remove it there.`
        : `No login was added in Vitrine for ${hostTyped(site)}.`,
      1,
    );
  }
  const stops = projectsUsing(open())(login.provider, login.host).map((p) => p.name);
  removeLogin(login.provider, login.host);
  console.log(`${NAME[login.provider]} ${login.host}: removed.`);
  if (stops.length > 0) console.log(`Stop searching it: ${stops.join(', ')}.`);
}

async function move(input: Input): Promise<void> {
  const site = input.str('site') ?? '';
  const outside = (await loginsAt(input, site)).filter(
    (l) => l.credential.source === 'env' || l.credential.source === 'file',
  );
  if (outside.length > 1) throw new CliError('Two logins share that host: add --provider.', 2);
  const login = outside[0];
  if (!login) {
    throw new CliError(`No login from the environment or secrets.env for ${hostTyped(site)}.`, 1);
  }
  const checked = await checkLogin(login);
  if (!checked.ok) throw new CliError(`Not moved: ${checked.problem}`, 1);
  keepLogin(login, checked.account);
  console.log(
    `${NAME[login.provider]} ${login.host}: copied into ${connectionsFile()}, as ${checked.account}.`,
  );
  console.log('Now delete these; until then the environment wins:');
  for (const v of variablesOf(login.provider, login.credential)) {
    console.log(`  ${v.name}  (${v.where === 'env' ? "the server's environment" : 'secrets.env'})`);
  }
}

const SITE_ARG = { name: 'site', help: 'the host or address: example.atlassian.net, github.com' };

export const CONNECTIONS_COMMANDS: CommandSpec[] = [
  {
    name: 'connections',
    group: 'run',
    summary: 'List the GitHub, GitLab and Jira logins Vitrine reads, and where each comes from',
    details: [
      'Each login with where it comes from (the environment or secrets.env, naming the variables; ' +
        'added in Vitrine; gh or glab), the account it was added with, and the projects that use ' +
        'it. Never a token. Read in this order: the environment, secrets.env, connections.json, ' +
        'then gh and glab.',
    ],
    options: [{ name: 'json', type: 'boolean', help: 'as JSON' }],
    examples: ['vitrine connections', 'vitrine connections --json'],
    run: list,
  },
  {
    name: 'connections add',
    group: 'run',
    summary: 'Add a login, tested first: nothing is kept when the provider refuses it',
    details: [
      'The token is read from standard input, or typed at a prompt that does not show it; never ' +
        'as an argument. It is kept in connections.json, readable by you only.',
    ],
    args: [
      { name: 'provider', help: 'github, gitlab or jira' },
      {
        name: 'site',
        count: '?',
        help: 'the Jira site; the GitHub or GitLab host (github.com, gitlab.com when left out)',
      },
    ],
    options: [
      { name: 'email', type: 'string', help: 'Jira: the account the API token belongs to' },
    ],
    examples: [
      'vitrine connections add jira example.atlassian.net --email me@example.com',
      'pbpaste | vitrine connections add github',
      'vitrine connections add gitlab gitlab.example.com < token.txt',
    ],
    run: add,
  },
  {
    name: 'connections test',
    group: 'run',
    summary: 'Ask each provider who a login is; every login when no site is given',
    args: [{ ...SITE_ARG, count: '?' }],
    options: [kindOption],
    examples: ['vitrine connections test', 'vitrine connections test example.atlassian.net'],
    run: test,
  },
  {
    name: 'connections remove',
    group: 'run',
    summary: 'Remove a login added in Vitrine; says which projects stop searching it',
    args: [SITE_ARG],
    options: [kindOption],
    examples: ['vitrine connections remove example.atlassian.net'],
    run: remove,
  },
  {
    name: 'connections move',
    group: 'run',
    summary: 'Move into Vitrine: copy a login from the environment or secrets.env once it passes',
    details: [
      'Tests the login, copies it into connections.json, and names the variables to delete. The ' +
        'environment and secrets.env are never edited: until those are deleted, they win.',
    ],
    args: [SITE_ARG],
    options: [kindOption],
    examples: ['vitrine connections move github.com'],
    run: move,
  },
];
