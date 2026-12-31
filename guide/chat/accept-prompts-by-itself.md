---
title: Accept prompts by itself
summary: Let Vitrine answer some permission prompts with Allow once after a short wait, so an unwatched session keeps going.
section: The chat view
order: 350
keywords: [auto accept, accept automatically, auto approve, allow automatically, yolo, unattended, permission prompts, never accept]
---

Off by default. When on, a permission prompt nobody answers within the wait is answered **Allow once** for you. Never an "always" rule.

## Turn it on

1. On the Mac, open **Settings**, group **Permission prompts** (Advanced mode).
2. **Accept by themselves**: "File edits and new files", "File edits, new files and commands", or "Everything Claude Code asks". The default is "Nothing: ask me every time".
3. **Wait first**: how long the card waits for you first (20 seconds by default).
4. **For which sessions**: every session Vitrine runs (the default), only those you switch on, or also sessions Vitrine does not run.
5. **Never accept**: your own words; a prompt whose command or file holds one always waits for you.

With **For which sessions** set to only those switched on, choose **On its own**, **Accept prompts by itself** in a session's menu; it asks once, naming the session and what it will answer.

## What you see

The card counts down ("Accepted by itself in 19 s"), with **Accept now** and **Don’t accept** (that one then waits for you). Accepted prompts show in the session's Activity, and the Inbox notes once a day how many were accepted.

## Always waits for you

Questions, plans, and prompts that delete folders recursively, force-push or rewrite a remote's branches, run as another user, pipe a download into a shell, write outside your home folder, touch credentials, change your shell's startup files, or ask to run a command outside Claude Code's sandbox (its card says **Runs outside the sandbox**).

The helper and the master cannot change these settings. Before you leave a session for long: [Leave a session to work alone](../sessions/leave-a-session-to-work-alone.md).
