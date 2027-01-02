---
title: Keep this Mac awake
summary: Stop the Mac from going to sleep when idle, so sessions keep working and a paired phone can reach it.
section: Remote access
order: 855
keywords: [keep mac awake, keep the mac awake, mac awake, stay awake, prevent sleep, stop sleeping, no sleep, idle sleep, mac sleeps, mac went to sleep, battery, plugged in, caffeinate, while sessions work, battery floor, until a time, for 2 hours, why awake, slept during work, mac slept while working, tooltip]
since: 2026-12
---

An idle Mac goes to sleep, and then working sessions stand still and a paired phone finds nothing. Vitrine can hold the Mac's idle sleep off for you, all the time or only while there is work. It is off until you choose when.

## Turn it on

1. On the Mac, open **Settings** and choose the **Sessions** group, or type "awake" in **Search settings**. The palette (⌘K) finds it too.
2. Under **Keep this Mac awake**, choose when:
   - **While sessions work**: as long as a session Vitrine runs is in a turn, a routine runs, or a wake-up or a routine is due within 5 minutes. It lets go 5 minutes after the last of them, so a short pause between two turns changes nothing.
   - **Always**.
   - **While sessions work or remote access is on**: either, so a paired phone can reach the Mac too.
   - **While remote access is on**.

The "i" beside the setting says what it does, what it does not do, what it costs and what it does right now: point at it, reach it with Tab, or tap it.

## Say how far it may go

These stand under it, and each has a sensible start:

- **Keep this Mac awake on battery too** is off: on a laptop it holds only while the Mac is plugged in.
- **Let it sleep under** counts once that is on: below 20 % of charge it lets go, so the battery is not run flat.
- **Keep it awake until** ends it once: **For 1 hour**, up to 8, or **Until a time…** such as 08:00. After that the Mac sleeps as usual until you choose a new time or **No end**.
- **Long-living sessions keep it awake** is off: a [long-living session](../sessions/long-living-sessions.md) that is about to go on by itself does not count, only its turns do. Turn it on when such a session should work through the night.

## See why it is awake

The line under the setting says what it does now and why: "Awake: 3 sessions working; lets go 5 min after they rest.", "Not holding: on battery." or "Not holding: nothing is working.". `vitrine doctor` says the same on its awake line. **Off** turns it off again: "Off: Vitrine does not keep the Mac awake."

## When it slept during work

If the Mac went to sleep while sessions were working, the Inbox tells you once: "The Mac slept 15:56 to 21:34 while 2 sessions were working", with why it could and a link to this setting. A sleep under 5 minutes is not told. Settings, **Inbox**, has it as "Mac slept during work": make it quiet there, or turn it off. What the sessions do after such a sleep is on [Carry on after the Mac slept](../scheduling/after-the-mac-slept.md).

## What it does not stop

- Only idle sleep: the display may still turn off.
- A closed lid, Sleep in the Apple menu, a low battery or heat still put the Mac to sleep.
- A restart of Vitrine (an update) lets go for a few seconds.

## Good to know

- These settings change only on the Mac: on a paired device they show read-only, marked **only on the Mac**. The helper and the master never change them.
- While remote access is on and nothing keeps the Mac awake, Settings' **Remote access** group says "This Mac will sleep when idle, and then it cannot be reached:" with a link to this setting.
- "Could not hold: …" says why it failed; `vitrine doctor` shows the same on its awake line.
- From a terminal: `vitrine settings set keepMacAwake sessions` (or off, always, both, remote), `vitrine settings set keepAwakeOnBattery true` and `vitrine settings set keepAwakeUntil "2027-01-31 08:00"`.
- It is not a session's own **Keep awake**, which only keeps one session from being put to sleep: [Keep a session awake](../sessions/keep-awake.md).

Related: [When the Mac cannot be reached](when-the-mac-cannot-be-reached.md), [Carry on after the Mac slept](../scheduling/after-the-mac-slept.md).
