// What the e2e server's own process keeps for the fakes (server.ts), changed by a spec on that
// process's port; the next reset takes it back.
export async function tellServer(path: string, state: unknown): Promise<void> {
  const port = process.env.VITRINE_E2E_CONTROL_PORT;
  if (!port) throw new Error('VITRINE_E2E_CONTROL_PORT is not set: playwright.config.ts sets it');
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    body: JSON.stringify(state),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`the e2e server did not take ${path}: ${res.status}`);
}
