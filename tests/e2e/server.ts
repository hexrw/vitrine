// The server the end-to-end test runs against: a freshly seeded store in a
// temporary folder, Claude Code's folder and the home folder pointed inside
// it, and no provider sync. Playwright's webServer starts it (see
// playwright.config.ts) with VITRINE_PORT set; it removes the folder on exit.
//
// It also runs a session daemon on that store, whose terminals run a fake
// `claude` (tests/sessions-env.ts) through /bin/sh, so the Terminals page has
// real terminals; its notifications go to a file, never to the desktop.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAIN, writeFakeClaude } from '../sessions-env.ts';
import { seed } from './seed.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-e2e-')));
// Nothing reads the real ~/.claude, git settings or command line logins.
process.env.HOME = root;
process.env.VITRINE_PROVIDER_SYNC = 'off';
process.env.VITRINE_TOKEN_HELPERS = 'off';
process.env.VITRINE_CLASSIFIER_MODEL = 'off';
const seeded = seed(root, { pid: process.pid });
console.log(`vitrine e2e: seeded ${root}${seeded.videoMade ? '' : ' (stored clip, no ffmpeg)'}`);

// Hosted sessions: the daemon and the terminals it starts see this environment.
const fakeClaude = join(root, 'fake-claude');
writeFakeClaude(fakeClaude);
for (const key of Object.keys(process.env)) {
  if (key.startsWith('HERDR_') || key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_')) {
    delete process.env[key];
  }
}
Object.assign(process.env, {
  VITRINE_SESSION_SHELL: '/bin/sh',
  VITRINE_SESSION_CLAUDE: fakeClaude,
  VITRINE_NOTIFY_LOG: join(root, 'notify.log'),
  VITRINE_HERDR_BIN: join(root, 'no-herdr'),
  FAKE_BUN: process.execPath,
  FAKE_MAIN: MAIN,
});
const daemon = Bun.spawn([process.execPath, MAIN, 'session', 'daemon'], {
  env: { ...process.env, VITRINE_SESSIONS_SCAN_MS: '300' },
  stdout: 'inherit',
  stderr: 'inherit',
});

// Imported only now: the store's paths come from the environment set above.
const { serve } = await import('../../src/server/serve.ts');
const running = serve();

/** Waits for `promise`, at most `ms` (the timer also keeps the process alive meanwhile). */
const atMost = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.catch((error: unknown) => console.error(error)), Bun.sleep(ms)]);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    daemon.kill('SIGTERM');
    // Playwright waits 5 s. The server's stop does not settle while a terminal's WebSocket was
    // open, and the daemon ends its terminals first: neither is waited for longer than 3 s.
    Promise.all([atMost(running.stop(), 3000), atMost(daemon.exited, 3000)]).then(() => {
      if (daemon.exitCode === null) daemon.kill('SIGKILL');
      // A terminal's program may still be writing into the folder as it goes: try again.
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          rmSync(root, { recursive: true, force: true });
          break;
        } catch (error) {
          if (attempt === 4) console.error(`vitrine e2e: could not remove ${root}:`, error);
          Bun.sleepSync(100);
        }
      }
      process.exit(0);
    });
  });
}
