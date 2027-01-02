---
title: When nobody answers
summary: A question or a permission prompt that waits is told again, and a prompt can be declined while you are away so that the session goes on.
section: The chat view
order: 355
keywords: [nobody answers, unanswered, remind again, reminder, still waiting, away, unattended, overnight, decline by itself, auto decline, stuck session]
---

## You are told again

A question or a permission prompt still open after 15 minutes is told once more, and a last time after 4 hours. Then never again: it waits in [To do](../todo/to-do-and-questions.md).

- It comes the way the first notification came, and the Inbox lists it as "Still waiting for you", with how long ago it was asked and how often you were told.
- Several that are due together are one notification.
- Nothing comes while you are at this computer with the session on the screen, nor once it is answered.

The two times are **Tell me again after** and **And a last time after** in Settings, Sessions, under Questions. 0 turns either off.

## Decline prompts while you are away

Off by default. When on, a permission prompt that nobody answered is answered with No while you are away from this computer, so the session goes on with what needs no permission.

1. On the Mac, open **Settings**, group **Permission prompts** (Advanced mode).
2. Turn on **Decline what nobody answers**.
3. **Decline after**: how long a prompt waits first, 15 minutes by default. In a terminal it is declined before the tenth minute, since Claude Code lets go of the prompt then.

Never declined: a question, a plan, and a prompt that is [accepted by itself](accept-prompts-by-itself.md). To leave one session's prompts waiting, switch **Decline prompts while I am away** off in its menu, under **On its own**.

## Allow it afterwards

The Inbox says what was declined. **Allow it now and tell the session** tells the session, waking it when it sleeps, and that one command then runs once in the same folder without asking, within the hour. Anything else asks as before. The button is there when the notice shows all that it allows; for a longer command, or a change to a file, ask the session to try again and answer its card.
