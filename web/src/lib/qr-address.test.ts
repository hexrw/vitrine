import { describe, expect, test } from 'bun:test';
import { encode } from 'uqr';
import { addressQr, modulesPath, QUIET } from './qr-address';

describe('modulesPath', () => {
  test('a row run is one rectangle, offset by the quiet zone', () => {
    expect(
      modulesPath(
        [
          [true, true, false, true],
          [false, false, false, false],
        ],
        4,
      ),
    ).toBe('M4 4h2v1h-2zM7 4h1v1h-1z');
  });

  test('no dark module draws nothing', () => {
    expect(modulesPath([[false, false]])).toBe('');
  });
});

describe('addressQr', () => {
  const address = 'https://mac.example.ts.net';

  test('the square is the code plus four modules on each side', () => {
    const qr = addressQr(address);
    expect(qr.side).toBe(4 * qr.version + 17 + QUIET * 2);
    expect(qr.path.startsWith(`M${QUIET} ${QUIET}h7`)).toBe(true);
  });

  test('a long address still fits a small version at level M', () => {
    const long = `https://${'a'.repeat(40)}.example-tailnet.ts.net`;
    expect(addressQr(long).version).toBeLessThanOrEqual(10);
  });

  test('the three finder patterns sit in the corners', () => {
    const { data, size } = encode(address, { ecc: 'M', border: 0 });
    const finder = (x0: number, y0: number) => {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
          expect(data[y0 + y]?.[x0 + x]).toBe(ring !== 2);
        }
      }
    };
    finder(0, 0);
    finder(size - 7, 0);
    finder(0, size - 7);
  });
});
