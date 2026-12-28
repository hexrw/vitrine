---
title: "Settings: Improvements"
summary: A session may suggest a change to the instructions future sessions get (vitrine suggest), kept for you to review. Only you change these, here or with vitrine settings outside a session.
section: Settings
order: 1717
keywords: [improvements, settings, preferences, options, let sessions suggest improvements, prompt audit, review suggestions, reviewer model, batch once this many wait, or once the oldest waited, hours between batches, batches a week, spend per batch, spend per week, start batches at, apply approved changes, prune loop-added rules]
---

Open **Settings** (at the foot of the sidebar), choose **Improvements** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Let sessions suggest improvements** (`improvements`): Off: sessions are not reminded to suggest, vitrine suggest files nothing and Vitrine files none of its own. Suggestions already kept stay. Default: on. Only you change it.
- **Prompt audit** (`promptAudit`): Once a month Claude Code checks what it is told on this Mac, your own instructions and skills and those of the three projects you use most, for rules that are outdated, contradict each other or point at nothing, and lists what it finds under Improvements. It changes nothing. Each folder spends at most Spend per batch, all together at most Spend per week. Default: on. Only on the Mac. Only you change it.
- **Review suggestions** (`improveReviewer`): A reviewer agent judges waiting suggestions in batches and drafts each change it would propose, for you to approve. It changes no file. Each run spends your usage. Default: off. Only on the Mac. Only you change it.
- **Reviewer model** (`improveModel`): The model that judges each batch. Sonnet costs about half as much and judges less carefully. Default: "Opus 5.5". Takes "Opus 5.5", "Sonnet 5.5". Only you change it.
- **Batch once this many wait** (`improveBatchMin`): The hourly check starts a batch once this many suggestions wait, or once the oldest has waited as long as the next setting says and at least 3 wait. Default: 12 suggestions. Takes 1 to 100 suggestions. Only you change it.
- **Or once the oldest waited** (`improveMaxWaitDays`): A batch starts when the oldest waiting suggestion is this old and at least 3 wait. Default: 4 days. Takes 1 to 60 days. Only you change it.
- **Hours between batches** (`improveMinHours`): No batch starts by itself sooner than this after the last one started. Default: 12 hours. Takes 1 to 168 hours. Only you change it.
- **Batches a week** (`improveRunsPerWeek`): At most this many batches from Monday to Sunday, yours included; past it, none starts by itself until Monday. Default: 4 batches. Takes 1 to 28 batches. Only you change it.
- **Spend per batch** (`improveRunUsd`): At list price. A batch stops here and leaves the suggestions it did not reach for the next one; 12 turns and 20 tool calls are its other caps. Default: 1.5 USD. Takes 0.25 to 20 USD. Only on the Mac. Only you change it.
- **Spend per week** (`improveBudgetWeekUsd`): At list price, every batch from Monday to Sunday. Once reached, none starts by itself until Monday; a batch started by itself never spends more than what is left. Default: 5 USD. Takes 0.5 to 100 USD. Only on the Mac. Only you change it.
- **Start batches at** (`improveRunAt`): Batches start by themselves only in this hour, so one is ready before your day starts. Empty: any hour. Default: empty. Only you change it.
- **Apply approved changes** (`improveApply`): Apply writes the changes you approved to their files (the global instructions, a project’s CLAUDE.local.md, a personal skill, a project section), after checks, with a backup and Undo. Changes to files in a repository become a session to start instead. Off: copy the text. Default: off. Only on the Mac. Only you change it.
- **Prune loop-added rules** (`improvePrune`): Once a month, or when a file nears its size budget, the reviewer looks again at the rules the loop added that are past their review date, with how often their problem came back and what they cost, and proposes to keep, merge, shorten, move or remove each. You approve each change as in any batch. Rules you wrote yourself are never part of it. Default: off. Only on the Mac. Only you change it.
