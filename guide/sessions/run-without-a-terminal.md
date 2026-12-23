---
title: Run a session without a terminal
summary: Start a session that runs through the Agent SDK, work with it in the chat, and go on with it in a terminal later.
section: Sessions
order: 215
keywords: [agent sdk, sdk, no terminal, without terminal, chat only, runs in, send now, withdraw, queued message, claude --resume, continue in terminal]
since: 2026-12
---

Claude Code can run a session through its Agent SDK instead of in a terminal. You work with it in the chat: what Claude says shows as it writes it, and what it asks shows as cards. The conversation is saved as any other, so you can go on with it in a terminal later.

## Turn it on

1. On the Mac, open **Settings**, then **Sessions**.
2. Turn on **Sessions through the Agent SDK**. It is off by default.
3. To have every new session run this way, set **New sessions: runs in** to **The Agent SDK**.

## Start one

1. Press **New session** and choose the project or folder.
2. Open **Start options**.
3. Under **Runs in**, choose **The Agent SDK**.
4. Press **Start session**.

If it cannot start, the line under **Runs in** says why:

- Claude Code has not been asked to trust the folder. Start the first session there in a terminal; later ones can run without one.
- The permission mode is Bypass permissions, which these sessions do not take. Choose another mode, or start it in a terminal.

A session keeps what it runs in. An icon named "Runs through the Agent SDK" marks it in the list and on the board, and its page says "Runs in: The Agent SDK" under its folder.

## What is different

- There is no **Terminal** view. **Show the terminal** is greyed out in the menus, and T shows what the session runs in instead.
- While Claude works, **Send** has your message wait its turn. **Send now** (⌥Enter; on a phone, under the + button) interrupts Claude, which reads the message at once.
- Messages that wait show above the box. **Withdraw** takes one back into the box, unless Claude has read it already. Sometimes only their number shows.
- Cards wait for you without a time limit. When several wait, the card says "1 of 3" and the next one follows your answer.
- Errors, retries and plan limits show as lines in the conversation.
- An MCP server that asks you for input gets no card yet: Vitrine declines it, and a line in the conversation says so.
- Opening a sleeping session does not wake it. Sending a message does, and so does **Wake** in its menu.
- Commands that open a screen of their own in a terminal, such as /config, are not in the / menu.

## Go on with it in a terminal

1. Let the session sleep, or press **Stop** in its bar.
2. Press the **Runs through the Agent SDK** button in the bar, or T.
3. Press **Copy** beside the command, and run it in a terminal on the Mac.

The command shows only while the session sleeps, so that two copies of Claude Code never write the same conversation. End it in the terminal before you send a message in Vitrine again.

To move the session itself into a terminal in Vitrine, run `vitrine session switch <id> --to terminal` on the Mac while Claude is idle. `--to sdk` moves one the other way. The conversation goes on; permissions you gave for the session only are asked for again.

Related: [Start a session](start-a-session.md), [A session's three views](a-sessions-views.md), [Sleep and wake](sleep-and-wake.md), [Send a message](../chat/send-a-message.md).
