// The New session dialog's GitHub part (src/core/repositories.ts, src/core/clone.ts): whether this
// machine can clone, the account's repositories, a repository typed, a folder to clone into, and
// the clone itself as a stream of events, one JSON object a line, cancelled when the stream closes
// or by its id. Mounted on the terminal bridge, so behind the same checks as every hosted-sessions
// endpoint (src/server/terminals.ts).
import type { Hono } from 'hono';
import { CloneError, checkDestination } from '../core/clone.ts';
import type { Db } from '../core/db.ts';
import type { GitHubAccess } from '../core/repositories.ts';
import type {
  HostedCloneDestination,
  HostedGitHubResponse,
  HostedRepositoriesResponse,
  HostedRepositoryResponse,
} from '../shared/types.ts';

export const CLONES_PATH = '/api/hosted-sessions/clones';

export function cloneRoutes(
  app: Hono,
  db: Db,
  github: GitHubAccess,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  const prefix = '/api/hosted-sessions';

  app.get(`${prefix}/github`, async (c) =>
    c.json((await github.status(db, c.req.query('fresh') === '1')) satisfies HostedGitHubResponse),
  );

  app.get(`${prefix}/github/repositories`, async (c) =>
    c.json(
      (await github.repositories(
        c.req.query('host') ?? 'github.com',
        c.req.query('after') || null,
      )) satisfies HostedRepositoriesResponse,
    ),
  );

  app.get(`${prefix}/github/repository`, async (c) =>
    c.json(
      (await github.repository(
        db,
        c.req.query('repository') ?? '',
      )) satisfies HostedRepositoryResponse,
    ),
  );

  app.get(`${CLONES_PATH}/destination`, (c) =>
    c.json(checkDestination(c.req.query('path') ?? '') satisfies HostedCloneDestination),
  );

  app.post(CLONES_PATH, async (c) => {
    const input = await body(c.req.raw);
    const repository = typeof input.repository === 'string' ? input.repository : '';
    const destination = typeof input.destination === 'string' ? input.destination : '';
    if (!repository || !destination) {
      return c.json({ error: 'expected { repository, destination }' }, 400);
    }
    const ready = await github.prepare(repository);
    const place = checkDestination(destination);
    if (place.problem || !place.path) {
      throw new CloneError(place.problem ?? 'Choose a folder to clone into.');
    }
    const stream = github.clones.start(
      {
        tool: github.tool,
        command: ready.command,
        repository: ready.repository,
        destination: { path: place.path, makes: place.makes },
      },
      c.req.raw.signal,
    );
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  app.delete(`${CLONES_PATH}/:id`, (c) =>
    github.clones.cancel(c.req.param('id'))
      ? c.json({ ok: true })
      : c.json({ error: 'No such clone runs.' }, 404),
  );
}
