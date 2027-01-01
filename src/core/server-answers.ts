// Whether a Vitrine answers at this install's own address: `vitrine doctor`'s server line, and
// `vitrine doctor --server`, which install.sh runs after it started the server's service. A service
// manager starts a server that cannot listen (its port is taken) again and again and says nothing,
// so the only proof that it runs is its answer.
import { join } from 'node:path';
import { rest } from './rest.ts';

/** vitrine: one answers; other: something answers that is not one; none: nothing does. */
export type ServerAnswer = 'vitrine' | 'other' | 'none';

/** How long an install waits for the server it started, and between two questions. */
export const SERVER_WAIT_MS = 15_000;
const AGAIN_MS = 500;
const ASK_MS = 3000;

const jsonOf = (res: Response) =>
  /\bjson\b/.test(res.headers.get('content-type') ?? '') ? res.json() : null;

/** One cheap read at the server's address. */
export async function askServer(url: string, timeoutMs = ASK_MS): Promise<ServerAnswer> {
  const get = (path: string) =>
    fetch(`${url}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  let status: Response;
  try {
    status = await get('/api/desktop/status');
  } catch {
    return 'none';
  }
  try {
    if (status.ok) {
      const said = (await jsonOf(status)) as { version?: unknown } | null;
      return typeof said?.version === 'string' ? 'vitrine' : 'other';
    }
    // A Vitrine from before that route; any other web server says 404 to it too, so the session
    // list tells them apart.
    if (status.status !== 404) return 'other';
    const sessions = await get('/api/sessions');
    return sessions.ok && (await jsonOf(sessions)) !== null ? 'vitrine' : 'other';
  } catch {
    return 'other';
  }
}

/** Asks until a Vitrine answers or the time is up; the last answer. */
export async function waitForServer(url: string, waitMs = SERVER_WAIT_MS): Promise<ServerAnswer> {
  const until = Date.now() + waitMs;
  for (;;) {
    const answer = await askServer(url);
    if (answer === 'vitrine' || Date.now() + AGAIN_MS > until) return answer;
    await rest(AGAIN_MS);
  }
}

export interface NoAnswer {
  answer: 'other' | 'none';
  /** The address asked (localUrl). */
  url: string;
  port: number;
  /** The data folder: on a Mac the service writes its log there. */
  data: string;
  waitMs: number;
  mac: boolean;
  /** Linux: `ss` is on this machine (iproute2, on nearly every distribution). */
  ss: boolean;
}

/** One paragraph: that no Vitrine answers, what else it may be, and how to see which. */
export function noAnswerText({ answer, url, port, data, waitMs, mac, ss }: NoAnswer): string {
  const seconds = Math.round(waitMs / 1000);
  const by = !mac && ss ? `ss -ltnp 'sport = :${port}'` : `lsof -nP -iTCP:${port} -sTCP:LISTEN`;
  const log = mac
    ? `tail -n 50 '${join(data, 'server.log')}'`
    : 'journalctl --user -u vitrine.service -n 50 --no-pager';
  const free = `stop it, or give Vitrine another port: VITRINE_PORT=${port + 1} ./install.sh`;
  const found =
    answer === 'other'
      ? `Something answers at ${url}, but it is not Vitrine: another program has port ${port}. To see which: ${by}. Then ${free}.`
      : `Nothing answered at ${url} for ${seconds} seconds. The commonest cause is another program on port ${port}. To see which: ${by}. If there is one, ${free}.`;
  return `${found} The server's log says why it stopped: ${log}. If it was only slow to start, vitrine doctor says so once it answers.`;
}
