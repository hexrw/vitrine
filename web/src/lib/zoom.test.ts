import { describe, expect, test } from 'bun:test';
import {
  arrowMeans,
  clampView,
  fitScale,
  fitView,
  homeView,
  isFit,
  MAX_SCALE,
  nextStop,
  panBy,
  percent,
  pinchView,
  toggleScale,
  type View,
  wheelIntent,
  wheelPan,
  wheelZoomFactor,
  zoomAt,
} from './zoom';

const stage = { width: 1000, height: 800 };
const wide = { width: 2000, height: 1000 };
const page = { width: 1280, height: 8000 };
const tiny = { width: 200, height: 50 };

/** Where an image point lands on the stage under a view. */
const onStage = (view: View, x: number, y: number) => ({
  x: view.x + x * view.scale,
  y: view.y + y * view.scale,
});

describe('fitScale', () => {
  test('shrinks a picture to fit the stage', () => {
    expect(fitScale(wide, stage)).toBe(0.5);
    expect(fitScale(page, stage)).toBe(0.1);
  });

  test('never enlarges a small picture past 100%', () => {
    expect(fitScale(tiny, stage)).toBe(1);
  });

  test('is 1 for an unknown size', () => {
    expect(fitScale({ width: 0, height: 0 }, stage)).toBe(1);
  });
});

describe('clampView', () => {
  test('centres a picture smaller than the stage', () => {
    expect(clampView({ x: -300, y: 999, scale: 1 }, tiny, stage)).toEqual({
      x: 400,
      y: 375,
      scale: 1,
    });
  });

  test('never pulls the edge of a larger picture inside the stage', () => {
    expect(clampView({ x: 50, y: 0, scale: 1 }, wide, stage).x).toBe(0);
    expect(clampView({ x: -5000, y: 0, scale: 1 }, wide, stage).x).toBe(-1000);
    expect(clampView({ x: 0, y: -100, scale: 1 }, wide, stage).y).toBe(-100);
  });
});

describe('homeView', () => {
  test('shows a picture whole and centred', () => {
    expect(homeView(wide, stage)).toEqual({ x: 0, y: 150, scale: 0.5 });
  });

  test('opens a long page at the stage width, from its top', () => {
    const view = homeView(page, stage);
    expect(view.scale).toBeCloseTo(1000 / 1280, 6);
    expect(view.x).toBe(0);
    expect(view.y).toBe(0);
  });
});

describe('zoomAt', () => {
  test('keeps the image point under the pointer where it is', () => {
    const start = fitView(wide, stage);
    const at = { x: 620, y: 410 };
    const imageX = (at.x - start.x) / start.scale;
    const imageY = (at.y - start.y) / start.scale;
    const zoomed = zoomAt(start, 2, at, wide, stage);
    expect(zoomed.scale).toBe(2);
    const after = onStage(zoomed, imageX, imageY);
    expect(after.x).toBeCloseTo(at.x, 6);
    expect(after.y).toBeCloseTo(at.y, 6);
  });

  test('stays inside the limits: fit at the least, 800% at the most', () => {
    const start = fitView(wide, stage);
    expect(zoomAt(start, 0.01, { x: 0, y: 0 }, wide, stage).scale).toBe(0.5);
    expect(zoomAt(start, 50, { x: 0, y: 0 }, wide, stage).scale).toBe(MAX_SCALE);
    expect(zoomAt(fitView(tiny, stage), 0.2, { x: 0, y: 0 }, tiny, stage).scale).toBe(1);
  });
});

describe('panBy', () => {
  test('moves a zoomed picture and stops at its edges', () => {
    const view = { x: -500, y: -100, scale: 1 };
    expect(panBy(view, 100, 50, wide, stage)).toEqual({ x: -400, y: -50, scale: 1 });
    expect(panBy(view, 9000, 9000, wide, stage)).toEqual({ x: 0, y: 0, scale: 1 });
    expect(panBy(view, -9000, -9000, wide, stage)).toEqual({ x: -1000, y: -200, scale: 1 });
  });

  test('does not move a picture that fits', () => {
    const view = fitView(wide, stage);
    expect(panBy(view, 80, 80, wide, stage)).toEqual(view);
  });
});

describe('pinchView', () => {
  test('scales by the change in finger distance around their midpoint', () => {
    const start = { x: -500, y: -100, scale: 1 };
    const from: [{ x: number; y: number }, { x: number; y: number }] = [
      { x: 400, y: 400 },
      { x: 600, y: 400 },
    ];
    const to: [{ x: number; y: number }, { x: number; y: number }] = [
      { x: 300, y: 400 },
      { x: 700, y: 400 },
    ];
    const view = pinchView(start, from, to, wide, stage);
    expect(view.scale).toBe(2);
    // The image point under the midpoint (500, 400) stays under it.
    const after = onStage(view, (500 - start.x) / start.scale, (400 - start.y) / start.scale);
    expect(after.x).toBeCloseTo(500, 6);
    expect(after.y).toBeCloseTo(400, 6);
  });

  test('pans with two fingers moving together', () => {
    const start = { x: -500, y: -100, scale: 1 };
    const view = pinchView(
      start,
      [
        { x: 400, y: 400 },
        { x: 600, y: 400 },
      ],
      [
        { x: 350, y: 380 },
        { x: 550, y: 380 },
      ],
      wide,
      stage,
    );
    expect(view).toEqual({ x: -550, y: -120, scale: 1 });
  });
});

