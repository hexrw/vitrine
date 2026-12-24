---
title: "Settings: Compaction"
summary: Claude compacts a long session itself, at a good moment and after writing a handoff, instead of waiting for Claude Code to do it. Claude Code’s own compaction stays as the last resort.
section: Settings
order: 1711
keywords: [compaction, settings, preferences, options, self-compaction, remind from, remind again every, continue after compacting, handoffs folder]
---

Open **Settings** (at the foot of the sidebar), choose **Compaction** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Self-compaction** (`compactReminders`): Once a session’s context passes the point below, Claude is reminded to finish what it is doing, write a handoff and compact the session itself. Off, no reminders. Default: on.
- **Remind from** (`compactRemindAt`): How full the context is at the first reminder: a share of the size at which Claude Code compacts by itself (its auto-compact window, the percentage its status line shows). Default: 60 %. Takes 20 to 95 %.
- **Remind again every** (`compactRemindEvery`): After the first, one more reminder each time the context grows by this much more of that size; never on every prompt. Default: 10 %. Takes 5 to 50 %.
- **Continue after compacting** (`compactContinue`): When Claude says more of the work you approved is queued, the compacted session is told to continue from its handoff. Off, it waits for you. Default: on.
- **Handoffs folder** (`compactHandoffDir`): Where handoffs are written. Empty: .claude/handoffs in the project’s main checkout; a relative path counts from that checkout. VITRINE_HANDOFF_DIR in a project’s Claude Code settings comes first. Default: empty.
