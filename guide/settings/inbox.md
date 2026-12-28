---
title: "Settings: Inbox"
summary: What happened and is worth knowing: which kinds come in, how long they stay.
section: Settings
order: 1710
keywords: [inbox, settings, preferences, options, kinds of notification, muted kinds, quiet kinds, finished work, show new warnings, keep notifications for]
---

Open **Settings** (at the foot of the sidebar), choose **Inbox**, or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Kinds of notification**: one choice for each kind. **Counted** arrives unread. **Quiet** (`inboxQuiet`) is kept, arrives read and is not counted, except a warning, which always counts. **Off** (`inboxMuted`) is not kept at all. Off by default: "Slept when idle", "Cache expiring". Quiet by default: "Resumed after a restart", "Archived", "Plugin update", "Store updated", "Daemon restarted", "Sessions to import". Only you change it.
- **Muted sessions** (`inboxMutedSessions`): sessions whose notifications arrive already read, each with a way to count it again. A warning always counts. You mute one from a notice in the Inbox. Default: none. Only you change it.
- **Tell of finished work after** (`inboxFinishedAfterMinutes`): A session that worked at least this long and ended while you were not looking tells the Inbox what it ended with. Default: 10 minutes. Takes 0 to 1440 minutes; 0 is never. Only you change it.
- **Show new warnings** (`inboxToasts`): A new warning shows once in the corner of the page you are on. Default: on.
- **Keep notifications for** (`inboxKeepDays`): A notification goes for good this many days after it last came in. Default: 30 days. Takes 1 to 365 days. Only you change it.
