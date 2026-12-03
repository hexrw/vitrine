// The web app: a small JSON API, the stored files and the built UI.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, resolve, sep } from 'node:path';
import { type Context, Hono } from 'hono';
import { getActivity } from '../core/activity.ts';
import type { Db } from '../core/db.ts';
import { Indexer } from '../core/indexer.ts';
import { HOST, webDir } from '../core/paths.ts';
import * as store from '../core/store.ts';
import type {
  ActivityResponse,
  BoardResponse,
  ItemPatch,
  SessionPatch,
  SessionResponse,
} from '../shared/types.ts';

type Listener = (at: number) => void;

/**
 * Tells connected browsers that something changed. Bursts of notifications
 * within `delayMs` reach listeners as one.
 */
export class ChangeHub {
  readonly #listeners = new Set<Listener>();
  readonly #watchers = new Set<(clients: number) => void>();
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly delayMs = 200) {}

  get clients(): number {
    return this.#listeners.size;
  }

  notify(): void {
    if (this.#timer || this.#listeners.size === 0) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      const at = Date.now();
      for (const listener of this.#listeners) listener(at);
    }, this.delayMs);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    this.#announce();
    return () => {
      if (this.#listeners.delete(listener)) this.#announce();
    };
  }

  /** Calls `fn` with the number of listeners whenever it changes. */
  onClients(fn: (clients: number) => void): () => void {
    this.#watchers.add(fn);
    return () => this.#watchers.delete(fn);
  }

  close(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #announce(): void {
    for (const fn of this.#watchers) fn(this.#listeners.size);
  }
}

export interface AppOptions {
  db: Db;
  hub: ChangeHub;
  /** The built UI; defaults to web/dist. */
  webRoot?: string;
  heartbeatMs?: number;
  /** Reads transcripts for /api/sessions/:id/activity; one is made when not given. */
  indexer?: Indexer;
}

const SESSION_ID = /^[\w.-]+$/;
const ITEM_ID = /^\d{1,15}$/;
const NOT_BUILT = 'The Vitrine UI is not built yet: run `bun run build:web` and reload.\n';

type Body = Record<string, unknown>;

async function readBody(c: Context): Promise<Body | null> {
  try {
    const data: unknown = await c.req.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Body) : null;
  } catch {
    return null;
  }
}

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('Origin');
  if (!origin) return true;
  const host = req.headers.get('Host') ?? new URL(req.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false; // "null" and other opaque origins
  }
}

function contentType(path: string): string {
  const mime = store.guessMime(path);
  const textual = mime.startsWith('text/') || mime === 'application/json';
  return textual ? `${mime}; charset=utf-8` : mime;
}

function decodePath(pathname: string): string | null {
  try {
    const path = decodeURIComponent(pathname);
    return path.includes('\0') ? null : path;
  } catch {
    return null;
  }
}

type Range = { start: number; end: number } | 'unsatisfiable' | null;

/** One byte range from a Range header; null when absent or not something we honour. */
function parseRange(header: string | null, size: number): Range {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!match) return null;
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') return null;
  if (first === '') {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  if (last !== '' && Number(last) < start) return null; // invalid, so ignored
  if (start >= size) return 'unsatisfiable';
  return { start, end: last === '' ? size - 1 : Math.min(Number(last), size - 1) };
}

