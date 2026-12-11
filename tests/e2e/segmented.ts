// Where a segmented control's pill lies (app.css `.segmented`), measured in the page: whichever
// pseudo-element draws it, copied onto a probe with the same computed box and translate.
import type { Locator } from '@playwright/test';

/**
 * "ok" when the pill lies on the chosen segment (to 1 px), 3 px inside the track at its top and
 * bottom and inside it at both ends; "hidden" when no pill is drawn; else the numbers.
 */
export const pillOnChosen = (group: Locator) =>
  group.evaluate((g) => {
    const on = [...g.children].find((c) => c.getAttribute('aria-checked') === 'true');
    const drawn = (el: Element | undefined) => {
      if (!el || getComputedStyle(el).display === 'none') return null;
      const s = getComputedStyle(el, '::before');
      return s.content === 'none' || s.display === 'none' || s.opacity === '0' ? null : s;
    };
    const host = drawn(g) ? g : drawn(on) ? on : null;
    const style = host ? drawn(host) : null;
    if (!host || !style) return 'hidden';
    const probe = document.createElement('div');
    probe.style.cssText = `position:absolute;left:${style.left};top:${style.top};width:${style.width};height:${style.height};translate:${style.translate};transition:none`;
    host.append(probe);
    const p = probe.getBoundingClientRect();
    probe.remove();
    const t = g.getBoundingClientRect();
    const seg = on?.getBoundingClientRect();
    if (!seg) return 'no segment chosen';
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    const fits =
      near(p.left, seg.left) &&
      near(p.right, seg.right) &&
      near(p.top - t.top, 3) &&
      near(t.bottom - p.bottom, 3) &&
      p.left - t.left >= 2 &&
      t.right - p.right >= 2;
    const r = (n: number) => Math.round(n);
    return fits
      ? 'ok'
      : `pill ${r(p.left - t.left)}..${r(p.right - t.left)} x ${r(p.top - t.top)}..${r(p.bottom - t.top)}, segment ${r(seg.left - t.left)}..${r(seg.right - t.left)}, track 0..${r(t.width)} x 0..${r(t.height)}`;
  });
