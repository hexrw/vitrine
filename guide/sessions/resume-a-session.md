---
title: Resume a session
summary: Bring back an ended Claude Code session, from Vitrine or from a terminal elsewhere, in a Vitrine terminal.
section: Sessions
order: 220
keywords: [resume, continue in vitrine, cannot type, cannot write, continue session, reopen session, old session, ended session, claude --resume, pick up, wake]
---

Any Claude Code session on this machine can be resumed in Vitrine, also one started in another terminal.

## From New session

1. Press **New session** and open the **Resume** tab.
2. Pick the project (or **All projects**).
3. In **Session to resume**, find it by title, ticket, folder or id. Sessions of other projects show under **In other projects**.
4. Choose where it resumes (**Resume in**), then press Enter.

Sessions that cannot be resumed here are listed under **Not offered** with why; **Show them** lists them.

## From a session's page

A session that ended in another terminal shows **Continue in Vitrine**: on its page, in its chat where the box would be, in its card's and its page's menu, and in the palette (⌘K). Press it: Claude Code starts again in the session's folder with its conversation, with the options a new session starts with, and Vitrine opens it. When the conversation is long, a line says how much its first message reads again.

If it cannot start (its folder is gone, say), the message offers **Choose how**, which opens the **Resume** tab with that session chosen.

## What you can do with a session, by where it runs

| The session | Read it | Answer its questions | Write to it | To go on |
|---|---|---|---|---|
| Runs in Vitrine | Yes | Yes | Yes | |
| Sleeps in Vitrine, or is archived | Yes | Yes | Yes: a message wakes it, or brings it back | **Wake**, or **Bring back** |
| Runs in another terminal | Yes | Yes: an answer goes with your next prompt there | No, only in its own terminal | Quit Claude Code there first |
| Ended in another terminal | Yes | Yes: an answer waits for your next prompt | No | **Continue in Vitrine** |

A session that cannot be written to says why where its box would be. On a phone, a row of the Sessions list says it on its second line.

## Running elsewhere

A session still running in another terminal cannot be resumed here: two processes on one session would damage it. Its row says **Running elsewhere: close it there first** and where it runs ("in WezTerm", "over SSH"). Quit Claude Code there, then continue or wake it here. Until then **Continue in Vitrine** and **Wake** show disabled; Vitrine never ends a session of another program.

## Sleeping sessions

A session Vitrine already runs but put to sleep needs no resume: open it and it wakes ([Sleep and wake](sleep-and-wake.md)).

From a terminal: `vitrine session wake <id>`.
