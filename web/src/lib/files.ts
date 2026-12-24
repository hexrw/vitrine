// Addresses of stored files and outside links.

/** The address of a stored file. Keys contain slashes; each segment is encoded. */
export function fileUrl(key: string, options: { download?: boolean } = {}): string {
  const path = `/files/${key.split('/').map(encodeURIComponent).join('/')}`;
  return options.download ? `${path}?download=1` : path;
}

/** Only http and https links are ever made clickable. */
export function isHttpUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Where a page is read, for the links on it. */
export interface Viewer {
  /** On a paired device, not at the Mac. */
  remote: boolean;
  /** The address the page was loaded from. */
  origin: string;
  /** The port this Vitrine listens on, on the Mac; null when not known. */
  port: number | null;
}

/** An outside link as one viewer can use it. */
export interface SeenLink {
  /** The address to open; null when it opens only on the Mac. */
  href: string | null;
  /** A page of this Vitrine. */
  own: boolean;
}

const LOOPBACK = /^((.+\.)?localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\])$/i;

/**
 * A link as this viewer can use it; null when it is not http(s). `localhost` means the machine
 * the reader is at, while a session means the Mac: this Vitrine's own page there (the `view:`
 * lines) becomes the same page on the address the reader came by, and any other page there
 * (a dev server's) opens only on the Mac.
 */
export function linkFor(url: string | null | undefined, viewer: Viewer): SeenLink | null {
  if (!isHttpUrl(url)) return null;
  let to: URL;
  try {
    to = new URL(url);
  } catch {
    return { href: url, own: false };
  }
  if (!LOOPBACK.test(to.hostname)) return { href: url, own: false };
  const port = Number(to.port) || (to.protocol === 'https:' ? 443 : 80);
  if (port === viewer.port) {
    return { href: `${viewer.origin}${to.pathname}${to.search}${to.hash}`, own: true };
  }
  return { href: viewer.remote ? null : url, own: false };
}

export interface Size {
  width: number;
  height: number;
}

/**
 * The size of an image's thumbnail, as the store cuts it: the top of the image,
 * at most 1.25 times as tall as it is wide, then at most 800 px wide.
 */
export function thumbSize(width: number | null, height: number | null): Size | null {
  if (!width || !height) return null;
  const cut = Math.min(height, Math.trunc(width * 1.25));
  const w = Math.min(800, width);
  return { width: w, height: Math.round((cut * w) / width) };
}

/** Where this server keeps pictures: items' stored files, and what was attached in a chat. */
const OWN_PICTURE = /^\/(files|api\/chat\/attachments)\/./;

/**
 * A picture named in Markdown, as this page may load it by itself: its path when this Vitrine
 * keeps the file, else null. The words are a session's, and may be another's through it: an
 * address elsewhere would be asked for as the page draws, with whatever it carries, so the page
 * shows its text and leaves opening it to the person.
 */
export function ownPicture(src: string | null | undefined, viewer: Viewer): string | null {
  if (!src) return null;
  const link = linkFor(src, viewer);
  if (link && !link.href) return null;
  // Not a web address: only a path from this server's root, never `//elsewhere`.
  if (!link && !/^\/(?![/\\])/.test(src)) return null;
  try {
    const at = new URL(link?.href ?? src, viewer.origin);
    return at.origin === viewer.origin && OWN_PICTURE.test(at.pathname) ? at.pathname : null;
  } catch {
    return null;
  }
}
