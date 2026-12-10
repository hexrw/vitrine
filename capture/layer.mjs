// What a recording draws inside the page: a mark where each press lands, a ring
// around a field being typed into, key caps for keys that matter, callouts, and
// (without the band) the caption. `pageLayer` runs as an init script in every
// page and frame of a recording, so it must stay self-contained: Playwright
// sends its source text, not its closure.
//
// Everything sits in a closed shadow root on one <vitrine-layer> element under
// <html>, shown in the top layer, with pointer-events off: page selectors,
// Playwright's locators and hit-target checks never see it, it takes no space in
// the page's layout, and the page's CSS cannot reach it. Built with DOM and
// CSSOM calls only, so a strict Content-Security-Policy or Trusted Types leave it
// working. Every handler swallows its own errors: the layer must never break a
// page or a script.
export function pageLayer(config) {
  if (window.__vitrineLayer) return;
  const top = window.top === window;
  const ACCENT = '#0a84ff';
  const AMBER = '#ff9f0a';
  const RED = '#ff3b30';
  const INK = '#1c1c1e';
  const FONT =
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || '');

  const CSS = `
    * { box-sizing: border-box; }
    .ripple { position: absolute; width: 48px; height: 48px; margin: -24px 0 0 -24px; border-radius: 50%;
      border: 3px solid var(--c); box-shadow: 0 0 0 1.5px rgb(255 255 255 / .9), inset 0 0 0 1.5px rgb(255 255 255 / .9);
      animation: v-ripple 600ms cubic-bezier(.2, .7, .3, 1) forwards; }
    .ripple.late { animation-delay: 120ms; opacity: 0; }
    .dot { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%; background: var(--c);
      box-shadow: 0 0 0 2px #fff, 0 1px 5px rgb(0 0 0 / .35); animation: v-dot 800ms ease-out forwards; }
    .box { position: absolute; border-radius: 6px; outline: 2px solid ${ACCENT}; outline-offset: 2px;
      background: rgb(10 132 255 / .08); animation: v-fade 800ms ease-in forwards; }
    .ring { position: absolute; border-radius: 6px; box-shadow: 0 0 0 2px ${ACCENT}, 0 0 0 6px rgb(10 132 255 / .22);
      transition: opacity 300ms ease; }
    .chip { position: absolute; display: flex; gap: 4px; align-items: center; padding: 4px; border-radius: 9px;
      background: rgb(28 28 30 / .92); color: #f5f5f7; font: 600 13px/1 ${FONT}; white-space: nowrap;
      box-shadow: 0 0 0 1px rgb(255 255 255 / .14), 0 6px 18px rgb(0 0 0 / .28); animation: v-chip 1200ms ease forwards; }
    .key { display: inline-block; min-width: 24px; padding: 5px 7px 6px; border-radius: 6px; text-align: center;
      background: linear-gradient(#3a3a3c, #2c2c2e); box-shadow: inset 0 -2px 0 rgb(0 0 0 / .45), 0 0 0 1px rgb(255 255 255 / .2); }
    .count { padding: 0 4px 0 2px; color: #c7c7cc; }
    .mouse { display: block; width: 14px; height: 20px; }
    .caption { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); max-width: 80%; padding: 8px 16px;
      border-radius: 10px; background: rgb(28 28 30 / .9); color: #f5f5f7; font: 600 15px/1.35 ${FONT};
      text-align: center; box-shadow: 0 4px 18px rgb(0 0 0 / .3); }
    .pointer { position: absolute; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%;
      background: rgb(10 132 255 / .45); border: 2px solid #fff; box-shadow: 0 0 0 1px rgb(0 0 0 / .3);
      transition: left 160ms ease-out, top 160ms ease-out; }
    .callout { position: absolute; inset: 0; --tone: ${ACCENT}; --tone-ink: #409cff; }
    .callout.issue { --tone: ${RED}; --tone-ink: #ff6961; }
    .callout .card, .callout .arrow, .callout .stack { animation: v-in 160ms ease-out both; }
    .cut { position: absolute; border-radius: 10px; box-shadow: 0 0 0 2px var(--tone), 0 0 0 4px rgb(255 255 255 / .85),
      0 0 0 200vmax rgb(0 0 0 / .6); }
    .mark { position: absolute; border-radius: 5px; box-shadow: 0 0 0 2.5px var(--tone), 0 0 0 4px rgb(255 255 255 / .9); }
    .card { position: absolute; width: max-content; max-width: min(380px, calc(100% - 24px)); padding: 12px 16px;
      border-radius: 12px; background: ${INK}; color: #f5f5f7; font: 500 16px/1.4 ${FONT}; letter-spacing: -.005em;
      box-shadow: 0 0 0 1px rgb(255 255 255 / .12), 0 14px 36px rgb(0 0 0 / .38); overflow-wrap: anywhere; }
    .title { color: var(--tone-ink); font-weight: 650; font-size: 17px; }
    .title + .body { margin-top: 4px; }
    .body { white-space: pre-line; color: #e5e5ea; }
    .arrow { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; background: ${INK}; transform: rotate(45deg); }
    .stack { position: absolute; display: flex; flex-direction: column; border-radius: 12px; overflow: hidden;
      box-shadow: 0 0 0 2px var(--tone), 0 0 0 4px rgb(255 255 255 / .85), 0 20px 48px rgb(0 0 0 / .5); }
    .lens { position: relative; align-self: center; background: #fff; }
    .lens canvas { display: block; }
    .stack .card { position: static; width: auto; max-width: none; border-radius: 0; box-shadow: none;
      border-top: 3px solid var(--tone); padding: 14px 18px; font-size: 17px; }
    .stack .title { font-size: 18px; }
    @keyframes v-ripple { from { transform: scale(.2); opacity: 1; } to { transform: scale(1); opacity: 0; } }
    @keyframes v-dot { 0%, 50% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(.6); } }
    @keyframes v-fade { 0%, 45% { opacity: 1; } 100% { opacity: 0; } }
    @keyframes v-chip { 0% { opacity: 0; transform: translateY(4px); } 12%, 75% { opacity: 1; transform: none; } 100% { opacity: 0; } }
    @keyframes v-in { from { opacity: 0; } to { opacity: 1; } }
  `;

  let host = null;
  let root = null;
  let hidden = false;

  const report = (event) => {
    try {
      if (typeof window.__vitrineMark === 'function') window.__vitrineMark(event).catch(() => {});
    } catch {
      // the page removed the binding: the marks still show
    }
  };

  const el = (tag, cls, parent) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (parent) parent.appendChild(node);
    return node;
  };

  const later = (node, ms) => setTimeout(() => node.remove(), ms);

  // Back on top of the top layer when a modal dialog or another popover opened after it.
  const raise = () => {
    if (!host.matches(':popover-open')) return;
    for (const other of document.querySelectorAll(':popover-open, :modal')) {
      if (other !== host) {
        host.hidePopover();
        host.showPopover();
        return;
      }
    }
  };

  // The layer, made on first use so a page nobody touches is left as it was.
  function ensure() {
    try {
      if (host?.isConnected) {
        raise();
        return root;
      }
      const html = document.documentElement;
      if (!html) return null;
      host = document.createElement('vitrine-layer');
      host.setAttribute('aria-hidden', 'true');
      const style = host.style;
      style.setProperty('all', 'initial', 'important');
      for (const [name, value] of [
        ['position', 'fixed'],
        ['inset', '0'],
        ['width', '100%'],
        ['height', '100%'],
        ['max-width', 'none'],
        ['max-height', 'none'],
        ['margin', '0'],
        ['padding', '0'],
        ['border', '0'],
        ['background', 'transparent'],
        ['overflow', 'visible'],
        ['display', 'block'],
        ['pointer-events', 'none'],
        ['user-select', 'none'],
        ['z-index', '2147483647'],
        ['contain', 'strict'],
        ['direction', 'ltr'],
        ['visibility', hidden ? 'hidden' : 'visible'],
      ]) {
        style.setProperty(name, value, 'important');
      }
      if ('popover' in host) host.popover = 'manual';
      root = host.attachShadow({ mode: 'closed' });
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(CSS);
        root.adoptedStyleSheets = [sheet];
      } catch {
        el('style', null, root).textContent = CSS;
      }
      html.appendChild(host);
      if ('popover' in host) host.showPopover();
      return root;
    } catch {
      return root;
    }
  }

  const TEXT_INPUT = /^(?:text|search|email|url|tel|password|number|date|datetime-local|month|week|time)$/;
  const isTextEntry = (node) =>
    !!node &&
    ((node.tagName === 'INPUT' && TEXT_INPUT.test(node.type || 'text')) ||
      node.tagName === 'TEXTAREA' ||
      node.tagName === 'SELECT' ||
      node.isContentEditable === true);
  const CONTROL =
    'button, a[href], input, select, textarea, summary, label, [role=button], [role=link], [role=menuitem], ' +
    '[role=menuitemcheckbox], [role=menuitemradio], [role=tab], [role=option], [role=checkbox], [role=radio], ' +
    '[role=switch], [role=treeitem], [role=gridcell], [contenteditable=""], [contenteditable=true]';
  const ACTIVATES =
    'button, a[href], summary, input[type=checkbox], input[type=radio], input[type=button], input[type=submit], ' +
    'input[type=reset], [role=button], [role=link], [role=menuitem], [role=tab], [role=option], [role=checkbox], ' +
    '[role=radio], [role=switch]';

  // The element an event really started on, inside open shadow roots too.
  const origin = (event) => {
    const path = event.composedPath ? event.composedPath() : [];
    const first = path.find((n) => n && n.nodeType === 1);
    return first || event.target;
  };

  const control = (node) => (node?.closest ? node.closest(CONTROL) || node : node);

  // Rectangles bigger than most of the window (a page-wide container) are not worth a box.
  const boxOf = (node) => {
    if (!node?.getBoundingClientRect || node === document.body || node === document.documentElement) return null;
    const r = node.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    if (r.width * r.height > innerWidth * innerHeight * 0.4) return null;
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };

  const place = (node, box) => {
    node.style.left = `${box.x}px`;
    node.style.top = `${box.y}px`;
    node.style.width = `${box.width}px`;
    node.style.height = `${box.height}px`;
  };

  // An outline that fades on the element pressed, following it while it moves and
  // gone with it when a page's own navigation takes it away.
  const flashBox = (layer, box, element) => {
    if (!box) return;
    const node = el('div', 'box', layer);
    place(node, box);
    const until = Date.now() + 900;
    const follow = () => {
      if (!node.isConnected) return;
      if (Date.now() > until || !element.isConnected) {
        node.remove();
        return;
      }
      const r = element.getBoundingClientRect();
      place(node, { x: r.left, y: r.top, width: r.width, height: r.height });
      requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
    later(node, 950);
  };

  const press = (layer, x, y, color, twice) => {
    const set = (node) => {
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      node.style.setProperty('--c', color);
      return node;
    };
    later(set(el('div', 'ripple', layer)), 800);
    if (twice) later(set(el('div', 'ripple late', layer)), 900);
    later(set(el('div', 'dot', layer)), 900);
  };

  // A small mouse with the pressed button filled: right-click and double-click marks.
  const mouseIcon = (button) => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 14 20');
    svg.setAttribute('class', 'mouse');
    const shape = (d, fill) => {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', fill);
      path.setAttribute('stroke', '#f5f5f7');
      path.setAttribute('stroke-width', '1.3');
      svg.appendChild(path);
    };
    shape('M1 8h12v5a6 6 0 0 1-12 0z', 'none');
    shape('M1 8V7a6 6 0 0 1 6-6v7z', button === 'left' ? ACCENT : 'none');
    shape('M7 1a6 6 0 0 1 6 6v1H7z', button === 'right' ? AMBER : 'none');
    return svg;
  };

  const clampTo = (value, low, high) => Math.max(low, Math.min(high, value));

  const chipAt = (chip, x, y) => {
    const w = chip.offsetWidth;
    const h = chip.offsetHeight;
    chip.style.left = `${clampTo(x, 6, innerWidth - w - 6)}px`;
    chip.style.top = `${clampTo(y, 6, innerHeight - h - 6)}px`;
  };

  let last = null; // the last press in this frame, where key caps go when nothing has focus

  function onPointerDown(event) {
    if (!event.isTrusted || !config.marks) return;
    const layer = ensure();
    if (!layer) return;
    const x = event.clientX;
    const y = event.clientY;
    last = { x, y };
    const right = event.button === 2;
    press(layer, x, y, right ? AMBER : ACCENT, false);
    const pressed = control(origin(event));
    const box = boxOf(pressed);
    flashBox(layer, box, pressed);
    if (right) {
      const chip = el('div', 'chip', layer);
      chip.appendChild(mouseIcon('right'));
      chipAt(chip, x + 16, y + 14);
      later(chip, 1300);
    }
    report({ type: right ? 'right' : 'press', x, y, box });
  }

  function onDoubleClick(event) {
    if (!event.isTrusted || !config.marks) return;
    const layer = ensure();
    if (!layer) return;
    press(layer, event.clientX, event.clientY, ACCENT, true);
    const chip = el('div', 'chip', layer);
    chip.appendChild(mouseIcon('left'));
    el('span', 'count', chip).textContent = '×2';
    chipAt(chip, event.clientX + 16, event.clientY + 14);
    later(chip, 1300);
    report({ type: 'double', x: event.clientX, y: event.clientY });
  }

  const KEY_NAMES = {
    Enter: '↵ Enter',
    Escape: 'Esc',
    Tab: 'Tab',
    ' ': 'Space',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Backspace: '⌫',
    Delete: 'Del',
    PageUp: 'Page Up',
    PageDown: 'Page Down',
    Home: 'Home',
    End: 'End',
  };
  const EDITING = new Set(['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Home', 'End', ' ']);
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'AltGraph']);

  // The key caps worth showing for this key press, or null for ordinary typing.
  function capsFor(event, typing) {
    if (MODIFIERS.has(event.key)) return null;
    const shortcut = event.ctrlKey || event.metaKey || event.altKey;
    const named = Object.hasOwn(KEY_NAMES, event.key) || /^F\d{1,2}$/.test(event.key);
    if (!shortcut && (!named || (typing && EDITING.has(event.key)))) return null;
    const caps = [];
    if (event.ctrlKey) caps.push(mac ? '⌃' : 'Ctrl');
    if (event.altKey) caps.push(mac ? '⌥' : 'Alt');
    if (event.shiftKey && (shortcut || named)) caps.push(mac ? '⇧' : 'Shift');
    if (event.metaKey) caps.push(mac ? '⌘' : 'Meta');
    const key = KEY_NAMES[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key);
    caps.push(key);
    return caps;
  }

  let lastChip = null;

  function onKeyDown(event) {
    if (!event.isTrusted || !config.marks || event.repeat) return;
    const target = origin(event);
    const typing = isTextEntry(target);
    const caps = capsFor(event, typing);
    if (!caps) return;
    const layer = ensure();
    if (!layer) return;
    const combo = caps.join('+');
    const box = boxOf(target);
    if ((event.key === 'Enter' || event.key === ' ') && !typing && target.closest?.(ACTIVATES)) {
      const activated = boxOf(target.closest(ACTIVATES));
      flashBox(layer, activated, target.closest(ACTIVATES));
      if (activated) {
        press(layer, activated.x + activated.width / 2, activated.y + activated.height / 2, ACCENT, false);
      }
      report({ type: 'activate', key: event.key, box: activated });
    }
    const now = Date.now();
    let chip;
    if (lastChip && lastChip.combo === combo && now - lastChip.at < 900 && lastChip.node.isConnected) {
      chip = lastChip.node;
      lastChip.count += 1;
      chip.querySelector('.count')?.remove();
      el('span', 'count', chip).textContent = `×${lastChip.count}`;
      chip.style.animation = 'none';
      void chip.offsetWidth;
      chip.style.animation = '';
      clearTimeout(lastChip.timer);
    } else {
      lastChip?.node.remove();
      chip = el('div', 'chip', layer);
      for (const cap of caps) el('span', 'key', chip).textContent = cap;
      lastChip = { combo, node: chip, count: 1, at: now };
      if (box) chipAt(chip, box.x, box.y + box.height + 8);
      else if (last) chipAt(chip, last.x + 18, last.y + 18);
      else chipAt(chip, (innerWidth - chip.offsetWidth) / 2, innerHeight - chip.offsetHeight - 24);
    }
    lastChip.at = now;
    lastChip.timer = setTimeout(() => chip.remove(), 1300);
    report({ type: 'key', key: combo, box });
  }

  // A ring around the field text is going into, kept on it while it moves, gone a
  // moment after the typing stops or when the field loses focus.
  let typed = null;

  function follow() {
    if (!typed) return;
    const r = typed.field.getBoundingClientRect();
    place(typed.ring, { x: r.left, y: r.top, width: r.width, height: r.height });
    if (Date.now() - typed.at > 1400 || !typed.field.isConnected) {
      endTyping();
      return;
    }
    requestAnimationFrame(follow);
  }

  function endTyping() {
    if (!typed) return;
    const { ring } = typed;
    typed = null;
    ring.style.opacity = '0';
    later(ring, 350);
  }

  function onInput(event) {
    if (!event.isTrusted || !config.marks) return;
    const field = origin(event);
    if (!isTextEntry(field)) return;
    const layer = ensure();
    if (!layer) return;
    if (typed && typed.field !== field) endTyping();
    if (!typed) {
      typed = { field, ring: el('div', 'ring', layer), at: Date.now() };
      report({ type: 'type', box: boxOf(field) });
      requestAnimationFrame(follow);
    }
    typed.at = Date.now();
    follow();
  }

  function onFocusOut(event) {
    if (typed && origin(event) === typed.field) endTyping();
  }

  let pointer = null;

  function onPointerMove(event) {
    if (!event.isTrusted) return;
    const layer = ensure();
    if (!layer) return;
    pointer ??= el('div', 'pointer', layer);
    pointer.style.left = `${event.clientX}px`;
    pointer.style.top = `${event.clientY}px`;
  }

  const guard =
    (handler) =>
    (...args) => {
      try {
        handler(...args);
      } catch {
        // never in the page's way
      }
    };

  window.addEventListener('pointerdown', guard(onPointerDown), true);
  window.addEventListener('dblclick', guard(onDoubleClick), true);
  window.addEventListener('keydown', guard(onKeyDown), true);
  window.addEventListener('input', guard(onInput), true);
  window.addEventListener('focusout', guard(onFocusOut), true);
  if (top && config.pointer) window.addEventListener('pointermove', guard(onPointerMove), true);

  let caption = null;
  function setCaption(text) {
    const layer = ensure();
    if (!layer) return;
    caption ??= el('div', 'caption', layer);
    caption.textContent = text || '';
    caption.style.display = text ? 'block' : 'none';
  }

  let callout = null;

  const rectOf = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };

  // The card: a title in the callout's tone, then the text, a line per line.
  function cardIn(parent, spec) {
    const card = el('div', 'card', parent);
    if (spec.title) el('div', 'title', card).textContent = spec.title;
    if (spec.text) el('div', 'body', card).textContent = spec.text;
    return card;
  }

  // A popup about a spot of the window, the rest dimmed and the spot cut out. With an
  // image of the spot (taken by the recorder, magnified) it is a close-up: the spot
  // enlarged, its targets outlined, the card attached under it, placed next to the spot
  // where there is room. Without one the card points at the spot itself.
  async function showCallout(spec) {
    const layer = ensure();
    if (!layer) return null;
    if (callout) {
      callout.remove();
      callout = null;
    }
    const group = el('div', 'callout', layer);
    if (spec.tone === 'issue') group.classList.add('issue');
    const pad = 6;
    const r = spec.region;
    const cut = { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
    place(el('div', 'cut', group), cut);
    const gap = 16;
    const margin = 12;
    if (spec.image) {
      const bytes = Uint8Array.from(atob(spec.image), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const zoom = spec.zoom;
      const stack = el('div', 'stack', group);
      const lens = el('div', 'lens', stack);
      const canvas = el('canvas', null, lens);
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      const w = Math.round(r.width * zoom);
      const h = Math.round(r.height * zoom);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      for (const t of spec.targets) {
        place(el('div', 'mark', lens), {
          x: (t.x - r.x) * zoom - 3,
          y: (t.y - r.y) * zoom - 3,
          width: t.width * zoom + 6,
          height: t.height * zoom + 6,
        });
      }
      if (spec.title || spec.text) cardIn(stack, spec);
      stack.style.width = `${Math.max(w, Math.min(340, innerWidth - margin * 2))}px`;
      const sw = stack.offsetWidth;
      const sh = stack.offsetHeight;
      const below = innerHeight - (cut.y + cut.height) - gap - margin;
      const above = cut.y - gap - margin;
      let y;
      if (spec.placement !== 'top' && below >= sh) y = cut.y + cut.height + gap;
      else if (spec.placement !== 'bottom' && above >= sh) y = cut.y - gap - sh;
      else if (below >= sh) y = cut.y + cut.height + gap;
      else y = (innerHeight - sh) / 2;
      const x = clampTo(cut.x + cut.width / 2 - sw / 2, margin, innerWidth - sw - margin);
      stack.style.left = `${x}px`;
      stack.style.top = `${clampTo(y, margin, Math.max(margin, innerHeight - sh - margin))}px`;
      callout = group;
      return { mode: 'close-up', popup: rectOf(stack), lens: rectOf(lens) };
    }
    if (spec.targets.length > 1) {
      for (const t of spec.targets) {
        place(el('div', 'mark', group), { x: t.x - 3, y: t.y - 3, width: t.width + 6, height: t.height + 6 });
      }
    }
    const card = cardIn(group, spec);
    const arrow = el('div', 'arrow', group);
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    const room = {
      bottom: innerHeight - (cut.y + cut.height) - gap - h,
      top: cut.y - gap - h,
      right: innerWidth - (cut.x + cut.width) - gap - w,
      left: cut.x - gap - w,
    };
    const order = ['bottom', 'top', 'right', 'left'];
    let side = spec.placement && order.includes(spec.placement) ? spec.placement : null;
    if (!side || room[side] < 8) side = order.find((s) => room[s] >= 8) ?? 'bottom';
    const cx = cut.x + cut.width / 2;
    const cy = cut.y + cut.height / 2;
    let left;
    let topY;
    if (side === 'bottom' || side === 'top') {
      left = clampTo(cx - w / 2, margin, innerWidth - w - margin);
      topY = side === 'bottom' ? cut.y + cut.height + gap : cut.y - gap - h;
      topY = clampTo(topY, margin, innerHeight - h - margin);
      arrow.style.left = `${clampTo(cx, left + 18, left + w - 18)}px`;
      arrow.style.top = `${side === 'bottom' ? topY : topY + h}px`;
    } else {
      topY = clampTo(cy - h / 2, margin, innerHeight - h - margin);
      left = side === 'right' ? cut.x + cut.width + gap : cut.x - gap - w;
      arrow.style.top = `${clampTo(cy, topY + 18, topY + h - 18)}px`;
      arrow.style.left = `${side === 'right' ? left : left + w}px`;
    }
    card.style.left = `${left}px`;
    card.style.top = `${topY}px`;
    callout = group;
    return { mode: 'in place', popup: rectOf(card), lens: null };
  }

  // The dim comes and goes at once: a fade would change every pixel of several frames,
  // and those frames are most of what a video with callouts weighs.
  function hideCallout() {
    if (!callout) return;
    callout.remove();
    callout = null;
  }

  const api = {
    caption: (text) => guard(setCaption)(text),
    callout: async (spec) => {
      try {
        if (!spec) {
          hideCallout();
          return null;
        }
        return await showCallout(spec);
      } catch {
        return null;
      }
    },
    hide: (value) => {
      hidden = !!value;
      if (host) host.style.setProperty('visibility', hidden ? 'hidden' : 'visible', 'important');
    },
  };
  Object.defineProperty(window, '__vitrineLayer', { value: api, enumerable: false });

  // Without the band the caption is drawn here; after a navigation it is asked for again.
  if (top && config.caption && typeof window.__vitrineCaption === 'function') {
    const restore = () =>
      window
        .__vitrineCaption()
        .then((text) => {
          if (text) setCaption(text);
        })
        .catch(() => {});
    if (document.documentElement) restore();
    else document.addEventListener('DOMContentLoaded', restore, { once: true });
  }
}
