# Scheduling and wake-ups

Work that goes on later by itself: a session that wakes, a task every morning, a reminder for you. How to, step by step, and what to do when it does not work: [Leave a session to work alone](../guide/sessions/leave-a-session-to-work-alone.md), [Wake-ups a session sets itself](../guide/scheduling/wake-ups.md), [Routines](../guide/scheduling/routines.md), [Reminders and events](../guide/scheduling/reminders.md), [Carry on after the Mac slept](../guide/scheduling/after-the-mac-slept.md).

## How it works

A session Vitrine runs can ask to be woken at a time with a note to itself (`vitrine wake`), end its turn, and be woken then in the same conversation, folder and tools, its note typed as a prompt marked as its own. The scheduler that does it is a clock in the web server in front of the session daemon's existing calls; nothing in the daemon changes.

| Part | Code | Owns |
|---|---|---|
| Rules | `src/core/schedule.ts` | Plain functions: the caps a new wake-up meets (`newWakeRefusal`), how it will wake given the context and the cache (`wakePlan`), what a due entry does at a tick (`decide`), lateness, the clock's gaps, the marker |
| Store | `src/core/schedule-store.ts`, tables `schedules`, `schedule_runs`, `clock_gaps` (migration 30) | Entries, what happened each time one came due, when the clock stopped; every change of state through one conditional update (`moveEntry`, `deliver`) |
| Times | `src/shared/when.ts` | `--in` durations and `--at` times: a fixed grammar with a table of tests |
| Command | `src/cli/wake.ts`, `wake-when.ts` | `vitrine wake`: set, `--list`, `--cancel`; `vitrine wake-check`; what may be waited for, and the first look |
| What may be a check | `src/core/wake-check.ts` | Asked when one is set and before each look |
| Waits | `src/core/wake-when.ts` (the stored form, the pace, the words), `wake-look.ts` (one look), `wake-forge.ts` (what gh and glab are asked and how they answer), `src/server/wake-waits.ts` (the looks on the clock's tick) | [Waiting for something to happen](#waiting-for-something-to-happen) |
| Clock | `src/server/scheduler.ts` | The tick, delivering through the daemon, sleeping a session for its wake-up, the owner's touch, the spend, Wake now and Cancel |
| Routes | `src/server/schedule-routes.ts` | `POST /api/hosted-sessions/wake-ups/:id/cancel` and `.../now`, on the terminals bridge (its checks) |
| Hooks | `src/hooks/wake.ts`, called from `src/cli/hook.ts` | A wake-up's prompt said for what it is; notes queued for the next prompt; spend notes |
| Skill | `skills/vitrine-wake/SKILL.md`, one line in `instructions.md` | When to use it and when not |
| Pages | `web/src/lib/wake-ups.ts`, `features/terminal/wake-up-mark.tsx`, `features/session/scheduled-block.tsx`, words in `WAKE_UP` (`glossary-terminal.ts`) | The row's and the bar's mark, the Scheduled block, the menus' entries |
| The plan's limits | `src/core/plan-share.ts` and `src/server/plan-gate.ts` (what waits), `src/core/limit-stop.ts`, `src/core/limit-wake.ts`, `src/server/limit-carry-on.ts` (carrying on) | [The plan's share kept for you](#the-plans-share-kept-for-you), [After a plan limit](#after-a-plan-limit) |
| After the Mac slept | `src/core/after-sleep.ts` (rules), `src/core/after-sleep-store.ts` (rows), `src/server/after-sleep.ts` (on the tick), `src/server/after-sleep-routes.ts` (Carry on), `web/src/lib/after-sleep.ts`, words in `AFTER_SLEEP` (`glossary-terminal.ts`) | Carrying on a session the Mac's sleep stopped mid-response ([After the Mac slept](#after-the-mac-slept)) |

## An entry's action

Every entry carries an action, stored with it: what it does when due. Phase one writes two: `wake` types the note into a hosted session (waking it first), and `notify` puts the note in the owner's Inbox (a session Vitrine does not run, `--remind-owner`). The next phases add `start` (start a session with a prompt) and `run` (run a command or script, no agent at all): the entry's `payload` holds what the action needs (a command line, a folder), so routines that run a plain script need no change to the table. `kind` says what made the entry (`wake` now; `routine`, `reminder` later) and `target_kind`/`target_id` what it acts on.

How a session is woken is an open set too (`payload.as`): `same`, `compacted`, `fresh`, `branch` ([In a branch](#in-a-branch)); a stored word a build does not know is read as `same`, so a later way needs no migration.

## Asking: `vitrine wake`

```bash
vitrine wake --in 2h "Check whether the deploy of PR 412 finished; if green, run the smoke check"
vitrine wake --at "tomorrow 9:00" "The API limit has reset: rerun the import"
vitrine wake --in 3h --as compacted "Answer the review" <<'END_HANDOFF' ... END_HANDOFF
vitrine wake --at 18:00 --as branch "Check the nightly import and write down what failed"
vitrine wake --when-pr 412 "Fix the failed checks"       # or --when-run, --when-file, --when-session
vitrine wake-check "test -s out/report.csv" "Read the report"
vitrine wake --list [--all] [--json]
vitrine wake --cancel w-3f2a9c1d | all
```

- **Who.** The session it runs in, found through `$VITRINE_TERMINAL`, and only itself: no session can wake another, and `--cancel` and `--list` see its own only. A session Vitrine does not run (a plain terminal, herdr, the desktop app) cannot be woken: the command exits 3 and says so; with `--remind-owner` the note goes to the owner's Inbox at the time (`wake-owner`).
- **Exit status.** 0 set, 2 refused by a cap or the switch (the answer names the setting and how to see it), 3 not hosted, 4 nothing set since what it waits for has happened already, 1 anything else.
- **The row.** The command writes it itself, as `vitrine notify` does; the server's next tick reads it.
- **Times.** `--in`: `45m`, `2h`, `1d`, `1h30m`, or the same in words (`6 minutes`, `1 hour 30 min`, `2 days`, `1 week`; `min`, `hr`, `hrs` too) (`90s` is refused by the shortest delay). `--at`: `14:00` and `2pm` (the next time the clock shows it), `today 18:00`, `tomorrow 9`, `fri 14:30`, `17 dec 10:00`, `2026-12-17 09:00`, an ISO time with its zone, `in 2h`. Local time; a time a daylight-saving change skips runs at the first valid time after it.
- **Permission.** `vitrine hooks install` writes `Bash(vitrine wake *)`, `Bash(vitrine remind *)` and `Bash(vitrine routine *)` beside `Bash(vitrine compact *)`, so none of these commands ever stops at a permission prompt (inside a session `vitrine routine` only lists, shows and proposes; a proposal runs nothing until the owner accepts it).

### The context rule

Before it sets anything, the command reads the session's context (`readContext`, as the compaction reminders do), its prompt cache's lifetime (`sessionCaches`: an hour for the main conversation on a subscription, five minutes otherwise, five when nothing says) and its model, and decides how the session will wake (`wakePlan`):

| Context | Cache at the wake time | Default | Sleeps at the turn's end |
|---|---|---|---|
| unknown, or under the costly-send threshold | alive | as it is (`same`) | no: it stays up and stays warm |
| unknown, or under | gone | as it is | yes |
| over | alive | as it is | no |
| over | gone | compacted first | yes, after the compaction |

- "Over" is the costly-send rule's (`coldSendWarn` and `coldSendAt`, Settings, Sessions: 500,000 tokens by default), or a cold re-read that alone would cost more than a wake-up may spend (`wakeSpendUsd`). With `coldSendWarn` off only the spend counts.
- The cache is alive at the wake time when the delay plus two minutes (the turn's last reply refreshes it a little later) fits in its lifetime. Within it the session stays up: there is nothing to save, and a sleeping session read everything again anyway (a resumed Claude Code session builds its request anew). Beyond it the session sleeps when the turn ends: the wake costs the same asleep or awake, and sleeping frees its memory.
- `--as` overrides the default: `same`; `compacted` (compacts once the turn ends, through the same request and detached run as `vitrine compact`, its handoff the one given on standard input with the note added, or the note alone, the focus `--focus` or the note); `fresh` (at the time `create` starts a new session in the same folder, titled "<title> (woken fresh)", given the note, the handoff given on standard input and a pointer to the old session's card; the old one sleeps when its turn ends and stays as it was); `branch` ([In a branch](#in-a-branch)), which the rule never chooses by itself. `--as same` or `--as branch` whose cold re-read alone exceeds `wakeSpendUsd` is refused.
- The answer says it in a few lines, for instance:

```
Wake-up w-3f2a9c1d set for Wed 16 Dec 14:02 (in 2 h), as it is. You get your note then, marked as your own wake-up.
End your turn now, saying in one line what you wait for and when you will be back.
Context: 412k tokens and the cache (1 h) will be gone by then: reading it all again would cost about $3.30 at list price (Opus 5.5).
Woken as it is (412k is under the 500k threshold). This session sleeps when your turn ends.
Cheaper: --as compacted (compacts once your turn ends, your note kept in the handoff; a handoff on standard input keeps more) or --as fresh (a new session in this folder gets your note and handoff).
Pending for this session: 1 of 3. Chain: 2 of 5. vitrine wake --cancel w-3f2a9c1d takes it back.
```

### Waiting for something to happen

A wake-up can wait for a thing in place of a time. No model runs meanwhile: the server looks, on the clock's own tick, and the session is woken when it has happened.

| Asked with | Happens when | Looked at |
|---|---|---|
| `--when-pr N [checks\|merged\|comment]` | the pull request's checks have ended (some, and none runs), it is merged, or somebody commented or reviewed since; a branch's name for the checks of its newest commit | once a minute, `gh` or `glab` by the folder's `origin` |
| `--when-run ID` | the CI run, or GitLab pipeline, has ended | the same |
| `--when-session ID [idle\|ended\|waiting]` | another session Vitrine runs rests, does not run any more, or waits for an answer | every tick |
| `--when-file PATH` | the file appears, or changes when it is there already | every tick (`stat`) |
| `vitrine wake-check "COMMAND"` | the command exits 0 | every minute, or `--every` (30 seconds at least) |

- **Its last moment** is `--by` (a length of time or a time; 12 hours without it, 7 days at most, and never past `wakeMaxDays`). The session is woken then anyway, told it did not happen, and the Inbox says so (`wake-nothing`). What cannot happen any more (a pull request closed without being merged) wakes it at once.
- **One entry.** The wait is JSON in the entry's `condition` (`WakeWait`); `next_at` is its last moment until it has happened, then now, and from there on it is a wake-up due like any other: the same caps, waiting, holding, sleeping and spend. It counts once toward the day's however long it waits. A build that cannot read a condition wakes the session at its last moment.
- **The first look is the command's.** Something mistyped, a missing tool or login is refused at once with why; what has happened already sets nothing and says so (exit 4).
- **The pace.** After every ten looks at a command or a forge the gap doubles, up to five minutes (`lookGap`). At most three of those looks run at once, 20 seconds each, and the tick never waits for one. What a look saw is kept with the entry, so a restart goes on where it was, and after the Mac slept each wait gets one look, not one for each it missed. One whose last moment passed meanwhile is looked at once more before it is told that it did not happen. A look that could not be made (no network, a tool that failed) is no answer: it is kept as trouble, shown, and made again.
- **Sleeping.** What it waits for may come any moment, so a session woken as it is stays up while its cache lives and sleeps only then; `wakePlan` counts the cache at the last moment, the dearest it can be.
- **What it is told.** Behind the marker: what it waited for, what was seen, and its note. What was seen is data: a commenter's login or a check's name is cut and cleaned, a comment's words are never passed on, and of another session it hears that session's state and nothing else.
- **A file** must be in the session's folder, or in the checkout it stands in when that is a worktree of the same repository, once every link is followed, at each look.
- **With scheduling off** nothing is looked at.
- **A session moved to another computer** goes on waiting for a pull request or a run there. A file, another session and a check command are the first computer's (and nobody allowed the command on the second): such a wait ends on arrival, and the session is told to set it again.

A check command runs later and again and again, without anyone at the prompt, so:

- It has a command of its own, `vitrine wake-check`. Every install allows `Bash(vitrine wake *)`, and an allow rule must not let a command run another one; `wake-check` has no rule, so Claude Code asks as for any command. `vitrine wake --when-exit` only says so.
- Refused when it is set (`checkRefusal`, `src/core/wake-check.ts`): what the never-run list holds ([chat.md](chat.md#the-never-run-list)), what the never list holds (`NEVER` in `src/core/auto-accept.ts` and the owner's own `autoAcceptNever`), what a long-living session's owner has not ticked ([long-living.md](long-living.md#the-guard)), whether they are there or not, `claude`, and heavy work while the heavy slot is on. The server asks the same right before each look: one barred meanwhile is not run, and the wait ends as one that cannot happen any more, with why.
- It runs as `/bin/sh -c`, no profile read, in the session's folder, with the few variables a script routine gets (`KEPT_ENV`), the session's own `PATH`, and the session's markers (`$VITRINE_TERMINAL`, `$CLAUDE_CODE_SESSION_ID`). What it leaves running is killed when it ends.
- Nothing it runs passes for the owner. The guards find who asks by the `claude` process above the caller, and a command the server starts has none, so the server names its process as the session's while it runs (`startedFor` in `src/core/vault/caller.ts`).

## The clock

`Scheduler` in `src/server/scheduler.ts`, started by `serve()`: a tick every 15 seconds (`VITRINE_SCHEDULER_TICK_MS`) and once at start. It sets no long timers, which would not run while the Mac sleeps.

- **Gaps.** Two ticks more than two minutes apart: the gap is recorded in `clock_gaps`, `down` when the server started after the last tick it kept (`<data>/scheduler.json`), else `asleep`. The tick that saw a gap delivers nothing; the next one, a normal interval on, does (after a dark wake the Mac may sleep again within seconds). A deploy inside two minutes is no gap: the first tick delivers what came due.
- **Late.** A wake-up's late window is 15 minutes: inside it, on time; later, delivered once, the hook saying how late and why (the gap that held it); more than 7 days late, held for the owner.
- **The master's check-ins** ride on the same tick (`checkIns` in `SchedulerOptions`, `Master.checkInTick`): a slot of `masterCheckInTimes` is decided once, on a settled tick; one missed while the Mac slept or the server was down runs once after, only under 3 hours late, several folding into one; never two within 30 minutes. The tick starts the master's turn and never waits for it ([master.md](master.md), "Check-ins").
- **Many due at once.** Oldest first, through the daemon's one-at-a-time wake queue; at most `scheduledStartsPer10Min` (6) delivered per ten minutes and none while `scheduledAtOnce` (3) woken sessions work; the rest wait and say so.

### What a due wake-up does

| The session | What happens |
|---|---|
| Sleeping | `prompt` wakes it (through the wake queue) and types the note |
| Running, idle | `prompt` types the note at once (after reading that no draft holds its box) |
| Working | waited for; after 30 minutes it is also queued: the note rides on the next prompt (the hook) or is typed once idle, whichever comes first |
| Waiting on the owner | never typed over the question: queued at once; the row says "Wake-up due, waiting for you" |
| Holding the owner's draft | waited for |
| Starting | waited for |
| Archived | archiving cancelled it (`archive` in `src/core/lifecycle.ts`); the Done dialog lists it |
| Removed | cancelled at the next tick |
| Running elsewhere | held; the Inbox carries the note |
| Over a cap, or scheduling off | held; the Inbox carries the note; the owner's Wake now still delivers it |
| The daemon refuses | held as failed; the Inbox says why |

The note is typed as one prompt: `[Vitrine wake-up w-3f2a9c1d · asked by this session at 12:02 · due 14:02] Check whether …` (`wakeMarker`). Right after a resume Claude Code (2.1.348, a compacted session woken) can take the prompt's Enter as typed text and leave the note in its box: a moment later the clock reads the box (`read`'s `draft`) and, when it still holds the wake-up's marker, presses Enter once (`send`). Each delivery writes a run: when, late or not and why, the chain number, the context it read again and whether the cache was warm then (`coldSend`), and the session's spend at list price then, the baseline its own spend is counted from. The indexer reads transcripts on its own only while a page listens, so each tick asks it to read the sessions due and those woken and not touched since (`Indexer.request`), and the context and cache come from the transcript's own end when the board has not read it yet; `vitrine wake` reads them the same way, before the indexer has seen the turn that asks.

### In a branch

`vitrine wake --as branch`: the work goes on in a branch of the session ([sessions.md](sessions.md), "Branch"), so a large session its owner still reads does not grow by its own check-ins.

- **At the time, not before.** The due entry calls `branchSession` (`src/server/branch.ts`) with the marker and the note as the first prompt: the whole conversation up to its last finished reply, the original's kind, model and start options. The marker says "asked by the session this one was branched from"; the prompt hook adds which session it is a copy of, and that it carries no approval of the owner's.
- **The original is left alone.** Nothing is typed into it and it is not woken, so its turn, its question, the owner's draft or another terminal it runs in hold nothing up (`decide` is asked as for a session that does not run), and Wake now works then too. Past the cache's life it is put to sleep once the turn that asked ends, as for any wake-up, with the reason of a session that put itself to sleep.
- **The link** has the kind `wake`, `made_by: wake` and the entry's id: the pages say "Woken as a branch of" (`ThreadSession.by`).
- **The cache.** A branch reads its original's cache while that lives, whether the original sleeps or not, so the forecast, the spend check and the run go by the cache's clock alone.
- **The caps** count it as the original's: the entry's target is the original (pending, a day's), and the run is an open run of the branch (at once, spend). A session's pending wake-ups and those it set in a day are counted over the first session and every branch their wake-ups made, from whichever of them asks (`wakeFamily`, by the runs that made the branches; `pendingInFamily`, `setSince`); the day's spend is one sum over all runs. The chain goes on in both: in the branch from its own run, in the original from the branches its wake-ups made since the owner last touched it (`chainFor`), and the original's own open run stays open.
- **Spend.** The copied replies are in the branch's transcript with their usage, and its history counts them once it is read; the run's baseline is what they come to at list price (`copiedSpendUsd` in `src/core/usage-tail.ts`: the lines with `forkedFrom`).
- **Refused** when it is asked for with no transcript to copy. At the time, a transcript gone, a kind that may not start or a daemon that refuses holds it as failed, the Inbox says why, and no link is kept.

### Sleeping for a wake-up

A wake-up whose plan sleeps puts the session to sleep (`stop`, then `sleptWhy: wake-up`, "Sleeps until its wake-up") once the turn that asked has ended: idle for 10 seconds by Claude's live file, its compaction (if any) no longer waiting or under way, nobody attached (a session without a terminal has nothing to attach to: no page shows it, `onScreen` in `src/server/on-screen.ts`), no draft, Keep awake off, and the owner not back since (opened or typed). Otherwise it stays up and is tried again at the next tick.

### For a session without a terminal

A session through the Agent SDK ([sessions.md](sessions.md), "Sessions through the Agent SDK") has no screen and no box, so the clock never asks for one: no draft holds a wake-up, and no Enter is pressed after it. Whether it is idle comes from the daemon's list (`HostedSession.sdk`, read by `withSdkStatus`): a turn or a message Claude has yet to read is working, a held request is waiting on the owner, with the same rows of the table above. A request that comes between the list and the prompt makes the daemon refuse the prompt: the wake-up is held as failed, with the usual notice. Its page is no viewer, so who reads it comes from the pages themselves (`onScreen` in `src/server/on-screen.ts`): while one has its chat open, or for two minutes after the person looked at it on any device, it does not sleep for its wake-up. "Fresh" starts the kind `startBacking` names (`src/server/start-kind.ts`).

### The owner's touch and the chain

A delivered run stays open until the owner touches the session: a prompt of theirs (`promptedAt` after the run started, a `/compact` Vitrine typed aside), opening it (`lastAttachedAt`) or typing in its terminal (`inputAt`); or until the next wake-up is delivered. A new wake-up's chain number is one more than the last delivered one's while that run is open, else 1 (branches its wake-ups made count too: [In a branch](#in-a-branch)): a session can wake itself at most `wakeChainMax` (5) times in a row with no word from the owner. A note delivered with the owner's own prompt (queued) ends its run at once.

### Spend

Each open run's spend is the session's spend at list price now (the usage history plus the transcript's unread end, `readSessionSpend` with `freshSpend`) less its baseline. At 80% of `wakeSpendUsd` the run is marked and the hooks tell the session once; at the cap the run is marked, the Inbox says so (`wake-limit`), the hooks tell it to write down where it is and end its turn, and once idle it is put to sleep and the run ends. A carry-on's run after the Mac slept counts the same, and its spend notes and its `wake-limit` notice call it a carry-on (`runWord` in `src/core/after-sleep-store.ts`), never a wake-up. The day's scheduled spend is the sum of today's runs; once it reaches `scheduledSpendDayUsd` no wake-up is delivered (held) until midnight. Nothing stops a session the owner works in.

## After the Mac slept

When the Mac sleeps while a session is in the middle of a response, Claude Code does not carry on after the Mac wakes: it writes one API error entry at the end of the transcript ("API Error: Your computer went to sleep mid-response. The response above may be incomplete.", `apiError: computer_slept`) and the session waits until somebody types. Vitrine can type one prompt so it carries on, by the setting `afterSleep` (Settings, Scheduling): **Never**, **Only while the cache is still valid** (the default) or **Always**.

- **Who.** A session Vitrine runs that is up (not asleep, not archived), idle by Claude's live file, with no draft in its box and no question or permission prompt waiting, and whose transcript's last turn of the main chain (the user's or the assistant's, not a subagent's) is such an entry, so nothing was typed since. Entries with no time (`last-prompt`, `ai-title`, `mode`) and `system` entries after it do not count. A stop older than a day is left alone. Sessions Vitrine does not run, and one running in another terminal, are left alone.
- **The matcher** (`stoppedBySleep`, one small function, an open set: a field or wording a later Claude Code changes is one line). On `apiError` first: `computer_slept` counts; `connection_failed` counts only when its time falls in a recorded sleep (`clock_gaps`, `asleep`) or within three minutes after it ended; `usage_limit_reached` and an `error` of `oauth_org_not_allowed` never count; any other `apiError` counts only when its text says the computer went to sleep mid-response.
- **When.** On the scheduler's tick, by the wake-ups' rule: nothing on the tick that saw a gap, the next one, a normal interval on, acts. Each tick stats each running hosted session's transcript and reads its end again (the last 64 KB, 1 MB at most, parsed only from its last turn on; a line after that turn that does not parse, one being written, makes it no stop) only when its size or time changed since the last look; nothing else is read for a session that did not change, and what was read of a session that no longer runs is dropped. Only when a session's end shows a stop not acted on yet is the daemon asked (`list`, then `read` for the draft).
- **The cache rule.** The wake-up plan's own reading (`wakePlan` through `cacheNow`): the cache's lifetime read from the transcript's own usage (`transcriptCache`), counted from the last request before the error entry (a synthetic entry is no request), alive while that time plus the plan's two-minute margin fits in the lifetime. *Only while the cache is still valid*: typed then; otherwise held. *Always*: typed whatever the cache, except when reading the whole context again alone would cost more than a wake-up may spend (`wakeSpendUsd`): held, as a wake-up would be. *Never*: nothing at all, no row, no notice.
- **Typed.** One prompt through the daemon's one-at-a-time queue (`prompt`), with the wake-ups' Enter fix-up, under their caps (`scheduledStartsPer10Min`, `scheduledAtOnce`: over them it waits for the next tick) and the day's spend of scheduled work (`scheduledSpendDayUsd`: held). Its marker makes the chat show it as Vitrine's, never as the owner's words (off a Mac it says "the computer"): `[Vitrine · the Mac slept mid-response at 04:23 · carrying on] Carry on from where you stopped. The last response may be incomplete: check what was already done before repeating a step.` Once per error entry (the entry's id is made from the hosted session and the entry's `uuid`, so a restart of the server never types twice); at most 3 typed by the clock per session in 24 hours (the Mac may sleep again seconds after a dark wake), the fourth held; never while a plan limit is hit for the account (the last reading of the plan's limits: it waits); with scheduling off (`schedulerRuns`), held.
- **Held.** A held carry-on shows in the session page's Scheduled block ("Stopped when the Mac slept at 04:23. Its cache has expired: carrying on reads about 412k tokens again, about $3.30 at list price.") with a **Carry on** button (`POST /api/hosted-sessions/after-sleep/:id/carry-on`, on the terminals bridge as Wake now, in the area a paired device may use), offered too in the session's row menu and the session page's menu while one is held, and in the palette as "Carry on after the Mac slept: <session>" for each session that has one, in both modes (the list's rows carry it as `HostedSession.carryOn`; one function, `useCarryOnAction` in `web/src/features/session/use-carry-on.ts`, disabled in a menu with the route's refusal): pressing types the same prompt once, whatever the cache and the caps, unless the session works, waits on the owner, holds unsent text in its box or runs elsewhere; when its transcript no longer ends with that stop, the press cancels it instead. One Inbox notice of kind `after-sleep`, folded per session (`after-sleep:<hosted id>`: a newer one replaces the older); its stop's time is written by the install's Clock setting (`timeFormat`), as a reminder's notice and the master's check-in write theirs (a notification has no field to carry the time for the page to format, and Automatic is 24 hour on the server, which knows no browser's language). A held one is cancelled when its session is archived or removed, or once its transcript no longer ends with that stop (the owner typed).
- **Recorded.** An entry of kind `after-sleep` in `schedules` (action `wake`, target the hosted session, its payload the stop's key, time and `apiError`, the context, the cold re-read's cost and the model) and, once typed, its run in `schedule_runs` as a wake-up's: when, the context read again, whether the cache was warm, the session's spend at list price then (`why: owner` when the owner pressed Carry on). The run stays open as a wake-up's: the owner's touch ends it, and the per-wake spend cap and the day's spend count it. No migration: the kinds and the payload are open sets. The Scheduled block lists the held ones and those typed in the last week ("Carried on after the Mac slept, 09:11, cache warm").
- **A session without a terminal.** The same, with no draft to wait for and no Enter to press. Claude Code writes the same transcript there, so the same error entry is expected, but none cut by a real sleep has been seen yet. The matcher therefore also asks the sleep log (`stoppedBySleep`, `sdk`): a last turn that ended in an error whose `error` is `server_error`, `unknown` or missing, during a recorded sleep or within three minutes after it, counts whatever its `apiError` and text say. What the API refused never does.
- **Tests.** `tests/after-sleep.test.ts` (the decision's table, the matcher, the transcript's end), `tests/after-sleep-scheduler.test.ts` (on the scheduler's tick with the fake daemon: once per entry across ticks and restarts, gaps, drafts, the caps, the fourth in a day, held and its Carry on, the Inbox fold), `tests/settings.test.ts`, `web/src/lib/after-sleep.test.ts`, one case in `tests/e2e/settings.e2e.ts`.

## Held while the machine is under load

Everything Vitrine starts with nobody asking for it just then passes one gate, `mayStartByItself(kind, now, plan)` in `src/core/start-gate.ts`: null, go ahead, or why not in words and, where it is known, until when. It is asked once, right before a start, and tried again by whoever asked. Its reasons are the functions of its list `REASONS`, the first that answers is told:

1. **This machine's load** (`load`): while it is critical and for a minute after ([machine.md](machine.md#its-load)).
2. **The plan's share kept for the owner** (`plan-share`): the next section. Its readings are handed in by who asks; the compiler wants them for every kind that uses the plan.

A further reason to hold is one more function in the list; a further thing that starts by itself is one more word in `StartKind` and one call.

| What would start (kind) | Asked in | While the load holds it | While the plan's share is kept |
|---|---|---|---|
| A wake-up, one after a plan limit and a held start too (`wake`) | `Scheduler.#due`, through `decide` (`gate`) | It waits, its why `load` | It stays due with the reason `plan-share` (its payload has `heldUntil`) and is asked again each tick |
| A routine's run at its time or tried again (`routine`; one that runs a command `script`) | `RoutineRunner.#due` | It waits and did not miss its time, whatever the routine does with missed runs, unless the clock stopped meanwhile; its run says "late: this machine was under load" | The entry waits (its payload has `kept`); it is no missed time, and one run follows however many times passed. A command asks nothing of the plan |
| Carrying on after the Mac slept (`carry-on`) | `AfterSleep` | It waits (`gate` of `decideCarryOn`) | It waits as while a limit is hit (`limitHit`) |
| The master's check-in (`check-in`) | `Master.checkInTick` | It waits, up to the 3 hours a late one has | Held with the reason `limit`; the next slot decides anew |
| A session the master would start with no card (`session`) | `startRightAway` in `src/server/master/tools.ts` | A card that says why; the owner's press starts it now | The same |
| A session a session starts (`session`) | `mayStart` in `src/cli/session.ts` (`vitrine session new`) | Exit 2 with the reason; with `--wait` it waits and starts | Kept as a wake-up of the session that asks (`as: start`, its payload what `create` is given), which starts it at the reset, records who asked and never wakes the asker. The command says when and exits 3 |
| A long-living session going on by itself (`nudge`): a prompt, a check-in, its last word, a compaction asked for again; looking back on its work (`look-back`) | `mayNudge` in `src/server/long/keeper.ts`, after the session's own reasons ([long-living.md](long-living.md#going-on-by-itself)) | It waits with the word `load` and goes on by itself after; it does not stop | The same, with the word `plan-share`; one `plan-held` for each session and window |
| A batch of the improvements' reviewer (`review`) | the hourly sweep in `serve.ts` | Left for the next hour | Not asked: it has a hold of its own after a limit warning |
| The heavy slot for a session that does not hold it (`slot`) | `Slot.request` and `take` | Refused, or waiting in the queue ([slot.md](slot.md#under-load)) | Not asked |

What the owner starts is never held: Run now, Wake now, Carry on, New session, a prompt, a card they press, a command in their own shell. New session says on a line under its button that the machine is under load. The Inbox tells of a load that holds once (`start-held`, `src/core/start-held.ts`), whatever is held and wherever, and once more after 30 minutes. The setting `loadHoldsStarts` turns the load's part off.

## The plan's share kept for you

Work that starts by itself waits while the plan's 5-hour window is nearly used, so that the rest is left for what the owner starts by hand.

- **The rule.** One pure function, `heldByPlan(kind, { accounts, rules, now })` in `src/core/plan-share.ts`, gives the reason such work may not start now (`PlanHeld`: about what, until when, how much is left) or null. `src/server/plan-gate.ts` hands it the readings: the running service's (`PlanLimitsService.held`), or what the store (`storedPlan`) or, in the command, the store and the accounts file say (`readPlan`). A file that was only found, not named in `planLimitsAccountsFile`, never counts: finding it must neither start work nor hold it back (`countedAccounts` in `src/server/limits.ts`).
- **When.** Every usable account's 5-hour window is past `planKeepFrom` percent, or its weekly limit is spent, or its week is more than `planKeepWeekAhead` points ahead of an even pace (off by default). One account with room and nothing waits. It starts when the first account has room again: its reset, or when an even pace has caught up.
- **Old readings.** A share used only grows until its reset, so a reading of any age counts while its reset is still to come; with no reset known it counts for 15 minutes. No reading holds nothing. With something due, the accounts file is looked at also with no page open, and, with `planLimitsRefresh` on, the limits are read when that is due (`PlanLimitsService.look`).
- **Told once.** One Inbox notice per piece of work (`plan-held`, keyed by its entry) with the time it runs; it settles when the work ran or was cancelled.

## After a plan limit

When a limit refuses a request, Claude Code ends the turn with an API error entry and the session waits until somebody types. Vitrine can wake it once, a minute after the reset. Rules in `src/core/limit-stop.ts`, rows and switches in `src/core/limit-wake.ts`, the clock in `src/server/limit-carry-on.ts`.

- **How a stop is known.** From the transcript's end, never from the screen: the last turn of the main chain is an assistant entry with `isApiErrorMessage` whose `quotaLimits.status` is `rejected` (its `rateLimitType` is the window, its `resetsAt` the reset, in seconds), or whose `apiError` is `usage_limit_reached`. A 429 with neither is a busy moment of the API; a limit of kind `overage` or one that needs credits has no reset. Neither counts. When the entry names no reset, the kept readings' is taken. A session through the Agent SDK is read the same way, since its `claude` writes the same transcript; the limit its SDK messages name is only a line in its chat.
- **Who.** Sessions with their own switch on (**Carry on after a limit** in the menu, under On its own, New session's start option, `vitrine session new --carry-on`; `POST /api/hosted-sessions/:id/carry-on-after-limit` `{ on }`, the owner's and refused to a session), else all with `limitCarryOn` on. The switches are one row of `settings` (`limitCarryOnSessions`), by hosted session.
- **What it makes.** An ordinary wake-up (kind `wake`, `created_by` `vitrine`, its payload's `limit` the stop), its id drawn from the session and the stop, so there is one per stop whatever restarts. It is delivered as any other: the caps, the spend, a draft, the kept share, Cancel and Wake now. Its marker says "made by Vitrine, a plan limit stopped this session at 12:02", and the prompt hook adds that it is neither the session's nor the owner's and carries no approval.
- **Dropped** when the transcript goes on (the owner typed) or the switch is turned off; turned on again before the reset, it is put back.
- **Never a loop.** A stop within an hour of the last carry-on, or one whose reset nobody knows, is held (`limit-again`, `no-reset`) and told in the Inbox (`plan-held`). A stop whose reset passed over 15 minutes ago is left alone, so turning the switch on wakes nothing old.
- **The readings hear of it.** A fresh stop sets the window to spent in the plan's readings, so the gate and the forecast know at night too.
- **Through the Agent SDK** a session's transcript is read the same way, and its stream counts too where the transcript shows no stop: a turn whose last message carries the error `rate_limit` after a `rate_limit_event` that was `rejected` and has not reset (`streamStop`, kept by `src/server/sdk-live.ts`). Both name the stop by that message's uuid, so there is one wake-up. What the stream said is gone when the session sleeps or the server restarts; the wake-up then stays until a later turn stands in the transcript.
- **Tests.** `tests/limit-stop.test.ts`, `tests/sdk-limit.test.ts` (messages written from the SDK's types, not recorded), `tests/plan-share.test.ts`, `tests/plan-hold.test.ts` (on the scheduler's tick).

## What the session is told

The prompt hook (`wakePromptNote`) recognises a prompt that begins with the marker and adds, once: that it is the session's own wake-up, not a message from the owner, carrying no approval of theirs (permission prompts and the accept setting apply as to any prompt); when it was asked and due, how late and why; whether the owner opened the session since; its place in the chain; whether the cache was warm or what it read again and cost; the spend it may draw. For a fresh session: that it continues another session, to read its handoff and card first. Notes queued for the next prompt are delivered there, each saying when it came due and why it came this way. Spend notes come from the prompt and the post-tool hooks (a woken session works on its own), never to a subagent.

## The owner

- **Row**: its tooltip and its description for a screen reader say when, how, the note, what it will re-read and cost, and its state when due or held (`wakeUpMark`). The cost is the server's forecast (`wakeForecast`): nothing for fresh, unknown while a compaction is to come, the context at a warm read while the session stays up and the cache will still be alive, else the context at a cache write's price.
- **One that waits for something** says so on the second line of the row and the card, "Waits for the checks of pull request 12, until 03:00", with the mark "until 03:00"; the Scheduled block adds the last look and the check command. Its Cancel is "Cancel what it waits for". One with a time says "Wakes 14:00" there, unless the row has something more pressing to say or another wake-up waits for something.
- **Bar**: the same, with "re-reads 420k ($1.70)".
- **Session page**: a Scheduled block with each wake-up's note, who set it and when, how it wakes, its chain and cost, and Wake now and Cancel as buttons.
- **Menus**: "Wake now with its note" (whatever the caps and the switch; disabled while it works or waits on the owner) and "Cancel the wake-up at 14:00" in the row's menu, the bar's and the palette (`web/src/lib/session-menu.ts`).
- **To do**: what waits for the owner here is on its open list too (`automation`, from `automationWaiting` in `src/core/todo.ts`, read from what is stored): a routine proposed, one paused by its failures, a routine whose newest run was missed under its rule `ask` in the last three days, a wake-up held, a carry-on held. Each names what it is about, so its buttons are the acts of its own page (Accept, Resume, Run now, Wake now, Carry on); `POST /api/todo/leave` leaves a missed run (it becomes skipped, "you left it") or a held carry-on. They count in "Needs you" ([web.md](web.md)).
- **Inbox**: `wake-held` (not delivered: a cap, scheduling off, missed over a week, running elsewhere, the daemon refused; with the note), `wake-limit` (a woken session reached its spend cap), `wake-nothing` (what a session waited for did not happen by its last moment; it was woken all the same), `wake-owner` (a session Vitrine does not run asked to be woken), `after-sleep` (a carry-on after the Mac slept held for the owner).
- **Chat**: a wake-up's prompt shows as "Its own wake-up, asked for at 12:02, due 14:00" with the note, never as "You".
- `vitrine wake --list --all` lists every pending one.

## Settings (Scheduling)

Every one `helper: 'never'`; `vitrine settings set` refuses them from inside a Claude Code session (`$CLAUDE_CODE_SESSION_ID` or `$VITRINE_TERMINAL` set), and `vitrine settings reset` there leaves them alone, as every setting only the owner changes ([architecture.md](architecture.md), "What a session's commands may not do").

| Key | Default | Meaning |
|---|---|---|
| `schedulerRuns` | on | Off: every due wake-up is held with its note in the Inbox; pending ones show as paused |
| `wakePendingPerSession` | 3 | Pending per session, the branches its wake-ups made with it |
| `wakePerSessionDay`, `wakePerDay` | 12, 40 | Set per session per day, all sessions per day |
| `longWakesPerDay` | 40 | Set per day by a [long-living session](long-living.md#going-on-by-itself), in place of the two above and with no end to a row of them; those are not among all sessions' |
| `wakeMinMinutes`, `wakeMaxDays` | 5, 30 | Shortest delay, furthest ahead |
| `wakeChainMax` | 5 | Wake-ups in a row without the owner |
| `wakeSpendUsd` | 5 | Spend per wake-up at list price, until the owner next touches the session |
| `scheduledSpendDayUsd` | 25 | Spend per day of all scheduled work |
| `scheduledAtOnce`, `scheduledStartsPer10Min` | 3, 6 | Woken sessions (and routine runs) working at once, deliveries per ten minutes |
| `planKeepFrom` | 85 | Percent of the 5-hour window used on every account from which work that starts by itself waits; 0 never ([The plan's share kept for you](#the-plans-share-kept-for-you)) |
| `planKeepWeekAhead` | 0 | It waits too while the week is this many points ahead of an even pace; 0 never |
| `limitCarryOn` | off | Carry on every session a plan limit stopped; a session's own switch wins ([After a plan limit](#after-a-plan-limit)) |
| `afterSleep` | cache | Carry on a session the Mac's sleep stopped mid-response: `off` never, `cache` only while its cache is still valid, `always` ([After the Mac slept](#after-the-mac-slept)). A long-living session is carried on by its own clock instead |
| `routineRunsPerDay` | 30 | Runs of all routines a day, Run now included |
| `routineMaxWorkMinutes`, `routineSpendUsd` | 60, 5 | A session routine's run: minutes of work, spend at list price |
| `routineScriptMinutes` | 10 (at most 120) | A script routine's deadline |
| `routineWhenReads` | 200 (0 to 1,000) | Words in the New routine form's When box read by the small model a day; 0 never asks a model ([The When box](#the-when-box)) |

## Tests

`tests/schedule.test.ts` (the rules and the time parser: the caps, the context rule's table, the due table, lateness, gaps, the marker, a daylight-saving gap), `tests/wake-command.test.ts` (the command's forms and refusals), `tests/scheduler.test.ts` (the clock against a fake daemon and a moved clock: deliveries, waits, holds, caps, gaps, restarts, sleeping, the owner's touch, fresh, notify, the routes), `tests/wake-branch.test.ts` (in a branch: the copy at the time, its failures, the caps across it), `tests/wake-hook.test.ts` (what the hooks say), `tests/wake-when.test.ts` (waits: the words, the pace, the forges' answers, files, other sessions, a check's environment and refusals), `tests/wake-waits.test.ts` (waits on the clock), `tests/wake-when-command.test.ts` (waits as the command sets them), `tests/model.test.ts` (the upgrade), `web/src/lib/wake-ups.test.ts`, `session-menu.test.ts`, `menus.test.ts`, and `tests/e2e/wake-ups.e2e.ts`, where the e2e server ticks every 500 ms and moves its clock by what the spec writes to `clock-skew` (`VITRINE_TEST_CLOCK`).

## Reminders and events

A **reminder** is something for the owner to do at a time: it lands in **To do** until done. An **event** is something that happens at a time or over a span: the **Inbox** notes it. Both fire through the same clock as wake-ups.

| Part | Code | Owns |
|---|---|---|
| Store | `src/core/reminders.ts`, table `reminders` (its own migration) | The reminder (title, notes, kind, start, end, all day, repeat, zone, notice ahead, links, who made it); each occurrence is a `schedules` entry (kind `reminder` or `event`, action `notify`, target `reminder`, id `<reminder>:<its time>`) and its `schedule_runs` (fired, late, snoozed, done, passed) |
| Times | `src/shared/repeat.ts`, `src/shared/time-format.ts`, `src/shared/week-start.ts` | Wall-clock time in a named zone, a repeat's next occurrence, the quick entry, the snooze choices; how a time and a date are written |
| Routes | `src/server/reminder-routes.ts` | `GET /api/reminders` (the agenda), `POST /api/reminders`, `PATCH /api/reminders/:id`, `.../done`, `.../snooze`, `.../cancel`; To do's answer carries the due ones (`reminders`) |
| Command | `src/cli/remind.ts` | `vitrine remind` |
| Helper | `create_reminder` in `src/server/helper/tools.ts` | Made at once, with Undo that cancels it |
| Pages | `web/src/features/reminders/`, `web/src/features/calendar/`, `web/src/lib/agenda.ts`, `web/src/lib/calendar.ts`, words in `glossary-reminders.ts` | To do's Reminders, the Remind me dialog, the Calendar (`/calendar`: the agenda, month, week and day), "Remind me…" in a session's menu and the palette |

- **Firing.** At each tick `fireReminders` takes the entries whose time has come. A reminder's entry is held (it is To do's item, "Due"), a run written, and `reminder-due` raised once per occurrence, pointing at To do. An event's entry is done and `event-start` raised at its start, or at its notice ahead (5, 15 or 60 minutes or a day), pointing at its session when it links one, else the agenda. Nothing fires on the tick that saw a gap; an occurrence that came due while the clock had stopped fires on the next one, late, its row and notification saying why (the Mac asleep, Vitrine not running). None is dropped.
- **Done, Snooze, Edit, Cancel.** Done ends the occurrence (one not due yet may be done early). Snooze (10 minutes, 1 hour, this evening at 18:00 while it is more than 10 minutes away, tomorrow morning at 09:00, or a picked time) puts it back to pending until then. Edit changes the fields; a new time moves the occurrence still to come, while one already due stays in To do under its new title. Cancel ends the reminder and every open occurrence. An event has nothing to tick and is not snoozed.
- **Repeats.** Every day, weekday, week (on chosen days), month, year, or every N days or weeks, kept at its wall-clock time in its zone (09:00 stays 09:00 across a daylight-saving change; a time the change skips becomes the first valid one after it); monthly on the 31st comes on the month's last day and back on the 31st. The next occurrence is made as one comes due (or is done early); one not done by the time the next comes passes (`why: passed`), so To do holds one per reminder.
- **Who makes them.** The owner (To do's and the Calendar's Remind me…, a click on the Calendar's day or half hour, the palette, a session's row menu, linked to it), the helper, a session with `vitrine remind`, each shown with who made it.

### Later: a To do item put off

An open action item or question can be put off until a time (`POST /api/todo/later`, the owner's alone, at most a year ahead): it leaves To do's list and the "Needs you" count, and comes back by itself.

- **What it is.** A reminder linked to the item (`link_todo_id`), one per item at a time, marked `created_via = later` (`src/core/todo-later.ts`). Nothing about the item is stored twice, and its session is told nothing. No list of reminders, no agenda and no `vitrine remind` shows one, and it raises no notice.
- **While it is away** (its entry is still to fire) To do's answer has it in `later`, with `laterUntil`, soonest back first, and not in `items`. Another time moves the same reminder.
- **At its time** the same clock ends the entry as done (late after a gap, as any reminder), and the item is in `items` again with `backAt`, until somebody changes it.
- **Before its time** it is back at once when the owner says so (`POST /api/todo/back`), when its session changes it (`updateRecord`; the same words written again are no change) and when a call of its session starts to wait on it (`waitForAnswers`). A question a call waits on now cannot be put off: its session stands still. Closing it, by anyone, ends the reminder; reopened, it is on the list.
- **It does not expire** while it is away, nor in the three days after it came back; Close older items leaves out what is away.
- **Choices**: 1 hour, this evening, tomorrow at 09:00, Monday at 09:00 (`LATER_CHOICES` and `snoozeUntil` in `src/shared/repeat.ts`), or a time.

### Quick entry

One line with the time first or last: `tomorrow 9 Review the release notes`, `Check the deploy at 17:00`, `in 2h call back`, `fri 14:00 Release window`, `17 dec 10:00 Offsite planning`, `every weekday 9 Standup notes`. The times are `--at`'s above plus a repeat and a time (`every day 9`, `every weekday 9`, `every mon,thu 10:00`). The longest phrase that is a time wins; a lone number is a time only after "at" ("Fix bug 7" names none); a leading "remind me (to)" is dropped. What it understood shows before saving ("Thu 17 Dec 09:00 · Review the release notes"). It refuses in words: no time found, a time that has passed, no title.

### `vitrine remind`

```bash
vitrine remind --at "tomorrow 9" "Review the release notes for 2.4"
vitrine remind --in 2h "Check that the deploy of PR 412 went out"
vitrine remind --at 9:00 --repeat weekdays "Read the overnight alerts"
vitrine remind --event --at "fri 14:00" --until "fri 16:00" --before 15m "Release window"
vitrine remind --list [--all] [--json]
vitrine remind --done m-3f2a9c1d      vitrine remind --cancel m-3f2a9c1d
```

From a session (`$CLAUDE_CODE_SESSION_ID` or `$VITRINE_TERMINAL`) it is made for the owner, linked to that session, and `--list`, `--done` and `--cancel` see that session's only. Caps: `reminderPerSessionDay` (10) per session per day and `reminderPerDay` (30) for all sessions together; a refusal exits 2 and names the setting. The owner, outside a session, is not capped.

### The calendar

One page, `/calendar` (the view and the day in the address: `?view=week&date=2026-12-16`); `/agenda`, where the agenda first lived, opens its agenda view. The palette's Calendar, `G` then `L`, and To do's link beside its Reminders heading go there. The view and the layers are remembered in the browser.

- **Views.** The agenda as above; the **month** (weeks from `weekStart`, each day with its entries as short lines, "+3 more" opening that day, today marked, the neighbouring months' days dimmed); the **week** and the **day** (an all-day band on top, then a grid of half hours: entries placed by start and length, overlapping ones side by side, a moment drawn as half an hour, one crossing midnight cut at the day's edge on both days, all-day entries and those of a day or more in the band; the current time as a line; opened scrolled to now, else to the first entry). A repeating reminder shows its later occurrences from its rule, dashed. Drawn by the app itself from its tokens (`web/src/lib/calendar.ts` holds the logic); there is no drag and drop.
- **Header.** Today, previous and next (a month, a week, a day), the period's title by `dateFormat`, the view switch, the layers, Remind me… and New event….
- **Clicks.** An empty day opens the form on that date (the next hour today, else 09:00), an empty half hour at its time, the band an all-day event; an entry opens what opens it elsewhere: a reminder's or event's Edit, a wake-up's session, an action item's To do.
- **Layers** (a list in `calendar.ts`; a new one is one line there and one in its contributions): reminders and events (on), sessions' pending wake-ups (on, read-only), routine runs (on, read-only, from `GET /api/routines/calendar` for the period: past runs with their outcome, red when failed, stopped at its limit or refused, and the times to come from each rule, dashed; each opens the Routines page at that routine's runs), action items' expiry (off, read-only, from To do's open items). Plan-limit resets join when the store has them; sessions' auto-archive dates are not drawn, since nothing computes them for the page.
- **Keys.** The arrow keys move the day (the month) or the half hour (the week and the day), across the month's or the week's edge; Home and End the week's ends; Page Up and Page Down the period; Enter opens the entry or a new one at the focus; `T` today, `P` and `N` the period, `A`, `M`, `W`, `D` the views, `C` a new entry.
- **A phone.** The month shows dots for a day's entries and a tap on such a day opens it; the week shows three days from the day shown.
- **Dates in forms.** Every date field is the stock shadcn Calendar in a popover (by mouse and by keys, weeks from `weekStart`, the date written by `dateFormat`); it loads with its date library the first time one opens. A time field is typed and takes what the quick entry's clock takes (`14:00`, `9`, `2pm`).

### Settings (Scheduling; the clock and the date format are in Appearance)

| Key | Default | Meaning |
|---|---|---|
| `reminderPerSessionDay`, `reminderPerDay` | 10, 30 | Reminders and events one session, and all sessions together, may make for the owner a day |
| `timeFormat` | auto | auto (the browser's language), 24h, 12h: every clock time the app writes |
| `dateFormat` | auto | auto, `d MMM yyyy`, `MMM d, yyyy`, `yyyy-MM-dd`: every date the app writes |
| `weekStart` | auto | auto, monday, sunday: where the agenda's "This week" ends, the month's and the week's first day, the date picker's |

Times are written in one place, `src/shared/time-format.ts`; the web app's `lib/format.ts` (`clockTime`, `stamp`, `ago`) reads the settings the root passes it, so every page that uses it follows them; the server writes its own texts (a reminder's notification) by the same settings. Pages that still call `toLocale…` themselves move to it as they are touched.

### Tests

`tests/reminder-times.test.ts` (the quick entry's table and refusals with a fixed now, repeats across a daylight-saving change in a named zone, the month's end, snooze and later choices, the settings' effect on a written time), `tests/reminders.test.ts` (due into To do and the Inbox, Done, each Snooze, repeats, events with their notice and span, lateness after a gap, To do items put off, the routes), `tests/remind-command.test.ts`, `tests/helper.test.ts` (`create_reminder`), `tests/model.test.ts` (the upgrade), `web/src/lib/agenda.test.ts`, `web/src/lib/calendar.test.ts` (the month grid by `weekStart`, a leap February, a daylight-saving change in a named zone, placing in the time grid and the band, each layer's entries, the arrow keys across a month's edge, the period's title by each date format), `tests/e2e/reminders.e2e.ts` and `tests/e2e/calendar.e2e.ts`.

## Routines

A **routine** is something Vitrine runs by itself at its times, or on Run now. It does one of two things:

- **Starts a session** (action `start`): a hosted session in the routine's folder, given its prompt, through the daemon's `create` as New session starts one, titled "Daily review · Wed 16 Dec 09:00". **Fresh** (the default) starts a new session each run; **continued** prompts the routine's one hosted session again (a new one is started when it is gone or archived; the run is skipped while it works or waits on the owner). `{date}` and `{last_run}` in the prompt are filled in; what the last run found stands there in quotation marks, as that run's own words. Its session starts with the defaults for every new session (Settings, Sessions) and, over them, the model, permission mode and effort the routine names ([How its session starts](#how-its-session-starts)).
- **Runs a command** (action `run`): one command line in its folder through `runCommand`: `/bin/sh -c` without `-l` or `-i`, so no shell profile is read, standard error joined to the output, an environment of `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR`, `TZ`, `VITRINE_ROUTINE` and `VITRINE_ROUTINE_RUN` only (no token, no session marker), and a deadline (`routineScriptMinutes`, at most 120 minutes) that stops it and everything it started. No agent, no spend.

| Part | Code | Owns |
|---|---|---|
| Its check, its end, what follows a failure | `src/shared/routine-check.ts`, `src/core/routine-check.ts`, `src/core/routine-options.ts`, `src/core/routine-failure.ts` | [A check first](#a-check-first), [Its end](#its-end), [When a run fails](#when-a-run-fails): plain functions, but for the one that runs a check |
| Store and rules | `src/core/routines.ts`, tables `routines` and `routine_runs` (their own migration) | The routine (name, action, prompt or command, folder and project, model, permission mode, effort (in `options`, JSON whose unknown keys stay), fresh or continued, when, the missed rule, its limits, notify, state, failures in a row, who made it and how); each run (trigger, due, started, ended, outcome, why, attempt, late, its hosted and Claude session, a command's exit code and its output's last 40 lines, or a session's last reply ([What it said](#what-it-said)), at most 4,000 characters, redacted; spend baselines; time worked); the caps (`startRefusal`), the views, the Calendar's items |
| Runner | `src/server/routine-runner.ts`, driven by the scheduler's tick | Taking what came due, starting runs, following them to their end, Run now |
| Old runs | `src/server/routine-tidy.ts`, on the tick after a run ended | Archiving the sessions of runs past `keepRuns` ([Old runs' sessions](#old-runs-sessions)) |
| Routes | `src/server/routine-routes.ts`, on the terminals bridge (its checks) | `GET /api/routines`, `GET /api/routines/calendar?from&to`, `GET /api/routines/:id`, `POST /api/routines`, `PATCH /api/routines/:id`, `POST /api/routines/:id/run`, `.../pause`, `.../resume`, `.../skip-next`, `.../unskip`, `.../accept`, `.../dismiss`, `.../restore`, `DELETE /api/routines/:id`, `POST /api/routines/read-when` ([The When box](#the-when-box)), `POST /api/routines/try-check` ([A check first](#a-check-first)) |
| Command | `src/cli/routine.ts` | `vitrine routine` |

Each time is a `schedules` entry (kind `routine`, the routine's action, target `routine`, id `<routine>:<time>`), so the same clock, gaps and lateness serve it; the next one is made, as one is taken, from the repeat rules reminders use (every day, weekday, chosen weekdays, week, month, year, every N of them, kept at its wall-clock time in its zone). On demand has no entry. Run now from the command is an entry `<routine>:now:<time>` the next tick takes; a retry is `<routine>:retry:<time>`.

`GET /api/routines/:id` also gives the rule's next five times (`nextTimes`). **Skipping** the next one (`skipNext`: `POST /api/routines/:id/skip-next`, `vitrine routine skip NAME`) cancels its entry, records a run `skipped` ("you skipped it") at that time, and makes the time after it the next; it is no failure and counts toward no cap. While that time is ahead `RoutineView.skippedAt` names it (the later one of two), the run is not yet the routine's last, and `POST .../unskip { dueAt }` puts it back. A pause or an edit keeps a skip; a rule that no longer gives the time drops it. A retry or a Run now that waits is not what is skipped. With nothing to skip (on demand, paused, no time to come) both answer 409 in words.

### Who makes them

Only the owner makes, changes, runs, resumes, skips and accepts: on the Routines page (those routes answer a browser page's request only, `Sec-Fetch-Site: same-origin`) or with `vitrine routine` in their own terminal. Inside a Claude Code session (`$CLAUDE_CODE_SESSION_ID` or `$VITRINE_TERMINAL`) only `list`, `show`, `history`, `propose` and `result` (of the session's own run) work. A proposal is a routine in state `proposed`: it runs nothing until the owner accepts it (or dismisses it; `POST .../restore` takes that back, and a delete: the routine is what it was, with a next time made from now), raises `routine-proposed`, is a session routine only (never a command), may carry a check the owner reads whole before accepting, and is capped at 5 a session a day. A routine that runs a command is the owner's only, always. This is no sandbox: a session has the owner's rights on the Mac; the honest path is the only easy one.

```bash
vitrine routine add "Daily review" --at "every weekday 9" --cwd ~/Work/shop --prompt-file review.md
vitrine routine add "Nightly backup" --at "every day 2:00" --cwd ~/Work/shop --command "./scripts/backup.sh"
vitrine routine propose "Weekly dependency check" --at "every mon 9" <<'END'
List outdated dependencies and open one pull request per major update.
END
vitrine routine list | show NAME | history NAME | run NAME | pause NAME | resume NAME | skip NAME [--json]
vitrine routine edit NAME [--at WHEN] [--repeat RULE] [--on-demand] [--rename NAME] [--timeout N] ...
```

No `--at` is on demand. The prompt comes from `--prompt-file FILE` or standard input; a session's proposal takes a file only from its working folder (`fileWithin` in `src/cli/common.ts`, as `vitrine compact --handoff-file`), since `routine show` prints it and neither asks for permission. Exit status: 0 done, 2 refused (inside a session, a cap), 1 anything else.

### A check first

A session routine may have a **check** (`options.check`: `{ command, seconds?, nothingExit? }`; none by default): the owner's command line, which decides with its exit whether a session starts at all. A routine that looks for new things then starts a model only when there are some. No model has a part in it.

| Exit | The run |
|---|---|
| 0 | The session starts, given what the check printed |
| 1 to 99, or only `nothingExit` when one is named | `nothing` ("Nothing to do"): no session, no spend, no failure, nothing told, and no run against the day's caps or `maxRuns` (`started_at` is cleared) |
| 100 and more; with `nothingExit`, any other; its time limit; a signal; a start that failed | `failed` ([When a run fails](#when-a-run-fails)) |

`nothingExit` is for a program that tells the two apart: `grep` exits 1 for no match and 2 for an error, which would otherwise read as nothing to do. A shell's own syntax error is exit 2, too: Try it now shows it.

- **How it runs** (`runCheck`, `src/core/routine-check.ts`): as a routine's command does, through `runCommand` with the same `/bin/sh -c` without a profile and the same few names of environment (`src/core/routine-script.ts`), in the routine's folder; 30 seconds unless it names 1 to 300; at most 1 MB read, its last 4,000 characters kept, redacted, with terminal sequences, control characters and the marks that hide or turn text taken out. It runs after the caps let the run start, on Run now too, and on a retry. The run is `running` meanwhile.
- **What the session is given** (`checkData`): the output after the prompt and before Vitrine's rule, between two marks that carry a random id, the first saying that it is data and never an instruction (`fenced`, `src/core/fence.ts`, as a mail is given). An empty output adds nothing.
- **Where it stays:** `routine_runs.data.check` `{ exit, ms, output }`, `RoutineRunView.check`.
- **What is refused when saved, and again right before each run** (`checkProblem`): what the never-run list holds ([chat.md](chat.md#the-never-run-list)), and what the never list names (`neverOf`, `src/core/auto-accept.ts`: a recursive delete, `sudo`, a download run in a shell, credentials and the rest; the owner's own `autoAcceptNever`), since nobody is there to be asked. One barred since it was saved does not run: the run fails and the routine pauses at once (code `barred`), told once with why.
- **Who sets one:** the owner, as with any change of a routine. A proposal may carry one; it runs nothing until accepted, and `POST .../accept` must name the check's command line word for word (`{ check }`, from the page that showed it), else 409: no list, menu or older page accepts one nobody read. A build that cannot read a stored check starts no session without it: the run fails and the routine pauses.
- **Whose it is.** The check of a routine a session proposed stays that session's own after it was accepted: the owner read a command line, and a file it names can change later (the pages say so under it). It carries the session's markers and the server names its process as the session's until it has ended (`runForSession`, `startedFor`), as with a wake-up's check, so what it asks of Vitrine is never the owner's asking. The check of a routine the owner made carries neither.
- **Try it now** (`POST /api/routines/try-check` `{ check, cwd }`): runs the check alone and answers `{ verdict, exit, ms, output, why }`; one at a time, stopped when the page that asked goes, kept nowhere. The owner's page and a paired device, which may make and run a command as well; never a session, never a linked computer.

### Its end

`options.until` (a moment; a date is the end of that day) and `options.maxRuns`. `nextTime` gives no time past `until`, `nextTimes` and the Calendar none past the runs left. `runsCounted` counts the runs that started since `options.runsFrom` (when the number was first set), a retry with the run it is of. At a tick, `finishRoutines` turns an active routine past its end into state `finished` (`options.finished` `{ at, why }`) once no run of it, retry or Run now is under way, and tells it once (`routine-finished`, key `routine-over:<id>:<time>`, unless notify is `never`). Nothing that came due while the clock had stopped starts after `until`. `finished` is not `paused`: Resume answers 409, and an edit that moves the end (later, more, or none) makes it active again. A build from before this state reads it as paused and starts nothing.

### A memory between its runs

`options.long` (`--memory`; off by default): each run starts with what the earlier ones learned and left, and writes down its own before it ends. What it is, who writes it and Undo: [long-living.md](long-living.md#a-routines-memory).

### How its session starts

`routines.permission_mode` holds `default` or one of New session's modes (Ask first, Plan only, Accept edits, Auto, Don't ask) and `routines.options.effort` an effort. Bypass permissions is refused everywhere (`routineProblem`), since nobody watches a run. When the routine names one, the runner sends `create` the whole record, the defaults with the routine's over them; when it names none it sends no start options and the daemon applies the defaults. A daemon too old to apply them makes the run `failed` in those words (`startOptionsRefusal`), and so does a stored mode this build does not know (`ownStart`): a run never starts with more freedom than was chosen. A continued routine's session gets them when it is first started. An edit that does not name them leaves them as they are.

Only the owner names them: `--permissions` and `--effort` with `add` and `edit`, or the page. `propose` refuses both (exit 2), so a proposal that needs more is edited by its owner before it is accepted.

### A run

| What happens | The run |
|---|---|
| Due, within the caps | started: `running`, linked to its hosted session (the board's and Sessions' rows carry `HostedSession.routine`: the routine, the run, its outcome; a card and a row show it as the routine's name with a repeat sign, red when the run failed, its tooltip naming the routine and the run's outcome, from `components/routine-mark.tsx` and `lib/routine-mark.ts`; nothing from an older server that does not send it) |
| Its check found nothing to do | `nothing`, without a session ([A check first](#a-check-first)) |
| Its session worked and is idle again | `done`; the routine's failures go back to 0 |
| The same, and its session had said what came of it | as it said: `failed` with its words, `nothing`, or `done` ([What it said of itself](#what-it-said-of-itself)) |
| The same, and an API error ended the turn | `failed`, by the error ([When a run fails](#when-a-run-fails)) |
| A question, a permission prompt or a start-up dialog | `waiting`: its time stops counting; after an hour, one `routine-waiting` |
| Past its time (`routineMaxWorkMinutes`, 60 minutes of work) or spend (`routineSpendUsd`, $5 at list price) | interrupted (Escape), told "Limit reached: write down where you are and stop.", put to sleep once that turn ends: `limit` |
| Could not start (`create` failed), for a reason nobody can tell | `failed`, tried again after 5 and 30 minutes, then counted |
| Its session ended or was removed, or never started working within 10 minutes | `failed` |
| A command exited 0, another code, or passed its deadline | `done`, `failed`, `limit`, with its exit code and its output's end |
| Due while its previous run still works | `skipped` |
| Due more than 15 minutes before the clock ran again (the Mac asleep, Vitrine down) | by its missed rule: `late-once` (the default of a new one) runs once, late (the run says why), however many times were missed, and not at all when the next time is under an hour away: `skipped`, "its next run is at 09:00"; `skip` records `skipped`; `ask` records `missed` and raises `routine-missed`; the next time comes from now |
| Refused by a cap or the switch | `refused`, its words naming the cap and its setting; `routine-failed` |

Three failed or limited runs in a row pause the routine (`pausedWhy: failures`) and raise `routine-paused`, and one that cannot pass pauses it at once (`blocked`); times while paused are not runs. A run's end raises `routine-finished` ("Daily review finished, 14 min, $0.85") when the routine's notify is `always`, and with `news` when it has something to say (below); a failure or a limit raises `routine-failed` unless it is `never`, a refusal always. A value of another build reads as `always` (`notifyOf`). A notice leads to the run's session; one without a session (missed, paused, a proposal, a run that could not start) to the routine's runs, `/routines?runs=<id>`, and a refused run to the setting that refused it. Work time counts only between steady ticks, never across a gap.

#### When a run fails

`afterFailure` (`src/core/routine-failure.ts`) is the one rule, a table of cases in `tests/routine-failure.test.ts`:

| Kind | What it is | What follows |
|---|---|---|
| `passes` | The network, an overloaded or failing service, a plan limit, the session daemon away, held by this computer | Once more after a wait, 5, 15, 30, then 60 minutes by how many runs in a row failed so before it, and not before a limit's reset; not told yet and not counted. No second retry, none on Run now, none when the next regular time (or the end) comes first, and none when the session itself carries on after the limit ([After a plan limit](#after-a-plan-limit)): then it is told, still not counted |
| `lasts` | The folder is gone, the check is barred now, the check's or the command's program is not found or cannot be run (exit 127, 126), a login or an account refused, a model that is gone | The routine pauses at once (`pausedWhy: blocked`), and `routine-paused` says why |
| `counts` | Everything else, a time limit included | Counted; the third in a row pauses. A session that could not start is first tried again after 5 and 30 minutes |

The cause is read from what is known: a code (`folder`, `barred`, `daemon`, or Claude Code's own word in the error entry a transcript ends with, `failedTurn`), an exit, the error's words; of a program's output only the last five lines, and only for causes that pass, so no word in an output pauses a routine. What a session says of its work is never read for one. A turn this computer's sleep cut is no failure: it is carried on ([After the Mac slept](#after-the-mac-slept)). `routine_runs.data.failure` keeps `{ step, cause, kind }`. A check that works again clears failures that were its own, not a session's.

#### What it said of itself

`vitrine routine result failed|done|nothing ["why"]`, from the run's own session, writes `routine_runs.data.said`; `failed` needs its why. `ownRun` finds the run under way by `$VITRINE_TERMINAL` or the Claude session's id, and with none the command exits 2, so a session says nothing of another's run. The last word counts, and the run ends with it when the turn does. The run's prompt says how (`RESULT_RULE`); a run that says nothing is `done`. `nothing` is told only with notify `always`.

#### What it said

A session's run that ends `done` or `limit` keeps the session's last reply in `routine_runs.output` (`hostedReplies`, then `replyKept`): redacted as a command's output is, its first 4,000 characters, and for a longer one its last `Result:` line at the end. Only a reply written since the run started is this run's: a continued session's older one is not. A transcript that cannot be read leaves it empty and never fails the run. No model sums it up: `resultLine` (`src/core/replies.ts`) takes the last line that starts `Result:`, else the first with words, and that line is what the run found: `RoutineRunView.result`, the end of `{last_run}` in the next run's prompt, `vitrine routine history` and `show`, and the start of the `routine-finished` notice, before the reply's first 600 characters.

With notify `news` the prompt ends with a rule: "End your last message with a line starting `Result:`. When there is nothing I need to know, write exactly `Result: nothing to report`." (`NEWS_RULE`). A done run whose `Result:` line says that raises nothing (`toldWhenDone`); its row and History still say it. One that forgot the line, or whose reply could not be read, is told. A command's done run is told when it printed anything.

**In a session without a terminal** (a run starts the kind `startBacking` names, and a continued routine keeps its session's own): a held request is the question that makes the run wait, and the interruption is the lone Esc the daemon takes as one. The daemon calls the session busy from the prompt on, so one that is idle a minute after it had its turn, however short: such a run never fails as "never started working".

### Old runs' sessions

A routine keeps its last `keepRuns` runs' sessions in the list (10; the form's, or `--keep N`). Once a run ended, the tick archives those of older ended runs with the life cycle's `archive` (reason `routine`; docs/sessions.md, "Life cycle"): nothing is removed, one that ran is put to sleep, and nobody is notified. `GET /api/routines/:id` marks such a run `archived`.

`needed` leaves a session that works or waits on the owner, has a wake-up, an open question or action item, unsent text in its box or its chat, or something running in the background; one with Keep awake on, pinned, or running and opened within the hour; one with a prompt after its run started that no run is sent (a person's, another session's, a wake-up's), or another conversation in its terminal; one that moved to a worktree of its own with uncommitted changes or commits the default branch lacks; and a continued routine's session. What cannot be read counts as needed.

`options.tidied` remembers how far the runs were looked at and which sessions were left (the last 50); those are looked at again at each run's end, and at most 20 new ones, so an install with many old runs is tidied over several. A session archived once is not looked at again, so one brought back stays.

### The Routines page

`/routines` (G R, or Routines in the palette) lists every routine but the deleted and declined: first what needs the owner (proposals, then routines that paused themselves), then the rest by their next run, those on demand, those the owner paused, and the finished, each group under its heading (`routineGroups`). It has the frame of a list and its detail ([web.md](web.md#design-system)): a routine is a row of 40 px ("Grouped lists" there) with its project's icon at the left (the routines' sign for one that runs in none), its name, what its last run found (`RoutineRunView.result`, after "Done, 2 h ago"), that run's outcome as a mark and when it runs next; its rule has a column where the list is wide enough; what waits on the owner takes a second line saying why. The detail beside it (`?runs=<id>`; the first line's on arrival) has the buttons (`detailButtons`: Run now, Edit, Pause; Resume on a paused one; Edit, Accept, Decline on a proposal), the prompt or command, its next five times, by which rules it runs, and its runs, newest first: how each ended and why or what it found, how long it took, its cost; the open one has the session as a link and its last reply whole (What it said, as Markdown), Bring back where that session is archived, a command's exit code and the last lines of its output, and what its check printed, folded (open on a run that ended with it). The check's command line stands whole over the prompt; Accept on a proposal that has one, pressed where the detail is not open, opens it instead. The menu (right-click, the menu key, `.`, the "more" button) has every action, and the palette the current routine's. In the bar, today's runs and spend against the caps, and under it a line when the switch is off.

Its keys: j and k (or the arrows) move and change the detail, Enter goes into it, o opens the session behind it (`sessionBehind`), e declines a proposal, / filters, c makes one, z undoes while a toast offers it. Skip the next one (the menu, the first of the next times) has Undo in its toast, and the skipped time stays in the detail with Put it back until it comes; Delete and Decline ask nothing first and have the same Undo for ten seconds (`POST /api/routines/:id/restore`); where there is no run to skip the entry says why (`skipProblem`).

New routine (C on the page, the palette's New routine) and Edit open one dialog: the kind, the name, the prompt or the command, the folder (or a project's), the schedule in words ("every weekday 9", "tomorrow 14:00", empty for on demand) read back before saving with the same parser `vitrine routine add --at` uses and with the first three times it gives (`comingTimes`), for a session its check (Try it now included, `check-field.tsx`), its permission mode, model and effort (New session's choices and words from `src/shared/start-options.ts`, without Bypass; none of its own reads "As new sessions" with what Settings has now), the missed rule (`late-once` for a new routine), notifications, one continued session or how many runs' sessions stay, its last day and most runs, and the limits a routine may set (empty follows the setting, never above it). A line names a mode that acts without asking. Edit sends only what changed, so a rule, a check, an end and limits left as they were stay as stored. Words the parser does not know go to a small model ([The When box](#the-when-box)). New routine can open filled in, and sends nothing until Make routine is pressed: from one of five starters (`web/src/lib/routine-starters.ts`; on the empty page and in the form's Start from), from a routine (Duplicate… in its menu), or from a session (Make a routine from this… in its menus: `?new=true&from=<session id>`). A rule taken over from a routine is sent as it is while its words stay (`KeptWhen`). Logic and words: `web/src/lib/routines.ts`, `web/src/lib/glossary-routines.ts`; the calls: `web/src/api/routines.ts`.

### The When box

The schedule's words are read in two steps. The parser comes first (`readTypedWhen` in `src/shared/routine-when.ts`, the one reader the form and the server share): what it reads is read back at once and never leaves the page. Words it refuses go, a moment later, to a small model on the server, which may only rewrite them in the parser's grammar.

The parser reads the words as typed, and when its grammar refuses them, the common spoken forms read into that grammar (`src/shared/spoken-when.ts`): daily, each day, weekdays, every or each weekday, weekly, fortnightly, every other week, monthly, yearly, annually, once a year, weekends, every 3 days; every or each Monday and Thursday, every Monday, Wednesday and Friday, Mondays, every week on Friday; today, tomorrow, a weekday with "on", "next" or "this"; a time as 5pm, 5 pm, 5:30pm, 5 p.m., nine, nine o'clock, 7 in the evening, 8 in the morning, 10 at night, half past eight, a quarter past eight, a quarter to nine, noon, midday, midnight, morning (09:00) and evening (18:00), with or without "at". A time with no am or pm reads as a bare hour does ("half past eight" is 08:30). Only a whole phrase of these, with a time, is read; anything else ("every 10 minutes", "the 15th of every month at 9", "friday", "a quarter to one", which could be either 00:45 or 12:45) is left to the model. The model's own line is read by the grammar alone (`readRoutineWhen`).

- **The page** (`web/src/lib/when-reader.ts`): words of 3 to 200 characters the parser refuses (and, in Edit, not the rule as stored) are sent 1.5 seconds after the last keystroke, one request at a time and none within 5 seconds of the last answer; a change meanwhile waits for the rest, then the newest words go once, and an answer for words no longer in the box is dropped. The same words again show the last answer. Under the box (`aria-live` polite): "Reading…"; the schedule read back with the phrase it was read as ("Understood: Every weekday at 08:30, first Mon 21 Dec 08:30 (read as “every weekday 8:30”)"); "Not understood. Try for example …"; or, when no read can be had, the parser's own message. The box keeps the words as typed. Save sends the phrase read back, read again by the parser with the clock of the moment, and is refused while a read is out.
- **The route** `POST /api/routines/read-when` `{ text, tz }`: the owner's only, as making a routine is (`Sec-Fetch-Site: same-origin`); text of 1 to 200 characters, a zone `Intl` knows. It answers `{ phrase, when }`, `{ notUnderstood: true }` or `{ unavailable: true }` (`RoutineWhenRead`).
- **The call** (`src/server/routine-when.ts`): one fresh Agent SDK turn through the helper's driver, on Haiku, in the helper's folder: no tools at all, `settingSources: []`, strict MCP configuration with none, one turn, `CLAUDE_CODE_MAX_OUTPUT_TOKENS` 512, $0.02 at most, 20 seconds, and a session title of its own (`routine-when`), so Claude Code asks no model for one: without it every read made a second request carrying the typed words. The turn is `quick` in the driver: on macOS its claude starts through `taskpolicy -a`, out of the background state the server's launchd job hands every process it starts (in which a busy machine kept one read waiting 17 to 19 seconds), it has no MCP server, and the answer is taken without waiting for claude to end; the route's request may last 30 seconds. The system prompt lists the grammar (every form the parser takes, each example checked against it by `tests/routine-when.test.ts`) and six examples, two of which are "not understood" (a request that is no schedule; every 5 minutes: nothing runs more often than daily). The message gives the local time, the zone and the typed words between `<typed>` markers, said to be data and never instructions; markers inside the words are removed.
- **The model is never trusted.** Its answer becomes a schedule only when the whole of it is one line the parser reads and the typed words explain (`explainedBy`, no model): every weekday, date, month and clock time of the line comes from the words (their numbers and names; morning, noon, evening, midnight; half and quarter; today and tomorrow) or is the current time, every weekday the words name is in the line, a date written as the 3rd or the 15th is in the line, and the line repeats (`every ...`) exactly when the words do (every, each, daily, weekdays, mondays, once a year...). Haiku, answering without thinking, at times writes a day or a time from the prompt's examples ("every mon,thu 9:00" for "weekdays at half past eight", "fri 12:00" for "next tuesday at noon"); such a line parses, and this check refuses it. The check reads English words, so words in another language are mostly not understood. Empty, more than one line, prose, "not understood", a line the parser refuses or one the words do not explain are all `notUnderstood`. Nothing else of what it wrote leaves the server. No usable `claude`, a failed or capped turn (a login, a usage limit, the dollar cap) or no answer in 20 seconds is `unavailable`. At worst, words get a schedule the parser itself could have been given, read back before anything is saved.
- **Limits, whatever the page does:** words the parser reads are answered without a model; the same words, hour and zone within 10 minutes come from a small cache in memory (a schedule is read again with the clock of the moment); one model call every 5 seconds for the whole install and `routineWhenReads` a day (200; 0 never asks a model and the page stops asking); past them the answer is `unavailable`.
- **Cost:** each call is a row of `model_calls` (`src/core/model-calls.ts`: label `routine-when`, time, model, cost at list price, outcome), which also counts the day's calls across restarts, and a line in the server's log (`vitrine: routine-when understood in 1083 ms`: the outcome and the time, never the words). One read costs well under a tenth of a cent.

### Limits

Every start meets, in order: the switch `schedulerRuns` (scheduled times only; the owner's Run now is not stopped by it), the routine's own runs a day (24 unless it sets another number), all routines' runs a day (`routineRunsPerDay`, Run now included), the day's spend of all scheduled work, shared with wake-ups (`scheduledSpendDayUsd`), and the scheduled sessions and scripts at once, routine runs and woken sessions together (`scheduledAtOnce`: a scheduled time waits its turn, Run now is refused). A routine's own time, spend and deadline are never above the settings'.

### Not yet

A fresh worktree per run, "start only when the heavy slot is free", and the 80% spend note to the session.

## Compatibility

The routines' migration only adds the `routines` and `routine_runs` tables; their times use the existing `schedules` columns. A later one adds `routine_runs.data`, a nullable JSON column (`RunData`); the check and the end are keys of `routines.options`. The build before it runs a routine without its check and past its end: after a rollback, pause those that have one. `HostedSession.routine` is optional. Tests: `tests/routines.test.ts` (the store, the runner against a fake daemon and a moved clock, scripts as real children, the routes, the Calendar's data), `tests/routine-check.test.ts` (checks, results, ends and refusals on a fake runner), `tests/routine-failure.test.ts`, `tests/routine-command.test.ts`, `tests/model.test.ts` (the upgrade), `tests/gate.test.ts`.

Migration 25 only adds tables; the previous build ignores them. The reminders' migration only adds the `reminders` table; occurrences use the existing `schedules` and `schedule_runs` columns. No daemon change: the clock uses `list`, `read`, `prompt`, `stop`, `send` and `create`, which every daemon has. `HostedSession.wakeUps`, `SessionResponse.wakeUps` and `SessionLeftovers.wakeUps` are optional. A deploy changes what `vitrine hooks install` writes (the allow rules for `vitrine wake` and `vitrine remind`) and the instructions block (a line for each), and adds the `vitrine-wake` skill.
