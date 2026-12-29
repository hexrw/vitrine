---
title: Move a session to another computer
summary: Send a session with its conversation, its unfinished work and its page to a linked computer, where it goes on.
section: Remote access
order: 872
keywords: [move session, move a session to my server, transfer session, send session to another computer, continue on my laptop, continue on another machine, session move, hand over, migrate session, take a session with me]
---

A session can go on at another computer of yours, such as a server that stays on. It stops here, its conversation, the work in its folder and its page go over the link, and it starts there. You do this with a command in a terminal; the app has no button for it yet.

## Before you start

- The two computers are linked, and this one sees the other's sessions ([Link two computers](link-two-computers.md)).
- The other computer lets this one start sessions: in its own **Settings**, **Computers**, **What it may do here** is **Host** for this computer.
- Claude Code is installed there, signed in, and not older than here.
- The session's repository is cloned there. Vitrine finds the clone by the address it was cloned from; it does not clone one that is missing.

## Move it

Type these in your own terminal, not inside a Claude Code session.

1. Find the session's id: `vitrine session list`. Its first characters are enough, such as `3f2a`.
2. See what would happen; nothing moves yet: `vitrine session move 3f2a --to office-server --plan`. It lists what is in the way, what goes, what stays and what is lost.
3. Move it: `vitrine session move 3f2a --to office-server`. Add `--wrap-up` to let the session first finish what it is at, or `--folder` to say which folder it gets there.
4. Wait while it prints each step. The last line says that it has moved, with the address where you open it.

A session that works is moved once its turn has ended. If the other computer asks whether to trust the folder, answer there, in the session's terminal.

## What goes and what stays

| | |
|---|---|
| Goes | The conversation, work you have not committed, commits you have not pushed, its page with its files and records. Nothing is pushed to the repository's own server |
| Stays here | Files git ignores, such as `.env` and installed packages. The vault, logins and tokens |
| Is lost | Commands and servers that still run, what you allowed "for this session", going back to an earlier state of the files. The first answer there most likely reads the whole conversation again at full price; run **Compact** first when it is long |

## Take it back

- While it is under way: `vitrine session move 3f2a --cancel`. What was done is undone and the session wakes here. Ctrl+C only ends the printing, not the move.
- Once it runs there: move it back the same way from the other computer.

## If it does not work

A step that fails is undone, and the session is here as before.

| It says | What to do |
|---|---|
| "no computer is linked with this one" | [Link the two](link-two-computers.md) first |
| "It waits for your answer: give it, or stop the session, first" | Answer the session, then move it |
| "Another process runs this session" | Quit its Claude Code in the other terminal |
| "Claude Code is not signed in on" the other computer | Run `claude` there once and log in |
| "Claude Code on" the other computer "is older" | Run `claude update` there |
| "A folder is at" a path "already" | Name another one with `--folder` |
| "Moved to office-server on 3 January: open it there" | It has moved. It wakes there only, since one conversation must not run twice |
