---
title: A session's three views
summary: The Overview, Chat and Terminal views of one session, and how to switch between them.
section: Sessions
order: 240
keywords: [checks, criteria, findings, left out, views, overview, chat, terminal, session page, switch view, what did it do, story, activity panel]
---

A session has three views in one switch at the top of its pane: **Overview**, **Chat** and **Terminal**.

| View | Shows | Key |
|---|---|---|
| **Overview** | The session's own page: what it asks of you, its goal and summary with its criteria and how each was confirmed, its ticket and pull request, its newest evidence and the files it changed, then its story with an index of everything else | V |
| **Chat** | The conversation, with a box to write in ([Send a message](../chat/send-a-message.md)) | T switches |
| **Terminal** | Claude Code itself, as in a terminal window ([The terminal view](../terminal/the-terminal-view.md)) | T switches |

The three stand beside the menu at the top right, in the same place in every view. Chat and Terminal are two views of the same running Claude Code: switching never stops it. When a chat opens on a computer, you can write in its box at once; when you switch to the terminal, your keys go to Claude Code at once, and Ctrl+\ gives them back to the page. Which one a session opens on is the setting **Open a session on**; afterwards your browser remembers the last one. The menus have **Show the chat** and **Show the terminal**.

A session that runs through the Agent SDK has no Terminal view ([Run a session without a terminal](run-without-a-terminal.md)).

A session Vitrine does not run has only its Overview, with **Continue in Vitrine** to go on with it here once it has ended where it ran ([What you can do with a session, by where it runs](resume-a-session.md)).

In the Chat of a branch, a line between the copied messages and its own says **Branched here from** and names that session, a link to it. Under the facts at the top of the Overview, a branch says **Branched from** and the session it was copied from, and a session with branches lists them under **Branches** ([Threads](the-sessions-page.md)).

## Reading the chat

The chat reads from top to bottom in one column: your prompts, Claude's words, and between them a line for each tool call, with what it did, on which file or command, and at the right what came of it (lines added and removed, tests passed, how long it took). The mark before a line says how the call stands: a green dot while it runs, a tick once it is done, a red cross when it failed.

- A file edit shows its change under its line. A long one shows its first lines, with a button for the rest.
- A command that failed shows the last lines of its output.
- Press any line to see everything the call did; press it again to close it.
- `[` and `]` go to the previous and the next of your prompts, with the cursor in no field. While the end is out of view, buttons over the message box do the same and jump to the end.
- More than eight finished calls in a row are one line, such as "12 calls · 3 files", that opens to them.

## How its work was confirmed

The story tells what the session did, day by day. Pick an entry of the index, at its left or above it:

- **Verified** lists each check, with one word for how it was done: **Ran**, **Seen** or **Read only**. **Watched failing first** means the check was seen failing before the fix, so it does reach the problem. **Not checked** says what was not looked at, and why.
- Work holds the goal with its acceptance criteria. A met one names the check that met it (press it to go there), or says **Met, without a check**.
- **Session decisions**, also under Work, has up to three parts: **Findings** (facts the session checked before it built on them), **Decisions**, and **Left out** (what it saw on the way and did not do, and why). The story counts the three apart too.
- Evidence holds the screenshots and videos. A page taken at several widths is one row, the widths side by side. A video your browser cannot play says so, with **Download the video**.

## The Activity panel

In Advanced mode, **Activity** (a, or the bar's button) opens a panel beside the terminal or the chat: every tool call the session makes, newest first, with its state and time; the pages it opened in a browser; and at the top what Claude Code keeps for it (what it waits on, its plan, its task list, its permission mode and model, how full its context is).

## Copying a reply

In the bar's menu, **Copy**, **Last reply** (or ⌘⇧L) copies Claude's last reply as Markdown. **From a reply** beside it (⌘⇧X) lists each quote, code block, table and list of it to copy on its own.
