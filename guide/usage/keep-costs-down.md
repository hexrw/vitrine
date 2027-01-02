---
title: Keep costs down
summary: What makes a session expensive, what to do about it, and what Vitrine itself uses of your plan with the switch for each.
section: Usage and limits
order: 1105
keywords: [session expensive, session costs too much, why so expensive, save money, save tokens, cheaper, expensive, cost, costs, spend less, budget, limit reached, use less of my plan, cache expired, prompt cache, subagents, too much usage, what does vitrine cost]
---

Claude reads the whole conversation again at every turn. While the session's prompt cache is alive, about an hour after its last turn, that is cheap. After it, the next message pays full price for everything said so far. So long conversations and long pauses cost the most.

## Do this

1. Start a new session for a new task. A short conversation is a cheap one.
2. Answer while the cache is warm. The ring on a session's row turns orange in the last ten minutes. In Advanced mode, order the list by **Cache: soonest to expire**.
3. Compact a long session you mean to go on with, while its cache is still alive: **Compact** in its menu (Advanced mode). Sessions do it by themselves too ([Compaction and handoffs](../sessions/compaction-and-handoffs.md)). Or let a new session [start fresh from its handoff](../sessions/compaction-and-handoffs.md#start-fresh-from-the-handoff).
4. Think before a costly send. When Vitrine asks **Send with the cache expired?**, the choice is **Compact first**, **Send anyway** or **Back**. An answer that can wait goes free of that with **Send with the next prompt**.
5. Ask instead of prompting. A question with **Ask** makes the conversation no longer ([Ask a session](../sessions/ask-a-session.md)).
6. Choose a smaller model for simple work: **Model** in **New session**. **New sessions: effort** in **Settings**, **Sessions** sets how much Claude thinks.
7. Watch the subagents. Each one reads a conversation of its own. **Most expensive subagents** on **Usage** shows which cost most; tell the session to use fewer, or a smaller model for them.

## See where it went

**Usage** shows the cost by day, project and model, and the sessions that cost most. Click one for **Why it costs this** ([Usage and cost](usage-and-cost.md)). A session that uses far more than yours usually do is flagged while it works. **Plan limits**, the line under the spend, opens the page that shows how much of each of your subscriptions is left ([Plan limits](plan-limits.md)).

## What Vitrine itself uses

These run on your own Claude login. The amounts are at list price.

| What | Without being asked | Where to change it (**Settings**) |
|---|---|---|
| A small model reads the first prompts of a new session to pick its type | Yes | **Sessions**, **Task-type classifier** |
| An audit of your instructions and skills once a month, at most $5 | Yes | **Improvements**, **Prompt audit** |
| Wake-ups that sessions set, at most $5 each | Yes | **Scheduling**, **Let Vitrine wake and start sessions by itself** |
| Routines, at most $5 a run | Only those you accepted | The same switch; each routine has **Pause** |
| Carrying on after the Mac slept | Yes, while it is cheap | **Scheduling**, **Carry on after the Mac slept** |
| The helper, at most $1 a day | No | **Helper**, **Daily limit** |
| The master, at most $3 a day | No | **Master**, **Master daily limit** |
| **Ask**, at most $1 a question and $5 a day | No | **Sessions**, **Spend per question** |
| What Vitrine tells each session it runs when it starts, about 500 tokens (`vitrine instructions` shows it) | Yes | **Sessions**, **Instructions for Claude** (**Short** or **Off**) |

## When your plan's limit is reached

Sessions stop until the limit resets; **Plan limits** says when. Nothing is lost: write to the session then. With several subscriptions the page begins with those you can use now: log in to one of them with `claude` in a terminal, and new sessions use it.
