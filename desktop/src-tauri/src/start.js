// Runs before the page's own scripts, in the page itself and never in its frames.
(() => {
  // The page can tell that it is in the app, and which version.
  window.__VITRINE_DESKTOP__ = VERSION;
  // The command that hides a small window (the panel, quick capture); null in the main window.
  const hides = SMALL_HIDES;

  // A link to another site opens in the default browser (new_window in rules.rs), but only
  // window.open asks for that on every platform: a plain link asks to load in place, and on a Mac
  // so does one with target=_blank. Those loads are refused (may_load), as the web view does not
  // say whether a load is a click or a frame of a session's page. So a click on such a link becomes
  // a window.open here, once the page's own handlers have run and left the click alone.
  // So does what a session wrote and the server only hands out, a stored page above all: it is no
  // page of Vitrine's, and the main window shows no other (is_install). A download stays one.
  const wrote = (path) => {
    let read = path;
    try {
      read = decodeURIComponent(path);
    } catch {}
    return /^\/+(files|api)(\/|$)/.test(read);
  };
  const open = (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || link.hasAttribute('download') || event.button > 1) return;
    const { href, origin, protocol, pathname } = new URL(link.href, location.href);
    if (hides && origin === location.origin && pathname !== location.pathname) {
      // A small window shows its one page (small_may_load): any other page of Vitrine opens in
      // the main window. The page's own router leaves a click alone that is dealt with.
      event.preventDefault();
      window.open(href, '_blank', 'noopener');
      return;
    }
    const ours = origin === location.origin && !wrote(pathname);
    if (ours || !['http:', 'https:', 'mailto:'].includes(protocol)) return;
    // On Linux the web view itself asks for the new window a link's target names. For a middle click
    // or one with Ctrl it asks to load in place, as for a plain one.
    const asksItself = link.target && link.target !== '_self';
    if (!ON_MAC && asksItself) return;
    setTimeout(() => {
      if (!event.defaultPrevented) window.open(href, '_blank', 'noopener');
    });
  };
  // On the way down, so that a handler that stops the click on its way up does not hide it.
  window.addEventListener('click', open, true);
  window.addEventListener('auxclick', open, true);

  // What the main window's page may ask of the app, all of it. New session's folder: the page's
  // Choose… asks for the system's dialog, and gets the path the person chose there or null
  // (folder.rs). The app's notifications: how the system stands to them, and Settings' Turn on, which
  // has the system ask the person (notifying.rs). These take no argument, and what the page passes is
  // not handed on. Then the person's Open in … (system/): which editors and terminals are here, and a
  // session's folder or a file in it opened. The page names the session, one of three places and a
  // path from the session's folder; which folder and which program is not the page's to say. Last, a
  // drop (drops.rs): the app says `vitrine-dropped` on the window with the place, and the page asks
  // what was dropped, once, and for the content of a file of it. A page the server sandboxed has none
  // of it: its scripts are a session's. The app refuses such a page too (is_main_page).
  if (!hides && window.origin === location.origin) {
    const ask = (command) => () => window.__TAURI_INTERNALS__.invoke(command);
    const tell = (command, given) => window.__TAURI_INTERNALS__.invoke(command, given);
    window.__VITRINE_DESKTOP_BRIDGE__ = Object.freeze({
      chooseFolder: ask('choose_folder'),
      noticesState: ask('notices_state'),
      askNotices: ask('ask_notices'),
      programs: ask('programs'),
      openSessionFolder: (session, place) =>
        tell('open_session_folder', { session: `${session}`, place: `${place}` }),
      showSessionFile: (session, file, place) =>
        tell('show_session_file', { session: `${session}`, file: `${file}`, place: `${place}` }),
      droppedFiles: ask('dropped_files'),
      readDropped: (drop, n) => tell('read_dropped', { drop: Number(drop), n: Number(n) }),
    });
  }

  // Escape in a small window, or a prompt sent from the capture window: its page says so with this
  // event, and the app hides the window and gives the keyboard back. The one command such a page may
  // call.
  if (hides) {
    window.addEventListener('vitrine-panel-hide', () => {
      window.__TAURI_INTERNALS__.invoke(hides).catch(() => {});
    });
  }
})();
