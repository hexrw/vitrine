# Vitrine's user guide

This folder is the guide for the people who use Vitrine: one task per page, in the words the app shows. It is kept apart from `docs/`, which is for the people who work on Vitrine's code. Documentation pages will be built from this folder later; there is no build step yet.

The helper and the master read it too: their `search_guide` and `read_guide` tools search and read these pages, and both agents are told what the guide covers (`docs/guide.md` says how). `vitrine guide <words>` runs the same search in a terminal, and the app's Guide page shows the pages with it.

## Layout

One topic per Markdown file, grouped in a sub-folder per area (`remote/`, `sessions/`, `settings/`). A page's id is its path without `.md`, such as `remote/pair-a-device`. This README is not a page.

## Front matter

Every page starts with it:

```markdown
---
title: Pair a phone or another device
summary: Pair a phone, a tablet or another computer with this Mac so it can use your sessions.
section: Remote access
order: 820
keywords: [pair, connect phone, link device, QR, code, iPhone]
since: 2026-12
---
```

| Field | Holds |
|---|---|
| `title` | The task, as a person would name it. Unique across the guide |
| `summary` | One sentence: what the page helps with |
| `section` | The area's name; every page of a sub-folder has the same one |
| `order` | A whole number: sections are ordered by their first page, pages within a section by this |
| `keywords` | The words a person might use, wrong ones included ("connect phone", "QR" for pairing) |
| `since` | Optional: when it first shipped |

## Writing rules

- Task first: "Pair a phone", not "Remote access architecture".
- Steps are numbered, one action each, with the exact label and where it is: "In **Settings**, open **Remote access** and press **Pair a device**".
- Say what the person sees afterwards, and what can go wrong with what to do, in the app's own words where it has them.
- Short. No implementation detail, file path, route or internal name unless a person types it (a command, a setting's key for `vitrine settings`).
- Write "the Mac" for the computer Vitrine runs on: on Linux every page says "computer" there by itself. A sentence that names Linux or macOS, or says "on a Mac", is shown as written (`docs/web.md`, "The word for this computer").
- Invented names only: `mac.example.ts.net`, a project called Shop.
- Never say something exists that the code does not have. When `docs/` and the code disagree, the code wins.
- A change a person can see updates its page here, in the same pull request. A new page gets a line in `start/i-want-to.md`, in the words of somebody who wants it done.

## Marking, which the tests check

- **Bold** is a label the app shows, word for word: a page, a button, a field, a menu entry, a group of Settings, a setting's label, a dialog's title. Every bold span must be a label in the web app's glossary (`web/src/lib/glossary*.ts`), the settings registry (`src/shared/settings-registry.ts`) or the iPhone app's words (`ios/VitrineKit/Sources/VitrineKit/Words.swift`). Bold nothing else; use plain words or *italics* for emphasis.
- A setting's key is written in backticks, alone: `sessionSleepAfterHours`. Any backticked single word that starts with a small letter (two letters or more, `vitrine` and `claude` aside) must be a key of the registry. Keys a person presses are written plainly: Enter, ⌘K, j.
- A message the app shows is quoted in "double quotes"; quotes are not checked.
- Links between pages are relative (`../remote/pair-a-device.md`, with `#a-heading` if needed) and must resolve.

`tests/guide.test.ts` checks all of this, and that every page has valid front matter and a unique title.
