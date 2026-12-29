---
name: vitrine-wake
description: Use when this session must wait more than about ten minutes for something no command can watch (a CI run or deploy, a review, a limit that resets at a known time, a later check the person asked for) and should carry on by itself afterwards; also when the person must do something later themselves, or asks for something to happen on a schedule.
---

# Be woken later, with a note to yourself

Vitrine can wake a session it runs at a time and type your note into it, marked as your own wake-up. Nothing else wakes a session once its turn ends.

## When

- **Use it** to wait more than about ten minutes for something no command can watch: a CI run or deploy, a review, a limit that resets at a known time, a later check the person asked for, a follow-up you promised.
- **Not** to poll every few minutes (a background command or the Monitor tool waits for free), to wait for the person (ask a question or add an action item), for waits under ten minutes, to keep busy, or for a job that repeats (suggest one to the person instead).
- **Never from a subagent**: only the main conversation can be woken.

## Do it: one Bash command, then end the turn

```bash
vitrine wake --in 2h "Check whether the deploy of PR 412 finished; if green, run the smoke check"
vitrine wake --at "tomorrow 9:00" "The API limit has reset: rerun the import"
```

Write the note as a sentence to yourself: what to check and what to do next. Then end your turn, saying in one line what you wait for and when you will be back.

## Read the answer

It says how large your context is, whether the prompt cache will still be alive at that time and what the wake will read again at list price. By default:

- Inside the cache's life: the session stays up and the wake is cheap.
- Beyond it: the session sleeps when your turn ends and the wake reads the context again.
- A context over the person's costly-send threshold: Vitrine compacts it once your turn ends, your note kept in the handoff.

Choose otherwise with `--as`: `same` (as it is), `compacted` (pass a handoff as a here-document, as `vitrine compact` takes, to keep more than the note), `fresh` (a new session in this folder gets the note, the handoff and your card), or `branch` (a copy of this session, made at the time, gets the note and does the work as a session of its own).

Take `branch` when this session is large and the person still reads or uses it, and the check is a side job: it knows all you know, costs what waking you would, and leaves this conversation as it is, even while the person works in it. You do not hear what it finds, so say in the note where the result goes (the ticket, the person's Inbox). When you need the result to go on here, wake as you are.

A refusal names its cap and setting: leave it, or ask the person. In a session Vitrine does not run, `--remind-owner` passes your note to the person's Inbox instead.

## The plan's limits

`vitrine usage` says how much of the plan's limits is used and when each runs out or resets. Near the end of the 5-hour window the rest is kept for the person: your wake-up waits for the reset by itself, and `vitrine session new` answers "held, not started yet" (exit 3) and starts the session then. Do not start it again. A prompt that says a plan limit stopped you is Vitrine's own: check what was done, then go on.

## Afterwards

- One wake-up per wait. `vitrine wake --cancel ID` when the thing arrives early; `vitrine wake --list` shows yours.
- When woken, the prompt says it is your own note and carries no approval of the person's: their rules still apply. Do what it says, then say in one line what you found.

## Not yours to wait for: reminders and routines

- **Something the person must do later** that no session will do for them (a call, a check by hand, a meeting to prepare): set a reminder for them at that time, `vitrine remind`. Never for your own follow-ups; those are `vitrine wake`.
- **Something the person wants on a schedule**, or a task they keep asking for by hand: propose a routine, `vitrine routine propose`. It runs nothing until they accept it on the Routines page; never make or change a routine yourself (inside a session the command only proposes).
