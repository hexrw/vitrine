---
title: The master
summary: One chat that knows every session and manages them for you: starts, wakes, stops, compacts, archives and renames, by cards you press or right away.
section: The master and the helper
order: 610
keywords: [all my sessions, talk to every session, manage all sessions, master, master agent, manage sessions, orchestrator, act right away, cards, @ mention, pick a session, send as mine, events, check-ins, stop the master, sessions ask the master, message from a session, earlier conversations, old conversation, conversation history, continue a conversation, new conversation, deleted conversation]
---

The master is one long-lived chat on its own page: **Master** at the foot of the sidebar, G then M, or the palette. It is part of Advanced mode, so a phone does not list it, and a paired computer does once you turn on **Advanced mode** there. It knows every session and manages the ones Vitrine runs.

## Ask it

Write in **Message the master**: "what is waiting on me?", "which sessions are working?", "start a session in Shop on PRJ-123", "how do I pair my phone?". It answers how-to questions from this guide.

Before the first message the page lists the sessions that wait on you, the longest wait first, and the ones that work; press one to open it. The bar says which model answers and what it has spent today.

What you write and have not sent follows you: open the page on another device and it is in the box there, with the sessions you picked.

To act on one session, pick it with @ (**Pick a session**) and ask: "@Billing stop", "@Docs rename to Docs v2".

## Cards or right away

- By default (**When the master acts**: **Ask with a card**) an act comes back as a card showing the exact session and what will happen. Nothing happens until you press it. A session picked with @ is acted on at once when the act is safe: a cheap wake, an idle session put to sleep, a change with **Undo**.
- **Act right away** lets it start, wake, stop, compact, archive, rename and write to sessions as soon as it decides, in a turn you started. Each act is listed in the chat with **Undo** where one exists; an **Undo** that no longer applies says why, as a stale card does. Turn this on only if you read its chat.
- A new session is always a card: one press starts it. Ask for one without a terminal, or in a terminal, and the card says what it **Runs in**; otherwise your default decides.

To turn on **Act right away**:

1. On the Master page, open its menu and choose **Act right away**; or choose it in the palette (⌘K); or in **Settings**, group **Master**, set **When the master acts** to **Act right away**.
2. The first time in this browser session it asks first: **Turn on Act right away?**, with what it lets the master do. Press **Turn on**, or **Cancel** to leave it off.

While it is on, the header says **Acting right away**. Choosing **Act right away** again turns it off, with no question.

Every act shows in that session's Activity.

## Send as mine

Pick a session with @, write, and press **Send as mine**: your own words are typed into that session, with no model in between. Its reply comes back into the chat.

## On events and check-ins

- **Master acts** set to **Also on events**: it posts a line by itself when a session waits on you, crashes or was cut off by a restart, costs far more than usual, or has answers waiting while its cache is about to go, each with a card to press. It never writes to a session by itself.
- **Check-ins** (off by default): a short summary at **Check-in times** (09:00): what needs you, what finished, what is stuck. **Check in now** in the page's menu (its **More** button) asks for one; above it stands when the next is due.

## When a session writes to it

Your sessions can write to the master too. Each message is an entry in its chat, with the session's name, **Open** and **Reply**.

- A session leaves a message when something is finished or stuck. The master reads it with your next message, or at its next check-in, and tells you what matters.
- A session asks what your other sessions work on, for example whether another one is changing the same module. It gets one answer, which stands under its question in the chat. The master tells it titles, projects, states, goals, decisions, branches and changed files, never what was said in a session or what you wrote to the master.
- Work that belongs in a session of its own comes to you as a card. Nothing starts until you press it.

The master does nothing because a session asked. When a session's message comes with your own next message, whatever the master would do right away in that answer is a card instead.

An answer costs a model call: at most 3 an hour for a session, 20 a day in all, and a third of **Master daily limit**. To turn it off, open **Settings**, group **Master**, and switch off **Sessions may write to the master**.

## Earlier conversations

**New conversation**, in the page's menu (its **More** button), starts an empty one. The one before is kept.

1. Open the page's menu and choose **Earlier conversations**, or search for **Earlier master conversations** in the palette (⌘K). The list has the one you left last at the top, each with your first words in it, when it was last used and when it is deleted.
2. Press one to read it. Nothing in it can be pressed while you only read.
3. **Continue this conversation** makes it the current one, and the master goes on where it ended. The one that was current is kept with the earlier ones.

An earlier conversation is kept for 7 days without use, then deleted for good. Leaving it for a new one or continuing it counts as use; the current one is never deleted. To keep them longer, open **Settings**, group **Master**, and set **Keep earlier master conversations for**.

To delete one sooner, choose **Delete now** in its line's menu, or at the top while you read it. **Undo** brings it back for ten seconds, five on a phone. What the master noted from it stays in [its memory](the-masters-memory.md), where you can delete it too.

When the master no longer has its own side of a conversation, for example after a restored backup, the page says so: you still read everything, but continued, it starts fresh.

## Stop it

The switch in its header (**Master acts**) stops it at once and makes open cards stale. From a terminal: `vitrine master off`, `vitrine master on`, `vitrine master status`.

## What it never does

It never changes what accepts permission prompts, hooks, skills, your own settings, logins or secrets, and never deletes anything. It has no shell, files or web. Its spending is capped per message and per day (**Master daily limit**).

Related: [The master's memory and instructions](the-masters-memory.md), [The helper](the-helper.md).
