// HTML to text for the mail extractor (extract.ts), without a dependency: one pass over at most
// MAX_TEXT characters, so a long hostile mail costs a bounded amount of work, and no regular
// expression that can backtrack. Style, script, title, template and comments are dropped, and so
// is every element a reader would not see, with everything inside it: one an inline style or an
// attribute hides or shrinks to nothing (display:none, visibility:hidden, a font size or width or
// height of 1px or less, opacity near 0, mso-hide:all, `hidden`, `aria-hidden`) and one a <style>
// block hides by class, id, tag or attribute. Hidden text never yields a candidate: a hostile mail
// could hide a second code or link there (the preheader trick). Where the parse is unsure it
// leans to hiding (an element left open hides what follows, a rule inside a media query counts
// everywhere, a selector it cannot read hides everything), which can lose a code but never invent
// one. docs/mail.md, "HTML".

/** At most this many characters of a part (text, HTML, or the text made from HTML) are read. */
export const MAX_TEXT = 200_000;

export interface Anchor {
  href: string;
  /** Its visible text, at most about 200 characters. */
  text: string;
  hidden: boolean;
  /** It holds an image. */
  image: boolean;
  /** Where it starts in the visible text. */
  at: number;
}

export interface HtmlText {
  /** The visible text: a line per block or table cell, spaces collapsed, entities decoded. */
  text: string;
  /** The hidden text, for the rule that a code or link seen only there is dropped. */
  hidden: string;
  /** Ranges of `text` that are bold, a heading or a font of 20px or more, in order. */
  marks: Array<[number, number]>;
  anchors: Anchor[];
}

const BLOCK = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'br',
  'caption',
  'center',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);
const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
/** Elements whose content is never text a reader sees. */
const DROPPED = new Set(['script', 'style', 'title', 'template', 'xml', 'noembed']);
const EMPHASIS = new Set(['b', 'strong', 'big', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const MAX_DEPTH = 512;
const MAX_ANCHORS = 500;
const ANCHOR_TEXT = 200;

/** Characters a reader does not see (zero-width spaces and joiners, soft hyphens, BOMs). */
const INVISIBLE = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x00ad, 0x034f, 0x180e]);

/** The text without the characters a reader does not see ("48&zwnj;29&#8203;13" is "482913"). */
export function dropInvisible(s: string): string {
  let out = '';
  let from = 0;
  for (let k = 0; k < s.length; k++) {
    if (!INVISIBLE.has(s.charCodeAt(k))) continue;
    out += s.slice(from, k);
    from = k + 1;
  }
  return from === 0 ? s : out + s.slice(from);
}
const SPACES = /\s+/g;

/** `toLowerCase`, keeping every position: a character whose lower case is longer stays as it is. */
export function lowerKeepLength(s: string): string {
  const lower = s.toLowerCase();
  if (lower.length === s.length) return lower;
  let out = '';
  for (const ch of s) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  zwnj: '',
  zwj: '',
  shy: '',
  lrm: '',
  rlm: '',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  minus: '−',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  bull: '•',
  middot: '·',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  dollar: '$',
  num: '#',
  colon: ':',
  sol: '/',
  period: '.',
  comma: ',',
  commat: '@',
  equals: '=',
  plus: '+',
  percnt: '%',
};
const ENTITY = /&(?:#(\d{1,7});?|#[xX]([0-9a-fA-F]{1,6});?|([a-zA-Z][a-zA-Z0-9]{1,31});)/g;

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(
    ENTITY,
    (whole: string, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (name !== undefined) return NAMED[name.toLowerCase()] ?? whole;
      const cp = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        return '\uFFFD';
      }
      return String.fromCodePoint(cp);
    },
  );
}

interface Look {
  hides: boolean;
  emph: boolean;
}

/** A CSS length in pixels (16px to the em); null when it is not one this can read. */
function toPx(value: string): number | null {
  const n = Number.parseFloat(value);
  if (Number.isNaN(n)) return null;
  const unit = value.replace(/^[-+]?[0-9.]+/, '');
  if (unit === '' || unit === 'px') return n;
  if (unit === 'pt') return (n * 4) / 3;
  if (unit === 'em' || unit === 'rem') return n * 16;
  return n === 0 ? 0 : null;
}