/** A stored file, with Range support. */
function sendStored(c: Context, path: string, download: boolean): Response {
  const size = statSync(path).size;
  const mime = contentType(path);
  const headers = new Headers({
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  if (mime.startsWith('text/html') || mime.startsWith('image/svg')) {
    // Stored pages may run their own scripts, but never as this site.
    headers.set('Content-Security-Policy', 'sandbox allow-scripts');
  }
  if (download) {
    const name = basename(path).replace(/["\\\r\n]/g, '_');
    headers.set('Content-Disposition', `attachment; filename="${name}"`);
  }
  const range = parseRange(c.req.header('Range') ?? null, size);
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${size}`);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, headers });
  }
  const file = Bun.file(path);
  if (!range) {
    headers.set('Content-Length', String(size));
    return new Response(file, { status: 200, headers });
  }
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
  headers.set('Content-Length', String(range.end - range.start + 1));
  return new Response(file.slice(range.start, range.end + 1), { status: 206, headers });
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** A file of the built UI; extension-less paths fall back to index.html. */
function sendUi(c: Context, webRoot: string): Response {
  if (!existsSync(webRoot)) {
    return c.text(NOT_BUILT, 503, { 'Cache-Control': 'no-store' });
  }
  const notFound = () => c.json({ error: 'not found' }, 404);
  const path = decodePath(new URL(c.req.url).pathname);
  if (path === null) return notFound();
  const root = realpathSync(webRoot);
  let target = resolve(root, `.${path}`);
  if (target !== root && !target.startsWith(root + sep)) return notFound();
  if (!isFile(target)) {
    if (extname(path) !== '') return notFound();
    target = resolve(root, 'index.html');
    if (!isFile(target)) return notFound();
  }
  if (!realpathSync(target).startsWith(root + sep)) return notFound();
  const immutable = path.startsWith('/assets/') && target !== resolve(root, 'index.html');
  return new Response(Bun.file(target), {
    headers: {
      'Content-Type': contentType(target),
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** Server-Sent Events: `change` when the board should reload, a comment now and then. */
function events(c: Context, hub: ChangeHub, heartbeatMs: number): Response {
  const encoder = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          stop();
        }
      };
      const unsubscribe = hub.subscribe((at) => send(`event: change\ndata: {"at":${at}}\n\n`));
      const beat = setInterval(() => send(': ping\n\n'), heartbeatMs);
      stop = () => {
        if (!open) return;
        open = false;
        clearInterval(beat);
        unsubscribe();
      };
      c.req.raw.signal.addEventListener('abort', () => {
        stop();
        try {
          controller.close();
        } catch {}
      });
      send('retry: 3000\n: connected\n\n');
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}

export function createApp({
  db,
  hub,
  webRoot = webDir(),
  heartbeatMs = 20_000,
  indexer = new Indexer({ db, onChange: () => hub.notify() }),
}: AppOptions) {
  const app = new Hono();

  app.use('*', async (c, next) => {
    const { method } = c.req;
    if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(c.req.raw)) {
      return c.json({ error: 'cross-origin write refused' }, 403);
    }
    await next();
  });

  app.use('/api/*', async (c, next) => {
    await next();
    c.res.headers.set('Cache-Control', 'no-store');
  });

  app.get('/api/sessions', (c) =>
    c.json({
      host: HOST,
      now: Date.now(),
      sessions: store.listSessions(db),
    } satisfies BoardResponse),
  );

  app.get('/api/events', (c) => events(c, hub, heartbeatMs));

  app.get('/api/sessions/:id', (c) => {
    const id = c.req.param('id');
    const session = SESSION_ID.test(id) ? store.getSession(db, id) : null;
    if (!session) return c.json({ error: 'no such session' }, 404);
    return c.json({
      session,
      items: store.sessionItems(db, id),
      now: Date.now(),
    } satisfies SessionResponse);
  });

  app.get('/api/sessions/:id/activity', (c) => {
    const id = c.req.param('id');
    const session = SESSION_ID.test(id) ? store.getSession(db, id) : null;
    if (!session) return c.json({ error: 'no such session' }, 404);
    const status = indexer.request(id, session.cwd);
    return c.json(getActivity(db, id, status) satisfies ActivityResponse);
  });

  app.patch('/api/sessions/:id', async (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const body = await readBody(c);
    const patch: SessionPatch = {};
    let valid = body !== null;
    for (const key of ['summary', 'ticket', 'prUrl', 'name'] as const) {
      const value = body?.[key];
      if (typeof value === 'string') patch[key] = value;
      else if (value !== undefined) valid = false;
    }
    if (typeof body?.archived === 'boolean') patch.archived = body.archived;
    else if (body?.archived !== undefined) valid = false;
    if (!valid) return c.json({ error: 'expected a JSON object of session fields' }, 400);
    if (!store.setSession(db, id, patch)) return c.json({ error: 'no such session' }, 404);
    hub.notify();
    return c.json({ ok: true });
  });

  app.patch('/api/items/:id', async (c) => {
    const id = c.req.param('id');
    if (!ITEM_ID.test(id)) return c.json({ error: 'no such item' }, 404);
    const body = await readBody(c);
    const patch: ItemPatch = {};
    let valid = body !== null;
    for (const key of ['title', 'caption'] as const) {
      const value = body?.[key];
      if (typeof value === 'string') patch[key] = value;
      else if (value !== undefined) valid = false;
    }
    const section = body?.section;
    if (typeof section === 'string' || section === null) patch.section = section;
    else if (section !== undefined) valid = false;
    if (!valid) return c.json({ error: 'expected a JSON object of item fields' }, 400);
    if (!store.patchItem(db, Number(id), patch)) return c.json({ error: 'no such item' }, 404);
    hub.notify();
    return c.json({ ok: true });
  });

  app.delete('/api/items/:id', (c) => {
    const id = c.req.param('id');
    const ok = ITEM_ID.test(id) && store.deleteItem(db, Number(id));
    if (ok) hub.notify();
    return c.json({ ok });
  });

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

  app.get('/files/*', (c) => {
    const path = decodePath(new URL(c.req.url).pathname);
    const key = path?.startsWith('/files/') ? path.slice('/files/'.length) : null;
    const target = key ? store.objectPath(key) : null;
    if (!target || !isFile(target)) return c.json({ error: 'not found' }, 404);
    return sendStored(c, target, c.req.query('download') === '1');
  });

  app.get('*', (c) => sendUi(c, webRoot));

  app.notFound((c) => c.json({ error: 'not found' }, 404));
  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: 'internal error' }, 500);
  });

  return app;
}
