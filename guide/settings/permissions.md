---
title: "Settings: Permission prompts"
summary: Accept Claude Code’s permission prompts by themselves after a wait, so a session nobody watches does not stand still. Off until you choose what to accept.
section: Settings
order: 1713
keywords: [permission prompts, settings, preferences, options, auto accept, allow automatically, accept by themselves, wait first, for which sessions, never accept]
---

Open **Settings** (at the foot of the sidebar), choose **Permission prompts** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Accept by themselves** (`autoAccept`): Which permission prompts Vitrine answers Allow once for you after the wait. Questions, plans and commands that ask to run outside the sandbox always wait for you. Default: "Nothing: ask me every time". Takes "Nothing: ask me every time", "File edits and new files", "File edits, new files and commands", "Everything Claude Code asks". Only on the Mac. Only you change it.
- **Wait first** (`autoAcceptWaitSeconds`): How long a prompt waits for you before it is accepted: its card counts down, with Accept now and Don’t accept. Default: 20 seconds. Takes 0 to 600 seconds. Only on the Mac. Only you change it.
- **For which sessions** (`autoAcceptSessions`): Every session Vitrine runs, only those you switch on (Accept prompts by itself, in a session’s menu), or also sessions Vitrine does not run. Default: "Every session Vitrine runs". Takes "Every session Vitrine runs", "Only sessions switched on", "Every session, also ones Vitrine does not run". Only on the Mac. Only you change it.
- **Never accept** (`autoAcceptNever`): Your own words: a prompt whose command or file holds one of these always waits for you, beside the built-in list. Default: none. Only on the Mac. Only you change it.
