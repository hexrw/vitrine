---
title: Keep this Mac awake
summary: Stop the Mac from going to sleep when idle, so sessions keep working and a paired phone can reach it.
section: Remote access
order: 855
keywords: [keep mac awake, keep the mac awake, mac awake, stay awake, prevent sleep, stop sleeping, no sleep, idle sleep, mac sleeps, mac went to sleep, battery, plugged in, caffeinate]
since: 2026-12
---

An idle Mac goes to sleep, and then working sessions stand still and a paired phone finds nothing. Vitrine can hold the Mac's idle sleep off for you. It is off until you choose when.

## Turn it on

1. On the Mac, open **Settings** and choose the **Sessions** group, or type "awake" in **Search settings**.
2. Under **Keep this Mac awake**, choose when:
   - **While a session is working**: only while a session Vitrine runs is working.
   - **While remote access is on**: so a paired phone can reach the Mac at any time.
   - **While a session works or remote access is on**: either.
   - **Always**.
3. On a laptop, it holds only while the Mac is plugged in. To hold on battery too, turn on **Keep this Mac awake on battery too**; it costs charge.

The line under the two settings says what it does now, such as "Keeping this Mac awake: 2 sessions working.", "Not holding: on battery." or "Not holding: nothing is working.". **Off** turns it off again: "Off: Vitrine does not keep this Mac awake."

## What it does not stop

- Only idle sleep: the display may still turn off.
- A closed lid, Sleep in the Apple menu, a low battery or heat still put the Mac to sleep.
- A restart of Vitrine (an update) lets go for a few seconds.

## Good to know

- Both settings change only on the Mac: on a paired device they show read-only, marked **only on the Mac**. The helper and the master never change them.
- While remote access is on and nothing keeps the Mac awake, Settings' **Remote access** group says "This Mac will sleep when idle, and then it cannot be reached:" with a link to this setting.
- "Could not hold: …" says why it failed; `vitrine doctor` shows the same on its mac awake line.
- From a terminal: `vitrine settings set keepMacAwake remote` (or off, sessions, both, always) and `vitrine settings set keepAwakeOnBattery true`.
- It is not a session's own **Keep awake**, which only keeps one session from being put to sleep: [Keep a session awake](../sessions/keep-awake.md).

Related: [When the Mac cannot be reached](when-the-mac-cannot-be-reached.md), [Carry on after the Mac slept](../scheduling/after-the-mac-slept.md).
