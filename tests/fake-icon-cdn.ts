// A stand-in for the npm CDN the icons come from (esm.sh), so no test reaches the network. It
// serves `@iconify-json/<set>@1/icons.json` for a few invented sets, counts what was asked, and
// can be told to be slow or to answer badly.
import type { Server } from 'bun';

/** Invented drawings in the Iconify set format; `evil` is a hostile body that must never draw. */
export const LUCIDE = {
  prefix: 'lucide',
  width: 24,
  height: 24,
  icons: {
    bug: { body: '<path d="M8 2l1.9 1.9"/><circle cx="12" cy="12" r="3"/>' },
    'bug-off': { body: '<path d="M2 2l20 20"/>' },
    rocket: { body: '<path d="M4.5 16.5c-1.5 1.3-2 5-2 5"/>' },
    house: { body: '<path d="M3 10l9-7 9 7"/>' },
    'database-zap': { body: '<ellipse cx="12" cy="5" rx="9" ry="3"/>' },
    evil: { body: '<path d="M0 0" onload="alert(1)"/>' },
    secret: { body: '<path d="M1 1"/>', hidden: true },
  },
  aliases: { home: { parent: 'house' }, 'bug-left': { parent: 'bug', hFlip: true } },
};

export const TABLER = {
  prefix: 'tabler',
  width: 24,
  height: 24,
  icons: {
    bug: { body: '<path d="M9 9v-1a3 3 0 0 1 6 0v1"/>' },
    database: { body: '<path d="M12 6m-8 0a8 3 0 1 0 16 0"/>' },
  },
};

export interface FakeCdn {
  url: string;
  /** Paths asked, in order, with their query and headers. */
  asked: { path: string; query: string; headers: Record<string, string> }[];
  /** Sets that answer only after this many ms. */
  slow: Map<string, number>;
  /** Sets that answer something that is not a set. */
  broken: Set<string>;
  stop(): void;
}

export function fakeIconCdn(
  sets: Record<string, object> = { lucide: LUCIDE, tabler: TABLER },
): FakeCdn {
  const asked: FakeCdn['asked'] = [];
  const slow = new Map<string, number>();
  const broken = new Set<string>();
  const server: Server<undefined> = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      asked.push({
        path: url.pathname,
        query: url.search,
        headers: Object.fromEntries(req.headers.entries()),
      });
      const m = /^\/@iconify-json\/([a-z0-9-]+)@1\/icons\.json$/.exec(url.pathname);
      const prefix = m?.[1] ?? '';
      const wait = slow.get(prefix);
      if (wait) await Bun.sleep(wait);
      if (broken.has(prefix)) return new Response('<html>not found</html>', { status: 200 });
      const set = sets[prefix];
      return set ? Response.json(set) : new Response('not found', { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    asked,
    slow,
    broken,
    stop: () => server.stop(true),
  };
}
