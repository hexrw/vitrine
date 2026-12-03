import { describe, expect, test } from 'bun:test';
import { initialZoom, shotFrame, shotSources } from './shots';

const shot = (width: number | null, height: number | null, thumb = true) => ({
  width,
  height,
  objectKey: 'img/full.png',
  thumbKey: thumb ? 'img/thumb.jpg' : null,
});

describe('shotFrame', () => {
  test('keeps the shape of a landscape or wide shot', () => {
    expect(shotFrame(shot(1440, 900))).toEqual({ ratio: 1.6, cropped: false });
    expect(shotFrame(shot(3620, 453)).ratio).toBeCloseTo(7.991, 2);
  });

  test('shows a tall shot to the depth its thumbnail has, cropped from the top', () => {
    expect(shotFrame(shot(368, 3710))).toEqual({ ratio: 0.8, cropped: true });
    expect(shotFrame(shot(1000, 1250))).toEqual({ ratio: 0.8, cropped: false });
  });

  test('falls back to 16:10 when the size is unknown', () => {
    expect(shotFrame(shot(null, null))).toEqual({ ratio: 1.6, cropped: false });
  });
});

describe('shotSources', () => {
  test('offers the original beside a thumbnail that is only smaller', () => {
    expect(shotSources(shot(1136, 268))).toEqual({
      src: '/files/img/thumb.jpg',
      srcSet: '/files/img/thumb.jpg 800w, /files/img/full.png 1136w',
    });
  });

  test('uses the thumbnail alone when it is cut from the top or as large as the original', () => {
    expect(shotSources(shot(368, 3710))).toEqual({ src: '/files/img/thumb.jpg' });
    expect(shotSources(shot(640, 400))).toEqual({ src: '/files/img/thumb.jpg' });
  });

  test('uses the original when there is no thumbnail', () => {
    expect(shotSources(shot(1440, 900, false))).toEqual({ src: '/files/img/full.png' });
  });

  test('has nothing to show without a file', () => {
    expect(shotSources({ width: 1, height: 1, objectKey: null, thumbKey: null })).toBeNull();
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
