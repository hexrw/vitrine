import { describe, expect, test } from 'bun:test';
import { fileUrl, hostOf, isHttpUrl, thumbSize } from './files';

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
