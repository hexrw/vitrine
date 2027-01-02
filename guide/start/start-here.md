---
title: Start here
summary: Your first ten minutes step by step, what Vitrine is, its pages, and the simple view against Advanced mode.
section: Start here
order: 100
keywords: [begin, first steps, first ten minutes, new here, beginner, tutorial, what is vitrine, overview, introduction, getting started, pages, simple view, advanced mode, hidden pages, missing page, where is, sidebar, menu]
---

Vitrine is an app on your own Mac (or Linux machine) for your Claude Code sessions. It runs sessions for you, each in its own terminal that keeps going when you close the browser, and it shows what each session did: its conversation, what it changed, the videos and screenshots it published, the questions it has for you. You open it in a browser, usually at `http://localhost:4747`. To install it, bring it up to date or take it off: [Install, update or remove Vitrine](install-update-remove.md). Looking for one thing? [I want to …](i-want-to.md) lists what people do, each line leading to the steps.

## Your first ten minutes

New to Vitrine? Begin with these steps, in this order.

1. Start a session. On the Sessions page press **New session**. Write what Claude should do as its **First prompt**, choose **Project** under it and type the path of a folder of yours, such as `~/Work/shop`, then press **Start session** ([Start a session](../sessions/start-a-session.md)).
2. Answer the trust question. Claude Code asks once whether you trust a folder it has not seen, and waits. Tick **Trust this folder** before you start, or press **Show the terminal** in the session's chat and answer there ([A folder Claude Code has not seen](../sessions/start-a-session.md#a-folder-claude-code-has-not-seen)).
3. Read what it does. **Chat** is the conversation, where you also write to it; **Overview** is what came of it ([A session's three views](../sessions/a-sessions-views.md)).
4. Look at **To do** and the **Inbox**. To do holds what a session needs from you, such as a question; the Inbox tells you what happened, such as work that finished ([To do and questions](../todo/to-do-and-questions.md), [The Inbox and notifications](../todo/the-inbox.md)).
5. Bring in older sessions. In a terminal, run `vitrine import-history`: it adds the Claude Code sessions of your last 30 days, and **Search** finds them ([Bring in older sessions](install-update-remove.md#bring-in-older-sessions)).
6. Use it on your phone. Turn on remote access, then pair the phone ([Turn on remote access](../remote/turn-on-remote-access.md), [Pair a phone or another device](../remote/pair-a-device.md)).

## The pages

On the left edge (the sidebar), on every page: **Sessions**, **Map**, **To do**, **Inbox** and **Search** with their names, the others as icons while there is room, and the rest in **More pages** (the three dots). Under them stands **Advanced**, the switch that shows [every page](#advanced-mode). On a phone they are in the bar at the bottom and its **More** ([Vitrine on a phone](../remote/vitrine-on-a-phone.md)). The simple view shows the ones you need first:

| Page | For |
|---|---|
| **Sessions** | The sessions Vitrine runs: start one, read and write in its chat or terminal ([The Sessions page](../sessions/the-sessions-page.md)) |
| **Map** | Every session at once: all their screens, or one picture you can zoom ([The Map](../sessions/the-map.md)) |
| **To do** | What sessions wait on you for: questions, action items, permission prompts ([To do and questions](../todo/to-do-and-questions.md)) |
| **Inbox** | What happened and is worth knowing ([The Inbox](../todo/the-inbox.md)) |
| **Search** | Opens the palette (⌘K): every session's words, titles and tickets, and every page and action ([Search](../search-and-data/search.md)) |
| **Usage** | What your sessions used and cost, and your plan's limits ([Usage and cost](../usage/usage-and-cost.md)) |
| **Guide** | Under **More pages** at the foot of the sidebar. How to do something in Vitrine: every page of this guide, with a search |
| **Settings** | At the foot of the sidebar ([Settings](../settings/mode.md)) |

The helper is a quick chat on every page (⌘J; [The helper](../agents/the-helper.md)). In Advanced mode there is also the master, one chat that knows and manages every session ([The master](../agents/the-master.md)).

## Advanced mode

**Advanced mode** shows every page:

- **Everything**, as an icon in the sidebar: the full history of what sessions produced ([Everything](../search-and-data/everything.md)).
- As icons under it, or under **More pages** in a low window: **Map**, **Calendar**, **Routines**, **Improvements**, **Skills**, **Day by day**, **Projects** and **Usage**.
- At the foot **Master**, and under **More pages** there **Blocked** (what sessions were refused, and why), **Storage and backup**, **Trash** and **Data** (every table of Vitrine's store, read-only).

The **Vault** page shows in both views once the vault is on ([The vault and 2FA codes](../vault/the-vault.md)).

Advanced mode also shows more groups in Settings and more in a session's menu, such as **Compact** and the **Activity** panel.

To turn it on, do one of these:

1. Press **Advanced**, the switch in the sidebar under the pages' icons. Its knob stands at the right and is filled while the mode is on. In a very low window it is in **More pages** (the three dots).
2. Or open the palette (⌘K) and choose **Turn on Advanced mode**.
3. Or open **Settings**, group **Mode**, and turn on **Advanced mode** for every browser. Under **Only in this browser**, **Advanced mode here** or **Simple view here** keeps a choice for this browser alone.

The same switch turns it off again, and so does **Back to the simple view** in the palette. In a narrow window, where the sidebar is hidden, the switch stands at the top right of the Sessions page while no session is open; on any page, open the sidebar with the button at the top left, or the list of sessions beside that button: the switch is its last line. A phone always shows the simple view, and so does a paired tablet; both have the **Map** too.

Hidden pages keep working: opened by their address, such a page says "This page is part of Advanced mode." and offers the switch.

## Finding your way

- The palette (⌘K, or **Search** in the sidebar) lists what needs you, the sessions you used last, and every page and action; type a few letters. It also finds words in everything Vitrine keeps; **Search everything**, under what it found, opens the Search page with them. Enter opens the line highlighted, ⌘Enter opens a session in a new tab.
- ? shows the **Keyboard shortcuts** ([all of them](keyboard-shortcuts.md)). In a chat's message box a key is text: press Esc first, with nothing written, and the keys work on the page. I goes back to the box.
- G then a letter goes to a page: G C Sessions, G I To do, G N the Inbox, G Y Usage, G S Settings. **More pages** shows each page's keys beside its name.
- ⌘B hides and shows the list of sessions; the pages beside it stay. While it is hidden, **Switch session** in the header (⌘O) lists the sessions.
- Ask the helper (⌘J): "take me to settings", "how do I pair my phone".
