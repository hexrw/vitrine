---
title: Compaction and handoffs
summary: How sessions compact their own long conversations at a good moment, with a handoff, how you compact one yourself, start fresh from a handoff, and see what fills the context.
section: Sessions
order: 280
keywords: [compact, compaction, context full, handoff, /compact, context window, summary, long session, remind from, auto compact, start fresh, new session from a handoff, continue in a new session, continued in, what fills the context, context breakdown, compacted times, mcp tools, /context]
---

A long conversation fills the session's context. Instead of waiting for Claude Code to compact it at a bad moment, the session compacts itself once its task is done, after writing a handoff: what it was doing, what is next.

## How it goes

1. Past **Remind from** (Settings, **Compaction**, in Advanced mode; 60% of the window by default) the session is told how full its context is, and again every **Remind again every** points.
2. When its task is finished and checked, or before it waits on you, it saves a handoff and compacts.
3. Vitrine types `/compact` into it once its turn has ended, and with **Continue after compacting** on, prompts it to carry on from the handoff.

The handoff shows on the session's page; the Activity panel lists each compaction and who started it. Claude Code's own automatic compaction stays as a backstop. **Self-compaction** turns the reminders off.

## Compact one yourself

1. Open the session's menu and choose **Compact** (Advanced mode).
2. Optionally type a **Focus**: what the summary keeps in view.
3. Press **Compact**.

It is offered only while the session is idle: a working session says "It is working: compact it once it is idle", a sleeping one "It does not run: wake it first".

## Start fresh from the handoff

When a conversation has grown so long that you would rather not carry it on, let a new session take over. It is offered for a session that has written a handoff.

1. Open the session's page (**Overview**, V) and press **Start fresh from the handoff…** under **Context**. In Advanced mode it is also in the session's menu, beside **Compact**, and in the command palette.
2. Read what the new session will know: the handoff, and the goal and open criteria on this session's card. It does not know the conversation, nor what happened after the handoff was written.
3. Press **Start fresh**.

The new session starts in the same folder, with the same model and start options. The old one stays as it is, and its row says **Continued in** with the new one's name; each page links to the other. A long-living session goes on by itself beside the new one: pause it if the new one takes its place.

A handoff from days ago leaves out what was done since. When the session is still awake, ask it to write a new one first: "run vitrine compact".

## See what fills the context

**Context** on the session's page shows how full it is, how often it was compacted and when last, and what fills it: the system prompt, tools, MCP tools, skills, memory files, messages, tool results, and what is free. A line of advice appears when MCP tools or skills alone take more than 15% of the window.

The parts are Claude Code's own count, and it tells them only for a running session [without a terminal](run-without-a-terminal.md). For a session in a terminal, type `/context` in its terminal.

## Where handoffs go

To `.claude/handoffs` in the project's main checkout, or the **Handoffs folder** setting.

For work of days or weeks, a [long-living session](long-living-sessions.md) also keeps what you told it and what it learned through every compaction.

How full a context is shows in the session's bar, and on its row once it is getting full; hover the row to see it at any time. A send to a session whose cache is gone and whose context is large asks first ([Send a message](../chat/send-a-message.md)).
