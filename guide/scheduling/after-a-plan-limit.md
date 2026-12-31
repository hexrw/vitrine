---
title: Carry on after a plan limit
summary: Let a session that your Claude plan's limit stopped go on by itself once the limit has reset, and see or cancel that.
section: Reminders, routines and wake-ups
order: 745
keywords: [plan limit, limit reached, usage limit, stopped by a limit, hit your limit, carry on after a limit, resume after reset, continue after reset, 5 hour window]
---

When your plan's 5-hour window or weekly limit is used up, Claude Code stops the session in the middle of its work, and it waits until somebody types. Vitrine can tell it once to go on, a minute after the limit has reset.

## Turn it on

- For one session: **Carry on after a limit** in its menu, under **On its own**, or under **Start options** when you start it. It works for a session a limit has stopped already, as long as the reset is still to come.
- For every session: **Carry on after a limit** in Settings, **Scheduling**. Off by default. A session's own switch wins over it. Sessions of routines follow this setting.
- From a terminal: `vitrine session new <folder> --carry-on`.

## What you see

The session's row says "Stopped by the plan limit; carries on at 15:01". Its menu, and the **Scheduled** block on its page, have **Carry on now** and **Do not carry on after the limit**. If you write to the session first, Vitrine drops it.

What it types is marked as Vitrine's, never as yours: carry on from where you stopped, and check what was done before repeating a step. It carries no approval of yours, so permission prompts ask as always.

## It does this once

A session that meets the limit again within an hour is not tried a second time: the Inbox says so, and **Carry on now** is in its menu. The caps for wake-ups hold here too: one whose context would cost too much to read again is held, and the Inbox says why.

A spend limit or missing credit has no reset, so nothing is carried on after one.

To see when your limits reset: [Plan limits and several accounts](../usage/plan-limits.md).