describe('nextStop', () => {
  test('steps through fixed zoom levels', () => {
    expect(nextStop(1, 1)).toBe(1.5);
    expect(nextStop(1, -1)).toBe(0.75);
    expect(nextStop(0.42, 1)).toBe(0.5);
    expect(nextStop(0.42, -1)).toBeCloseTo(1 / 3, 6);
  });

  test('stops at the ends', () => {
    expect(nextStop(MAX_SCALE, 1)).toBe(MAX_SCALE);
    expect(nextStop(0.01, -1)).toBe(0.01);
  });
});

describe('toggleScale', () => {
  test('goes to 100% from anywhere else, and back to fit from 100%', () => {
    expect(toggleScale(0.5, 0.5)).toBe(1);
    expect(toggleScale(3, 0.5)).toBe(1);
    expect(toggleScale(1, 0.5)).toBe(0.5);
  });

  test('toggles 100% and 200% when the picture fits at 100%', () => {
    expect(toggleScale(1, 1)).toBe(2);
    expect(toggleScale(2, 1)).toBe(1);
  });
});

describe('isFit and percent', () => {
  test('tell whether the whole picture shows, and the zoom as a whole percentage', () => {
    expect(isFit(fitView(wide, stage), wide, stage)).toBe(true);
    expect(isFit({ x: 0, y: 0, scale: 1 }, wide, stage)).toBe(false);
    expect(percent(0.5)).toBe(50);
    expect(percent(0.0976)).toBe(10);
  });
});

describe('arrowMeans', () => {
  test('steps between shots while the picture fits across', () => {
    const view = homeView(page, stage);
    expect(arrowMeans('ArrowRight', view, page, stage)).toBe('step');
    expect(arrowMeans('ArrowLeft', view, page, stage)).toBe('step');
  });

  test('pans down a long page, and across a zoomed picture', () => {
    expect(arrowMeans('ArrowDown', homeView(page, stage), page, stage)).toBe('pan');
    expect(arrowMeans('ArrowLeft', { x: -100, y: 0, scale: 2 }, wide, stage)).toBe('pan');
  });

  test('does nothing up or down on a picture that fits', () => {
    expect(arrowMeans('ArrowUp', fitView(wide, stage), wide, stage)).toBe('none');
  });
});

describe('wheelIntent', () => {
  const wheel = (deltaX: number, deltaY: number, extra: Partial<{ deltaMode: number }> = {}) => ({
    deltaX,
    deltaY,
    deltaMode: extra.deltaMode ?? 0,
    ctrlKey: false,
  });

  test('a pinch (ctrl and wheel) zooms', () => {
    expect(wheelIntent({ ...wheel(0, 3), ctrlKey: true }, null, 0)).toBe('zoom');
  });

  test('a mouse wheel notch zooms; a trackpad scroll pans', () => {
    expect(wheelIntent(wheel(0, 100), null, 0)).toBe('zoom');
    expect(wheelIntent(wheel(0, 3, { deltaMode: 1 }), null, 0)).toBe('zoom');
    expect(wheelIntent(wheel(0, 4), null, 0)).toBe('pan');
    expect(wheelIntent(wheel(2, 30), null, 0)).toBe('pan');
  });

  test('keeps the intent through one gesture', () => {
    expect(wheelIntent(wheel(0, 120), { intent: 'pan', at: 1000 }, 1080)).toBe('pan');
    expect(wheelIntent(wheel(0, 120), { intent: 'pan', at: 1000 }, 1400)).toBe('zoom');
  });
});

describe('wheelZoomFactor and wheelPan', () => {
  test('zooms in for a wheel turned up, out for down, more for a pinch', () => {
    expect(wheelZoomFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeGreaterThan(1.15);
    expect(wheelZoomFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false })).toBeLessThan(0.87);
    expect(wheelZoomFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true })).toBeGreaterThan(1.09);
  });

  test('pans by the scroll distance in pixels', () => {
    expect(wheelPan({ deltaX: 10, deltaY: -20, deltaMode: 0 })).toEqual({ x: -10, y: 20 });
    expect(wheelPan({ deltaX: 0, deltaY: 2, deltaMode: 1 })).toEqual({ x: -0, y: -32 });
  });
});
