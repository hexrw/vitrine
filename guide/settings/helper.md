---
title: "Settings: Helper"
summary: The small Claude conversation that finds sessions, opens pages and changes these settings for you.
section: Settings
order: 1708
keywords: [helper, settings, preferences, options, helper model, start afresh after, new conversation starts, daily limit, keep conversations for]
---

Open **Settings** (at the foot of the sidebar), choose **Helper** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Helper** (`helper`): The helper’s button, its key (⌘J or Ctrl+J) and its answers. Off, nothing of it runs. Default: on. Only you change it.
- **Helper model** (`helperModel`): The Claude model that answers. Haiku is quick and costs least; the others think more. Default: "Haiku". Takes "Haiku", "Sonnet", "Opus". Only you change it.
- **Start afresh after** (`helperQuietMinutes`): Minutes without a message from you after which the next one starts a new conversation; the earlier one stays a click away. 0 keeps one conversation. Default: 15 minutes. Takes 0 to 240 minutes.
- **New conversation starts** (`helperAfterQuiet`): Empty, or with a short summary of the earlier conversation, so a follow-up still makes sense. Default: "Empty". Takes "Empty", "With a summary".
- **Daily limit** (`helperDailyBudgetUsd`): What the helper may spend in a day, in US dollars at list price; past it, it waits for tomorrow. On a Claude plan it counts against the plan’s limits instead. Default: 1 USD. Takes 0.25 to 20 USD. Only on the Mac. Only you change it.
- **Keep conversations for** (`helperKeepDays`): The helper’s conversations and their transcripts go for good after this many days. Default: 7 days. Takes 1 to 90 days. Only you change it.
