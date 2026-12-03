// Commands that run and maintain Vitrine itself.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifierModel, claudeBinary } from '../core/classify.ts';
import { open } from '../core/db.ts';
import { baseUrl, claudeDir, homeDir, rootDir, webDir } from '../core/paths.ts';
import { secretStatus, secretsFile, secretsFileMode } from '../core/secrets.ts';
import { importHistory, readLive, syncLive } from '../core/sessions.ts';
import { reindex, sessionItems } from '../core/store.ts';
import { installedHooks } from '../hooks/settings.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { missingLine } from './common.ts';

async function serveCommand(input: Input): Promise<void> {
  const { serve } = await import('../server/serve.ts');
  const running = serve({ host: input.str('host'), port: input.num('port') });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      running.stop().finally(() => process.exit(0));
    });
  }
}

function sync(): void {
  const live = readLive().size;
  syncLive(open());
  console.log(`${live} live sessions`);
}

function importHistoryCommand(input: Input): void {
  const db = open();
  const log = input.flag('verbose') ? (line: string) => console.log(line) : undefined;
  const added = importHistory(db, { days: input.num('days'), log });
  syncLive(db);
  console.log(`${added} past sessions added`);
}

function reindexCommand(input: Input): void {
  const log = input.flag('verbose') ? (line: string) => console.log(line) : undefined;
  const { scanned, thumbnails, dimensions } = reindex(open(), log);
  console.log(
    `${scanned} images without a thumbnail or size: ${thumbnails} thumbnails and ` +
      `${dimensions} sizes added`,
  );
}

function run(cmd: string[], cwd: string): number {
  return Bun.spawnSync(cmd, { cwd, stdio: ['inherit', 'inherit', 'inherit'] }).exitCode ?? 1;
}

function setupBrowser(input: Input): void {
  const bun = Bun.which('bun');
  if (!bun) die('bun is needed (https://bun.sh)');
  if (!Bun.which('npx')) die('npx is needed: install Node.js');
  const root = rootDir();
  let code = run([bun, 'install'], root);
  if (code === 0) {
    const deps = input.flag('with-deps') ? ['--with-deps'] : [];
    code = run(['npx', 'playwright', 'install', ...deps, 'chromium'], root);
  }
  process.exitCode = code;
}

const line = (label: string, value: string) => console.log(`${label.padEnd(10)} ${value}`);

function hooksLine(): string {
  const file = join(claudeDir(), 'settings.json');
  try {
    const events = existsSync(file) ? installedHooks(readFileSync(file, 'utf8')) : [];
    return events.length === 3
      ? `installed in ${file}`
      : `${events.length > 0 ? `only ${events.join(', ')}` : 'NOT installed'} in ${file} (vitrine hooks install)`;
  } catch (error) {
    return `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function doctor(input: Input): Promise<void> {
  line('root', rootDir());
  line('data dir', homeDir());
  const db = open();
  const counts = db.sqlite
    .query('SELECT (SELECT COUNT(*) FROM sessions) AS s, (SELECT COUNT(*) FROM items) AS i')
    .get() as { s: number; i: number };
  line('store', `${counts.s} sessions, ${counts.i} items`);
  let up = false;
  try {
    const res = await fetch(`${baseUrl()}/api/sessions`, { signal: AbortSignal.timeout(3000) });
    up = res.ok;
  } catch {
    up = false;
  }
  line(
    'server',
    up ? `up at ${baseUrl()}` : `NOT reachable at ${baseUrl()} (start: vitrine serve)`,
  );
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
  const sid =
    input.str('session') || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  line('session', sid || 'none in env');
  if (sid) {
    const n = sessionItems(db, sid).length;
    line('page', `${n} item${n === 1 ? '' : 's'}, ${missingLine(db, sid)}`);
  }
  line('hooks', hooksLine());
  const model = classifierModel();
  line(
    'classifier',
    model === 'off'
      ? 'off'
      : `${model} through ${claudeBinary() ?? 'claude, which is NOT on PATH: types stay unset'}`,
  );
  line('bun', `${Bun.version} (${Bun.which('bun') ?? 'no bun on PATH; setup-browser needs it'})`);
  for (const tool of ['node', 'ffmpeg', 'ffprobe']) line(tool, Bun.which(tool) ?? 'missing');
  if (!Bun.which('node')) return;
  const probe =
    "const{createRequire:c}=require('module');const p=require('path');" +
    `for(const b of [${JSON.stringify(join(rootDir(), 'capture'))},process.cwd()]){` +
    "for(const n of ['playwright','@playwright/test','playwright-core']){" +
    "try{const r=c(p.join(b,'x.js'));r(n);" +
    "console.log(n+' '+r(n+'/package.json').version+' from '+b);process.exit(0)}" +
    "catch(e){}}}console.log('missing: run vitrine setup-browser')";
  const out = Bun.spawnSync(['node', '-e', probe], { stdout: 'pipe', stderr: 'ignore' });
  line('playwright', out.stdout.toString().trim());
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
    summary: "Refresh sessions from Claude Code's live session files",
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
    name: 'doctor',
    group: 'run',
    summary: 'Check the install',
    details: [
      'Shows the folders, the store, the server, the built UI, which secrets are set (never ' +
        'their values) and the tools capture needs. ' +
        "With a session id, the page line names what this session's page still lacks, as " +
        'the last line of vitrine ls does.',
    ],
    session: true,
    run: doctor,
  },
];
