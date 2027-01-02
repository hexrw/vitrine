// A finger's press near a small button reaches the button (docs/web.md, "On a phone"). Chrome moves
// a press to what reacts to one close by, and takes an element for that once a rule has asked
// whether the pointer is over it. So no rule of app.css may ask that of every element: it would
// move the press from a button's edge to the words beside it.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const APP_CSS = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');

/** The styles a touch screen has: without comments and without `@media (hover: hover)`. */
function onTouch(css: string): string {
  let rest = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (;;) {
    const from = rest.indexOf('@media (hover: hover)');
    if (from < 0) return rest;
    let depth = 0;
    let at = rest.indexOf('{', from);
    do {
      if (rest[at] === '{') depth++;
      if (rest[at] === '}') depth--;
      at++;
    } while (depth > 0 && at < rest.length);
    rest = rest.slice(0, from) + rest.slice(at);
  }
}

/** Selectors with a part that is `:hover` or `:not(:hover)` alone, or of `*`. */
const everyElement = (css: string): string[] =>
  onTouch(css).match(/(?:^|[\s>+~,])\*?:(?:hover|not\(:hover\))[^{};]*\{/gm) ?? [];

test('no rule asks of every element whether the pointer is over it', () => {
  expect(everyElement('.a > :has(> b)\n    + :not(:hover)::before {}')).toHaveLength(1);
  expect(
    everyElement('.a:hover {} .b:not(:hover) {} @media (hover: hover) { .a > :hover {} }'),
  ).toEqual([]);
  expect(everyElement(APP_CSS)).toEqual([]);
});