function transparentColour(value: string): boolean {
  if (!value.startsWith('rgba(') && !value.startsWith('hsla(')) return false;
  return Number.parseFloat(value.slice(value.lastIndexOf(',') + 1)) === 0;
}

/** What a style attribute's or a CSS rule's declarations do to the text inside. */
export function styleLook(style: string): Look {
  const look: Look = { hides: false, emph: false };
  const s = style.toLowerCase().replace(SPACES, '').replaceAll('!important', '');
  for (const decl of s.split(';')) {
    const colon = decl.indexOf(':');
    if (colon < 1) continue;
    const prop = decl.slice(0, colon);
    const value = decl.slice(colon + 1);
    const px = toPx(value);
    switch (prop) {
      case 'display':
        if (value === 'none') look.hides = true;
        break;
      case 'visibility':
        if (value === 'hidden' || value === 'collapse') look.hides = true;
        break;
      case 'mso-hide':
        if (value === 'all') look.hides = true;
        break;
      case 'opacity': {
        const o = Number.parseFloat(value);
        if (!Number.isNaN(o) && (value.endsWith('%') ? o < 10 : o < 0.1)) look.hides = true;
        break;
      }
      case 'font-size':
        if (px !== null && px <= 1) look.hides = true;
        else if (px !== null && px >= 20) look.emph = true;
        break;
      case 'font':
        if (value === '0' || value.startsWith('0/') || value.startsWith('0px')) look.hides = true;
        if (value.includes('bold')) look.emph = true;
        break;
      case 'width':
      case 'height':
      case 'max-width':
      case 'max-height':
        if (px !== null && px <= 1) look.hides = true;
        break;
      case 'font-weight':
        if (value === 'bold' || value === 'bolder' || Number.parseInt(value, 10) >= 600) {
          look.emph = true;
        }
        break;
      case 'color':
        if (value === 'transparent' || transparentColour(value)) look.hides = true;
        break;
      case 'text-indent':
      case 'left':
      case 'top':
      case 'margin-left':
      case 'margin-top':
        if (px !== null && px <= -500) look.hides = true;
        break;
      case 'transform':
        if (value.includes('scale(0)') || value.includes('scale(0,')) look.hides = true;
        break;
      case 'clip-path':
        if (value.startsWith('inset(50%') || value.startsWith('circle(0')) look.hides = true;
        break;
      case 'clip':
        if (value.startsWith('rect(0,0,0,0)') || value.startsWith('rect(0px,0px,0px,0px)')) {
          look.hides = true;
        }
        break;
    }
  }
  return look;
}

/** What a <style> block's rules pick out. `all`: a selector this cannot narrow down. */
interface Selectors {
  classes: Set<string>;
  ids: Set<string>;
  tags: Set<string>;
  attrs: Set<string>;
  all: boolean;
}

const selectors = (): Selectors => ({
  classes: new Set(),
  ids: new Set(),
  tags: new Set(),
  attrs: new Set(),
  all: false,
});

const isSpace = (c: number): boolean => c === 32 || (c >= 9 && c <= 13);
const isAsciiLetter = (c: number): boolean => (c | 32) >= 97 && (c | 32) <= 122;
const isTagChar = (c: number): boolean =>
  isAsciiLetter(c) || (c >= 48 && c <= 57) || c === 45 || c === 58;
const isNameChar = (c: number): boolean =>
  isAsciiLetter(c) || (c >= 48 && c <= 57) || c === 45 || c === 95 || c > 127;

function withoutComments(css: string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const start = css.indexOf('/*', from);
    if (start === -1) return out + css.slice(from);
    out += css.slice(from, start);
    const end = css.indexOf('*/', start + 2);
    if (end === -1) return out;
    from = end + 2;
  }
}

