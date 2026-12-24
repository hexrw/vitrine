---
title: "Settings: Retention"
summary: How long removed items and open action items wait before they go.
section: Settings
order: 1707
keywords: [retention, settings, preferences, options, trash, delete after, how long kept, keep trashed items for, move old videos to the trash, expire open items after, remind sessions of open items after, keep deleted skills for]
---

Open **Settings** (at the foot of the sidebar), choose **Retention** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Keep trashed items for** (`trashRetentionDays`): Removed items and their files are deleted for good after this many days, unless restored. Default: 30 days. Takes 1 to 3650 days. Only you change it.
- **Move old videos to the trash** (`videoRetentionDays`): Videos older than this many days move to the trash, except those of pinned sessions. Default: keep videos for good. Takes 1 to 3650 days. Only you change it.
- **Expire open items after** (`todoExpiryDays`): An action item or question in To do that nobody changes for this many days expires; then it goes for good with the trash’s retention. Default: 30 days. Takes 1 to 3650 days. Only you change it.
- **Remind sessions of open items after** (`todoRemindAfterDays`): When you prompt a session whose open action items or questions nobody changed for this many days, Vitrine tells it, at most once a day, to close or update them. 0 never does. Default: 3 days. Takes 0 to 365 days.
- **Keep deleted skills for** (`skillsTrashDays`): A skill deleted on the Skills page waits in its trash this many days, then goes for good. Default: 30 days. Takes 1 to 3650 days. Only you change it.
