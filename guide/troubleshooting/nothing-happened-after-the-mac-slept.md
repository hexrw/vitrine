---
title: Nothing happened after the Mac slept
summary: Why a session, a wake-up, a reminder or a routine did not carry on after the Mac slept, and what to do.
section: Troubleshooting
order: 1940
keywords: [mac slept, after sleep, nothing happened, stopped, did not continue, missed, lid, overnight, hibernation, hibernated, command hangs, wait never ends, wake-up did not fire, routine did not run]
---

Vitrine's clock stops while the Mac sleeps. When it wakes, what came due runs on the next tick, late.

| What | What to check |
|---|---|
| A session stopped mid-response | Look for **Carry on** in its menu or its page's **Scheduled** block, and the setting **Carry on after the Mac slept** ([Carry on after the Mac slept](../scheduling/after-the-mac-slept.md)) |
| A wake-up a session set | Late wake-ups still come. Missed while the Mac slept for over a week, it waits for you, its note in the Inbox ([Wake-ups a session sets itself](../scheduling/wake-ups.md)) |
| A reminder | It comes late, saying "came late: the Mac was asleep" |
| A routine | Its **When a time is missed** decides: **Skip**, or **Ask me** ([Routines](../scheduling/routines.md)) |
| A command that waits, such as `vitrine session wait` or `vitrine slot acquire` | Nothing: it goes on within seconds of the Mac waking, after a long sleep that wrote the memory to disk (hibernation) too, and ends when what it waits for is there or its time is up |
| A phone could not reach Vitrine | The Mac answers nothing while asleep ([When the Mac cannot be reached](../remote/when-the-mac-cannot-be-reached.md)) |

Wake-ups, routines and remote access work only while the Mac is awake. To keep it from sleeping when idle: [Keep this Mac awake](../remote/keep-this-mac-awake.md).
