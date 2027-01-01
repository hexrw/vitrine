// Commands that run and maintain Vitrine itself.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { checkInstalledClaude } from '../core/agent/claude.ts';
import { sdkLine } from '../core/agent/sdk-module.ts';
import {
  BackupError,
  backupName,
  pruneBackups,
  restoreBackup,
  writeBackup,
} from '../core/backup.ts';
import {
  bunLines,
  bunOfVersionLine,
  daemonBunLine,
  isCompiled,
  pinnedBun,
  versionLine,
} from '../core/bun-version.ts';
import { classifierModel, classifierOff, claudeBinary } from '../core/classify.ts';
import { connectedApps } from '../core/composio/apps.ts';
import { composioDoctorLine, composioOn } from '../core/composio/login.ts';
import { relayDoctorLine } from '../core/composio/relay.ts';
import { computersDoctor } from '../core/computers.ts';
import { allLogins, variablesOf, whereText } from '../core/connection-list.ts';
import { composioLogin, connectionsFile, connectionsFileMode } from '../core/connections.ts';
import { pendingRestart } from '../core/daemon-restart-store.ts';
import { checkStatement, QUERY_ROWS_DEFAULT, QUERY_ROWS_MAX } from '../core/data.ts';
import { dataFolderLine } from '../core/data-folder.ts';
import { SqliteData, sqliteSyntaxError } from '../core/data-sqlite.ts';
import { open } from '../core/db.ts';
import { type DoctorLine, doctorVerdict } from '../core/doctor-verdict.ts';
import { gitRead, gitReadEnv } from '../core/git.ts';
import { allowedNames, extraHostNames, listenWarning, shownName } from '../core/host-names.ts';
import { applyDoctor } from '../core/improve-apply.ts';
import { pruneDoctor } from '../core/improve-close.ts';
import {
  cleanPrefix,
  inferIssueKeys,
  issueKeyLines,
  setIssueKeyPrefix,
} from '../core/issue-keys.ts';
import { awakeDoctorLine } from '../core/keep-awake.ts';
import { computerChoice, machineDoctorLine, machineState } from '../core/machine.ts';
import { readLinger, readMachine } from '../core/machine-reads.ts';
import { neverRunLines } from '../core/never-run-file.ts';
import {
  claudeDir,
  dbPath,
  homeDir,
  listenHost,
  listenPort,
  localUrl,
  publicUrl,
  realFolder,
  rootDir,
  webDir,
} from '../core/paths.ts';
import { sectionsDoctor } from '../core/project-sections.ts';
import { auditDoctor } from '../core/prompt-audit.ts';
import { installKind, releaseAt } from '../core/release.ts';
import { commandLine, runCommand } from '../core/run.ts';
import { secretStatus, secretsFile, secretsFileMode, siteStatus } from '../core/secrets.ts';
import {
  askServer,
  noAnswerText,
  SERVER_WAIT_MS,
  type ServerAnswer,
  waitForServer,
} from '../core/server-answers.ts';
import { serverTools } from '../core/server-path.ts';
import { importHistory, readLive, syncLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { readConfig } from '../core/slot-config.ts';
import { reindex, sessionItems } from '../core/store.ts';
import { copyBeforeUpdate, copyLine } from '../core/store-copy.ts';
import { storeDoctor } from '../core/store-doctor.ts';
import { hostLine, ProviderSync } from '../core/sync.ts';
import { traceWay } from '../core/vault/caller.ts';
import { hello } from '../daemon/client.ts';
import { socketPath } from '../daemon/paths.ts';
import { PROTOCOL } from '../daemon/protocol.ts';
import { hookBase } from '../hooks/chat-hooks.ts';
import { blockForm } from '../hooks/follow-settings.ts';
import { installCheck } from '../hooks/install-check.ts';
import {
  type BlockForm,
  type BlockSources,
  blockLine,
  blockSources,
} from '../hooks/instructions.ts';
import { questionToolLine, readMcpEntry } from '../hooks/question-tool.ts';
import { installedHooks, slotHooked } from '../hooks/settings.ts';
import { callersLine, refusalSummary, traceSummary } from '../server/gate.ts';
import { planLimitsLines } from '../server/limits.ts';
import { busiestLines, loadSummary, partsLines } from '../server/load-log.ts';
import type { Running } from '../server/serve.ts';
import { WHEN_IDLE_COMMAND } from '../shared/daemon-restart.ts';
import { momentText } from '../shared/time-format.ts';
import type { GateResponse, KeepAwakeResponse } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession, isFile, missingLine, warn } from './common.ts';
import { daemonNow, restartLines } from './daemon.ts';
import { mailboxCounts, mailboxesDoctorLine } from './mail.ts';

async function serveCommand(input: Input): Promise<void> {
  const { serve } = await import('../server/serve.ts');
  let running: Running;
  try {
    running = serve({ host: input.str('host'), port: input.num('port') });
  } catch (error) {
    // Its port taken, for one: the timers it had set by then would keep this process here with no
    // server, and launchd and systemd start it again only once it has ended. So it ends, as soon as
    // runMain (commands.ts) has said why and set the exit code.
    setImmediate(() => process.exit());
    throw error;
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      running.stop().finally(() => process.exit(0));
    });
  }
}

