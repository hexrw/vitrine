// The end-to-end test: one spec (tests/e2e/app.e2e.ts) in Chromium, one
// worker, against a server Playwright starts on a free port over a freshly
// seeded store (tests/e2e/server.ts). Run it with
//   bunx playwright test --project=chromium --workers=1
// after building the UI (cd web && bun run build).
import { execFileSync } from 'node:child_process';
import { defineConfig, devices } from '@playwright/test';

// A free port, found once: the workers load this file again and find it in
// the environment they inherit.
process.env.VITRINE_E2E_PORT ||= execFileSync(
  process.execPath,
  [
    '-e',
    "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})",
  ],
  { encoding: 'utf8' },
).trim();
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
    url: `${baseURL}/api/sessions`,
    env: { VITRINE_HOST: '127.0.0.1', VITRINE_PORT: String(process.env.VITRINE_E2E_PORT) },
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
