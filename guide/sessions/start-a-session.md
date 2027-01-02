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
2. Write the **First prompt**: what Claude starts on. It is optional. The chat shows it at once, with "Starting" under it until Claude works on it.
3. In the rows under it, choose where and how it starts; each row says at its right what applies now:
   - **Project**: a project, or **Another folder…** for any folder (`~/Work/shop`; its path typed right into the list works too), or **From GitHub…** to clone a repository first. In the desktop app, **Choose…** beside another folder's path picks it in the system's own dialog.
   - **Where**: the project's folder, one of its worktrees, or a new one.
   - **Team**, in Advanced mode: none, one of your [teams](teams.md), or a new one.
   - **Session type**: **Short-living** for one piece of work, or [**Long-living**](long-living-sessions.md) for days or weeks. A long-living one gets a gold edge.
   - **Model**, and under it the permissions: Claude Code’s own defaults, or yours from Settings, until you change them.
   - **Ticket**: type a key or words to find one in the project's ticket sources ([Tickets and connections](../projects/tickets-and-connections.md)).
4. The project's latest first prompts, when it has some, stand under the rows: press one to use it. **Start options**, closed, hold the **Title** (the folder's name, or the ticket's key and title, until you change it) and the rest.
5. Press Enter, or **Start session**. Shift+Enter adds a line to the prompt (on a phone, Enter does). With no folder chosen yet, Enter goes to that choice.

Opened from a ticket, such as on [a project's board](../projects/tickets-board.md), the dialog shows the ticket and stands on it: Enter starts.

The session appears in the list and its chat or terminal opens. Which of the two opens first is the setting **Open a session on**.

## On a ticket

With a ticket chosen and no first prompt typed, the session starts working on the ticket at once: it is asked to read the ticket, check it against the code, tell you its plan and begin. That prompt is **Ticket’s first prompt**, and **Start work on the ticket** turns this off (Settings, **Sessions**).

## Start options

How Claude Code starts: its permission mode, a row under the prompt, and under **Start options** its effort and other folders it may work in. They come filled with your defaults from Settings, **Sessions** (**New sessions: permissions**, **New sessions: effort**, **New sessions: other folders**); a change here applies to this session only and is kept with it, every time it wakes.

**Model** starts this session on **Opus**, **Sonnet** or **Haiku** instead of Claude Code’s own default. It is for this start only: once the session has slept, it wakes on the default. In a running session’s terminal, `/model` changes it.

**Carry on after a limit**, there too, tells the session once to go on when a plan limit that stopped it has reset ([Carry on after a plan limit](../scheduling/after-a-plan-limit.md)).

**Runs in**, under **Start options**: **A terminal** is how sessions run unless you choose otherwise. **The Agent SDK** runs this one [without a terminal](run-without-a-terminal.md). It is greyed out until you turn on **Sessions through the Agent SDK** in Settings, **Sessions**: **turn on in Settings**, under the row, leads there. While it is greyed out for another reason, that line says why.

## A folder Claude Code has not seen

Claude Code asks whether to trust a new folder. For a folder new to Vitrine the dialog shows **Trust this folder**: tick it to answer yes for you (for a project Vitrine knows it is ticked already, under **Start options**); otherwise the session waits, its row saying **Asks to trust this folder**, until you answer in its terminal. Its chat says the same, with **Show the terminal**; nothing can be sent before you have answered.

## From a terminal

```bash
vitrine session new ~/Work/shop -t "Coupon fix" -p "Fix the coupon total"
vitrine session new ~/Work/shop --ticket PRJ-123
```

Related: [Resume a session](resume-a-session.md), [The Sessions page](the-sessions-page.md), [Teams](teams.md).
