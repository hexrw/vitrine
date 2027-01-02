---
title: Run a session without a terminal
summary: Start a session that runs through the Agent SDK, work with it in the chat, and go on with it in a terminal later.
section: Sessions
order: 215
keywords: [mcp server, elicitation, refusal, refused, another model, fallback model, agent sdk, sdk, no terminal, without terminal, chat only, runs in, send now, withdraw, queued message, claude --resume, continue in terminal, continue without terminal, permission mode, plan mode, model, image, screenshot, slash command]
since: 2026-12
---

Claude Code can run a session through its Agent SDK instead of in a terminal. You work with it in the chat: what Claude says shows as it writes it, and what it asks shows as cards. The conversation is saved as any other, so you can go on with it in a terminal later.

## Turn it on

1. On the Mac, open **Settings**, then **Sessions**.
2. Turn on **Sessions through the Agent SDK**. It is off by default. New session has the way there too: **Start options**, **Runs in**, then **turn on in Settings**.
3. To have every new session run this way, set **New sessions: runs in** to **The Agent SDK**.

## Start one

1. Press **New session** and choose the project or folder.
2. Open **Start options**.
3. Under **Runs in**, choose **The Agent SDK**.
4. Press **Start session**.

If it cannot start, the line under **Runs in** says why, for the folder before you press **Start session**:

- Claude Code has not been asked to trust the folder. Start the first session there in a terminal; later ones can run without one.
- The permission mode is Bypass permissions, which these sessions do not take. Choose another mode, or start it in a terminal.

The other start options are the same as for a terminal. Bypass permissions is greyed out. With no permission mode chosen it is **Ask first**, also when your own Claude Code settings name another default.

An icon named "Runs through the Agent SDK" marks it on the board, its row in the list says it on hover, and its page says "Runs in: The Agent SDK" under its folder. To list only these sessions, open **View** over the list, then **Filters**, and choose **Without a terminal**.

## What is different

- There is no **Terminal** view. **Show the terminal** is greyed out in the menus, and T shows what the session runs in instead.
- **Remove terminal** in its menu is **End and take off the list**: it ends the session and deletes its record in Vitrine. Claude's transcript stays, and the **Resume** tab of New session lists it like any other. To put a finished one away, choose **Done** instead.
- While Claude works, **Send** has your message wait its turn. **Send now** (⌥Enter on a Mac, Alt+Enter elsewhere; on a phone, under the + button) interrupts Claude, which reads the message at once.
- Messages that wait show above the box. **Withdraw** takes one back into the box until Claude takes it up, which it does at its next step. Sometimes only their number shows.
- Cards wait for you without a time limit, except an MCP server's question (below). When several wait, the card says "1 of 3" and the next one follows your answer.
- Errors, retries and plan limits show as lines in the conversation.
- Opening a sleeping session does not wake it, and a line above the box says so. Sending a message wakes it, and so does **Wake** in its menu.
- The / menu lists the commands the session has. Commands that need a terminal are not in it, nor is /model: the model has its button in the bar. Before the first message, and while the session sleeps, it lists only /compact, /clear and /context.

## What is the same

It is your own Claude Code with your own setup: your settings, CLAUDE.md, skills, plugins, MCP servers and hooks load as in a terminal. So these hold for it too:

- [The commands that never run](../chat/commands-never-run.md) and [accepting prompts by itself](../chat/accept-prompts-by-itself.md).
- [Wake-ups](../scheduling/wake-ups.md), [routines](../scheduling/routines.md) and [carrying on after a plan limit](../scheduling/after-a-plan-limit.md).
- [Long-living sessions](long-living-sessions.md), [compaction and handoffs](compaction-and-handoffs.md), [branches](branch-a-session.md) and [rewinding](rewind-a-session.md). **Restore files…**, there in Advanced mode, lists the files that would change in Vitrine, in place of the menu in the terminal.
- [Sleep and wake](sleep-and-wake.md). After a restart that cut it off, **Continue** is offered as for any other. When the session daemon was stopped by force, Claude still finishes the turn it was in, and the session wakes by itself after that; until then it takes no message.

