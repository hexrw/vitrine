// The subtitle band: a strip above the recorded page that holds the step texts,
// so no subtitle ever covers the page. Each distinct text is drawn once here, by
// the browser that made the recording, into a PNG as wide as the video; `vitrine
// record` lays the PNGs over the strip with ffmpeg, each for its own stretch of
// time, in the same pass that converts the video.
import path from 'node:path';

/** The strip's colour; `vitrine record` pads the video with it. */
export const BAND_COLOR = '#1c1c1e';

const FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const even = (n) => n - (n % 2);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** Type and strip sizes for a video this wide: two lines of text at the base size. */
export function bandLayout(width) {
  const base = clamp(Math.round(width * 0.0156), 14, 22);
  const line = Math.round(base * 1.3);
  const padY = Math.round(base * 0.6);
  const height = even(padY * 2 + line * 2 + 2);
  return { base, min: Math.round(base * 0.72), padY, padX: Math.max(14, Math.round(width * 0.04)), height };
}

/**
 * Stretches of the video and the text each shows, from the step() calls: a step
 * holds until the next one, an empty step clears the band. Times are seconds
 * from the start of the recording; the last stretch runs to the end (end null).
 */
export function bandSegments(steps) {
  const segments = [];
  steps.forEach((step, i) => {
    if (!step.label) return;
    const next = steps[i + 1];
    segments.push({ start: step.t, end: next ? next.t : null, text: step.label });
  });
  return segments.filter((s) => s.end === null || s.end > s.start);
}

// Sizes the text down, a pixel at a time to at most 72% of the base, until it fits
// the strip's lines; past that it is cut with an ellipsis and reported.
function fit({ text, layout }) {
  const node = document.getElementById('t');
  node.textContent = text;
  node.style.removeProperty('display');
  node.style.removeProperty('-webkit-line-clamp');
  node.style.removeProperty('-webkit-box-orient');
  node.style.removeProperty('overflow');
  const inner = layout.height - layout.padY * 2;
  for (let size = layout.base; size >= layout.min; size--) {
    const line = Math.round(size * 1.3);
    node.style.fontSize = `${size}px`;
    node.style.lineHeight = `${line}px`;
    const lines = Math.round(node.scrollHeight / line);
    if (lines <= Math.max(2, Math.floor(inner / line))) return { size, cut: false };
  }
  const line = Math.round(layout.min * 1.3);
  node.style.display = '-webkit-box';
  node.style.setProperty('-webkit-box-orient', 'vertical');
  node.style.setProperty('-webkit-line-clamp', String(Math.max(2, Math.floor(inner / line))));
  node.style.overflow = 'hidden';
  return { size: layout.min, cut: true };
}

const html = (width, layout) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; background: ${BAND_COLOR}; }
  .band { box-sizing: border-box; width: ${width}px; height: ${layout.height}px; padding: ${layout.padY}px ${layout.padX}px;
    display: flex; align-items: center; justify-content: center; background: ${BAND_COLOR};
    box-shadow: inset 0 -1px 0 rgb(255 255 255 / .1); }
  #t { max-width: min(100%, 52em); color: #f5f5f7; font-family: ${FONT}; font-weight: 500; letter-spacing: -.005em;
    text-align: center; text-wrap: balance; overflow-wrap: anywhere; -webkit-font-smoothing: antialiased; }
</style></head><body><div class="band"><div id="t"></div></div></body></html>`;

/**
 * Draws one PNG per distinct text into `dir`. Uses a page of its own in the
 * recording's context and throws its video away. Answers the strip's height,
 * the segments with their image, and the texts that had to be cut.
 */
export async function renderBand(context, { width, steps, dir }) {
  const segments = bandSegments(steps);
  if (segments.length === 0) return null;
  const layout = bandLayout(width);
  const page = await context.newPage();
  page.__vitrineBand = true;
  const images = new Map();
  const cut = [];
  try {
    await page.setViewportSize({ width, height: layout.height });
    await page.setContent(html(width, layout));
    for (const segment of segments) {
      if (!images.has(segment.text)) {
        const fitted = await page.evaluate(fit, { text: segment.text, layout });
        if (fitted.cut) cut.push(segment.text);
        const file = path.join(dir, `band-${images.size + 1}.png`);
        await page.screenshot({ path: file, clip: { x: 0, y: 0, width, height: layout.height } });
        images.set(segment.text, file);
      }
      segment.image = images.get(segment.text);
    }
  } finally {
    const video = page.video();
    await page.close().catch(() => {});
    if (video) await video.delete().catch(() => {});
  }
  return {
    width,
    height: layout.height,
    segments: segments.map(({ start, end, image }) => ({ start, end, image })),
    cut,
  };
}
