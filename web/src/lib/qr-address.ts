// The QR code of the Mac's address, for Settings' Remote access (docs/remote.md): the modules from
// `uqr` (no dependencies), error level M, drawn as one SVG path with a quiet zone of four modules.
// Only the address block's own chunk imports this, so the generator stays out of the first load.
import { encode } from 'uqr';

/** The quiet zone around the code, in modules, as the QR standard asks. */
export const QUIET = 4;

/** The code's dark modules as one path, and the side of its square with the quiet zone. */
export function addressQr(text: string): { side: number; path: string; version: number } {
  const qr = encode(text, { ecc: 'M', border: 0 });
  return { side: qr.size + QUIET * 2, path: modulesPath(qr.data, QUIET), version: qr.version };
}

/** Dark modules as unit squares, a row's runs joined into one rectangle each. */
export function modulesPath(modules: readonly (readonly boolean[])[], offset = 0): string {
  const parts: string[] = [];
  modules.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x++;
      parts.push(`M${start + offset} ${y + offset}h${x - start}v1h-${x - start}z`);
    }
  });
  return parts.join('');
}
