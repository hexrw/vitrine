---
title: Compaction and handoffs
summary: How sessions compact their own long conversations at a good moment, with a handoff, and how you compact one yourself.
section: Sessions
order: 280
keywords: [compact, compaction, context full, handoff, /compact, context window, summary, long session, remind from, auto compact]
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

## Where handoffs go

To `.claude/handoffs` in the project's main checkout, or the **Handoffs folder** setting.

For work of days or weeks, a [long-living session](long-living-sessions.md) also keeps what you told it and what it learned through every compaction.

How full a context is shows in the session's bar, and on its row once it is getting full; hover the row to see it at any time. A send to a session whose cache is gone and whose context is large asks first ([Send a message](../chat/send-a-message.md)).
