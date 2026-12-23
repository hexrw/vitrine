// Hosted sessions through the API the app uses, for the specs that count what the Sessions list
// shows. All specs share one server (docs/testing.md, "The e2e server and seed"), so a session
// another spec or a routine left would change those counts.
import { expect, type Page, test } from '@playwright/test';
import type { HostedSession, HostedSessionsResponse } from '../../src/shared/types.ts';

/** The header the hosted-session and routine routes ask for. */
export async function hostedHeaders(page: Page): Promise<Record<string, string>> {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  return { 'X-Vitrine-Token': token };
}

/** Every hosted session the daemon holds, archived ones too. */
export async function hostedSessions(page: Page): Promise<HostedSession[]> {
  const res = await page.request.get('/api/hosted-sessions', {
    headers: await hostedHeaders(page),
  });
  return ((await res.json()) as HostedSessionsResponse).sessions;
}

const named = (s: HostedSession) =>
  `${s.title ?? '(no title)'} (${s.id}, in ${s.cwd}${s.routine ? `, started by the routine ${s.routine.name}` : ''})`;

/**
 * Each test of the spec starts with no hosted session and ends with none. Before it, any session
 * left by an earlier spec or a routine is removed, as the row's Remove does, and named in the
 * test's annotations and the log: it is a leak to fix where it was made, and stays visible here.
 * After it, a session the test started that is still there fails the test, so a removal the app
 * failed to make is not cleaned up after.
 */
export function eachTestFromNoSessions(): void {
  test.beforeEach(async ({ page }, info) => {
    const left = await hostedSessions(page);
    if (left.length === 0) return;
    const headers = await hostedHeaders(page);
    for (const s of left) {
      info.annotations.push({
        type: 'removed a session left before this test',
        description: named(s),
      });
      console.warn(`removed a session left before this test: ${named(s)}`);
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
    await expect.poll(async () => (await hostedSessions(page)).map(named)).toEqual([]);
  });
  test.afterEach(async ({ page }) => {
    await expect
      .poll(async () => (await hostedSessions(page)).map(named), {
        message: 'every session the test started is removed',
      })
      .toEqual([]);
  });
}