/** The last compound of a selector: what the element itself must be (".a > span.b" is "span.b"). */
function lastCompound(selector: string): string {
  let depth = 0;
  let start = 0;
  for (let k = 0; k < selector.length; k++) {
    const c = selector[k];
    if (c === '[' || c === '(') depth++;
    else if ((c === ']' || c === ')') && depth > 0) depth--;
    else if (
      depth === 0 &&
      (c === '>' || c === '+' || c === '~' || isSpace(selector.charCodeAt(k)))
    ) {
      start = k + 1;
    }
  }
  return selector.slice(start);
}

/**
 * Adds what a selector list picks out, wider than CSS would: only the last compound counts, a
 * pseudo-class is ignored, and a universal or negating selector picks out everything.
 */
function addSelectors(list: string, into: Selectors): void {
  for (const one of list.split(',')) {
    const last = lastCompound(one.trim());
    if (!last) continue;
    let k = 0;
    while (k < last.length && isTagChar(last.charCodeAt(k)) && last[k] !== ':') k++;
    const tag = last.slice(0, k).toLowerCase();
    let named = false;
    while (k < last.length) {
      const c = last[k];
      if (c === '.' || c === '#') {
        let m = k + 1;
        while (m < last.length && isNameChar(last.charCodeAt(m))) m++;
        const name = last.slice(k + 1, m);
        if (name) {
          (c === '.' ? into.classes : into.ids).add(name);
          named = true;
        }
        k = Math.max(m, k + 1);
      } else if (c === '[') {
        const close = last.indexOf(']', k);
        const inner = last.slice(k + 1, close === -1 ? last.length : close);
        let m = 0;
        while (m < inner.length && isNameChar(inner.charCodeAt(m))) m++;
        const name = inner.slice(0, m).toLowerCase();
        if (name) {
          into.attrs.add(name);
          named = true;
        }
        k = close === -1 ? last.length : close + 1;
      } else if (c === '*') {
        into.all = true;
        named = true;
        k++;
      } else if (c === ':') {
        const pseudo = last.slice(k, k + 8).toLowerCase();
        if (/^::?(not|is|where|has)\(/.test(pseudo)) {
          into.all = true;
          named = true;
        }
        k++;
        while (k < last.length && isNameChar(last.charCodeAt(k))) k++;
        if (last[k] === '(') {
          const close = last.indexOf(')', k);
          k = close === -1 ? last.length : close + 1;
        }
      } else {
        k++;
      }
    }
    if (!named && tag) into.tags.add(tag);
  }
}

/** Reads a <style> block's rules: which elements they hide and which they set apart. */
function readCss(cssIn: string, hide: Selectors, emph: Selectors): void {
  const css = withoutComments(cssIn);
  let from = 0;
  for (;;) {
    const open = css.indexOf('{', from);
    if (open === -1) return;
    let selector = css.slice(from, open);
    selector = selector.slice(Math.max(selector.lastIndexOf('}'), selector.lastIndexOf(';')) + 1);
    selector = selector.trim();
    const close = css.indexOf('}', open);
    const end = close === -1 ? css.length : close;
    const body = css.slice(open + 1, end);
    // An at-rule (@media, @supports) or a nested rule holds rules: step inside it.
    if (selector.startsWith('@') || body.includes('{')) {
      from = open + 1;
      continue;
    }
    const look = styleLook(body);
    if (look.hides) addSelectors(selector, hide);
    if (look.emph) addSelectors(selector, emph);
    from = end + 1;
  }
}

function matches(sel: Selectors, name: string, attrs: Map<string, string>): boolean {
  if (sel.tags.has(name)) return true;
  const id = attrs.get('id');
  if (id && sel.ids.has(id)) return true;
  const cls = attrs.get('class');
  if (cls && sel.classes.size > 0) {
    for (const c of cls.split(SPACES)) if (c && sel.classes.has(c)) return true;
  }
  if (sel.attrs.size > 0) for (const a of attrs.keys()) if (sel.attrs.has(a)) return true;
  return false;
}

/** The index of the `>` that ends a tag, quotes respected; the end of the input when none. */
function tagEnd(html: string, from: number): number {
  let quote = 0;
  let afterEquals = false;
  for (let k = from; k < html.length; k++) {
    const c = html.charCodeAt(k);
    if (quote) {
      if (c === quote) quote = 0;
      continue;
    }
    if (c === 62) return k;
    if ((c === 34 || c === 39) && afterEquals) {
      quote = c;
      afterEquals = false;
    } else if (c === 61) afterEquals = true;
    else if (!isSpace(c)) afterEquals = false;
  }
  return html.length;
}

function parseAttrs(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const n = raw.length;
  let i = 0;
  while (i < n) {
    while (i < n && (isSpace(raw.charCodeAt(i)) || raw[i] === '/')) i++;
    if (i >= n) break;
    const nameStart = i;
    while (i < n && !isSpace(raw.charCodeAt(i)) && raw[i] !== '=' && raw[i] !== '/') i++;
    const name = raw.slice(nameStart, i).toLowerCase();
    while (i < n && isSpace(raw.charCodeAt(i))) i++;
    let value = '';
    if (raw[i] === '=') {
      i++;
      while (i < n && isSpace(raw.charCodeAt(i))) i++;
      const q = raw[i];
      if (q === '"' || q === "'") {
        const end = raw.indexOf(q, i + 1);
        const stop = end === -1 ? n : end;
        value = raw.slice(i + 1, stop);
        i = stop + 1;
      } else {
        const start = i;
        while (i < n && !isSpace(raw.charCodeAt(i))) i++;
        value = raw.slice(start, i);
      }
    }
    if (name && !attrs.has(name)) attrs.set(name, decodeEntities(value));
    if (i === nameStart) i++;
  }
  return attrs;
}

const zeroSize = (v: string | undefined): boolean => {
  const t = v?.trim().toLowerCase();
  return t === '0' || t === '1' || t === '0px' || t === '1px';
};

const bigFont = (size: string | undefined): boolean => {
  if (!size) return false;
  const t = size.trim();
  const n = Number.parseInt(t, 10);
  if (Number.isNaN(n)) return false;
  return (t.startsWith('+') ? 3 + n : n) >= 5;
};

interface Frame {
  name: string;
  hides: boolean;
  emph: boolean;
  anchor: Anchor | null;
}

export function htmlToText(input: string): HtmlText {
  const html = input.length > MAX_TEXT ? input.slice(0, MAX_TEXT) : input;
  const lower = lowerKeepLength(html);
  const n = html.length;

  // Every <style> block first: a rule may come after the element it hides.
  const hide = selectors();
  const emph = selectors();
  for (let at = lower.indexOf('<style'); at !== -1; at = lower.indexOf('<style', at + 6)) {
    const open = tagEnd(html, at + 6);
    const close = lower.indexOf('</style', open);
    readCss(html.slice(open + 1, close === -1 ? n : close), hide, emph);
    if (close === -1) break;
  }

  const parts: string[] = [];
  const hiddenParts: string[] = [];
  const marks: Array<[number, number]> = [];
  const anchors: Anchor[] = [];
  let len = 0;
  let hiddenLen = 0;
  let last = '\n';
  let pendingSpace = false;
  let overflow = false;
  const root: Frame = { name: '', hides: hide.all, emph: false, anchor: null };
  const stack: Frame[] = [];
  const top = (): Frame => stack[stack.length - 1] ?? root;

  const push = (s: string) => {
    parts.push(s);
    len += s.length;
    last = s[s.length - 1] ?? last;
  };
  const newline = () => {
    pendingSpace = false;
    if (last !== '\n') push('\n');
  };
  // One mark for set-apart text that runs on, across a space but never across a line.
  const mark = (start: number, end: number, spaced: boolean) => {
    const prev = marks[marks.length - 1];
    if (prev && (prev[1] === start || (spaced && prev[1] === start - 1))) prev[1] = end;
    else marks.push([start, end]);
  };

  const text = (raw: string) => {
    const s = dropInvisible(decodeEntities(raw)).replace(SPACES, ' ');
    if (s === '') return;
    const f = top();
    if (overflow || f.hides) {
      if (hiddenLen < MAX_TEXT) {
        hiddenParts.push(s);
        hiddenLen += s.length;
      }
      return;
    }
    let body = s;
    if (body.startsWith(' ')) {
      pendingSpace = true;
      body = body.slice(1);
    }
    if (body === '' || len >= MAX_TEXT) return;
    const trailing = body.endsWith(' ');
    if (trailing) body = body.slice(0, -1);
    const spaced = pendingSpace && last !== '\n';
    if (spaced) push(' ');
    pendingSpace = trailing;
    const start = len;
    push(body);
    if (f.emph) mark(start, len, spaced);
    const a = f.anchor;
    if (a && a.text.length < ANCHOR_TEXT) a.text += a.text && spaced ? ` ${body}` : body;
  };

  const implicitClose = (name: string) => {
    const t = stack[stack.length - 1]?.name;
    if (name === 'tr') {
      while (['td', 'th', 'tr'].includes(stack[stack.length - 1]?.name ?? '')) stack.pop();
    } else if (name === 'td' || name === 'th' ? t === 'td' || t === 'th' : t === name) {
      stack.pop();
    }
  };

  const open = (name: string, attrs: Map<string, string>) => {
    if (['p', 'li', 'td', 'th', 'tr', 'a', 'option'].includes(name)) implicitClose(name);
    if (BLOCK.has(name)) newline();
    const parent = top();
    if (name === 'img') {
      if (parent.anchor) parent.anchor.image = true;
      return;
    }
    if (VOID.has(name) || overflow) return;
    if (stack.length >= MAX_DEPTH) {
      overflow = true;
      return;
    }
    const style = attrs.get('style');
    const look = style ? styleLook(style) : { hides: false, emph: false };
    const hides =
      parent.hides ||
      look.hides ||
      attrs.has('hidden') ||
      attrs.get('aria-hidden')?.trim().toLowerCase() === 'true' ||
      zeroSize(attrs.get('width')) ||
      zeroSize(attrs.get('height')) ||
      (name === 'details' && !attrs.has('open')) ||
      matches(hide, name, attrs);
    const emphasis =
      parent.emph ||
      look.emph ||
      EMPHASIS.has(name) ||
      (name === 'font' && bigFont(attrs.get('size'))) ||
      matches(emph, name, attrs);
    const frame: Frame = { name, hides, emph: emphasis, anchor: parent.anchor };
    if (name === 'a' && anchors.length < MAX_ANCHORS) {
      const anchor: Anchor = {
        href: (attrs.get('href') ?? '').trim(),
        text: '',
        hidden: hides || overflow,
        image: false,
        at: len,
      };
      anchors.push(anchor);
      frame.anchor = anchor;
    }
    stack.push(frame);
  };

  const close = (name: string) => {
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k]?.name === name) {
        stack.length = k;
        break;
      }
    }
    if (BLOCK.has(name)) newline();
  };

  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    const stop = lt === -1 ? n : lt;
    if (stop > i) text(html.slice(i, stop));
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const c1 = html.charCodeAt(lt + 1);
    if (c1 === 33 || c1 === 63) {
      // <!DOCTYPE>, <![if ...]>, <?xml?>
      const end = html.indexOf('>', lt);
      i = end === -1 ? n : end + 1;
      continue;
    }
    const closing = c1 === 47;
    const nameAt = closing ? lt + 2 : lt + 1;
    let j = nameAt;
    while (j < n && isTagChar(html.charCodeAt(j))) j++;
    if (j === nameAt || !isAsciiLetter(html.charCodeAt(nameAt))) {
      text('<');
      i = lt + 1;
      continue;
    }
    const name = lower.slice(nameAt, j);
    const end = tagEnd(html, j);
    i = end + 1;
    if (closing) {
      close(name);
      continue;
    }
    if (DROPPED.has(name)) {
      const closeAt = lower.indexOf(`</${name}`, i);
      i = closeAt === -1 ? n : tagEnd(html, closeAt) + 1;
      continue;
    }
    // A trailing "/" does not close an HTML element (`<span style="display:none"/>` hides what
    // follows), so it is ignored.
    open(name, parseAttrs(html.slice(j, end)));
  }

  return { text: parts.join(''), hidden: hiddenParts.join(''), marks, anchors };
}