## When Claude Code is not logged in

The chat says that the login was refused, and offers both steps above the message box:

1. Press **Open a terminal to log in**. A session named "Log in to Claude Code" opens in the same folder and types `/login` for you. Finish the login there.
2. Go back to the chat and press **Try again**. The session starts its Claude Code anew, so that it reads the new login, and is asked to go on with your last message. While something of it still works in the background it is asked without starting anew.

The login holds for every session of this computer. Put "Log in to Claude Code" away with **Done** when you have finished.

## Answer an MCP server's question

An MCP server can ask you for something itself, such as a choice or a sign-in. Its card names the server and shows what it asks.

- Fill in the fields and press **Send**. A form Vitrine cannot show as fields takes the answer as JSON.
- If it asks you to open an address, open the link, finish there, then press **Done**.
- **Decline** tells the server no. **Cancel the request** closes the question: the tool is told you gave no answer. On a phone, **Later** only puts the card away; the question keeps waiting.

The question waits until you answer it. If the card counts seconds down, answer before they run out: after that the question is declined by itself, and a line in the conversation says so.

## When the model refuses to answer

A model can refuse a prompt. Claude Code may then ask what to do, and a card shows who refused and which model could answer.

- **Answer with …** has the other model answer. The turn goes on.
- **Change the prompt** ends the turn and brings your prompt back to the box. The refused one stays in the conversation; to take it out, choose **Rewind to before this** on it first.
- **End the turn** leaves it at the refusal.

Claude Code waits a few minutes for your choice, then the turn ends. The card comes with a restart of the session daemon; before that, a refusal ends the turn with an error.

## Change its permission mode or model

While the session runs, one button in its bar names both. Press it and choose another mode or model. They are also in the session's menu, as **Permission mode** and **Model**; on a phone, look there.

- A new mode counts at once. A new model takes over at once too: chosen while Claude works, it answers in the turn that runs.
- Bypass permissions is never offered for a session that runs.
- On a paired phone you can choose only the modes that ask you more: Ask first and Plan only. The others are chosen at the Mac.

## Send an image

Paste an image into the box, drop it there, or press **Attach a file**. On a phone, press + and choose **Attach an image**. Claude gets the picture itself with your message.

PNG, JPEG, GIF and WebP work, up to 3.75 MB each and 10 images or 10 MB to a message. PDFs and text files go by their path, up to 10 MB each.

## Switch between the two

The same conversation goes on, in the other kind.

- In a session that runs without a terminal, choose **Continue in a terminal** in its menu.
- In a session in a terminal, choose **Open elsewhere**, then **Continue without a terminal** in its menu. It is greyed out while **Sessions through the Agent SDK** is off.

Only the Mac switches a session: on a paired device neither is in the menu.

When it cannot switch now, for example while Claude works or waits for your answer, a line above the session says why.

## Go on with it in a terminal outside Vitrine

1. Let the session sleep, or choose **Stop** in its menu.
2. Press the **Runs through the Agent SDK** button in the bar, or T.
3. Press **Copy** beside the command, and run it in a terminal on the Mac.

The command shows only while the session sleeps, so that two copies of Claude Code never write the same conversation. End it in the terminal before you send a message in Vitrine again.

To move the session itself into a terminal in Vitrine, run `vitrine session switch <id> --to terminal` on the Mac while Claude is idle, in your own terminal: inside a session it is refused. `--to sdk` moves one the other way. The conversation goes on; permissions you gave for the session only are asked for again.

Related: [Start a session](start-a-session.md), [A session's three views](a-sessions-views.md), [Sleep and wake](sleep-and-wake.md), [Send a message](../chat/send-a-message.md).
