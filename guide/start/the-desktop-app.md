---
title: Open Vitrine in its own window
summary: Add the desktop app, a window of its own for Vitrine with an icon in the Dock or your launcher, instead of a browser tab.
section: Start here
order: 120
keywords: [desktop app, native app, mac app, linux app, own window, dock, launcher, without a browser, vitrine is not running, start vitrine, close window, quit]
since: 2026-12
---

The desktop app is a window onto the Vitrine that already runs on this computer. It shows the same pages as the browser, and you can use both at once. Your sessions do not depend on it: they keep running when you close or quit it.

## Add it

It is built on your own computer, so it needs Rust and, on a Mac, Apple's Command Line Tools.

1. In Vitrine's folder, run `./install.sh --desktop`. The first build takes several minutes.
2. If it says something is missing, run the command it prints for it, then `./install.sh --desktop` again. The rest of Vitrine is installed either way.
3. Open Vitrine from Applications, or from your launcher on Linux. It opens on **Sessions**.

Later updates with `./install.sh` keep the app up to date. Quit it and open it again to use the new one.

## Use it

- On a Mac, closing the window hides it. Click the icon in the Dock to bring it back. ⌘Q quits. On Linux, closing the window quits.
- ⌘R loads the page again, ⌘[ goes back and ⌘] goes forward (on a Mac).
- A link to another site opens in your browser. A download goes to your Downloads folder.
- A page a session made may show something from another site. The app leaves that part empty; open the page in your browser to see it.

## "Vitrine is not running"

The app shows this when nothing answers. Press "Start Vitrine". It opens by itself as soon as Vitrine answers, usually within a few seconds. If it does not, run `vitrine doctor` in a terminal ([Check Vitrine with vitrine doctor](../troubleshooting/vitrine-doctor.md)).

If the page says Vitrine is not installed as a service, it shows the two commands that install it ([Install, update or remove Vitrine](install-update-remove.md)).

The app does not start from inside a Claude Code session. Open it from the Dock or your launcher.

## Remove it

Delete the app as you delete any other; later updates leave it out. `vitrine uninstall` removes it together with the rest.

Related: [Start here](start-here.md).
