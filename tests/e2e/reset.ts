// Every spec starts from the seed: `test.beforeAll(resetState)` at the top of each spec file asks
// the e2e server (server.ts) to put its store, folders, web server and session daemon back to how
// they began (docs/testing.md, "The e2e server and seed"). Playwright runs a beforeAll again in
// the new worker a failed test makes, so a retry starts from the seed too.
import { requestsAsPage } from './as-page.ts';

const local = (name: 'VITRINE_E2E_PORT' | 'VITRINE_E2E_CONTROL_PORT') => {
  const port = process.env[name];
  if (!port) throw new Error(`${name} is not set: playwright.config.ts sets it`);
  return `http://127.0.0.1:${port}`;
};

/** Back to the seeded state; resolves once the app answers again. */
export async function resetState(): Promise<void> {
  await requestsAsPage(local('VITRINE_E2E_PORT'));
  const res = await fetch(`${local('VITRINE_E2E_CONTROL_PORT')}/reset`, {
    method: 'POST',
    signal: AbortSignal.timeout(50_000),
  });
  if (!res.ok) throw new Error(`the e2e server did not reset: ${await res.text()}`);
  // The server has checked this itself; asked from here too, as the first test will.
  const app = await fetch(`${local('VITRINE_E2E_PORT')}/api/sessions`, {
    headers: { connection: 'close' },
    signal: AbortSignal.timeout(5000),
  });
  if (!app.ok) throw new Error(`the app answers ${app.status} after a reset`);
  await app.arrayBuffer();
}
