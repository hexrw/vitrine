---
title: Start a session
summary: Start a new Claude Code session in Vitrine, in a project, a worktree or any folder, optionally on a ticket.
section: Sessions
order: 210
keywords: [new session, start session, create session, launch claude, open claude, run claude, ticket, worktree, folder, first prompt, start options, permission mode, effort, trust folder, clone, github]
---

Vitrine runs each session in its own terminal, which keeps running when you close the browser. It can also run one [without a terminal](run-without-a-terminal.md).

## Start one

1. Press **New session**: on the Sessions page, in the palette (⌘K), from a project's heading, or with **New session here** in a session's menu, under **More** (same project and folder).
2. Under **Project**, pick a project, or **Another folder…** for any folder (`~/Work/shop`; its path typed right into the list works too), or **From GitHub…** to clone a repository first. In the desktop app, **Choose…** beside another folder's path picks it in the system's own dialog.
3. On the **New** tab, write the **First prompt**: what Claude starts on. It is optional. The project's latest first prompts, when it has some, stand under the field: press one to use it. The chat shows it at once, with "Starting" under it until Claude works on it.
4. Under **Where**, keep the project's folder, or choose one of its worktrees or make a new one.
5. **Start options**, closed under the fields, hold two more, both optional:
   - **Ticket**: type a key or words to find one in the project's ticket sources ([Tickets and connections](../projects/tickets-and-connections.md)).
   - **Title**: the folder's name, or the ticket's key and title, until you change it.
6. Press **Start session** (off until a folder is chosen), or Enter; in the first prompt, where Enter starts a new line, ⌘Enter.

Opened from a ticket, the dialog shows the ticket and stands on it: Enter starts.

The session appears in the list and its chat or terminal opens. Which of the two opens first is the setting **Open a session on**.

## On a ticket

With a ticket chosen and no first prompt typed, the session starts working on the ticket at once: it is asked to read the ticket, check it against the code, tell you its plan and begin. That prompt is **Ticket’s first prompt**, and **Start work on the ticket** turns this off (Settings, **Sessions**).

## Start options

Under the ticket and the title, **Start options** say how Claude Code starts: its permission mode, its effort and other folders it may work in. They come filled with your defaults from Settings, **Sessions** (**New sessions: permissions**, **New sessions: effort**, **New sessions: other folders**); a change here applies to this session only and is kept with it, every time it wakes.

**Model** starts this session on **Opus**, **Sonnet** or **Haiku** instead of Claude Code’s own default. It is for this start only: once the session has slept, it wakes on the default. In a running session’s terminal, `/model` changes it.

The first of them, **Runs in**, shows only while **Sessions through the Agent SDK** is on (Settings, **Sessions**; off by default). **A terminal** is how sessions run unless you choose otherwise. **The Agent SDK** runs this one [without a terminal](run-without-a-terminal.md); while it is greyed out, the line under the row says why.

## A folder Claude Code has not seen

Claude Code asks whether to trust a new folder. Tick **Trust this folder** to answer yes for you, as the line under it says for a folder new to Vitrine; otherwise the session waits, its row saying **Asks to trust this folder**, until you answer in its terminal. Its chat says the same, with **Show the terminal**; nothing can be sent before you have answered.

## From a terminal

```bash
vitrine session new ~/Work/shop -t "Coupon fix" -p "Fix the coupon total"
vitrine session new ~/Work/shop --ticket PRJ-123
```

Related: [Resume a session](resume-a-session.md), [The Sessions page](the-sessions-page.md).
