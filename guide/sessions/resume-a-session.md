---
title: Resume a session
summary: Bring back an ended Claude Code session, from Vitrine or from a terminal elsewhere, in a Vitrine terminal.
section: Sessions
order: 220
keywords: [resume, continue session, reopen session, old session, ended session, claude --resume, pick up, wake]
---

Any Claude Code session on this machine can be resumed in Vitrine, also one started in another terminal.

## From New session

1. Press **New session** and pick the project (or **All projects**).
2. Open the **Resume** tab.
3. In **Session to resume**, find it by title, ticket, folder or id. Sessions of other projects show under **In other projects**.
4. Choose where it resumes (**Resume in**), then press Enter.

Sessions that cannot be resumed here are listed under **Not offered** with why; **Show them** lists them.

## From a session's page

A session Vitrine does not run shows **Resume in Vitrine** on its page. Press it.

## Running elsewhere

A session still running in another terminal cannot be resumed here: two processes on one session would damage it. Its row says **Running elsewhere: close it there first** and where it runs ("in WezTerm", "over SSH"). Quit Claude Code there, then resume or wake it here.

## Sleeping sessions

A session Vitrine already runs but put to sleep needs no resume: open it and it wakes ([Sleep and wake](sleep-and-wake.md)).

From a terminal: `vitrine session wake <id>`.
