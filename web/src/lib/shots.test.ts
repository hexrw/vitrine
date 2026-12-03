import { describe, expect, test } from 'bun:test';
import { initialZoom, shotSources, tileView } from './shots';

const shot = (width: number | null, height: number | null, thumb = true) => ({
  width,
  height,
  objectKey: 'img/full.png',
  thumbKey: thumb ? 'img/thumb.jpg' : null,
});

describe('tileView', () => {
  test('fills the frame with an ordinary desktop screenshot', () => {
    expect(tileView(shot(1440, 900))).toEqual({ fit: 'fill', fullPage: false });
    expect(tileView(shot(1366, 768))).toEqual({ fit: 'fill', fullPage: false });
    expect(tileView(shot(1920, 1080))).toEqual({ fit: 'fill', fullPage: false });
  });

  test('shows the top of a full page, and says so once it runs on well past the frame', () => {
    expect(tileView(shot(1136, 1642))).toEqual({ fit: 'page', fullPage: true });
    expect(tileView(shot(1440, 4200))).toEqual({ fit: 'page', fullPage: true });
    expect(tileView(shot(1136, 1000))).toEqual({ fit: 'page', fullPage: false });
  });

  test('never enlarges a phone screen or a small crop: whole, centred', () => {
    expect(tileView(shot(390, 844))).toEqual({ fit: 'center', fullPage: false });
    expect(tileView(shot(400, 250))).toEqual({ fit: 'center', fullPage: false });
  });

  test('shows a long phone page at its own width, from the top', () => {
    expect(tileView(shot(368, 3710))).toEqual({ fit: 'column', fullPage: true });
    expect(tileView(shot(368, 2790))).toEqual({ fit: 'column', fullPage: true });
  });

  test('shows a wide strip whole, letterboxed, rather than cutting its ends', () => {
    expect(tileView(shot(3620, 453))).toEqual({ fit: 'center', fullPage: false });
    expect(tileView(shot(1136, 334))).toEqual({ fit: 'center', fullPage: false });
  });

  test('fills the frame when the size is unknown', () => {
    expect(tileView(shot(null, null))).toEqual({ fit: 'fill', fullPage: false });
  });
});

describe('shotSources', () => {
  test('offers the original beside a thumbnail that is only smaller', () => {
    expect(shotSources(shot(1136, 268))).toEqual({
      src: '/files/img/thumb.jpg',
      srcSet: '/files/img/thumb.jpg 800w, /files/img/full.png 1136w',
      width: 1136,
      height: 268,
    });
  });

  test('uses the thumbnail alone when it is cut from the top or as large as the original', () => {
    expect(shotSources(shot(368, 3710))).toEqual({
      src: '/files/img/thumb.jpg',
      width: 368,
      height: 460,
    });
    expect(shotSources(shot(640, 400))).toEqual({
      src: '/files/img/thumb.jpg',
      width: 640,
      height: 400,
    });
  });

  test('takes the thumbnail’s own size when the server knows it', () => {
    const tall = { ...shot(1440, 4200), thumbWidth: 600, thumbHeight: 750 };
    expect(shotSources(tall)).toEqual({ src: '/files/img/thumb.jpg', width: 600, height: 750 });
    const wide = { ...shot(1136, 268), thumbWidth: 640, thumbHeight: 151 };
    expect(shotSources(wide)).toEqual({
      src: '/files/img/thumb.jpg',
      srcSet: '/files/img/thumb.jpg 640w, /files/img/full.png 1136w',
      width: 1136,
      height: 268,
    });
  });

  test('uses the original when there is no thumbnail', () => {
    expect(shotSources(shot(1440, 900, false))).toEqual({
      src: '/files/img/full.png',
      width: 1440,
      height: 900,
    });
  });

  test('has nothing to show without a file', () => {
    expect(shotSources({ width: 1, height: 1, objectKey: null, thumbKey: null })).toBeNull();
  });

  test('leaves the size out when nothing says it', () => {
    expect(shotSources({ width: null, height: null, objectKey: 'a.png', thumbKey: null })).toEqual({
      src: '/files/a.png',
    });
  });
});

describe('initialZoom', () => {
  test('fits a shot that is not much taller than the screen', () => {
    expect(initialZoom(1440, 900, 1400, 780)).toBe('fit');
    expect(initialZoom(3620, 453, 1400, 780)).toBe('fit');
  });

  test('starts a long page at the width of the screen, to scroll down', () => {
    expect(initialZoom(368, 3710, 1400, 780)).toBe('width');
    expect(initialZoom(1440, 2000, 1400, 780)).toBe('width');
  });

  test('fits a page that is only a little taller than the screen', () => {
    expect(initialZoom(1136, 1432, 1400, 780)).toBe('fit');
  });

  test('fits when the size is unknown', () => {
    expect(initialZoom(null, null, 1400, 780)).toBe('fit');
  });
});
