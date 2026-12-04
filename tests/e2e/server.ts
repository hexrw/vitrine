// The server the end-to-end test runs against: a freshly seeded store in a
// temporary folder, Claude Code's folder and the home folder pointed inside
// it, and no provider sync. Playwright's webServer starts it (see
// playwright.config.ts) with VITRINE_PORT set; it removes the folder on exit.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seed } from './seed.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-e2e-')));
// Nothing reads the real ~/.claude, git settings or command line logins.
process.env.HOME = root;
process.env.VITRINE_PROVIDER_SYNC = 'off';
process.env.VITRINE_TOKEN_HELPERS = 'off';
process.env.VITRINE_CLASSIFIER_MODEL = 'off';
const seeded = seed(root, { pid: process.pid });
console.log(`vitrine e2e: seeded ${root}${seeded.videoMade ? '' : ' (stored clip, no ffmpeg)'}`);

// Imported only now: the store's paths come from the environment set above.
const { serve } = await import('../../src/server/serve.ts');
const running = serve();

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    running
      .stop()
      .catch((error) => console.error(error))
      .finally(() => {
        rmSync(root, { recursive: true, force: true });
        process.exit(0);
      });
  });
}
