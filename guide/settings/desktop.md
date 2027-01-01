---
title: "Settings: Desktop app"
summary: Used by Vitrine’s own app on this computer (its window, its icon in the menu bar or the tray, the needs-you panel, the programs it opens a session’s folder in and its start at login), wherever you change them.
section: Settings
order: 1718
keywords: [desktop app, settings, preferences, options, shortcut for the needs-you panel, shortcut for quick capture, quick capture, change shortcut, hotkey, keys, editor, terminal, default editor, start at login, open at login, autostart, launch at startup]
---

Open **Settings** (at the foot of the sidebar), choose **Desktop app**, or type a setting's name in **Search settings**. From a terminal: `vitrine settings set <key> <value>`.

- **Shortcut for the needs-you panel** (`panelShortcut`): Shows and hides the panel from any program while the desktop app runs. Click the field and press the new combination: two or more of Ctrl, Option (Alt), Shift and Command (Super), and one key. For F1 to F12, one of them other than Shift is enough. Escape keeps the one there; Backspace or **Reset** goes back to the default. Default: Ctrl+Option+Space (Ctrl+Alt+Space on Linux). Takes a letter, a digit, F1 to F12, Space, Enter, an arrow key, Home, End, PageUp or PageDown as its key. Only on the Mac. Only you change it.
- **Shortcut for quick capture** (`captureShortcut`): Shows and hides a small box for a prompt from any program while the desktop app runs. Click the field and press the new combination, as for the needs-you panel; the two cannot be the same. Default: Ctrl+Option+N (Ctrl+Alt+N on Linux). Takes the same keys. Only on the Mac. Only you change it.
- **Quick capture sends to** (`captureTarget`): Where the prompt goes unless you choose otherwise in the box: the Master, or a new session in the folder used last. While the Master is off it goes to a new session. Default: the Master. Only on the Mac. Only you change it.
- **Editor** (`editorProgram`): What the desktop app opens a session's folder, or a file it changed, in. The app offers the editors it finds on this computer; one that is not there counts as the first found. Default: the first found. Only on the Mac. Only you change it.
- **Terminal** (`terminalProgram`): What it opens a session's folder in with "Open in terminal". Default: the system's own. Only on the Mac. Only you change it.
- **Start at login** (`openAtLogin`): The desktop app starts when you log in, with its number in the menu bar and no window. It has to run once after you change this. Default: off. Only on the Mac. Only you change it.

Under them, **What sessions may do here** lists what you let sessions open on this computer without asking, each with **Remove**, and **What sessions asked for** shows everything they asked for ([Let a session open something for you](../start/the-desktop-app.md)).

Its notifications: [Settings: Notifications](notifications.md).

Related: [Open Vitrine in its own window](../start/the-desktop-app.md).
