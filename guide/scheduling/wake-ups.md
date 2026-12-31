---
title: Wake-ups a session sets itself
summary: How a session asks to be woken later, at a time or once something has happened, where you see its wake-ups, and how to wake it now or cancel.
section: Reminders, routines and wake-ups
order: 730
keywords: [wake-up, wake up later, scheduled wake, vitrine wake, woken as a branch, check later, ci, deploy, timer, cancel wake, wake now, wait for, waits for, wait for ci, pull request checks, wait for a file, wait for another session, wake-check, check command, last look]
---

A session Vitrine runs can ask to be woken later with a note to itself, end its turn, and carry on then in the same conversation: to check a CI run, a deploy, a review, or a limit that resets at a known time.

## Where you see them

- On the Sessions page, a clock and the time in the open session's bar. Its row says it on hover, and on its second line once the wake-up is due.
- In the session's menu, with what you can do about it.
- On the session's page, a **Scheduled** block.
- On the **Calendar**, the **Wake-ups** layer.

At the time, Vitrine types the note into the session, marked as its own wake-up, never as your words. It waits while the session works or holds your unsent text, and never types over a question it asks you.

## Waiting for something to happen

In place of a time, a session can wait for a thing. Vitrine looks by itself, no model runs and nothing of your plan is spent until it has happened:

| It waits for | Vitrine looks |
|---|---|
| a pull request's checks to end, its merge, or a new comment on it; one CI run | once a minute, with your own gh or glab login |
| another of your sessions to rest, to end, or to ask a question | every few seconds |
| a file in its folder to appear or to change | every few seconds |
| a command to succeed | every minute, less often as time goes on |

- Its line in the Sessions list says so: "Waits for the checks of pull request 12, until 03:00". The mark says until when.
- **Scheduled** on its page has what the last look saw, and **Cancel what it waits for**.
- Every wait has a last moment, 12 hours unless the session says otherwise and 7 days at most. If the thing has not happened by then, the session is woken anyway and told so, and your Inbox says "Waited for nothing".
- It counts as one wake-up, however long it waits.

You can ask for it in your own words: "wait until the checks of pull request 12 have ended, then fix what failed".

A command a session wants to wait on is asked about like any other command it runs, because Vitrine then runs it again and again by itself: in the session's folder, for at most 20 seconds each time. Vitrine refuses commands that delete folders, touch credentials or run as another user, those on your own **Never** list, and Claude itself.

## Woken as a branch

A session can also ask for the wake-up to go on in a branch of it: at the time Vitrine copies the session and the copy gets the note, under the session it came from ([Branch a session](../sessions/branch-a-session.md)). That is the better way when the session is large and you still read it or work in it, because its own checks then neither make it longer nor wait for you to finish. What the branch finds stays in the branch, so when the session needs the answer to go on, waking the session itself is better; ask it for the way you want.

## Wake now or cancel

In the session's menu or the palette:

- **Wake now with its note** types it now, whatever the caps. One in a branch starts the branch.
- **Cancel the wake-up**.

## When it waits for your plan's limits

While little of your plan's 5-hour window is left, a wake-up waits for the reset: "Waits for your plan's limits until 15:00". **Wake now** does not wait. One that says "Stopped by the plan limit; carries on at 15:01" was made by Vitrine: [Carry on after a plan limit](after-a-plan-limit.md).

## When it cannot be delivered

A cap reached, scheduling off, the Mac asleep for over a week, or the session open in another terminal: the wake-up waits for you, its note in the Inbox.

## Settings

In Settings, **Scheduling**, only you change them: **Let Vitrine wake and start sessions by itself**, how many may wait per session and per day, the shortest delay and how far ahead, how many in a row without a word from you, and how much one wake-up and a day of scheduled work may spend. Sessions cannot change them.

Wake-ups run only while the Mac is awake. For a session that was stopped by the Mac sleeping: [Carry on after the Mac slept](after-the-mac-slept.md).
