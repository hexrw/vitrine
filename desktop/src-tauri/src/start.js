// Runs before the page's own scripts, in the page itself and never in its frames.
(() => {
  // The page can tell that it is in the app, and which version.
  window.__VITRINE_DESKTOP__ = VERSION;

  // A link to another site opens in the default browser (new_window in rules.rs), but only
  // window.open asks for that on every platform: a plain link asks to load in place, and on a Mac
  // so does one with target=_blank. Those loads are refused (may_load), as the web view does not
  // say whether a load is a click or a frame of a session's page. So a click on such a link becomes
  // a window.open here, once the page's own handlers have run and left the click alone.
  const open = (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || link.hasAttribute('download') || event.button > 1) return;
    const { href, origin, protocol } = new URL(link.href, location.href);
    if (origin === location.origin || !['http:', 'https:', 'mailto:'].includes(protocol)) return;
    // On Linux the web view asks for these new windows itself.
    const asksItself = (link.target && link.target !== '_self') || event.button === 1 || event.ctrlKey;
    if (!ON_MAC && asksItself) return;
    setTimeout(() => {
      if (!event.defaultPrevented) window.open(href, '_blank', 'noopener');
    });
  };
  // On the way down, so that a handler that stops the click on its way up does not hide it.
  window.addEventListener('click', open, true);
  window.addEventListener('auxclick', open, true);
})();
