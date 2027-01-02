---
title: When this machine is under load
summary: Vitrine says when this machine is strained or critical, starts nothing by itself while it is critical, and caps how many sessions run.
section: The heavy slot
order: 1520
keywords: [load, strained, critical, slow mac, overloaded, memory pressure, swap, cpu, held, starts held, nothing starts by itself, too many sessions, cap, limit sessions, busiest programs]
---

Many sessions and what they run can bring a small machine down. Vitrine reads its load every 15 seconds and calls it one of three things:

| Level | When |
|---|---|
| **Fine** | Neither of the others |
| **Strained** | The load is 2 or more per performance core for 2 minutes, the system says that memory is short, or the swap grew by a gigabyte in 5 minutes |
| **Critical** | The load is 4 or more per performance core for a minute, or the system says that memory is critical |

A short burst does not count, and a level is left only after a minute well under its line.

## Where you see it

- The foot of the sidebar shows a mark with the load while the machine is strained or critical. It opens the numbers, the three busiest programs that sessions started, and the last hour.
- **Storage and backup** shows the same at any time, under **This machine’s load**.
- `vitrine presence` and `vitrine slot status` say it in a terminal.

## What waits while it is critical

Routines, wake-ups, the Master's check-ins, a session that another session starts, a long-living session that would go on, and the heavy slot for a session that does not hold it. A session the Master would start at once becomes a card, and your press starts it. Your Inbox says so once ("Held: this machine is under load"), and once more after half an hour. A minute after the machine has room again they run; a routine that waited did not miss its time.

What you start yourself is never held. **New session** says on a line under its button that the machine is under load, and starts all the same.

Sessions are told as well: before a heavy command Claude reads that the machine is strained and what to do about it.

## How many sessions may run

Sessions that sessions, routines and the Master started: 6 at once, and 3 for each of them. One more is refused with the reason, and nothing is queued. Your own have no cap unless you set one. A session that sleeps does not count.

Change any of this in [Settings, This machine’s load](../settings/load.md).
