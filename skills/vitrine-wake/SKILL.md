---
name: vitrine-wake
description: Use when this session must wait more than about ten minutes for something (a CI run or deploy, a pull request's checks, review or merge, another session, a file, a limit that resets at a known time, a later check the person asked for) and should carry on by itself afterwards; also when the person must do something later themselves, or asks for something to happen on a schedule.
---

# Be woken later, with a note to yourself

Vitrine can wake a session it runs, at a time or once something has happened, and type your note into it, marked as your own wake-up. Nothing else wakes a session once its turn ends.

## When

- **Use it** to wait more than about ten minutes: for a CI run or deploy, a review, another session, a limit that resets at a known time, a later check the person asked for, a follow-up you promised.
- **Wait for the thing, not for a time,** whenever Vitrine can look at it (below): guessing a time wakes you too early, and each wake reads your context again.
- **Not** to poll, to wait for the person (ask a question or add an action item), for waits under ten minutes (a background command or the Monitor tool waits for free), to keep busy, or for a job that repeats (suggest one to the person instead).
- **Never from a subagent**: only the main conversation can be woken.

## Do it: one Bash command, then end the turn

```bash
vitrine wake --in 2h "Check whether the deploy of PR 412 finished; if green, run the smoke check"
vitrine wake --at "tomorrow 9:00" "The API limit has reset: rerun the import"
```

Wait for a thing in place of a time; Vitrine looks and no model runs meanwhile:

```bash
vitrine wake --when-pr 412 "Fix the failed checks; if green, ask for a review"   # its checks have ended
vitrine wake --when-pr 412 merged --by 2d "Deploy it"                            # or: comment
vitrine wake --when-run 8123456 "Read the failed job's log"
vitrine wake --when-session 3f2a9c1d "Read what it found and go on"              # rests; or: ended, waiting
vitrine wake --when-file out/report.csv "Read the report"                        # appears, or changes
vitrine wake-check "curl -fsS https://staging.example.com/health" "Run the smoke check"
```

`wake-check` waits until the command exits 0. It runs about every minute, 20 seconds at most, so it must only look and change nothing; it asks for permission like any command. `--by` is the last moment (12 hours without it, 7 days at most): you are woken then anyway and told it did not happen. Exit 4 means it has happened already and nothing was set: go on at once.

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

`vitrine limits` says in a line for each subscription whether it can be used now, how much of it is used and when it resets; `vitrine usage` says when each window runs out at this rate. Near the end of the 5-hour window the rest is kept for the person: your wake-up waits for the reset by itself, and `vitrine session new` answers "held, not started yet" (exit 3) and starts the session then. Do not start it again. A prompt that says a plan limit stopped you is Vitrine's own: check what was done, then go on.

## Afterwards

- One wake-up per wait. `vitrine wake --cancel ID` when the thing arrives early; `vitrine wake --list` shows yours.
- When woken, the prompt says it is your own note and carries no approval of the person's: their rules still apply. Do what it says, then say in one line what you found.

## Not yours to wait for: reminders and routines

- **Something the person must do later** that no session will do for them (a call, a check by hand, a meeting to prepare): set a reminder for them at that time, `vitrine remind`. Never for your own follow-ups; those are `vitrine wake`.
- **Something the person wants on a schedule**, or a task they keep asking for by hand: propose a routine, `vitrine routine propose`. It runs nothing until they accept it on the Routines page; never make or change a routine yourself (inside a session the command only proposes). When most of its runs would find nothing, propose it with a check, `--check "gh pr list | grep ." --check-nothing 1`: a command that only looks, whose exit 0 starts the session and whose other exit means nothing to do, at no cost.
- **You are a routine's run** and its task failed or could not be done: `vitrine routine result failed "<why>"` before you end; `nothing` when there was nothing to do. Without it the run counts as done.
