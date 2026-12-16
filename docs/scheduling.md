# Scheduling and wake-ups

A session Vitrine runs can ask to be woken at a time with a note to itself (`vitrine wake`), end its turn, and be woken then in the same conversation, folder and tools, its note typed as a prompt marked as its own. The scheduler that does it is a clock in the web server in front of the session daemon's existing calls; nothing in the daemon changes.

| Part | Code | Owns |
|---|---|---|
| Rules | `src/core/schedule.ts` | Plain functions: the caps a new wake-up meets (`newWakeRefusal`), how it will wake given the context and the cache (`wakePlan`), what a due entry does at a tick (`decide`), lateness, the clock's gaps, the marker |
| Store | `src/core/schedule-store.ts`, tables `schedules`, `schedule_runs`, `clock_gaps` (migration 30) | Entries, what happened each time one came due, when the clock stopped; every change of state through one conditional update (`moveEntry`, `deliver`) |
| Times | `src/shared/when.ts` | `--in` durations and `--at` times: a fixed grammar with a table of tests |
| Command | `src/cli/wake.ts` | `vitrine wake`: set, `--list`, `--cancel` |
| Clock | `src/server/scheduler.ts` | The tick, delivering through the daemon, sleeping a session for its wake-up, the owner's touch, the spend, Wake now and Cancel |
| Routes | `src/server/schedule-routes.ts` | `POST /api/hosted-sessions/wake-ups/:id/cancel` and `.../now`, on the terminals bridge (its checks) |
| Hooks | `src/hooks/wake.ts`, called from `src/cli/hook.ts` | A wake-up's prompt said for what it is; notes queued for the next prompt; spend notes |
| Skill | `skills/vitrine-wake/SKILL.md`, one line in `instructions.md` | When to use it and when not |
| Pages | `web/src/lib/wake-ups.ts`, `features/terminal/wake-up-mark.tsx`, `features/session/scheduled-block.tsx`, words in `WAKE_UP` (`glossary-terminal.ts`) | The row's and the bar's mark, the Scheduled block, the menus' entries |

## An entry's action

Every entry carries an action, stored with it: what it does when due. Phase one writes two: `wake` types the note into a hosted session (waking it first), and `notify` puts the note in the owner's Inbox (a session Vitrine does not run, `--remind-owner`). The next phases add `start` (start a session with a prompt) and `run` (run a command or script, no agent at all): the entry's `payload` holds what the action needs (a command line, a folder), so routines that run a plain script need no change to the table. `kind` says what made the entry (`wake` now; `routine`, `reminder` later) and `target_kind`/`target_id` what it acts on.

How a session is woken is an open set too (`payload.as`): `same`, `compacted`, `fresh`; a stored word a build does not know is read as `same`, so a later way (a branch of the session) needs no migration.

## Asking: `vitrine wake`

```bash
vitrine wake --in 2h "Check whether the deploy of PR 412 finished; if green, run the smoke check"
vitrine wake --at "tomorrow 9:00" "The API limit has reset: rerun the import"
vitrine wake --in 3h --as compacted "Answer the review" <<'END_HANDOFF' ... END_HANDOFF
vitrine wake --list [--all] [--json]
vitrine wake --cancel w-3f2a9c1d | all
```

