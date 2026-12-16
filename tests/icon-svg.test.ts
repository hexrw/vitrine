import { describe, expect, test } from 'bun:test';
import { BODY_MAX, cleanBody } from '../src/core/icon-svg.ts';

describe('an icon body from outside is rebuilt from what is allowed, or refused', () => {
  test('the shapes the offered sets use come through as they were', () => {
    const body =
      '<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2"><path d="M8 2l1.9 1.9"/><circle cx="12" cy="12" r="3"/><rect width="8" height="4" x="8" y="2" rx="1"/></g>';
    expect(cleanBody(body)).toBe(body);
  });

  test('a local reference survives; a defs and use pair as Tabler draws them', () => {
    const body = '<defs><path id="a" d="M0 0h4"/></defs><use href="#a" fill="currentColor"/>';
    expect(cleanBody(body)).toBe(body);
    expect(cleanBody('<g clip-path="url(#c)"><path d="M1 1"/></g>')).toBe(
      '<g clip-path="url(#c)"><path d="M1 1"/></g>',
    );
  });

  test('a hostile icon is refused whole', () => {
    const hostile = [
      '<script>alert(1)</script>',
      '<path d="M0 0" onload="alert(1)"/>',
      '<path d="M0 0" ONCLICK="x()"/>',
      '<foreignObject><div>x</div></foreignObject>',
      '<image href="https://example.com/track.png"/>',
      '<use href="https://example.com/sprite.svg#a"/>',
      '<use xlink:href="javascript:alert(1)"/>',
      '<path fill="url(https://example.com/x)" d="M0 0"/>',
      '<path style="fill:url(https://example.com/x)" d="M0 0"/>',
      '<a href="https://example.com"><path d="M0 0"/></a>',
      '<animate attributeName="href" to="javascript:alert(1)"/>',
      '<!-- x --><path d="M0 0"/>',
      '<![CDATA[x]]>',
      '<path d="M0 0" fill="&#x6a;avascript:"/>',
      '<path d=M0/>',
      '<g><path d="M0 0"/>',
      '<path d="M0 0"/></g>',
      'text outside a tag',
      `<path d="${'M0 0'.repeat(BODY_MAX)}"/>`,
    ];
    for (const body of hostile) expect(cleanBody(body), body.slice(0, 60)).toBeNull();
  });

  test('attributes it has no use for are left out, not passed on', () => {
    expect(cleanBody('<path class="a" data-x="1" d="M0 0"/>')).toBe('<path d="M0 0"/>');
  });
});
