// Which tool calls change something outside version control, so the
// PostToolUse hook can remind the session, once per target, to record the
// change (`vitrine untracked`). Conservative on purpose: a missed reminder is
// better than noise. Files in a git or Ansible repository count as tracked,
// scratch and temp files as nothing, and a local file counts only in a place
// that matters (system and service settings, another user's files, dotfiles
// and app settings in the home folder, mounted or synced volumes), never in a
// work or backup folder. The rules are tables and small functions
// over the parsed command; tests/rules.test.ts lists what they catch and what
// they leave alone.
import { existsSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { baseName, optionValue, parseShell, positionals, type Simple, unwrap } from './shell.ts';

/** A change outside version control that a tool call looks like it made. */
export interface Notice {
  /** One reminder per target and session: a host, a path, an API, a service. */
  target: string;
  /** For `vitrine untracked --where`. */
  where: string;
  /** What the call did, in a few words. */
  what: string;
}

export interface RuleContext {
  cwd: string;
  home: string;
  claudeDir: string;
  /** Vitrine's own data folder: its files change all the time. */
  vitrineHome: string;
  /** Folders whose files are scratch: temp folders, the session's scratchpad. */
  scratch: string[];
  /** True when the path is in a git or Ansible repository. */
  tracked: (path: string) => boolean;
}

export interface ToolCall {
  tool_name?: unknown;
  tool_input?: unknown;
  tool_response?: unknown;
}

// ------------------------------------------------------------------- paths

/**
 * A folder holding all the names of one entry is a repository root. Git and
 * the other version control systems, and an Ansible repository even when it is
 * not in git: the owner counts Ansible as tracked.
 */
export const REPOSITORY_MARKERS: readonly (readonly string[])[] = [
  ['.git'],
  ['.hg'],
  ['.svn'],
  ['.jj'],
  ['ansible.cfg'],
  ['roles', 'inventory'],
  ['roles', 'inventory.yml'],
  ['roles', 'inventory.ini'],
  ['roles', 'group_vars'],
  ['roles', 'site.yml'],
  ['roles', 'playbook.yml'],
  ['playbooks', 'inventory'],
  ['playbooks', 'group_vars'],
];

function nearestExisting(path: string): string {
  let at = path;
  while (!existsSync(at)) {
    const up = dirname(at);
    if (up === at) return at;
    at = up;
  }
  try {
    return realpathSync(at);
  } catch {
    return at;
  }
}

/** True when the path is inside a git, other VCS or Ansible repository. */
export function inRepository(path: string): boolean {
  let dir = nearestExisting(path);
  for (;;) {
    for (const names of REPOSITORY_MARKERS) {
      if (names.every((name) => existsSync(join(dir, name)))) return true;
    }
    const up = dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}

/** Claude Code's own files under its folder; settings, CLAUDE.md, skills and agents still count. */
const CLAUDE_INTERNAL = [
  'projects',
  'plans',
  'todos',
  'tasks',
  'teams',
  'shell-snapshots',
  'session-env',
  'sessions',
  'file-history',
  'debug',
  'statsig',
  'ide',
  'paste-cache',
  'cache',
  'logs',
  'history.jsonl',
  'stats-cache.json',
];

/** Path fragments that are never worth a reminder. */
const SCRATCH_PARTS = ['/scratchpad/', '/node_modules/', '/__pycache__/', '/.cache/', '/Caches/'];
/** Temp folders; ruleContext adds them to the scratch folders. */
export const TEMP_DIRS = [
  '/tmp',
  '/private/tmp',
  '/var/folders',
  '/private/var/folders',
  '/var/tmp',
  '/private/var/tmp',
];
const SYSTEM_SCRATCH = ['/dev', '/proc'];

const under = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);

/** Expands ~ and $HOME; null for a path that still holds a variable or is relative. */
export function absolutePath(
  word: string,
  ctx: Pick<RuleContext, 'home' | 'cwd'>,
  relative = false,
): string | null {
  let path = word.trim();
  if (!path) return null;
  if (path === '~' || path.startsWith('~/')) path = ctx.home + path.slice(1);
  else if (/^\$(HOME|\{HOME\})\//.test(path)) path = ctx.home + path.slice(path.indexOf('/'));
  if (path.includes('$') || path.includes('`')) return null;
  const glob = path.search(/[*?[]/);
  if (glob >= 0) path = dirname(`${path.slice(0, glob)}x`);
  if (!isAbsolute(path)) {
    if (!relative) return null;
    path = resolve(ctx.cwd, path);
  }
  return resolve(path);
}

/** The path with the symbolic links of its existing folders resolved. */
function realish(path: string): string {
  let at = path;
  const rest: string[] = [];
  while (!existsSync(at)) {
    const up = dirname(at);
    if (up === at) return path;
    rest.unshift(basename(at));
    at = up;
  }
  try {
    return join(realpathSync(at), ...rest);
  } catch {
    return path;
  }
}

function skipped(path: string, ctx: RuleContext): boolean {
  const scratch = [...SYSTEM_SCRATCH, ...ctx.scratch].filter(Boolean);
  if (scratch.some((dir) => under(path, dir))) return true;
  if (SCRATCH_PARTS.some((part) => path.includes(part))) return true;
  if (under(path, ctx.vitrineHome)) return true;
  const claudeJson = join(ctx.home, '.claude.json');
  if (path === claudeJson || path.startsWith(`${claudeJson}.`)) return true;
  return CLAUDE_INTERNAL.some((name) => under(path, join(ctx.claudeDir, name)));
}

/** System and service settings, programs, mounted volumes, root's home: anything under these matters. */
export const SYSTEM_PLACES = [
  '/etc',
  '/private/etc',
  '/usr',
  '/opt',
  '/srv',
  '/var',
  '/private/var',
  '/Library',
  '/System',
  '/Applications',
  '/boot',
  '/lib',
  '/lib64',
  '/bin',
  '/sbin',
  '/root',
  '/Volumes',
  '/mnt',
  '/media',
  '/run',
  '/snap',
  '/nix',
];
/** Under the system places but temp. */
const NOT_SYSTEM = ['/var/folders', '/private/var/folders', '/var/tmp', '/private/var/tmp'];
/** Folders in the home folder that sync elsewhere. */
export const SYNCED =
  /^(Dropbox|Google Drive|OneDrive\b.*|iCloud Drive\b.*|Nextcloud|Box|Sync|pCloud Drive|MEGA)$/;
/** Where users' home folders live: a sibling of the owner's is another user's. */
const USER_ROOTS = ['/Users', '/home'];

/**
 * Why a change to this local file matters, or null when it does not: a work
 * folder, a backup folder, Desktop, Documents.
 */
export function placeThatMatters(path: string, ctx: Pick<RuleContext, 'home'>): string | null {
  if (under(path, ctx.home)) {
    const first = path.slice(ctx.home.length + 1).split(sep)[0] ?? '';
    if (first.startsWith('.')) return 'dotfile';
    if (first === 'Library') return path.includes('/Library/Logs/') ? null : 'app settings';
    if (SYNCED.test(first)) return 'synced folder';
    return null;
  }
  if (NOT_SYSTEM.some((dir) => under(path, dir))) return null;
  if (SYSTEM_PLACES.some((dir) => under(path, dir))) return 'system';
  const users = dirname(ctx.home);
  if (USER_ROOTS.includes(users) && under(path, users)) return "another user's files";
  return null;
}

/**
 * The path itself when a change to it is outside version control, not
 * scratch, and in a place that matters; else null.
 */
export function untrackedPath(path: string, ctx: RuleContext): string | null {
  if (skipped(path, ctx)) return null;
  const real = realish(path);
  if (real !== path && skipped(real, ctx)) return null;
  if (!placeThatMatters(path, ctx) && (real === path || !placeThatMatters(real, ctx))) return null;
  if (ctx.tracked(path)) return null;
  return path;
}

function fileNotice(word: string, ctx: RuleContext, what: string, relative = false): Notice | null {
  const abs = absolutePath(word, ctx, relative);
  const path = abs ? untrackedPath(abs, ctx) : null;
  return path ? { target: `file:${path}`, where: path, what: `${what} ${path}` } : null;
}

// ------------------------------------------------------- commands on a host

/** Commands that change something whenever they run (on a server, or with sudo). */
const ALWAYS_WRITES = new Set([
  'rm',
  'rmdir',
  'mv',
  'cp',
  'tee',
  'dd',
  'truncate',
  'mkdir',
  'ln',
  'chmod',
  'chown',
  'chgrp',
  'install',
  'useradd',
  'userdel',
  'usermod',
  'groupadd',
  'groupdel',
  'passwd',
  'chpasswd',
  'crontab',
  'reboot',
  'shutdown',
  'halt',
  'kill',
  'pkill',
  'killall',
  'mount',
  'umount',
  'iptables',
  'ip6tables',
  'a2enmod',
  'a2dismod',
  'a2ensite',
  'a2dissite',
  'patch',
  'unzip',
  'shred',
  'unlink',
  'update-alternatives',
  'certbot',
]);

/** Commands that change something with one of these subcommands. */
const VERB_WRITES: Record<string, readonly string[]> = {
  systemctl: [
    'start',
    'stop',
    'restart',
    'reload',
    'enable',
    'disable',
    'mask',
    'unmask',
    'daemon-reload',
    'kill',
    'edit',
    'set-property',
    'reload-or-restart',
    'try-restart',
  ],
  apt: ['install', 'remove', 'purge', 'upgrade', 'dist-upgrade', 'full-upgrade', 'autoremove'],
  'apt-get': ['install', 'remove', 'purge', 'upgrade', 'dist-upgrade', 'autoremove'],
  yum: ['install', 'remove', 'erase', 'update', 'upgrade', 'downgrade', 'reinstall'],
  dnf: ['install', 'remove', 'erase', 'update', 'upgrade', 'downgrade', 'reinstall'],
  apk: ['add', 'del', 'upgrade'],
  snap: ['install', 'remove', 'refresh'],
  pip: ['install', 'uninstall'],
  pip3: ['install', 'uninstall'],
  npm: ['install', 'i', 'ci', 'uninstall', 'update', 'link'],
  pnpm: ['install', 'add', 'remove', 'update'],
  yarn: ['install', 'add', 'remove', 'upgrade'],
  composer: ['install', 'update', 'require', 'remove'],
  docker: ['run', 'rm', 'rmi', 'stop', 'start', 'restart', 'kill', 'pull', 'create', 'compose'],
  'docker-compose': ['up', 'down', 'restart', 'pull', 'rm', 'stop', 'start', 'run', 'create'],
  git: ['pull', 'checkout', 'reset', 'clone', 'merge', 'rebase', 'switch', 'restore', 'clean'],
  ufw: ['allow', 'deny', 'delete', 'enable', 'disable', 'reset', 'reject', 'limit'],
  supervisorctl: ['start', 'stop', 'restart', 'reload', 'update'],
  pm2: ['start', 'stop', 'restart', 'reload', 'delete', 'save'],
};

/** Words that run migrations or seeds: on a server, they change the database. */
const MIGRATIONS = /^(migrate(:\w+)?|db:(migrate|seed|rollback|drop|create|reset|setup))$/;

const QUIET_TARGETS = /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/;

/**
 * What a command run on a host (over ssh, by ansible, with sudo) changes, in a
 * few words, or null when it looks like it only reads.
 */
export function hostWrite(simple: Simple): string | null {
  const writes = simple.writes.filter((w) => !QUIET_TARGETS.test(w));
  if (writes.length > 0) return `writes ${writes[0]}`;
  const { argv } = unwrap(simple.argv);
  const first = argv[0];
  if (!first) return null;
  const cmd = baseName(first);
  const script = shellScript(argv);
  if (script !== null) return remoteWrite(script);
  if (ALWAYS_WRITES.has(cmd)) {
    if (cmd === 'crontab' && argv.includes('-l')) return null;
    if (cmd === 'certbot' && ['certificates', '--version', '--help'].includes(argv[1] ?? '')) {
      return null;
    }
    if (
      (cmd === 'iptables' || cmd === 'ip6tables') &&
      !argv.some((a) => /^-[AIDRFXNP]$|^--(append|insert|delete|replace|flush|policy)$/.test(a))
    ) {
      return null;
    }
    return argv.slice(0, 3).join(' ');
  }
  if (cmd === 'sed' && argv.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) {
    return 'sed -i';
  }
  if (cmd === 'service' && /^(start|stop|restart|reload)$/.test(argv[2] ?? '')) {
    return `service ${argv[1]} ${argv[2]}`;
  }
  const verbs = VERB_WRITES[cmd];
  const words = positionals(argv.slice(1));
  const sub = words[0];
  if (cmd === 'docker' && sub === 'compose') {
    const verb = words[1] ?? '';
    return VERB_WRITES['docker-compose']?.includes(verb) ? `docker compose ${verb}` : null;
  }
  if (verbs && sub && verbs.includes(sub)) return `${cmd} ${sub}`;
  const migration = argv.find((a) => MIGRATIONS.test(a));
  if (migration) return `${cmd} ${migration}`;
  return null;
}

/** The script of `bash -c SCRIPT` (also sh, zsh, -lc, -ec), or null. */
function shellScript(argv: string[]): string | null {
  const cmd = baseName(argv[0] ?? '');
  if (!['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(cmd)) return null;
  const at = argv.findIndex((a, i) => i > 0 && /^-[a-z]*c[a-z]*$/.test(a));
  return at > 0 ? (argv[at + 1] ?? null) : null;
}

/** What a command line run elsewhere changes, or null. */
export function remoteWrite(text: string, depth = 0): string | null {
  if (depth > 3) return null;
  for (const simple of parseShell(text)) {
    const script = shellScript(unwrap(simple.argv).argv);
    const what = script !== null ? remoteWrite(script, depth + 1) : hostWrite(simple);
    if (what) return what;
  }
  return null;
}

// ------------------------------------------------------------------- hosts

/** The host of user@host, ssh://user@host:22, host:path or a URL. */
export function hostOf(text: string): string {
  let host = text.replace(/^[a-z][\w+.-]*:\/\//i, '');
  host = host.slice(host.lastIndexOf('@') + 1);
  host = host.split('/')[0] ?? host;
  if (host.startsWith('[')) return host.slice(1, host.indexOf(']'));
  return host.split(':')[0] ?? host;
}

/**
 * Hosts that are this machine or a local container. Hosts without a dot (db,
 * api) count as local for HTTP and database clients: they are usually a
 * compose service. SSH aliases are not checked with this.
 */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h)) return /^(127\.|0\.0\.0\.0$)/.test(h);
  if (h === '::1' || h === '') return true;
  if (!h.includes('.')) return true;
  return /(^|\.)(localhost|local|test|internal|lan|home\.arpa)$/.test(h);
}

function urlHost(text: string): string | null {
  const m = /^[a-z][\w+.-]*:\/\/([^/?#\s]+)/i.exec(text);
  return m?.[1] ? hostOf(m[1]) : null;
}

// ----------------------------------------------------------- command rules

interface Call {
  argv: string[];
  /** The whole command line, for SQL that arrives through a pipe or here-document. */
  raw: string;
  ctx: RuleContext;
}

type Rule = (call: Call) => Notice | null;

const SSH_WITH_VALUE = new Set(
  '-b -c -D -E -e -F -I -i -J -L -l -m -O -o -p -Q -R -S -W -w -B -P'.split(' '),
);

const ssh: Rule = ({ argv }) => {
  let i = 1;
  for (; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === '--') {
      i++;
      break;
    }
    if (!a.startsWith('-') || a.length === 1) break;
    if (SSH_WITH_VALUE.has(a)) i++;
  }
  const destination = argv[i];
  const remote = argv.slice(i + 1).join(' ');
  if (!destination || !remote.trim()) return null;
  const what = remoteWrite(remote);
  if (!what) return null;
  const host = hostOf(destination);
  return { target: `ssh:${host}`, where: host, what: `ssh ${host}: ${what}` };
};

const RSYNC_WITH_VALUE = new Set(
  (
    '-e --rsh --exclude --include --filter -f --files-from --exclude-from --include-from ' +
    '--chmod --chown --log-file --rsync-path -T --temp-dir --partial-dir --backup-dir ' +
    '--suffix --port --password-file --bwlimit -B --timeout --contimeout --compare-dest ' +
    '--copy-dest --link-dest --max-size --min-size -M --remote-option'
  ).split(' '),
);
const SCP_WITH_VALUE = new Set('-c -F -i -J -l -o -P -S -X'.split(' '));

/** host:path, user@host:path or scp://host/path; not C:\ or ./a:b. */
function remotePath(arg: string): { host: string; path: string } | null {
  const url = /^(?:scp|rsync|sftp):\/\/([^/]+)(\/.*)?$/.exec(arg);
  if (url?.[1]) return { host: hostOf(url[1]), path: url[2] ?? '/' };
  const m = /^((?:[\w.+-]+@)?(?:[\w.-]+|\[[\w:]+\])):(.*)$/.exec(arg);
  if (!m?.[1] || arg.startsWith('/') || arg.startsWith('.') || /^[A-Za-z]:\\/.test(arg)) {
    return null;
  }
  return { host: hostOf(m[1]), path: m[2] || '~' };
}

function copyRule(cmd: 'scp' | 'rsync'): Rule {
  return ({ argv }) => {
    if (
      cmd === 'rsync' &&
      argv.some((a) => a === '--dry-run' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a))
    ) {
      return null;
    }
    const args = positionals(argv.slice(1), cmd === 'scp' ? SCP_WITH_VALUE : RSYNC_WITH_VALUE);
    const remote = args.length >= 2 ? remotePath(args.at(-1) ?? '') : null;
    if (!remote) return null;
    const where = `${remote.host}:${remote.path}`;
    return { target: `${cmd}:${remote.host}`, where, what: `${cmd} to ${where}` };
  };
}

const AWS_WITH_VALUE = new Set(
  (
    '--profile --region --output --endpoint-url --query --color --ca-bundle --cli-read-timeout ' +
    '--cli-connect-timeout --cli-binary-format'
  ).split(' '),
);
const AWS_WRITE_VERBS = new Set(
  (
    'create delete put update modify run start stop terminate reboot attach detach associate ' +
    'disassociate register deregister add remove tag untag set enable disable invoke publish ' +
    'send import restore revoke authorize reset replace copy upload cancel change rotate apply ' +
    'execute purge'
  ).split(' '),
);

const aws: Rule = ({ argv }) => {
  if (argv.includes('--dryrun') || argv.includes('--dry-run')) return null;
  const args = positionals(argv.slice(1), AWS_WITH_VALUE);
  const [service, op] = args;
  if (!service || !op) return null;
  let write: boolean;
  let scope = service;
  if (service === 's3') {
    // aws s3 cp SOURCE DESTINATION [options]
    const buckets = args.filter((a) => a.startsWith('s3://'));
    const destination = args[3] ?? '';
    write =
      ['rm', 'mb', 'rb'].includes(op) ||
      (op === 'mv' && buckets.length > 0) ||
      (['cp', 'sync'].includes(op) && destination.startsWith('s3://'));
    const bucket = buckets[0]?.slice(5).split('/')[0];
    if (bucket) scope = `s3://${bucket}`;
  } else {
    write = AWS_WRITE_VERBS.has(op.split('-')[0] ?? '');
  }
  if (!write) return null;
  const profile = optionValue(argv, '--profile');
  const where = `aws ${scope}${profile ? ` (profile ${profile})` : ''}`;
  return { target: `aws:${profile ?? ''}:${scope}`, where, what: `aws ${service} ${op}` };
};

function cloudRule(cmd: string, skip: readonly string[], verbs: readonly string[]): Rule {
  return ({ argv }) => {
    if (argv.some((a) => a === '--dry-run' || a.startsWith('--dry-run='))) return null;
    const words = positionals(argv.slice(1));
    if (!words[0] || skip.includes(words[0])) return null;
    const at = words.findIndex((w) => verbs.includes(w));
    if (at < 0) return null;
    const group = words.slice(0, Math.min(Math.max(at, 1), 2)).join(' ');
    return {
      target: `${cmd}:${group}`,
      where: `${cmd} ${group}`,
      what: `${cmd} ${words.slice(0, at + 1).join(' ')}`,
    };
  };
}

const gcloud = cloudRule(
  'gcloud',
  ['config', 'auth', 'components', 'info', 'help', 'init', 'topic', 'version'],
  (
    'create delete update deploy set add-iam-policy-binding remove-iam-policy-binding patch ' +
    'resize start stop reset import enable disable undelete rollback apply cancel'
  ).split(' '),
);
const az = cloudRule(
  'az',
  ['login', 'logout', 'account', 'config', 'extension', 'version', 'upgrade'],
  'create delete update set start stop restart deploy add remove assign import purge apply invoke'.split(
    ' ',
  ),
);

const KUBE_WITH_VALUE = new Set(
  (
    '-n --namespace --context --cluster --user -l --selector -f --filename -o --output -c ' +
    '--container --kubeconfig -k --kustomize --field-manager --type -p --patch --timeout --for ' +
    '--image --replicas --as --server -s --token'
  ).split(' '),
);
const KUBE_WRITES = new Set(
  (
    'apply create delete patch edit replace scale set label annotate cordon uncordon drain taint ' +
    'expose run autoscale'
  ).split(' '),
);

function kubeRule(cmd: string): Rule {
  return ({ argv }) => {
    if (argv.some((a) => a === '--dry-run' || a.startsWith('--dry-run='))) return null;
    const words = positionals(argv.slice(1), KUBE_WITH_VALUE);
    const sub = words[0];
    let what: string | null = null;
    if (sub && KUBE_WRITES.has(sub)) what = `${cmd} ${sub}`;
    else if (sub === 'rollout' && /^(restart|undo|pause|resume)$/.test(words[1] ?? '')) {
      what = `${cmd} rollout ${words[1]}`;
    } else if (sub === 'cp' && remotePath(words.at(-1) ?? '')) what = `${cmd} cp`;
    else if (sub === 'exec') {
      const dashes = argv.indexOf('--');
      const inner = dashes > 0 ? argv.slice(dashes + 1) : [];
      const script = shellScript(inner);
      const change = script !== null ? remoteWrite(script) : hostWrite({ argv: inner, writes: [] });
      if (change) what = `${cmd} exec: ${change}`;
    }
    if (!what) return null;
    const context = optionValue(argv, '--context') ?? 'current context';
    return { target: `kubectl:${context}`, where: `kubectl (${context})`, what };
  };
}

const helm: Rule = ({ argv }) => {
  if (argv.includes('--dry-run')) return null;
  const words = positionals(argv.slice(1), KUBE_WITH_VALUE);
  if (!/^(install|upgrade|uninstall|delete|rollback)$/.test(words[0] ?? '')) return null;
  const release = words[1] ?? 'release';
  return { target: `helm:${release}`, where: `helm release ${release}`, what: `helm ${words[0]}` };
};

const ANSIBLE_WITH_VALUE = new Set(
  (
    '-i --inventory -m --module-name -a --args -u --user -e --extra-vars -l --limit -f --forks ' +
    '--become-user --become-method -t --tree -o -B -P --private-key -c --connection -M ' +
    '--module-path --vault-password-file --vault-id -T --timeout'
  ).split(' '),
);
const ANSIBLE_WRITE_MODULES = new Set(
  (
    'copy file template lineinfile blockinfile replace service systemd systemd_service apt yum ' +
    'dnf package pip user group cron reboot git unarchive get_url mount sysctl ufw iptables ' +
    'docker_container authorized_key synchronize script'
  ).split(' '),
);

const ansible: Rule = ({ argv }) => {
  if (argv.includes('--check') || argv.includes('-C')) return null;
  const pattern = positionals(argv.slice(1), ANSIBLE_WITH_VALUE)[0];
  if (!pattern) return null;
  const module = (optionValue(argv, '-m', '--module-name') ?? 'command').replace(
    /^ansible\.(builtin|posix)\./,
    '',
  );
  let what: string | null = null;
  if (ANSIBLE_WRITE_MODULES.has(module)) what = `ansible ${pattern} -m ${module}`;
  else if (['command', 'shell', 'raw'].includes(module)) {
    const change = remoteWrite(optionValue(argv, '-a', '--args') ?? '');
    if (change) what = `ansible ${pattern}: ${change}`;
  }
  return what ? { target: `ansible:${pattern}`, where: pattern, what } : null;
};

const SQL_WRITE =
  /\b(insert\s+into|update\s+[\w."`]+\s+set|delete\s+from|alter\s+(table|database|user|role|index|sequence|view|schema)|create\s+(table|database|user|role|index|view|schema|extension|function|trigger|sequence)|drop\s+(table|database|user|role|index|view|schema|extension|function|trigger|sequence)|truncate\b|grant\b|revoke\b)/i;

interface SqlClient {
  host: string[];
  db: string[];
  command: string[];
}

const SQL_CLIENTS: Record<string, SqlClient> = {
  psql: { host: ['-h', '--host'], db: ['-d', '--dbname'], command: ['-c', '--command'] },
  mysql: { host: ['-h', '--host'], db: ['-D', '--database'], command: ['-e', '--execute'] },
  mariadb: { host: ['-h', '--host'], db: ['-D', '--database'], command: ['-e', '--execute'] },
  'clickhouse-client': {
    host: ['-h', '--host'],
    db: ['-d', '--database'],
    command: ['-q', '--query'],
  },
};

function sqlRule(cmd: string, client: SqlClient): Rule {
  return ({ argv, raw }) => {
    const url = argv.find((a) => /^(postgres(ql)?|mysql|mariadb|clickhouse):\/\//.test(a));
    const host = optionValue(argv, ...client.host) ?? (url ? urlHost(url) : null);
    if (!host || isLocalHost(host)) return null;
    const sql = `${optionValue(argv, ...client.command) ?? ''}\n${raw}`;
    if (!SQL_WRITE.test(sql)) return null;
    const db =
      optionValue(argv, ...client.db) ?? (url ? /\/\/[^/]+\/([^?\s]+)/.exec(url)?.[1] : null);
    const where = `${host}${db ? `/${db}` : ''}`;
    return { target: `db:${where}`, where, what: `${cmd} write on ${where}` };
  };
}

const MONGO_WRITE =
  /\.(insert|update|delete|replace|drop|remove|create|rename|bulkWrite)\w*\s*\(|dropDatabase/;

const mongo: Rule = ({ argv, raw }) => {
  const url = argv.find((a) => /^mongodb(\+srv)?:\/\//.test(a));
  const host = optionValue(argv, '--host') ?? (url ? urlHost(url) : null);
  if (!host || isLocalHost(host)) return null;
  if (!MONGO_WRITE.test(`${optionValue(argv, '--eval') ?? ''}\n${raw}`)) return null;
  return { target: `db:${host}`, where: host, what: `mongo write on ${host}` };
};

const REDIS_WRITES = new Set(
  (
    'set setex setnx mset del unlink hset hdel hmset expire persist flushall flushdb lpush rpush ' +
    'lpop rpop ltrim sadd srem zadd zrem incr incrby decr decrby rename append config eval'
  ).split(' '),
);
const REDIS_WITH_VALUE = new Set('-h -p -a -n -u -s --user --pass --tls-cert --cacert'.split(' '));

const redis: Rule = ({ argv }) => {
  const url = optionValue(argv, '-u');
  const host = optionValue(argv, '-h') ?? (url ? urlHost(url) : null);
  if (!host || isLocalHost(host)) return null;
  const command = positionals(argv.slice(1), REDIS_WITH_VALUE)[0]?.toLowerCase();
  if (!command || !REDIS_WRITES.has(command)) return null;
  return { target: `db:${host}`, where: host, what: `redis-cli ${command} on ${host}` };
};

const sqlite: Rule = ({ argv, raw, ctx }) => {
  const words = positionals(argv.slice(1), new Set(['-cmd', '-separator', '-nullvalue']));
  const file = words[0];
  if (!file || !SQL_WRITE.test(`${words.slice(1).join(' ')}\n${raw}`)) return null;
  return fileNotice(file, ctx, 'sqlite3 write on', true);
};

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const GH_WITH_VALUE = new Set(
  (
    '-R --repo -X --method -H --header -f -F --field --raw-field --input -q --jq -t --template ' +
    '--hostname -p --preview --cache'
  ).split(' '),
);

const ghApi: Rule = ({ argv, raw }) => {
  const words = positionals(argv.slice(1), GH_WITH_VALUE);
  if (words[0] !== 'api') return null;
  const fields = argv.some((a) => /^(-f|-F|--field|--raw-field|--input)(=|$)/.test(a));
  const method = (optionValue(argv, '-X', '--method') ?? (fields ? 'POST' : 'GET')).toUpperCase();
  if (!WRITE_METHODS.has(method)) return null;
  const endpoint = (words[1] ?? '').split('?')[0] ?? '';
  if (endpoint === 'graphql' && !/\bmutation\b/.test(raw)) return null;
  const key = endpoint.replace(/\/\d+(?=\/|$)/g, '/N');
  return {
    target: `gh-api:${method} ${key}`,
    where: `GitHub API ${endpoint}`,
    what: `gh api ${method} ${endpoint}`,
  };
};

const CURL_DATA = new Set(
  '-d --data --data-raw --data-binary --data-urlencode --data-ascii --json -F --form --form-string'.split(
    ' ',
  ),
);
const CURL_WITH_VALUE = new Set(
  (
    '-H --header -o --output -u --user -A --user-agent -e --referer -b --cookie -c --cookie-jar ' +
    '-m --max-time --connect-timeout -w --write-out -x --proxy --cacert --cert --key -K ' +
    '--config --resolve --retry -r --range --limit-rate -E --oauth2-bearer --aws-sigv4'
  ).split(' '),
);

const curl: Rule = ({ argv }) => {
  let method: string | null = null;
  let data = false;
  let get = false;
  const candidates: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === '-X' || a === '--request') method = argv[++i] ?? null;
    else if (a.startsWith('-X') && a.length > 2) method = a.slice(2);
    else if (a.startsWith('--request=')) method = a.slice(10);
    else if (CURL_DATA.has(a)) {
      data = true;
      i++;
    } else if ([...CURL_DATA].some((f) => f.startsWith('--') && a.startsWith(`${f}=`))) data = true;
    else if (/^-[dF]./.test(a)) data = true;
    else if (a === '-T' || a === '--upload-file') {
      method ??= 'PUT';
      i++;
    } else if (a === '-G' || a === '--get') get = true;
    else if (a === '-I' || a === '--head') method = 'HEAD';
    else if (a === '--url') candidates.unshift(argv[++i] ?? '');
    else if (CURL_WITH_VALUE.has(a)) i++;
    else if (!a.startsWith('-')) candidates.push(a);
  }
  const m = (method ?? (data && !get ? 'POST' : 'GET')).toUpperCase();
  if (!WRITE_METHODS.has(m)) return null;
  const url =
    candidates.find((c) => /^https?:\/\//i.test(c)) ??
    candidates.find((c) => /^[\w.-]+\.[a-z]{2,}(:\d+)?(\/|$)/i.test(c));
  if (!url) return null;
  const host = /^https?:\/\//i.test(url) ? urlHost(url) : hostOf(url);
  if (!host || isLocalHost(host)) return null;
  const path = url.replace(/^https?:\/\/[^/]+/i, '').split('?')[0] || '/';
  return { target: `http:${m} ${host}`, where: host, what: `curl ${m} ${host}${path}` };
};

const wget: Rule = ({ argv }) => {
  const method = optionValue(argv, '--method')?.toUpperCase();
  const posts = argv.some((a) => /^--(post|body)-(data|file)(=|$)/.test(a));
  if (!posts && !(method && WRITE_METHODS.has(method))) return null;
  const url = argv.find((a) => /^https?:\/\//i.test(a));
  const host = url ? urlHost(url) : null;
  if (!host || isLocalHost(host)) return null;
  const m = method ?? 'POST';
  return { target: `http:${m} ${host}`, where: host, what: `wget ${m} ${host}` };
};

/**
 * Commands that change a service's or this machine's settings with these
 * words, given in this order anywhere after the command.
 */
export const SUBCOMMAND_WRITES: Record<string, readonly string[]> = {
  gh: [
    'secret set',
    'secret delete',
    'secret remove',
    'variable set',
    'variable delete',
    'repo edit',
    'repo delete',
    'repo archive',
    'repo rename',
    'workflow enable',
    'workflow disable',
  ],
  fly: [
    'secrets set',
    'secrets unset',
    'secrets import',
    'scale count',
    'scale vm',
    'apps destroy',
  ],
  flyctl: ['secrets set', 'secrets unset', 'secrets import', 'scale count', 'scale vm'],
  heroku: [
    'config:set',
    'config:unset',
    'addons:create',
    'addons:destroy',
    'ps:scale',
    'apps:destroy',
    'pg:reset',
  ],
  vercel: ['env add', 'env rm', 'env remove', 'domains add', 'domains rm', 'alias set'],
  netlify: ['env:set', 'env:unset', 'sites:delete'],
  wrangler: [
    'secret put',
    'secret delete',
    'kv key put',
    'kv key delete',
    'kv:key put',
    'kv:key delete',
    'r2 object put',
    'r2 object delete',
  ],
  doppler: ['secrets set', 'secrets delete'],
  vault: ['kv put', 'kv delete', 'kv patch', 'policy write', 'secrets enable'],
  op: ['item create', 'item edit', 'item delete'],
  defaults: ['write', 'delete', 'import'],
  launchctl: ['load', 'unload', 'bootstrap', 'bootout', 'enable', 'disable'],
  systemctl: ['enable', 'disable', 'mask', 'unmask', 'link', 'set-default'],
  brew: [
    'install',
    'uninstall',
    'reinstall',
    'remove',
    'tap',
    'untap',
    'link',
    'unlink',
    'services start',
    'services stop',
    'services restart',
  ],
  pipx: ['install', 'uninstall', 'inject'],
  uv: ['tool install', 'tool uninstall'],
  gem: ['install', 'uninstall'],
  cargo: ['install', 'uninstall'],
  tailscale: ['up', 'down', 'set', 'serve --bg', 'funnel --bg', 'serve reset', 'cert'],
};

function subcommandRule(cmd: string, phrases: readonly string[]): Rule {
  return ({ argv }) => {
    const rest = argv.slice(1);
    for (const phrase of phrases) {
      const words = phrase.split(' ');
      const at = rest.findIndex((_, i) => words.every((w, k) => rest[i + k] === w));
      if (at < 0) continue;
      const local = ['defaults', 'launchctl', 'systemctl', 'brew', 'pipx', 'uv', 'gem', 'cargo'];
      const where = local.includes(cmd) ? 'this machine' : cmd;
      return { target: `${cmd}:${phrase}`, where, what: `${cmd} ${phrase}` };
    }
    return null;
  };
}

/** npm install -g and the like: tools installed for the whole machine. */
const globalInstall: Rule = ({ argv }) => {
  const cmd = baseName(argv[0] ?? '');
  const global = argv.some((a) => a === '-g' || a === '--global') || argv[1] === 'global';
  const verb = positionals(argv.slice(1)).find((w) => w !== 'global');
  const verbs = ['install', 'i', 'add', 'uninstall', 'remove', 'rm', 'update', 'upgrade', 'link'];
  if (!global || !verb || !verbs.includes(verb)) return null;
  return { target: `${cmd}:global`, where: 'this machine', what: `${cmd} ${verb} --global` };
};

/** git config --global/--system with a value, npm config set: settings files in the home folder. */
const toolConfig: Rule = ({ argv }) => {
  const cmd = baseName(argv[0] ?? '');
  if (cmd === 'git') {
    if (argv[1] !== 'config') return null;
    const scope = argv.find((a) => a === '--global' || a === '--system');
    if (!scope) return null;
    const changes = argv.some((a) =>
      /^--(unset|unset-all|add|replace-all|remove-section|rename-section|edit)$/.test(a),
    );
    const values = positionals(argv.slice(2)).length >= 2;
    if (!changes && !values) return null;
    if (argv.some((a) => /^--(get|get-all|get-regexp|list|show-origin)$|^-l$/.test(a))) return null;
    return {
      target: `git-config:${scope}`,
      where: `git config ${scope}`,
      what: `git config ${scope}`,
    };
  }
  if (argv[1] === 'config' && /^(set|delete|rm)$/.test(argv[2] ?? '')) {
    return { target: `${cmd}-config`, where: `${cmd} config`, what: `${cmd} config ${argv[2]}` };
  }
  return null;
};

const crontab: Rule = ({ argv }) =>
  argv.length > 1 && !argv.includes('-l')
    ? {
        target: 'crontab',
        where: 'crontab on this machine',
        what: `crontab ${argv.slice(1).join(' ')}`,
      }
    : null;

/** Commands whose path arguments they change, and which arguments those are. */
const FILE_WRITERS: Record<string, 'last' | 'all' | 'after-first'> = {
  cp: 'last',
  install: 'last',
  ln: 'last',
  rsync: 'last',
  mv: 'all',
  rm: 'all',
  rmdir: 'all',
  mkdir: 'all',
  touch: 'all',
  unlink: 'all',
  shred: 'all',
  truncate: 'all',
  tee: 'all',
  chmod: 'after-first',
  chown: 'after-first',
  chgrp: 'after-first',
};

const FILE_WITH_VALUE = new Set([
  '-s',
  '--size',
  '-t',
  '--target-directory',
  '-m',
  '--mode',
  '-o',
  '-g',
]);

function fileTargets(cmd: string, argv: string[]): string[] {
  if (cmd === 'sed') {
    if (!argv.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) return [];
    const words = positionals(argv.slice(1), new Set(['-e', '-f', '--expression', '--file']));
    const scripted = argv.some((a) => ['-e', '-f', '--expression', '--file'].includes(a));
    return scripted ? words : words.slice(1);
  }
  if (cmd === 'dd') return argv.filter((a) => a.startsWith('of=')).map((a) => a.slice(3));
  const which = FILE_WRITERS[cmd];
  if (!which) return [];
  const words = positionals(argv.slice(1), FILE_WITH_VALUE);
  if (cmd === 'rsync' && remotePath(words.at(-1) ?? '')) return [];
  if (which === 'last') return words.length >= 2 ? [words.at(-1) ?? ''] : [];
  if (which === 'after-first') return words.slice(1);
  return words;
}

export const COMMAND_RULES: Record<string, Rule> = {
  ssh,
  scp: copyRule('scp'),
  rsync: copyRule('rsync'),
  aws,
  gcloud,
  az,
  kubectl: kubeRule('kubectl'),
  oc: kubeRule('oc'),
  helm,
  ansible,
  psql: sqlRule('psql', SQL_CLIENTS.psql!),
  mysql: sqlRule('mysql', SQL_CLIENTS.mysql!),
  mariadb: sqlRule('mariadb', SQL_CLIENTS.mariadb!),
  'clickhouse-client': sqlRule('clickhouse-client', SQL_CLIENTS['clickhouse-client']!),
  mongosh: mongo,
  mongo,
  'redis-cli': redis,
  sqlite3: sqlite,
  curl,
  wget,
  crontab,
};

const SPECIAL: Record<string, Rule[]> = {
  gh: [ghApi],
  git: [toolConfig],
  npm: [globalInstall, toolConfig],
  pnpm: [globalInstall, toolConfig],
  yarn: [globalInstall, toolConfig],
  bun: [globalInstall],
};

function rulesFor(cmd: string): Rule[] {
  const rules: Rule[] = [];
  const rule = COMMAND_RULES[cmd];
  if (rule) rules.push(rule);
  rules.push(...(SPECIAL[cmd] ?? []));
  const phrases = SUBCOMMAND_WRITES[cmd];
  if (phrases) rules.push(subcommandRule(cmd, phrases));
  return rules;
}

function simpleNotices(simple: Simple, raw: string, ctx: RuleContext, depth: number): Notice[] {
  const out: Notice[] = [];
  for (const target of simple.writes) {
    if (QUIET_TARGETS.test(target)) continue;
    const n = fileNotice(target, ctx, 'wrote');
    if (n) out.push(n);
  }
  const { argv, sudo } = unwrap(simple.argv);
  const first = argv[0];
  if (!first) return out;
  const cmd = baseName(first);
  const script = shellScript(argv);
  if (script !== null) {
    if (depth < 3) out.push(...bashNotices(script, ctx, depth + 1));
    return out;
  }
  const call: Call = { argv, raw, ctx };
  for (const rule of rulesFor(cmd)) {
    const n = rule(call);
    if (n) {
      out.push(n);
      break;
    }
  }
  for (const path of fileTargets(cmd, argv)) {
    const n = fileNotice(path, ctx, `${cmd}`);
    if (n) out.push(n);
  }
  if (sudo && out.length === 0) {
    const what = hostWrite({ argv, writes: [] });
    if (what) out.push({ target: `sudo:${cmd}`, where: 'this machine', what: `sudo ${what}` });
  }
  return out;
}

/** What a Bash command line changes outside version control. */
export function bashNotices(command: string, ctx: RuleContext, depth = 0): Notice[] {
  return parseShell(command).flatMap((simple) => simpleNotices(simple, command, ctx, depth));
}

// --------------------------------------------------------------------- MCP

/** MCP servers whose tools never change anything worth recording: browsers, memory, docs lookups. */
const MCP_SKIP_SERVERS =
  /chrome|devtools|playwright|puppeteer|browser|vitrine|context7|memory|sequential|filesystem/i;
const MCP_READ_FIRST = new Set(
  (
    'get list search read query fetch find describe view show lookup download export check ' +
    'validate preview count analyze aggregate inspect watch follow take'
  ).split(' '),
);
export const MCP_WRITE_WORDS = new Set(
  (
    'create update delete remove put post patch set write edit insert upsert send publish deploy ' +
    'apply add move rename archive transition merge close assign upload trash untrash label ' +
    'unlabel reply forward share unshare destructive respond mark unmark resolve reopen approve ' +
    'comment submit cancel enable disable revoke grant invite schedule book pay transfer copy ' +
    'save pin unpin subscribe unsubscribe'
  ).split(' '),
);

/** Words of a tool name: addOrEditJiraIssueComment, create_event, mark-read. */
export const nameWords = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());

function mcpNotice(tool: string): Notice | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool);
  const server = m?.[1];
  const name = m?.[2];
  if (!server || !name || MCP_SKIP_SERVERS.test(server)) return null;
  const words = nameWords(name);
  if (MCP_READ_FIRST.has(words[0] ?? '')) return null;
  if (!words.some((w) => MCP_WRITE_WORDS.has(w))) return null;
  const label = server.replace(/^(claude_ai_|plugin_[^_]+_)/, '');
  return { target: `mcp:${server}/${name}`, where: label, what: `${name} on ${label}` };
}

// -------------------------------------------------------------------- entry

const FILE_TOOLS: Record<string, string> = {
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
};

/** Changes outside version control that a finished tool call looks like it made. */
export function notices(call: ToolCall, ctx: RuleContext): Notice[] {
  const tool = typeof call.tool_name === 'string' ? call.tool_name : '';
  // A failed call answers with its error text.
  if (typeof call.tool_response === 'string') return [];
  const input =
    call.tool_input && typeof call.tool_input === 'object'
      ? (call.tool_input as Record<string, unknown>)
      : {};
  const field = FILE_TOOLS[tool];
  if (field) {
    const path = input[field];
    if (typeof path !== 'string') return [];
    const n = fileNotice(path, ctx, tool === 'Write' ? 'wrote' : 'edited', true);
    return n ? [n] : [];
  }
  if (tool === 'Bash') {
    const command = input.command;
    if (typeof command !== 'string') return [];
    const seen = new Set<string>();
    return bashNotices(command, ctx).filter((n) => !seen.has(n.target) && seen.add(n.target));
  }
  if (tool.startsWith('mcp__')) {
    const n = mcpNotice(tool);
    return n ? [n] : [];
  }
  return [];
}

/** The context of this machine, for a hook call made in `cwd`. */
export function ruleContext(
  cwd: string,
  claudeDir: string,
  vitrineHome: string,
  scratchpad: string | null = null,
): RuleContext {
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const temp = tmpdir();
  return {
    cwd,
    home: homedir(),
    claudeDir: real(claudeDir),
    vitrineHome: real(vitrineHome),
    scratch: [
      ...TEMP_DIRS,
      temp,
      real(temp),
      ...(scratchpad ? [scratchpad, real(scratchpad)] : []),
    ],
    tracked: inRepository,
  };
}
