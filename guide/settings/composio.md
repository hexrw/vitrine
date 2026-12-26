---
title: "Settings: Composio"
summary: Apps other than GitHub, GitLab and Jira, through Composio, a hosted service. Every call a session makes to a connected app, with its data, passes through Composio’s servers, and Composio keeps the connected apps’ logins.
section: Settings
order: 1716
keywords: [composio, settings, preferences, options, calls a session may make in an hour, calls all sessions may make in a day]
---

Open **Settings** (at the foot of the sidebar), choose **Composio** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Composio** (`composio`): On, its key can be added and tested here. Off, nothing of Composio runs: no request leaves this Mac for it, and a key kept stays as it is until removed. Default: off. Only on the Mac. Only you change it.
- **Calls a session may make in an hour** (`composioCallsPerHour`): How many calls to connected apps one session may make in an hour before Vitrine refuses more, so a loop cannot spend the month’s calls. Default: 120 calls. Takes 1 to 10000 calls. Only on the Mac. Only you change it.
- **Calls all sessions may make in a day** (`composioCallsPerDay`): How many calls to connected apps all sessions together may make in 24 hours before Vitrine refuses more. Default: 2000 calls. Takes 1 to 100000 calls. Only on the Mac. Only you change it.
