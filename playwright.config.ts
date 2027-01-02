// The end-to-end tests: the specs of tests/e2e/*.e2e.ts in Chromium, one worker, against a
// server Playwright starts on a free port over a freshly seeded store (tests/e2e/server.ts),
// put back before each file (tests/e2e/reset.ts). Run one with
//   bunx playwright test tests/e2e/<name>.e2e.ts --project=chromium --workers=1
// after building the UI (bun run build:web). CI runs them all.
import { execFileSync } from 'node:child_process';
import { defineConfig, devices } from '@playwright/test';

// Two free ports, found once: the app's and the one its resets are asked for on
// (tests/e2e/reset.ts). The workers load this file again and find them in the environment they
// inherit.
if (!process.env.VITRINE_E2E_PORT || !process.env.VITRINE_E2E_CONTROL_PORT) {
  const [app = '', control = ''] = execFileSync(
    process.execPath,
    [
      '-e',
      "const n=require('node:net'),s=[0,0].map(()=>n.createServer());let up=0;for(const x of s)x.listen(0,'127.0.0.1',()=>{if(++up<2)return;process.stdout.write(s.map(y=>y.address().port).join(' '));for(const y of s)y.close()})",
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .split(' ');
  process.env.VITRINE_E2E_PORT ||= app;
  process.env.VITRINE_E2E_CONTROL_PORT ||= control;
}
const baseURL = `http://127.0.0.1:${process.env.VITRINE_E2E_PORT}`;
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: 'tests/e2e',
  // Not *.spec.ts: `bun test tests` would pick that up as a Bun test.
  testMatch: '*.e2e.ts',
  outputDir: 'test-results',
  fullyParallel: false,
  workers: 1,
  forbidOnly: ci,
  // In CI a test that fails runs once more: passing then, it is reported as flaky (a bug to fix,
  // docs/testing.md) and the job stays green; failing twice fails the job.
  retries: ci ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: ci
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list']],
  use: {
    baseURL,
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'bun tests/e2e/server.ts',
    // Answers 200 once the app and the session daemon do.
    url: `http://127.0.0.1:${process.env.VITRINE_E2E_CONTROL_PORT}/ready`,
    env: {
      VITRINE_HOST: '127.0.0.1',
      VITRINE_PORT: String(process.env.VITRINE_E2E_PORT),
      VITRINE_E2E_CONTROL_PORT: String(process.env.VITRINE_E2E_CONTROL_PORT),
    },
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
