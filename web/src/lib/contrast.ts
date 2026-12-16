// Colour arithmetic for the contrast tests: WCAG's contrast ratio, a colour laid over another,
// and how far apart two colours look (CIE76 ΔE in CIELAB). Plain numbers, no DOM.

/** An sRGB colour, each channel 0 to 255. */
export type Rgb = readonly [number, number, number];

/** `#rrggbb` or `rgb(r g b / a)`: the colour and its opacity. */
export function parseColour(value: string): { rgb: Rgb; alpha: number } {
  const rgba = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value.trim());
  if (rgba) {
    return { rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])], alpha: Number(rgba[4]) };
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (!hex) throw new Error(`not a colour: ${value}`);
  const channel = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return { rgb: [channel(0), channel(2), channel(4)], alpha: 1 };
}

/** `colour` at `alpha` over `under`. */
export const over = (colour: Rgb, alpha: number, under: Rgb): Rgb => [
  colour[0] * alpha + under[0] * (1 - alpha),
  colour[1] * alpha + under[1] * (1 - alpha),
  colour[2] * alpha + under[2] * (1 - alpha),
];

const linear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** WCAG's contrast ratio, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const lab = ([r, g, b]: Rgb): [number, number, number] => {
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047;
  const y = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
  const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};

/** How far apart two colours look (CIE76): about 2.3 is just noticeable, 6 is plain at a glance. */
export function deltaE(a: Rgb, b: Rgb): number {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
