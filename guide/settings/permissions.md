---
title: "Settings: Permission prompts"
summary: What becomes of Claude Code’s permission prompts while nobody watches, accepted by themselves or declined while you are away, and the commands no session runs whatever its permission mode.
section: Settings
order: 1713
keywords: [permission prompts, settings, preferences, options, auto accept, allow automatically, accept by themselves, wait first, for which sessions, never accept, decline while away, nobody answers, never run, blocked commands, dangerous commands, bypass]
---

Open **Settings** (at the foot of the sidebar), choose **Permission prompts** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Accept by themselves** (`autoAccept`): Which permission prompts Vitrine answers Allow once for you after the wait. Questions, plans and commands that ask to run outside the sandbox always wait for you. Default: "Nothing: ask me every time". Takes "Nothing: ask me every time", "File edits and new files", "File edits, new files and commands", "Everything Claude Code asks". Only on the Mac. Only you change it.
- **Wait first** (`autoAcceptWaitSeconds`): How long a prompt waits for you before it is accepted: its card counts down, with Accept now and Don’t accept. Default: 20 seconds. Takes 0 to 600 seconds. Only on the Mac. Only you change it.
- **For which sessions** (`autoAcceptSessions`): Every session Vitrine runs, only those you switch on (Accept prompts by itself, in a session’s menu), or also sessions Vitrine does not run. Default: "Every session Vitrine runs". Takes "Every session Vitrine runs", "Only sessions switched on", "Every session, also ones Vitrine does not run". Only on the Mac. Only you change it.
- **Never accept** (`autoAcceptNever`): Your own words: a prompt whose command or file holds one of these always waits for you, beside the built-in list. Default: none. Only on the Mac. Only you change it.
- **Decline what nobody answers** (`declineUnanswered`): While you are away from this Mac, a permission prompt nobody answered is answered with No, so the session goes on with what needs no permission. The Inbox says what was declined and lets you allow it then. Never a question, a plan or a prompt that is accepted by itself. Default: off. Only on the Mac. Only you change it. More: [When nobody answers](../chat/when-nobody-answers.md).
- **Decline after** (`declineAfterMinutes`): How long a prompt waits for you before that. Claude Code lets go of a prompt in a terminal after 10 minutes, so there it is declined just before that when this is longer. Default: 15 minutes. Takes 1 to 240 minutes. Only on the Mac. Only you change it.
- **Sessions left waiting** (`declineExcept`): Sessions whose prompts wait for you however long you are away: switched in a session’s menu. Default: none. Only on the Mac. Only you change it.
- **Never run** (`neverRun`): Commands no session on this Mac runs, one with Bypass permissions neither: it is told to ask you. A line is a command as you would type it, * is any text. Default: a short list. Only on the Mac. Only you change it. More: [Commands never run](../chat/commands-never-run.md).
