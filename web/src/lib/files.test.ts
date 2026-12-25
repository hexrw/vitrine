import { describe, expect, test } from 'bun:test';
import { fileUrl, hostOf, isHttpUrl, linkFor, ownPicture, thumbSize, type Viewer } from './files';

describe('fileUrl', () => {
  test('encodes each segment of the key but keeps the slashes', () => {
    expect(fileUrl('abc/2026 shot #1.png')).toBe('/files/abc/2026%20shot%20%231.png');
  });

  test('asks for a download on request', () => {
    expect(fileUrl('abc/report.pdf', { download: true })).toBe('/files/abc/report.pdf?download=1');
  });
});

describe('isHttpUrl', () => {
  test('accepts only http and https', () => {
    expect(isHttpUrl('https://github.com/x/y/pull/1')).toBe(true);
    expect(isHttpUrl('HTTP://example.com')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isHttpUrl('')).toBe(false);
    expect(isHttpUrl(null)).toBe(false);
  });
});

describe('linkFor', () => {
  const phone: Viewer = { remote: true, origin: 'https://mac.example.ts.net', port: 4747 };
  const mac: Viewer = { remote: false, origin: 'http://127.0.0.1:4747', port: 4747 };

  test('this Vitrine’s own page on the Mac opens on the address the reader came by', () => {
    for (const host of ['localhost', '127.0.0.1', 'LOCALHOST', '[::1]']) {
      expect(linkFor(`http://${host}:4747/s/abc?tab=plan#top`, phone)).toEqual({
        href: 'https://mac.example.ts.net/s/abc?tab=plan#top',
        own: true,
      });
    }
    expect(linkFor('http://localhost:4747/s/abc', mac)?.href).toBe('http://127.0.0.1:4747/s/abc');
  });

  test('a path that looks like a host stays on that address', () => {
    expect(linkFor('http://localhost:4747//example.com/x', phone)?.href).toBe(
      'https://mac.example.ts.net//example.com/x',
    );
  });

  test('a crafted link never leads elsewhere: a host in the name, a longer host, an encoded one', () => {
    const named = 'http://localhost:4747@evil.example/s/abc';
    expect(linkFor(named, phone)).toEqual({ href: named, own: false });
    const longer = 'http://localhost.evil.example:4747/s/abc';
    expect(linkFor(longer, phone)).toEqual({ href: longer, own: false });
    for (const url of [
      'http://evil.example@localhost:4747/s/abc',
      'http://%6cocalhost:4747/s/abc',
      'http://localhost:4747\\\\evil.example/../../s/abc',
    ]) {
      const href = linkFor(url, phone)?.href ?? '';
      expect(new URL(href).origin).toBe('https://mac.example.ts.net');
    }
    expect(linkFor('http://%6cocalhost:4748/', phone)).toEqual({ href: null, own: false });
  });

  test('another port of the Mac opens only there', () => {
    for (const url of [
      'http://localhost:3000/cart',
      'http://shop.localhost:3000',
      'http://127.0.0.1/',
    ]) {
      expect(linkFor(url, phone)).toEqual({ href: null, own: false });
      expect(linkFor(url, mac)).toEqual({ href: url, own: false });
    }
  });

  test('with the port not known, no loopback link is taken for its own', () => {
    expect(linkFor('http://localhost:4747/s/abc', { ...phone, port: null })?.href).toBeNull();
  });

  test('any other address is left as it is; what is not http is no link', () => {
    const pull = 'https://github.com/example/shop/pull/7';
    expect(linkFor(pull, phone)).toEqual({ href: pull, own: false });
    expect(linkFor('http://localhost.example.com:4747/', phone)?.own).toBe(false);
    expect(linkFor('javascript:alert(1)', phone)).toBeNull();
    expect(linkFor(null, phone)).toBeNull();
  });
});

describe('hostOf', () => {
  test('gives the host, or the text itself when it is not a URL', () => {
    expect(hostOf('https://app.datadoghq.com/monitors/1')).toBe('app.datadoghq.com');
    expect(hostOf('not a url')).toBe('not a url');
  });
});

describe('thumbSize', () => {
  test('follows the thumbnail rule: the top, at most 1.25 times as tall as wide, 800 wide', () => {
    expect(thumbSize(1440, 900)).toEqual({ width: 800, height: 500 });
    expect(thumbSize(368, 1357)).toEqual({ width: 368, height: 460 });
    expect(thumbSize(254, 106)).toEqual({ width: 254, height: 106 });
  });

  test('is unknown without both sides', () => {
    expect(thumbSize(null, 100)).toBeNull();
    expect(thumbSize(100, 0)).toBeNull();
  });
});

describe('ownPicture', () => {
  const mac: Viewer = { remote: false, origin: 'http://localhost:4747', port: 4747 };
  const phone: Viewer = { remote: true, origin: 'https://mac.example.ts.net', port: 4747 };

  test('a stored file and a chat’s attachment, by path or by this Vitrine’s address', () => {
    for (const viewer of [mac, phone]) {
      expect(ownPicture('/files/abc/shot.png', viewer)).toBe('/files/abc/shot.png');
      expect(ownPicture('/api/chat/attachments/h1/a.png', viewer)).toBe(
        '/api/chat/attachments/h1/a.png',
      );
      expect(ownPicture('http://localhost:4747/files/abc/shot.png', viewer)).toBe(
        '/files/abc/shot.png',
      );
    }
    expect(ownPicture('https://mac.example.ts.net/files/a.png', phone)).toBe('/files/a.png');
  });

  test('nothing elsewhere, and no other route of this server', () => {
    for (const src of [
      undefined,
      '',
      'https://pictures.example/cart.png?d=secret',
      'http://pictures.example/files/a.png',
      '//pictures.example/files/a.png',
      '/\\pictures.example/files/a.png',
      'https://localhost.pictures.example:4747/files/a.png',
      'http://localhost:4747@pictures.example/files/a.png',
      'http://localhost:3000/files/a.png',
      '/files/../api/hosted-sessions/token',
      '/files/%2e%2e/api/hosted-sessions/token',
      '/api/hosted-sessions/token',
      'http://localhost:4747/api/backup',
      'shot.png',
      'files/shot.png',
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
    ]) {
      expect(`${src} ${ownPicture(src, mac)}`).toBe(`${src} null`);
      expect(`${src} ${ownPicture(src, phone)}`).toBe(`${src} null`);
    }
  });

  test('its query and fragment are left out: a stored file takes none', () => {
    expect(ownPicture('/files/a.png?download=1#x', mac)).toBe('/files/a.png');
  });
});