async function sync(input: Input): Promise<void> {
  if (!input.flag('providers')) {
    const live = readLive().size;
    syncLive(open());
    console.log(`${live} live sessions`);
    return;
  }
  const engine = new ProviderSync(open(), { log: () => {} });
  const run = await engine.run({ all: input.flag('all') }, 'manual');
  for (const host of (await engine.status()).hosts) console.log(hostLine(host));
  const counts = (n: { checked: number; changed: number; failed: number }, what: string) =>
    `${n.checked + n.failed} ${what} (${n.changed} changed, ${n.failed} failed)`;
  console.log(
    `read ${counts(run.pullRequests, 'pull requests')} and ${counts(run.workItems, 'work items')} ` +
      `in ${run.calls} call${run.calls === 1 ? '' : 's'}` +
      (run.skipped > 0 ? `; ${run.skipped} skipped (no credential, or a rate limit)` : ''),
  );
  for (const error of run.errors) console.log(`failed: ${error}`);
}

function importHistoryCommand(input: Input): void {
  const db = open();
  const log = input.flag('verbose') ? (line: string) => console.log(line) : undefined;
  const added = importHistory(db, { days: input.num('days'), log });
  syncLive(db);
  console.log(`${added} past sessions added`);
}

async function reindexCommand(input: Input): Promise<void> {
  const log = input.flag('verbose') ? (line: string) => console.log(line) : undefined;
  const { scanned, thumbnails, dimensions } = await reindex(open(), log);
  console.log(
    `${scanned} images without a thumbnail or size: ${thumbnails} thumbnails and ` +
      `${dimensions} sizes added`,
  );
}

/** `vitrine sql`: one read-only statement on the store; the server runs it for /api/data/query. */
async function sqlCommand(input: Input): Promise<void> {
  const given = input.str('query');
  const sql = given === undefined || given === '-' ? await Bun.stdin.text() : given;
  const json = input.flag('json');
  const limit = Math.min(Math.max(input.num('limit') ?? QUERY_ROWS_DEFAULT, 1), QUERY_ROWS_MAX);
  const fail = (error: string) => {
    if (!json) die(`sql: ${error}`, 1);
    console.log(JSON.stringify({ error }));
    process.exitCode = 1;
  };
  const checked = checkStatement(sql, sqliteSyntaxError, insideSession());
  if ('error' in checked) {
    fail(checked.error);
    return;
  }
  const source = new SqliteData(input.str('db') ?? dbPath());
  try {
    const answer = source.query(checked.body, checked.kind, limit);
    if (json) {
      console.log(JSON.stringify(answer));
      return;
    }
    const cell = (v: unknown) =>
      v === null ? 'NULL' : typeof v === 'object' ? `<blob ${JSON.stringify(v)}>` : String(v);
    console.log(answer.columns.join('\t'));
    for (const row of answer.rows) console.log(row.map(cell).join('\t'));
    const cut = answer.truncated
      ? `, cut at the ${answer.truncated === 'rows' ? 'row limit' : '2 MB cap'}`
      : '';
    console.log(
      `(${answer.rows.length} row${answer.rows.length === 1 ? '' : 's'}${cut}, ${answer.ms} ms)`,
    );
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    source.close();
  }
}

const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

/** The installed binary (dist/vitrine): the protocol it speaks, the Bun it was built with, and when. */
async function installedBinary(): Promise<{
  path: string;
  builtAt: number;
  protocol: number | null;
  bun: string | null;
} | null> {
  const path = join(rootDir(), 'dist', 'vitrine');
  let builtAt: number;
  try {
    builtAt = statSync(path).mtimeMs;
  } catch {
    return null;
  }
  if (resolve(process.execPath) === resolve(path)) {
    return { path, builtAt, protocol: PROTOCOL, bun: Bun.version };
  }
  const [out, version] = await Promise.all([
    runCommand([path, 'session', 'daemon', '--protocol'], { timeoutMs: 10_000, stderr: 'ignore' }),
    runCommand([path, '--version'], { timeoutMs: 10_000, stderr: 'ignore' }),
  ]);
  const n = Number(out.out.trim());
  return {
    path,
    builtAt,
    protocol: out.code === 0 && Number.isInteger(n) ? n : null,
    bun: version.code === 0 ? bunOfVersionLine(version.out) : null,
  };
}

/**
 * What doctor says when the running daemon is not what is installed: another protocol than
 * this binary's or the installed one's (./install.sh restarts it then), or the same protocol
 * but code older than the installed binary (it keeps running the code it started with).
 */
function daemonVersionLines(
  daemon: { protocol: number; startedAt: number; bun?: string },
  installed: Awaited<ReturnType<typeof installedBinary>>,
): string[] {
  const lines: string[] = [];
  if (daemon.protocol !== PROTOCOL) {
    lines.push(`the daemon speaks protocol ${daemon.protocol}, this vitrine ${PROTOCOL}`);
  }
  if (!installed) return lines;
  if (installed.protocol === null) {
    lines.push(`could not ask ${installed.path} for its protocol`);
  } else if (installed.protocol !== daemon.protocol) {
    lines.push(
      `the daemon speaks protocol ${daemon.protocol}, the installed binary (${installed.path}) ` +
        `${installed.protocol}: ./install.sh restarts it`,
    );
  } else {
    const otherBun = daemonBunLine(daemon.bun, installed);
    if (otherBun) lines.push(otherBun);
    else if (installed.builtAt > daemon.startedAt) {
      lines.push(
        `the daemon started before ${installed.path} was built and runs the code it started ` +
          'with; ./install.sh --restart-sessions moves it on (every terminal ends, sessions sleep)',
      );
    }
  }
  return lines;
}

