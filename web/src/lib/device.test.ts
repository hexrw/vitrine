import { describe, expect, test } from 'bun:test';
import { alwaysSimple, type Device, isPhone } from './device';

const UA = {
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  // iPadOS Safari asks for the desktop site: it says Macintosh.
  ipadSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  // Chrome on an iPad says iPad, and Mobile too.
  ipadChrome:
    'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefoxPhone: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  firefoxTablet: 'Mozilla/5.0 (Android 14; Tablet; rv:133.0) Gecko/133.0 Firefox/133.0',
};

const touch = { coarse: true, hover: false };
const mouse = { coarse: false, hover: true };

// A phone always shows the simple view (lib/modes.ts); a tablet and a desktop follow the setting.
describe('a phone is decided by the device, not the window', () => {
  const cases: [string, Device, boolean][] = [
    ['a desktop', { ...mouse, mobile: false, userAgent: UA.mac }, false],
    // The width is no input: a window made narrow is the same desktop.
    ['a narrow desktop window', { ...mouse, mobile: false, userAgent: UA.mac }, false],
    ['a desktop with a touch screen', { coarse: false, hover: true, userAgent: UA.mac }, false],
    ['an iPhone', { ...touch, userAgent: UA.iphone }, true],
    // Turned on its side it is the same device: still a phone.
    ['an iPhone in landscape', { ...touch, userAgent: UA.iphone }, true],
    ['an iPad in Safari', { ...touch, userAgent: UA.ipadSafari }, false],
    ['an iPad in Chrome', { ...touch, userAgent: UA.ipadChrome }, false],
    ['an iPad with a trackpad', { coarse: false, hover: true, userAgent: UA.ipadSafari }, false],
    ['an Android phone', { ...touch, mobile: true, userAgent: UA.android }, true],
    ['an Android tablet', { ...touch, mobile: false, userAgent: UA.androidTablet }, false],
    ['Firefox on an Android phone', { ...touch, userAgent: UA.firefoxPhone }, true],
    ['Firefox on an Android tablet', { ...touch, userAgent: UA.firefoxTablet }, false],
    // A phone's agent on a machine with a mouse (a desktop asking for the mobile site) is no phone.
    ['a phone agent with a mouse', { ...mouse, userAgent: UA.iphone }, false],
    // The browser's own hint counts where the agent string is cut down.
    ['the mobile hint alone', { ...touch, mobile: true, userAgent: UA.androidTablet }, true],
  ];
  for (const [name, device, phone] of cases) {
    test(`${name}: ${phone ? 'a phone' : 'not a phone'}`, () => {
      expect(isPhone(device)).toBe(phone);
    });
  }
});

describe('which devices always show the simple view', () => {
  const at = (over: Partial<Parameters<typeof alwaysSimple>[0]> = {}) =>
    alwaysSimple({ phone: false, paired: true, fine: true, short: 900, ...over });
  test('a paired computer does not: it may switch to Advanced mode', () => {
    expect(at()).toBe(false);
  });
  test('a phone does, paired or not', () => {
    expect(at({ phone: true, paired: false })).toBe(true);
    expect(at({ phone: true, fine: false, short: 390 })).toBe(true);
  });
  test('a paired tablet does until it has a trackpad; a paired phone with a mouse still does', () => {
    expect(at({ fine: false, short: 820 })).toBe(true);
    expect(at({ fine: true, short: 820 })).toBe(false);
    expect(at({ fine: true, short: 390 })).toBe(true);
  });
  test('at the Mac nothing but a phone does, whatever its pointer and screen', () => {
    expect(at({ paired: false, fine: false, short: 390 })).toBe(false);
  });
});
