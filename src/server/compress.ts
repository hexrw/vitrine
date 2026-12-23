// Answers made smaller for a page that is not at the Mac (docs/remote.md, "What a device is
// sent"). A page on this machine reads over loopback, where compressing costs more than it saves,
// so its answers go as they are: serve.ts asks this only for the callers beyond it.
//
// Two kinds of answer are compressed: the built UI's hashed files, each once and then kept in
// memory, and the API's JSON from 1 kB up. Everything else passes untouched, its body never read:
// event streams and the agents' line-by-line answers (they would wait in a buffer), a WebSocket's
// upgrade, stored files (media, downloads, ranges) and what carries an encoding already.
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

/** Off the event loop's thread: a large board takes tens of milliseconds. */
const gzipped = promisify(gzip);

/** Below this a gzipped answer saves less than a packet. */
export const COMPRESS_FROM = 1024;

/** The built UI's files whose names carry a hash of what is in them (vite). */
const ASSET = /^\/assets\/[^/]+$/;
/** Of those, the ones that are text: a font or a picture is compressed already. */
const TEXT = /^(text\/(javascript|css|plain)|application\/(javascript|json)|image\/svg\+xml)\b/;

/** Whether Accept-Encoding takes gzip. */
export function takesGzip(accept: string | null): boolean {
  let any = false;
  for (const part of (accept ?? '').toLowerCase().split(',')) {
    const [name = '', ...params] = part.split(';').map((s) => s.trim());
    const q = params.find((p) => p.startsWith('q='));
    const taken = q === undefined || Number(q.slice(2)) > 0;
    if (name === 'gzip') return taken;
    if (name === '*') any = taken;
  }
  return any;
}

/** Which of the two an answer is; null for one that passes untouched. */
function kindOf(req: Request, res: Response): 'asset' | 'json' | null {
  if (req.method === 'HEAD' || req.headers.has('range') || req.headers.has('upgrade')) return null;
  if (res.status !== 200 && res.status !== 304) return null;
  const h = res.headers;
  for (const name of [
    'content-encoding',
    'content-range',
    'accept-ranges',
    'content-disposition',
  ]) {
    if (h.has(name)) return null;
  }
  const type = h.get('content-type') ?? '';
  const { pathname } = new URL(req.url);
  if (ASSET.test(pathname)) {
    return TEXT.test(type) && h.get('cache-control')?.includes('immutable') ? 'asset' : null;
  }
  return pathname.startsWith('/api/') && /^application\/json\b/.test(type) ? 'json' : null;
}

/** Passes a server's answers on, compressed where that helps; one per server, with its files. */
export function compressor(): (
  req: Request,
  answer: Response | undefined | Promise<Response | undefined>,
) => Promise<Response | undefined> {
  /** The built files compressed so far, by path: a name with a hash never changes its content. */
  const assets = new Map<string, Uint8Array<ArrayBuffer>>();

  return async (req, answer) => {
    const res = await answer;
    if (!res) return res;
    const kind = kindOf(req, res);
    if (kind === null) return res;
    res.headers.append('Vary', 'Accept-Encoding');
    if (res.status === 304 || !takesGzip(req.headers.get('accept-encoding'))) return res;
    const { status } = res;
    const headers = new Headers(res.headers);
    const path = new URL(req.url).pathname;
    let small = kind === 'asset' ? assets.get(path) : undefined;
    if (!small) {
      const whole = await res.arrayBuffer();
      if (whole.byteLength < COMPRESS_FROM) return new Response(whole, { status, headers });
      try {
        small = new Uint8Array(await gzipped(whole, { level: kind === 'asset' ? 9 : 5 }));
      } catch {
        return new Response(whole, { status, headers });
      }
      if (kind === 'asset') assets.set(path, small);
    }
    headers.set('Content-Encoding', 'gzip');
    headers.set('Content-Length', String(small.byteLength));
    // Other bytes than the plain answer's, the same content: a weak version. The page sends it
    // back as it got it, and versioned() (app.ts) compares without the mark.
    const etag = headers.get('ETag');
    if (etag && !etag.startsWith('W/')) headers.set('ETag', `W/${etag}`);
    return new Response(small, { status, headers });
  };
}
