---
title: Wake-ups a session sets itself
summary: How a session asks to be woken later to carry on, where you see its wake-ups, and how to wake it now or cancel.
section: Reminders, routines and wake-ups
order: 730
keywords: [wake-up, wake up later, scheduled wake, vitrine wake, check later, ci, deploy, timer, cancel wake, wake now]
---

A session Vitrine runs can ask to be woken later with a note to itself, end its turn, and carry on then in the same conversation: to check a CI run, a deploy, a review, or a limit that resets at a known time.

## Where you see them

- On the Sessions page, a clock and the time on the session's row, while nothing more pressing stands there, and in the open session's bar.
- In the session's menu, with what you can do about it.
- On the session's page, a **Scheduled** block.
- On the **Calendar**, the **Wake-ups** layer.

At the time, Vitrine types the note into the session, marked as its own wake-up, never as your words. It waits while the session works or holds your unsent text, and never types over a question it asks you.

## Wake now or cancel

In the session's menu or the palette:

- **Wake now with its note** types it now, whatever the caps.
- **Cancel the wake-up**.

## When it cannot be delivered

A cap reached, scheduling off, the Mac asleep for over a week, or the session open in another terminal: the wake-up waits for you, its note in the Inbox.

## Settings

In Settings, **Scheduling**, only you change them: **Let Vitrine wake and start sessions by itself**, how many may wait per session and per day, the shortest delay and how far ahead, how many in a row without a word from you, and how much one wake-up and a day of scheduled work may spend. Sessions cannot change them.

Wake-ups run only while the Mac is awake. For a session that was stopped by the Mac sleeping: [Carry on after the Mac slept](after-the-mac-slept.md).
