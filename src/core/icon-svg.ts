// An icon's SVG body from outside (an Iconify set fetched from the CDN), checked before anything
// draws it: rebuilt tag by tag from what is allowed, or refused whole. Allowed: the shapes, groups
// and local references the offered sets use, with presentational attributes. Refused: anything
// that runs or reaches out (script, foreignObject, image, a, animation, event attributes, any
// reference but `#id` or `url(#id)`, entities, comments), unbalanced tags, text outside tags, and
// a body over BODY_MAX. Attributes it has no use for (class, data-*) are left out. The page draws
// the result as a mask image too, where nothing in an SVG can run or load (icon-mark.tsx).

/** The largest body taken: the offered sets' largest is about 54 kB (a brand's logo). */
export const BODY_MAX = 64 * 1024;

const TAGS = new Set([
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'defs',
  'use',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
]);

const ATTRIBUTES = new Set([
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'width',
  'height',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'transform',
  'id',
  'href',
  'clip-path',
  'mask',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'maskUnits',
  'clipPathUnits',
  'vector-effect',
]);

/** A value that reaches out or hides what it says: refused wherever it appears. */
const HOSTILE_VALUE = /[<>&\\]|javascript:|data:|url\((?!#[\w.-]+\))/i;
/** The only references kept: to an element of the same body. */
const LOCAL_REF = /^#[\w.-]+$/;

const TOKEN = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The body rebuilt from its allowed parts, or null when anything in it is refused. */
export function cleanBody(body: string): string | null {
  if (body.length > BODY_MAX) return null;
  const out: string[] = [];
  const open: string[] = [];
  let at = 0;
  while (at < body.length) {
    const lt = body.indexOf('<', at);
    const text = body.slice(at, lt < 0 ? body.length : lt);
    if (text.trim() !== '') return null;
    if (lt < 0) break;
    TOKEN.lastIndex = lt;
    const m = TOKEN.exec(body);
    if (!m) return null; // a comment, CDATA, a processing instruction or a broken tag
    at = TOKEN.lastIndex;
    const [, closing, tag = '', attrs = '', selfClosing] = m;
    if (!TAGS.has(tag)) return null;
    if (closing) {
      if (attrs.trim() !== '' || selfClosing || open.pop() !== tag) return null;
      out.push(`</${tag}>`);
      continue;
    }
    const kept = attributes(attrs);
    if (kept === null) return null;
    out.push(`<${tag}${kept}${selfClosing ? '/>' : '>'}`);
    if (!selfClosing) open.push(tag);
  }
  return open.length === 0 ? out.join('') : null;
}

/** The allowed attributes, written again; null when one is hostile. */
function attributes(attrs: string): string | null {
  let kept = '';
  for (const m of attrs.matchAll(ATTRIBUTE)) {
    const raw = m[1] ?? '';
    const value = m[2] ?? m[3] ?? '';
    const name = raw === 'xlink:href' ? 'href' : raw;
    if (/^on/i.test(name) || HOSTILE_VALUE.test(value)) return null;
    if (name === 'href' && !LOCAL_REF.test(value)) return null;
    if (!ATTRIBUTES.has(name)) continue;
    kept += ` ${name}="${value}"`;
  }
  return kept;
}
