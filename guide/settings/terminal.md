---
title: "Settings: Terminal"
summary: The terminals of the Sessions page. Changes reach open terminals at once.
section: Settings
order: 1703
keywords: [terminal, settings, preferences, options, terminal font, terminal colours, bigger terminal text, font, custom font, font size, line height, cursor, blinking cursor, scrollback, colours]
---

Open **Settings** (at the foot of the sidebar), choose **Terminal** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Font** (`terminalFont`): A font missing on this computer falls back to the system’s monospace font. Custom uses the name below. Default: "System monospace". Takes "System monospace", "SF Mono", "Menlo", "JetBrains Mono", "Fira Code", "Cascadia Code", "Source Code Pro", "IBM Plex Mono", "Custom".
- **Custom font** (`terminalFontName`): The name of a monospace font installed on this computer, used when Font is Custom. Default: empty.
- **Font size** (`terminalFontSize`): In pixels; a phone shows it one pixel smaller. Default: 13 px. Takes 9 to 24 px.
- **Line height** (`terminalLineHeight`): The height of a line, as a multiple of the font size. Default: 1.15. Takes 1 to 2.
- **Cursor** (`terminalCursor`): The shape of the cursor where you type. Default: "Block". Takes "Block", "Bar", "Underline".
- **Blinking cursor** (`terminalCursorBlink`): The cursor blinks while the terminal has the keys. Default: on.
- **Scrollback** (`terminalScrollback`): Lines a terminal keeps above its screen to scroll back to. Default: 10000 lines. Takes 1000 to 100000 lines.
- **Colours** (`terminalTheme`): The app’s own light or dark, or a theme of its own that stays the same in both. Default: "Same as the app". Takes "Same as the app", "Paper", "Graphite", "Midnight".