- **Who.** The session it runs in, found through `$VITRINE_TERMINAL`, and only itself: no session can wake another, and `--cancel` and `--list` see its own only. A session Vitrine does not run (a plain terminal, herdr, the desktop app) cannot be woken: the command exits 3 and says so; with `--remind-owner` the note goes to the owner's Inbox at the time (`wake-owner`).
- **Exit status.** 0 set, 2 refused by a cap or the switch (the answer names the setting and how to see it), 3 not hosted, 1 anything else.
- **The row.** The command writes it itself, as `vitrine notify` does; the server's next tick reads it.
- **Times.** `--in`: `45m`, `2h`, `1d`, `1h30m` (`90s` is refused by the shortest delay). `--at`: `14:00` and `2pm` (the next time the clock shows it), `today 18:00`, `tomorrow 9`, `fri 14:30`, `17 dec 10:00`, `2026-12-17 09:00`, an ISO time with its zone, `in 2h`. Local time; a time a daylight-saving change skips runs at the first valid time after it.
- **Permission.** `vitrine hooks install` writes `Bash(vitrine wake *)` beside `Bash(vitrine compact *)`, so the command never stops at a permission prompt.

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
- `--as` overrides the default: `same`; `compacted` (compacts once the turn ends, through the same request and detached run as `vitrine compact`, its handoff the one given on standard input with the note added, or the note alone, the focus `--focus` or the note); `fresh` (at the time `create` starts a new session in the same folder, titled "<title> (woken fresh)", given the note, the handoff given on standard input and a pointer to the old session's card; the old one sleeps when its turn ends and stays as it was). `--as same` whose cold re-read alone exceeds `wakeSpendUsd` is refused.
- The answer says it in a few lines, for instance:

```
Wake-up w-3f2a9c1d set for Wed 16 Dec 14:02 (in 2 h), as it is. You get your note then, marked as your own wake-up.
End your turn now, saying in one line what you wait for and when you will be back.
Context: 412k tokens and the cache (1 h) will be gone by then: reading it all again would cost about $3.30 at list price (Opus 5.5).
Woken as it is (412k is under the 500k threshold). This session sleeps when your turn ends.
Cheaper: --as compacted (compacts once your turn ends, your note kept in the handoff; a handoff on standard input keeps more) or --as fresh (a new session in this folder gets your note and handoff).
Pending for this session: 1 of 3. Chain: 2 of 5. vitrine wake --cancel w-3f2a9c1d takes it back.
```

## The clock

`Scheduler` in `src/server/scheduler.ts`, started by `serve()`: a tick every 15 seconds (`VITRINE_SCHEDULER_TICK_MS`) and once at start. It sets no long timers, which would not run while the Mac sleeps.

- **Gaps.** Two ticks more than two minutes apart: the gap is recorded in `clock_gaps`, `down` when the server started after the last tick it kept (`<data>/scheduler.json`), else `asleep`. The tick that saw a gap delivers nothing; the next one, a normal interval on, does (after a dark wake the Mac may sleep again within seconds). A deploy inside two minutes is no gap: the first tick delivers what came due.
- **Late.** A wake-up's late window is 15 minutes: inside it, on time; later, delivered once, the hook saying how late and why (the gap that held it); more than 7 days late, held for the owner.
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

### Sleeping for a wake-up

A wake-up whose plan sleeps puts the session to sleep (`stop`, then `sleptWhy: wake-up`, "Sleeps until its wake-up") once the turn that asked has ended: idle for 10 seconds by Claude's live file, its compaction (if any) no longer waiting or under way, nobody attached, no draft, Keep awake off, and the owner not back since (opened or typed). Otherwise it stays up and is tried again at the next tick.

### The owner's touch and the chain

A delivered run stays open until the owner touches the session: a prompt of theirs (`promptedAt` after the run started, a `/compact` Vitrine typed aside), opening it (`lastAttachedAt`) or typing in its terminal (`inputAt`); or until the next wake-up is delivered. A new wake-up's chain number is one more than the last delivered one's while that run is open, else 1: a session can wake itself at most `wakeChainMax` (5) times in a row with no word from the owner. A note delivered with the owner's own prompt (queued) ends its run at once.

### Spend

Each open run's spend is the session's spend at list price now (the usage history plus the transcript's unread end, `readSessionSpend` with `freshSpend`) less its baseline. At 80% of `wakeSpendUsd` the run is marked and the hooks tell the session once; at the cap the run is marked, the Inbox says so (`wake-limit`), the hooks tell it to write down where it is and end its turn, and once idle it is put to sleep and the run ends. The day's scheduled spend is the sum of today's runs; once it reaches `scheduledSpendDayUsd` no wake-up is delivered (held) until midnight. Nothing stops a session the owner works in.

## What the session is told

The prompt hook (`wakePromptNote`) recognises a prompt that begins with the marker and adds, once: that it is the session's own wake-up, not a message from the owner, carrying no approval of theirs (permission prompts and the accept setting apply as to any prompt); when it was asked and due, how late and why; whether the owner opened the session since; its place in the chain; whether the cache was warm or what it read again and cost; the spend it may draw. For a fresh session: that it continues another session, to read its handoff and card first. Notes queued for the next prompt are delivered there, each saying when it came due and why it came this way. Spend notes come from the prompt and the post-tool hooks (a woken session works on its own), never to a subagent.

## The owner

- **Row** (line 2's facts): a quiet clock and the time; its tooltip and accessible name say when, how, the note, what it will re-read and cost, and its state when due or held (`wakeUpMark`). The cost is the server's forecast (`wakeForecast`): nothing for fresh, unknown while a compaction is to come, the context at a warm read while the session stays up and the cache will still be alive, else the context at a cache write's price.
- **Bar**: the same, with "re-reads 420k ($1.70)".
- **Session page**: a Scheduled block with each wake-up's note, who set it and when, how it wakes, its chain and cost, and Wake now and Cancel as buttons.
- **Menus**: "Wake now with its note" (whatever the caps and the switch; disabled while it works or waits on the owner) and "Cancel the wake-up at 14:00" in the row's menu, the bar's and the palette (`web/src/lib/session-menu.ts`).
- **Inbox**: `wake-held` (not delivered: a cap, scheduling off, missed over a week, running elsewhere, the daemon refused; with the note), `wake-limit` (a woken session reached its spend cap), `wake-owner` (a session Vitrine does not run asked to be woken).
- **Chat**: a wake-up's prompt shows as "Its own wake-up, asked for at 12:02, due 14:00" with the note, never as "You".
- `vitrine wake --list --all` lists every pending one.

## Settings (Scheduling)

Every one `helper: 'never'`; `vitrine settings set` refuses them from inside a Claude Code session (`$CLAUDE_CODE_SESSION_ID` or `$VITRINE_TERMINAL` set), and `vitrine settings reset` there leaves them alone.

| Key | Default | Meaning |
|---|---|---|
| `schedulerRuns` | on | Off: every due wake-up is held with its note in the Inbox; pending ones show as paused |
| `wakePendingPerSession` | 3 | Pending per session |
| `wakePerSessionDay`, `wakePerDay` | 12, 40 | Set per session per day, all sessions per day |
| `wakeMinMinutes`, `wakeMaxDays` | 5, 30 | Shortest delay, furthest ahead |
| `wakeChainMax` | 5 | Wake-ups in a row without the owner |
| `wakeSpendUsd` | 5 | Spend per wake-up at list price, until the owner next touches the session |
| `scheduledSpendDayUsd` | 25 | Spend per day of all scheduled work |
| `scheduledAtOnce`, `scheduledStartsPer10Min` | 3, 6 | Woken sessions working at once, deliveries per ten minutes |

## Tests

`tests/schedule.test.ts` (the rules and the time parser: the caps, the context rule's table, the due table, lateness, gaps, the marker, a daylight-saving gap), `tests/wake-command.test.ts` (the command's forms and refusals), `tests/scheduler.test.ts` (the clock against a fake daemon and a moved clock: deliveries, waits, holds, caps, gaps, restarts, sleeping, the owner's touch, fresh, notify, the routes), `tests/wake-hook.test.ts` (what the hooks say), `tests/model.test.ts` (the upgrade), `web/src/lib/wake-ups.test.ts`, `session-menu.test.ts`, `menus.test.ts`, and `tests/e2e/wake-ups.e2e.ts`, where the e2e server ticks every 500 ms and moves its clock by what the spec writes to `clock-skew` (`VITRINE_TEST_CLOCK`).

## Compatibility

Migration 25 only adds tables; the previous build ignores them. No daemon change: the clock uses `list`, `read`, `prompt`, `stop`, `send` and `create`, which every daemon has. `HostedSession.wakeUps`, `SessionResponse.wakeUps` and `SessionLeftovers.wakeUps` are optional. A deploy changes what `vitrine hooks install` writes (the allow rule) and the instructions block (one line), and adds the `vitrine-wake` skill.
