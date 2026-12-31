---
title: Usage and cost
summary: What your sessions and their subagents used, priced at list price, and the flag on a session that costs far more than usual.
section: Usage and limits
order: 1110
keywords: [usage, cost, spend, tokens, price, money, expensive, how much, budget, subagents, heavy use, usual, bill]
---

The **Usage** page (an icon in the sidebar, or under **More pages** when it has no room there; G Y, or the palette) shows what your sessions and their subagents used, kept even after Claude Code cleans up their transcripts.

## What it shows

- The large figure: **Cost at list price** for today, 7 or 30 days, or a **Range** you pick, against the period before. Beside it the tokens, the sessions and their working time.
- A chart of it by day (by week for a long range): the lighter part of a column is subagents, the coloured column is today.
- **Split by** project, model or kind of subagent: each one's share, tokens and cost.
- **What the cost went on**: output, cache writes, cache reads, input, web searches.
- **Most expensive sessions** and **Most expensive subagents**; click one for **This session**: its own conversation, its subagents, its models and **Why it costs this**.
- Below: **Working time and turns** per day, project or ticket.

Until a first session has worked, one line stands in place of all this: "What your sessions use shows here after the first one works."

List price is what the Claude API charges per token. On a Claude plan it is a measure of use, not what you pay. **Show cost** (Settings, **Usage**, in Advanced mode) shows tokens only when off.

## Heavy use

A session that costs far more than your sessions usually do, or a subagent far above others of its kind, is flagged while it works: its row and card show the factor ("4x usual"), its page and terminal a notice with the figures and why (a subagent, cache writes after the cache expired, a long run, a huge context), and the Inbox one notification per step (3, 6 and 12 times usual). **Flag heavy use** and **Never flag below** set how eager it is (Settings, **Usage**).

## Ask

The helper answers "what did I use this week?", "which session used the most?" and "is anything using a lot right now?".

How long usage is kept: **Keep each session’s usage for** and **Keep daily totals for** ([Settings: Usage](../settings/usage.md)). Your plan's own limits: [Plan limits and several accounts](plan-limits.md). To spend less: [Keep costs down](keep-costs-down.md).