/** Whether two paths are one folder that is there, whatever each is called. */
function sameFolder(a: string, b: string): boolean {
  try {
    const [one, other] = [statSync(a), statSync(b)];
    return one.dev === other.dev && one.ino === other.ino;
  } catch {
    return false;
  }
}

async function backupCommand(input: Input): Promise<void> {
  const dryRun = input.flag('dry-run');
  if (input.flag('before-update')) {
    if (input.str('file')) die('backup: --before-update names its copy itself: leave the file out');
    const made = copyBeforeUpdate({ dryRun });
    if (made) console.log(copyLine(made));
    return;
  }
  if (dryRun) die('backup: --dry-run goes with --before-update');
  const into = input.str('into');
  const keep = input.num('keep');
  if (into !== undefined && input.str('file')) {
    die('backup: --into names the archive itself: leave the file out');
  }
  if (keep !== undefined && into === undefined) die('backup: --keep goes with --into');
  if (keep !== undefined && keep < 1) die('backup: --keep takes 1 or more');
  if (into !== undefined && sameFolder(resolve(into), homeDir())) {
    die('backup: --into is the data folder itself: name a folder of its own for the archives');
  }
  const out = resolve(into ?? '.', input.str('file') ?? backupName());
  const m = await writeBackup(open(), homeDir(), out);
  console.log(
    `wrote ${out}: ${m.counts.sessions} sessions, ${m.counts.items} items, ` +
      `${m.counts.files} files (${mb(m.counts.fileBytes + m.counts.databaseBytes)})`,
  );
  // Only once the new one is whole.
  if (keep === undefined) return;
  for (const name of pruneBackups(dirname(out), keep)) console.log(`removed ${name}`);
}

