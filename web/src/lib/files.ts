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
