---
title: The terminal view and its keys
summary: Use Claude Code itself in a session's terminal, its keys, selecting and copying, and leaving it.
section: The terminal view
order: 410
keywords: [terminal, keys, keyboard, shortcuts, new line, shift enter, copy, paste, select, leave terminal, ctrl+\, full window, xterm, fullscreen, mouse]
---

The **Terminal** view is the session's Claude Code, exactly as in a terminal window. It keeps running when you close the browser; switching to **Chat** (T) does not stop it.

## Keys

Each key goes to Claude Code as a terminal sends it. Besides that:

| Key | Does |
|---|---|
| Shift+Enter (or Option+Enter, Ctrl+J) | A new line |
| Ctrl+Enter, or Ctrl+X Ctrl+S | Sends queued messages now |
| ⌘← ⌘→ ⌘⌫ (Mac) | Start or end of the line; delete back to its start |
| Ctrl+\ | Leaves the terminal, so the page's own keys work again |

Ctrl+Z is not sent: nothing could bring a suspended Claude Code back. Option types characters (π, ∫) rather than acting as Alt. The browser and macOS keep a few keys for themselves.

## Select and copy

- Select with the mouse and copy with ⌘C (Ctrl+C elsewhere): you get Claude's text clean, without the borders and markers the terminal draws, a quote without its `>` marks.
- ⌘⇧C copies the selection exactly as the screen shows it. The bar's menu can make that the default (**Selections copy as shown**).
- When Claude Code takes the mouse (its fullscreen view), a plain drag selects inside Claude Code; hold Shift (or ⌥ on a Mac) while dragging to select in the terminal.
- In the bar's menu, **Copy**: **Last reply** (⌘⇧L, or y off the terminal) copies Claude's last reply as Markdown; **From a reply** (⌘⇧X, or c) copies one quote, code block, table or list of it.

## The bar

Above the terminal: the session's title and state (while it works, for how long), its cache and context, how many heavy slots are held, the view switch and its menu with every action. **Full window** in the menu (f) gives the terminal the whole window; **Leave full window** goes back. With the keyboard the bar is one stop: Tab reaches it, ← and → move between its buttons (Home and End to the first and the last), and the next Tab leaves it.

## Look

Font, size, cursor, scrollback and colours are in Settings, **Terminal**; changes reach open terminals at once ([Settings: Terminal](../settings/terminal.md)).

## A phone

A phone shows the same screen, at the Mac's size, with a row of keys a phone's keyboard lacks (**Esc**, **Tab**, **Ctrl**, the arrows, **Enter**, **More keys**). It never changes the Mac's terminal size unless you choose **Fit to this phone**, which lasts until you choose **Back to the Mac’s size**, leave the terminal, or someone types or resizes it at the Mac ([Vitrine on a phone](../remote/vitrine-on-a-phone.md)).

From a terminal on the Mac: `vitrine session attach <id>` shows a session here; Ctrl+\ detaches.