async function restoreCommand(input: Input): Promise<void> {
  const file = resolve(input.str('file') ?? '');
  if (!isFile(file)) die(`restore: no such file ${file}`);
  let up = false;
  try {
    up = (await fetch(`${localUrl()}/api/sessions`, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    up = false;
  }
  if (up)
    die(
      `restore: the server at ${localUrl()} keeps the store open: stop it first, then start it again`,
      1,
    );
  try {
    const r = restoreBackup(file, homeDir(), { force: input.flag('force') });
    const migrated =
      r.schemaFrom < r.schemaTo ? `, migrated from schema ${r.schemaFrom} to ${r.schemaTo}` : '';
    console.log(
      `restored ${r.manifest.counts.sessions} sessions, ${r.manifest.counts.items} items and ` +
        `${r.files} files from ${new Date(r.manifest.createdAt).toISOString()} (${r.manifest.host})${migrated}`,
    );
    if (r.keptIn) console.log(`the store it replaced: ${r.keptIn}`);
    if (r.vault)
      console.log(
        'the vault is back in place, locked: the master password or the recovery key opens it',
      );
  } catch (error) {
    if (error instanceof BackupError) die(`restore: ${error.message}`, 1);
    throw error;
  }
}

/** An install step in this terminal (Ctrl-C reaches it), stopped after half an hour. */
async function run(cmd: string[], cwd: string): Promise<number> {
  const ran = await runCommand(cmd, {
    cwd,
    timeoutMs: 30 * 60_000,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
    group: false,
  });
  if (ran.timedOut) warn(`${commandLine(cmd)} took longer than 30 minutes and was stopped`);
  return ran.code ?? 1;
}

/** Which kind of install this is: a checkout at a commit, or a release and where it lives. */
async function installLine(): Promise<string> {
  const root = rootDir();
  const release = releaseAt(root);
  if (release) return installKind(realFolder(root), release, null);
  const head = await runCommand(gitRead(['rev-parse', '--short', 'HEAD']), {
    cwd: root,
    env: gitReadEnv(),
    timeoutMs: 10_000,
    stderr: 'ignore',
  });
  return installKind(root, null, head.code === 0 ? head.out.trim() || null : null);
}

async function setupBrowser(input: Input): Promise<void> {
  const root = rootDir();
  if (releaseAt(root)) {
    die(
      'this Vitrine is a release, which cannot bring a browser of its own yet. vitrine shot and vitrine record use the Playwright of the project you run them in, when it has one; for Vitrine’s own, install from a clone (https://github.com/hexrw/vitrine#install).',
    );
  }
  // The Bun the checkout pins (scripts/pinned-bun), once installed; before that the machine's,
  // started from / so a version manager such as Volta does not look for the pinned one first.
  const pinned = await runCommand([join(root, 'scripts', 'pinned-bun'), '--path'], {
    timeoutMs: 10_000,
    stderr: 'ignore',
  });
  const bun = pinned.code === 0 ? pinned.out.trim() : Bun.which('bun');
  if (!bun) die('bun is needed (https://bun.sh)');
  if (!Bun.which('npx')) die('npx is needed: install Node.js');
  let code =
    pinned.code === 0
      ? await run([bun, 'install'], root)
      : await run([bun, 'install', '--cwd', root], '/');
  if (code === 0) {
    const deps = input.flag('with-deps') ? ['--with-deps'] : [];
    code = await run(['npx', 'playwright', 'install', ...deps, 'chromium'], root);
  }
  process.exitCode = code;
}

/** The names the server answers to in Host (src/server/gate.ts), and the extra ones set. */
function hostNameLines(): string[] {
  const own = [...allowedNames({ listen: listenHost(), url: publicUrl() })].map(shownName);
  const { names, ignored } = extraHostNames();
  const from = process.env.VITRINE_ALLOWED_HOSTS
    ? 'VITRINE_ALLOWED_HOSTS'
    : 'allowedHosts in config.json';
  const extra =
    names.length > 0 ? `; extra: ${names.map(shownName).join(', ')} (${from})` : '; no extra names';
  const lines = [`${own.join(', ')}${extra}`];
  if (ignored.length > 0) {
    lines.push(`ignored in allowed hosts: ${ignored.join(', ')} (not host names)`);
  }
  return lines;
}

/** Which form of Vitrine's block is in Claude Code's global instructions, against the setting's. */
function instructionsLine(wanted: BlockForm): string {
  const memory = join(claudeDir(), 'CLAUDE.md');
  let sources: BlockSources | null = null;
  try {
    sources = blockSources(rootDir());
  } catch {
    // The checkout is gone or moved: whether there is a block can still be said.
  }
  try {
    return blockLine(memory, isFile(memory) ? readFileSync(memory, 'utf8') : '', sources, wanted);
  } catch (error) {
    return `cannot read ${memory}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * What the server's gate refused since it started, and for which names (src/server/gate.ts); and
 * what kept it busy in the last hour and since it started (src/server/load-log.ts), from the same
 * answer.
 */
async function gateLines(): Promise<{
  gate: string;
  load: string;
  busiest: string[];
  parts: string[];
  trace?: string | null;
}> {
  try {
    const res = await fetch(`${localUrl()}/api/gate`, { signal: AbortSignal.timeout(3000) });
    if (res.status === 404) {
      const older = 'the server does not count them (an older build)';
      const gate = 'the server does not count refusals (an older build)';
      return { gate, load: older, busiest: [], parts: [] };
    }
    if (!res.ok) {
      return {
        gate: `cannot read what it refused (${res.status})`,
        load: `cannot read it (${res.status})`,
        busiest: [],
        parts: [],
      };
    }
    const answer = (await res.json()) as GateResponse;
    return {
      gate: refusalSummary(answer),
      load: loadSummary(answer),
      busiest: busiestLines(answer),
      parts: partsLines(answer),
      trace: traceSummary(answer),
    };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return {
      gate: `cannot read what it refused: ${why}`,
      load: `cannot read it: ${why}`,
      busiest: [],
      parts: [],
    };
  }
}

/** What Keep this Mac awake does now, from the server (docs/remote.md, "While the Mac sleeps"). */
async function awakeLine(): Promise<string> {
  try {
    const res = await fetch(`${localUrl()}/api/settings/keep-awake`, {
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 404) return 'the server does not keep this computer awake (an older build)';
    if (!res.ok) return `cannot read it (${res.status})`;
    const now = Date.now();
    return awakeDoctorLine(((await res.json()) as KeepAwakeResponse).keepAwake, (at) =>
      momentText(at, now, {}),
    );
  } catch (error) {
    return `cannot read it: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function hooksLine(ask: boolean, vault: boolean, mail: boolean, composio = false): string {
  const file = join(claudeDir(), 'settings.json');
  try {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    // The chat view's hooks go in only for a server on this machine, as the install decides.
    const chat = hookBase(listenHost(), listenPort()) !== null;
    const { expected, missing } = installCheck(text, {
      chat,
      ask,
      never: neverRunLines().length > 0,
      vault,
      mail,
      composio,
    });
    if (missing.length === 0) return `installed in ${file}`;
    const what =
      missing.length === expected.length ? 'NOT installed' : `${missing.join(', ')} missing`;
    return `${what} in ${file} (vitrine hooks install)`;
  } catch (error) {
    return `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** The heavy slot: on or off, and its hooks in Claude Code's settings. */
function slotLines(): string[] {
  const file = join(claudeDir(), 'settings.json');
  const on = readConfig().enabled;
  let text = '';
  try {
    text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  } catch {
    text = '';
  }
  let events: string[] = [];
  try {
    events = installedHooks(text);
  } catch {
    // hooksLine says the file cannot be read
  }
  // PreToolUse may be there for the question tool, the never-run list or the guard of long-living
  // sessions: SessionEnd is the slot's.
  let hooked = false;
  try {
    hooked = slotHooked(text);
  } catch {
    // as above
  }
  return [
    on
      ? `on; its hooks ${hooked ? 'installed' : 'NOT installed (vitrine hooks install)'}`
      : `off${events.includes('SessionEnd') ? '; its hooks still installed (vitrine hooks install takes them out)' : ''}`,
  ];
}

function issueKeysCommand(input: Input): void {
  const db = open();
  const name = input.str('project');
  const value = input.str('prefix');
  if (name === undefined) {
    inferIssueKeys(db);
    const lines = issueKeyLines(db);
    console.log(
      lines.length > 0 ? lines.join('\n') : 'no project with a GitHub or GitLab repository',
    );
    return;
  }
  const projects = db.sqlite
    .query('SELECT id, name, forge FROM projects WHERE lower(name) = lower(?)')
    .all(name) as { id: string; name: string; forge: string | null }[];
  const project = projects.find((p) => p.forge === 'github' || p.forge === 'gitlab');
  if (!project) {
    die(`issue-keys: no project named ${name} with a GitHub or GitLab repository`);
  }
  if (value === undefined) die('issue-keys: give a prefix such as WEB, none, or auto');
  else if (value === 'auto') {
    setIssueKeyPrefix(db, project.id, null, null);
    inferIssueKeys(db);
  } else if (value === 'none') setIssueKeyPrefix(db, project.id, null, 'owner');
  else {
    const prefix = cleanPrefix(value);
    if (!prefix) die(`issue-keys: ${value} is not a key prefix (letters, digits, _; 2 to 10)`);
    else setIssueKeyPrefix(db, project.id, prefix, 'owner');
  }
  const line = issueKeyLines(db).find((l) => l.startsWith(`${project.name}:`));
  if (line) console.log(line);
}

/** The server's line: whether a Vitrine answers at this install's address. */
function serverLine(answer: ServerAnswer): string {
  if (answer === 'vitrine') return `up at ${localUrl()}`;
  return answer === 'other'
    ? `NOT Vitrine at ${localUrl()}: another program answers there (vitrine doctor --server says how to see which)`
    : `NOT reachable at ${localUrl()} (start: vitrine serve)`;
}

/** `vitrine doctor --server`: waits for the server an install just started; exit 1 without one. */
async function doctorServer(): Promise<void> {
  const url = localUrl();
  const answer = await waitForServer(url);
  if (answer === 'vitrine') {
    console.log(`Vitrine answers at ${url}`);
    return;
  }
  console.log(
    noAnswerText({
      answer,
      url,
      port: listenPort(),
      data: homeDir(),
      waitMs: SERVER_WAIT_MS,
      mac: process.platform === 'darwin',
      ss: Bun.which('ss') !== null,
    }),
  );
  process.exitCode = 1;
}

async function doctor(input: Input): Promise<void> {
  if (input.flag('claude')) {
    const { ok, text } = await checkInstalledClaude();
    if (ok) return;
    console.log(text);
    process.exitCode = 1;
    return;
  }
  if (input.flag('server')) return doctorServer();
  // The verdict comes first, so the lines wait for it; a check that throws still shows them.
  const said: DoctorLine[] = [];
  try {
    await doctorLines(input, (label, value) => said.push({ label, value }));
    console.log(`${doctorVerdict(said)}\n`);
  } finally {
    for (const { label, value } of said) console.log(`${label.padEnd(10)} ${value}`);
  }
}

/** Every line of the doctor, in its order. */
async function doctorLines(
  input: Input,
  line: (label: string, value: string) => void,
): Promise<void> {
  line('version', versionLine());
  line('root', rootDir());
  line('install', await installLine());
  const sdk = await sdkLine();
  if (sdk) line('agent sdk', sdk);
  line('data dir', dataFolderLine());
  const db = open();
  const counts = db.sqlite
    .query('SELECT (SELECT COUNT(*) FROM sessions) AS s, (SELECT COUNT(*) FROM items) AS i')
    .get() as { s: number; i: number };
  line('store', `${counts.s} sessions, ${counts.i} items`);
  // Counts alone, never a draft's or a question's words.
  for (const [label, words] of storeDoctor(db)) line(label, words);
  const answer = await askServer(localUrl());
  line('server', serverLine(answer));
  let slowTrace: string | null = null;
  if (answer === 'vitrine') {
    const said = await gateLines();
    slowTrace = said.trace ?? null;
    line('gate', said.gate);
    const timings = input.flag('timings');
    const timed = said.busiest.length + said.parts.length > 0;
    line(
      'load',
      timed && !timings ? `${said.load}; what took longest: vitrine doctor --timings` : said.load,
    );
    if (timings) {
      said.busiest.forEach((text, i) => {
        line(i === 0 ? 'busiest' : '', text);
      });
      said.parts.forEach((text, i) => {
        line(i === 0 ? 'parts' : '', text);
      });
    }
    line('awake', await awakeLine());
  }
  // What `vitrine presence` says, in one line; what keeps it awake is the line above.
  line(
    'computer',
    machineDoctorLine(
      machineState(computerChoice(getSettings(db)), await readMachine(), {
        keptAwake: null,
        at: Date.now(),
      }),
    ),
  );
  computersDoctor(db).forEach((text, i) => {
    line(i === 0 ? 'computers' : '', text);
  });
  const linger = await readLinger();
  if (linger) line('lingering', linger);
  const beyond = listenWarning(listenHost());
  if (beyond) line('listens', beyond);
  hostNameLines().forEach((text, i) => {
    line(i === 0 ? 'host names' : '', text);
  });
  line('callers', callersLine(traceWay(), slowTrace));
  line(
    'web ui',
    existsSync(join(webDir(), 'index.html'))
      ? `built in ${webDir()}`
      : `NOT built (run: bun run build:web in ${rootDir()})`,
  );
  const mode = secretsFileMode();
  const loose = mode !== null && (mode & 0o077) !== 0 ? ', readable by others: chmod 600 it' : '';
  line(
    'secrets',
    mode === null ? `no ${secretsFile()}` : `${secretsFile()} (mode ${mode.toString(8)}${loose})`,
  );
  const status = secretStatus();
  const set = status.filter((s) => s.source).map((s) => `${s.key} (${s.source})`);
  const unset = status.filter((s) => !s.source).map((s) => s.key);
  line('', `set: ${set.join(', ') || 'none'}`);
  line('', `unset: ${unset.join(', ') || 'none'}`);
  const sites = siteStatus().map(
    (s) => `${s.kind} ${s.host ?? '(no host)'} (${s.label}, ${s.source})`,
  );
  if (sites.length > 0) line('', `more sites: ${sites.join(', ')}`);
  // Every login read (GitHub, GitLab, Jira) and where each comes from; never a token. gh's and
  // glab's are not asked here (the GitHub CLI line says whether gh is logged in).
  const logins = (await allLogins(null, null)).map(
    (l) =>
      `${l.provider} ${l.host} (${whereText({ source: l.credential.source, variables: variablesOf(l.provider, l.credential) })})`,
  );
  line('logins', logins.length > 0 ? logins.join('; ') : 'none (Settings, Connections)');
  const kept = connectionsFileMode();
  if (kept !== null) {
    const others = (kept & 0o077) !== 0 ? ', readable by others: chmod 600 it' : '';
    line('', `${connectionsFile()} (mode ${kept.toString(8)}${others})`);
  }
  // Composio (docs/composio.md): off; on with no key; on, what the last test found and how many
  // apps were connected when last read. Read from connections.json and the store, never asked of
  // Composio here.
  const composioKept = composioLogin();
  line(
    'composio',
    composioDoctorLine(
      composioOn(db),
      composioKept,
      composioKept ? connectedApps(db, composioKept.userId) : null,
    ),
  );
  // Composio's relay (docs/composio.md, "The relay"): scopes with a session, calls in the last
  // 24 hours and the caps, from the store.
  if (composioOn(db)) line('', relayDoctorLine(db, composioKept?.userId ?? null));
  // Mailboxes (docs/mail.md): off; on, and how many in reach of all projects and scoped, asked of
  // the server (the vault's entries are only readable there).
  const mail = getSettings(db);
  const mailOn = mail.mailboxes === true;
  const vaultOn = mail.vault === true;
  line(
    'mailboxes',
    mailboxesDoctorLine(mailOn, vaultOn, mailOn && vaultOn ? await mailboxCounts() : ''),
  );
  const sid =
    input.str('session') || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  line('session', sid || 'none in env');
  if (sid) {
    const n = sessionItems(db, sid).length;
    line('page', `${n} item${n === 1 ? '' : 's'}, ${missingLine(db, sid)}`);
  }
  const asking = getSettings(db);
  line(
    'hooks',
    hooksLine(
      asking.questionTool !== false,
      asking.vault === true,
      asking.mailboxes === true,
      asking.composio === true,
    ),
  );
  line('instructions', instructionsLine(blockForm(asking)));
  line(
    'question tool',
    questionToolLine(
      asking.questionTool !== false,
      asking.questionToolOnly === true,
      readMcpEntry(),
      asking.composio === true,
    ),
  );
  sectionsDoctor(db).forEach((text, i) => {
    line(i === 0 ? 'sections' : '', text);
  });
  line('improve', applyDoctor(db));
  line('prune', pruneDoctor({ db, claudeDir: claudeDir(), now: Date.now() }));
  line('audit', auditDoctor(db));
  slotLines().forEach((text, i) => {
    line(i === 0 ? 'heavy slot' : '', text);
  });
  const daemon = await hello();
  line(
    'sessions',
    daemon
      ? `daemon up (pid ${daemon.pid}, protocol ${daemon.protocol}), ` +
          `${daemon.running} of ${daemon.sessions} sessions running, socket ${daemon.socket}`
      : `daemon NOT running on ${socketPath()} (./install.sh runs it as a service where launchd or systemd answers; by hand: vitrine session daemon)`,
  );
  const installed = daemon ? await installedBinary() : null;
  if (daemon) {
    const older = daemonVersionLines(daemon, installed);
    for (const text of older) line('', text);
    // A restart that waits for a quiet moment, else how to ask for one.
    if (pendingRestart(db)) {
      for (const text of restartLines(db, await daemonNow())) line('', text);
    } else if (older.length > 0) line('', `to restart it when nothing works: ${WHEN_IDLE_COMMAND}`);
  }
  const hosts = (await new ProviderSync(db, { log: () => {} }).status()).hosts;
  if (hosts.length === 0) line('providers', 'no pull requests or work items yet');
  hosts.forEach((h, i) => {
    line(i === 0 ? 'providers' : '', hostLine(h));
  });
  inferIssueKeys(db);
  issueKeyLines(db).forEach((text, i) => {
    line(i === 0 ? 'issue keys' : '', text);
  });
  (await planLimitsLines(db)).forEach((text, i) => {
    line(i === 0 ? 'limits' : '', text);
  });
  line('claude code', (await checkInstalledClaude()).text);
  const model = classifierModel();
  line(
    'classifier',
    classifierOff(asking) ??
      `on: ${model} through ${claudeBinary() ?? 'claude, which is NOT on PATH: types stay unset'}`,
  );
  bunLines({ running: Bun.version, compiled: isCompiled(), pinned: pinnedBun(rootDir()) }).forEach(
    (text, i) => {
      line(i === 0 ? 'bun' : '', text);
    },
  );
  line('', `on PATH: ${Bun.which('bun') ?? 'none (setup-browser needs one)'}`);
  const without = {
    node: 'missing (only screenshots and recordings need it)',
    ffmpeg: 'missing (optional: thumbnails, posters and smaller videos)',
    ffprobe: 'missing (it comes with ffmpeg)',
  };
  for (const [tool, missing] of Object.entries(without)) line(tool, Bun.which(tool) ?? missing);
  // Those are this shell's; the server's own PATH is another on Linux (install.sh, service_path).
  if (process.platform === 'linux') {
    serverTools().forEach((text, i) => {
      line(i === 0 ? 'tools' : '', text);
    });
  }
  if (!Bun.which('node')) return;
  const probe =
    "const{createRequire:c}=require('module');const p=require('path');" +
    `for(const b of [${JSON.stringify(join(rootDir(), 'capture'))},process.cwd()]){` +
    "for(const n of ['playwright','@playwright/test','playwright-core']){" +
    "try{const r=c(p.join(b,'x.js'));r(n);" +
    "console.log(n+' '+r(n+'/package.json').version+' from '+b);process.exit(0)}" +
    `catch(e){}}}console.log(${JSON.stringify(
      releaseAt(rootDir())
        ? "missing (optional: vitrine shot and record use a project's own where they run)"
        : 'missing: run vitrine setup-browser',
    )})`;
  const out = await runCommand(['node', '-e', probe], { timeoutMs: 10_000, stderr: 'ignore' });
  line('playwright', out.timedOut ? 'node did not answer within 10 s' : out.out.trim());
}

export const ADMIN: CommandSpec[] = [
  {
    name: 'serve',
    group: 'run',
    summary: 'Run the web server',
    details: [
      'Serves the board, the JSON API and the stored files. install.sh runs it as a service; ' +
        'the address comes from $VITRINE_HOST/$VITRINE_PORT, then data/config.json.',
    ],
    options: [
      { name: 'host', type: 'string', help: 'address to listen on (default 127.0.0.1)' },
      { name: 'port', type: 'int', help: 'port (default 4747)' },
    ],
    run: serveCommand,
  },
  {
    name: 'sync',
    group: 'run',
    summary: "Refresh sessions from Claude Code's files; --providers: pull requests and tickets",
    details: [
      '--providers reads the titles, states, CI and reviews of pull requests and work items from ' +
        'GitHub, GitLab and Jira, read-only: what is due, or everything with --all. Logins come ' +
        "from Vitrine's secrets, then `gh` and `glab`; hosts without one are skipped. The server " +
        'does the same on its own while a browser is connected.',
    ],
    options: [
      {
        name: 'providers',
        type: 'boolean',
        help: 'refresh pull requests and work items from GitHub, GitLab and Jira',
      },
      {
        name: 'all',
        type: 'boolean',
        help: 'with --providers: every record, not only what is due',
      },
    ],
    examples: ['vitrine sync', 'vitrine sync --providers', 'vitrine sync --providers --all'],
    run: sync,
  },
  {
    name: 'import-history',
    group: 'run',
    summary: 'Add past sessions from Claude Code transcripts',
    details: ['Files already read are skipped, so running it again is cheap.'],
    options: [
      { name: 'days', type: 'int', default: 30, help: 'how far back to look (default 30)' },
      { name: 'verbose', short: 'v', type: 'boolean', help: 'print each session added' },
    ],
    run: importHistoryCommand,
  },
  {
    name: 'reindex',
    group: 'run',
    summary: 'Give images stored before thumbnails existed their thumbnail and size',
    details: ['Safe to run again: images that have both are skipped. Needs ffmpeg.'],
    options: [{ name: 'verbose', short: 'v', type: 'boolean', help: 'print each image updated' }],
    run: reindexCommand,
  },
  {
    name: 'sql',
    group: 'look',
    summary: 'Run one read-only SQL statement on the store',
    details: [
      'One SELECT, WITH or EXPLAIN statement, on a read-only connection; anything else is ' +
        "refused. The board's Data page runs its queries through this command, stopped after 5 s.",
    ],
    args: [{ name: 'query', count: '?', help: 'the statement; - or none reads it from stdin' }],
    options: [
      {
        name: 'limit',
        type: 'int',
        help: `rows to print (default ${QUERY_ROWS_DEFAULT}, at most ${QUERY_ROWS_MAX})`,
      },
      {
        name: 'json',
        type: 'boolean',
        help: 'print JSON: { columns, rows, truncated, ms } or { error }',
      },
      {
        name: 'db',
        type: 'string',
        metavar: 'FILE',
        help: 'another database file (default: the store)',
      },
    ],
    examples: [
      'vitrine sql "SELECT kind, count(*) FROM items GROUP BY kind"',
      'vitrine sql --json < query.sql',
    ],
    run: sqlCommand,
  },
  {
    name: 'backup',
    group: 'run',
    summary: 'Write the store to one archive: the database and every stored file',
    details: [
      'A tar holding manifest.json (versions and counts), a consistent copy of the database ' +
        'and the files it lists. Safe while the server runs. The board offers the same archive ' +
        'as a download (GET /api/backup).',
      '--into writes it into a folder under a name of its own, and --keep then removes the older ' +
        'archives this computer wrote there, for a backup made on a schedule. Nothing else in the ' +
        'folder is touched.',
      '--before-update is what install.sh runs: when this build would move the database to a ' +
        'newer schema, it copies the database alone into <data>/backups/ first, keeps the last ' +
        'three such copies and prints where the new one is. It does nothing otherwise, and stops ' +
        '(exit status 1) when the copy fails.',
    ],
    args: [
      {
        name: 'file',
        count: '?',
        help: 'where to write it (default: vitrine-backup-<host>-<time>.tar here)',
      },
    ],
    options: [
      {
        name: 'into',
        type: 'string',
        metavar: 'FOLDER',
        help: 'the folder to write it in, as vitrine-backup-<host>-<time>.tar',
      },
      {
        name: 'keep',
        type: 'int',
        help: 'with --into: keep only this many of this computer’s archives there, the newest',
      },
      {
        name: 'before-update',
        type: 'boolean',
        help: 'copy the database only, and only when this build would move its schema on',
      },
      {
        name: 'dry-run',
        type: 'boolean',
        help: 'with --before-update: say what would be copied, write nothing',
      },
    ],
    examples: [
      'vitrine backup',
      'vitrine backup ~/Backups/vitrine.tar',
      'vitrine backup --into ~/vitrine-backups --keep 7',
      'vitrine backup --before-update --dry-run',
    ],
    run: backupCommand,
  },
  {
    name: 'restore',
    group: 'run',
    summary: 'Restore the store from a backup archive',
    details: [
      'Refuses while the server runs, and refuses a store that already holds sessions or ' +
        'files unless --force; then the replaced database and files are kept in ' +
        '<data>/before-restore-<time>/. An archive from an older Vitrine is migrated.',
    ],
    args: [{ name: 'file', help: 'the archive vitrine backup wrote' }],
    options: [
      { name: 'force', type: 'boolean', help: 'replace a store in use (it is kept aside)' },
    ],
    examples: ['vitrine restore vitrine-backup-mac-20261203T101500.tar'],
    run: restoreCommand,
  },
  {
    name: 'setup-browser',
    group: 'run',
    summary: "Install Vitrine's own Playwright and Chromium, so capture works from any folder",
    details: [
      'Runs `bun install` in the Vitrine folder, then `npx playwright install chromium`. ' +
        'The download is skipped when that Chromium is already cached.',
      "Chromium's Linux system libraries are an admin step that needs sudo, done once by " +
        'whoever administers the machine: `sudo npx playwright install-deps chromium` in the ' +
        'Vitrine folder, or --with-deps here when run with sudo rights.',
    ],
    options: [
      {
        name: 'with-deps',
        type: 'boolean',
        help: 'also install Linux system packages (needs sudo: an admin step)',
      },
    ],
    run: setupBrowser,
  },
  {
    name: 'issue-keys',
    group: 'look',
    summary: "Show or set the ticket keys a project's own issues go by (WEB-142 for issue #142)",
    details: [
      'Some projects name their GitHub or GitLab issues with a key, such as WEB-142 for issue ' +
        "#142. Vitrine infers a project's prefix once, when its sessions name both WEB-N and " +
        'issue #N of its repository for at least two keys; those keys then sync as the issues. ' +
        'Without arguments it lists every project with a repository. With a project and a prefix ' +
        'it sets it; none turns it off and auto lets Vitrine infer it again. Inference never ' +
        'changes what was set here.',
    ],
    args: [
      { name: 'project', count: '?', help: "the project's name, as the board shows it" },
      { name: 'prefix', count: '?', help: 'a prefix such as WEB, none, or auto' },
    ],
    examples: ['vitrine issue-keys', 'vitrine issue-keys alto WEB', 'vitrine issue-keys shop none'],
    run: issueKeysCommand,
  },
  {
    name: 'doctor',
    group: 'run',
    summary: 'Check the install',
    details: [
      'Says first whether Vitrine works and which lines to look at. ' +
        'Shows the folders, the store, the server, the session daemon, the built UI, which ' +
        'secrets are set (never their values) and the tools capture needs. ' +
        "With a session id, the page line names what this session's page still lacks, as " +
        'the last line of vitrine ls does.',
    ],
    options: [
      {
        name: 'claude',
        type: 'boolean',
        help: 'only check Claude Code: nothing when it is fine, else what is wrong and exit status 1',
      },
      {
        name: 'server',
        type: 'boolean',
        help:
          `only wait up to ${SERVER_WAIT_MS / 1000} seconds for the server to answer: its address, ` +
          'else the commonest causes and exit status 1',
      },
      {
        name: 'timings',
        type: 'boolean',
        help: 'also what kept the server busiest since it started, and the steps that time went to',
      },
    ],
    session: true,
    run: doctor,
  },
];
