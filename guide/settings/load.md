---
title: "Settings: This machine’s load"
summary: When this machine counts as strained or critical, what waits then, and how many sessions may run at once. Storage and backup shows the load now.
section: Settings
order: 1719
keywords: [this machine’s load, settings, preferences, options, strained, critical, slow mac, overload, memory, cpu, swap, cap on sessions, too many sessions, start nothing by itself while critical, strained from this load per core, critical from this load per core, running sessions that others started, of these started by one, running sessions yours too]
---

Open **Settings** (at the foot of the sidebar), choose **This machine’s load** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`. What the levels mean: [When this machine is under load](../slot/when-the-machine-is-loaded.md).

- **Start nothing by itself while critical** (`loadHoldsStarts`): While this machine is critical and for a minute after, routines, wake-ups, sessions that sessions or the Master start, and the heavy slot for a new session wait; you are told once. What you start yourself is never held. Default: on. Only on the Mac. Only you change it.
- **Strained from this load per core** (`loadStrainedPerCore`): The 1-minute load divided by the performance cores, for 2 minutes. Memory pressure and a fast growing swap count too. Default: 2 per core. Takes 0.5 to 50 per core. Only on the Mac. Only you change it.
- **Critical from this load per core** (`loadCriticalPerCore`): The same for a minute; also when the system itself says that memory is critical. Never under the line for strained. Default: 4 per core. Takes 0.5 to 100 per core. Only on the Mac. Only you change it.
- **Running sessions that others started** (`startedSessionsAtOnce`): The most sessions running at once that sessions, routines and the Master started, together. One more is refused with the reason, and nothing is queued. Default: 6 sessions. Takes 1 to 100 sessions. Only on the Mac. Only you change it.
- **Of these, started by one** (`startedSessionsEach`): The most that one session, one routine or the Master may have running at once. Default: 3 sessions. Takes 1 to 100 sessions. Only on the Mac. Only you change it.
- **Running sessions, yours too** (`sessionsAtOnce`): The most sessions Vitrine runs at once, whoever starts them; 0 for no cap. Waking one that sleeps is not counted against it. Default: 0 sessions. Takes 0 to 200 sessions. Only on the Mac. Only you change it.
