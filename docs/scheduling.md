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
- **Times.** `--in`: `45m`, `2h`, `1d`, `1h30m`, or the same in words (`6 minutes`, `1 hour 30 min`, `2 days`, `1 week`; `min`, `hr`, `hrs` too) (`90s` is refused by the shortest delay). `--at`: `14:00` and `2pm` (the next time the clock shows it), `today 18:00`, `tomorrow 9`, `fri 14:30`, `17 dec 10:00`, `2026-12-17 09:00`, an ISO time with its zone, `in 2h`. Local time; a time a daylight-saving change skips runs at the first valid time after it.
- **Permission.** `vitrine hooks install` writes `Bash(vitrine wake *)` and `Bash(vitrine remind *)` beside `Bash(vitrine compact *)`, so neither command ever stops at a permission prompt.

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
- **Layers** (a list in `calendar.ts`; a new one is one line there and one in its contributions): reminders and events (on), sessions' pending wake-ups (on, read-only), action items' expiry (off, read-only, from To do's open items). Routine runs and plan-limit resets join when the store has them; sessions' auto-archive dates are not drawn, since nothing computes them for the page.
- **Keys.** The arrow keys move the day (the month) or the half hour (the week and the day), across the month's or the week's edge; Home and End the week's ends; Page Up and Page Down the period; Enter opens the entry or a new one at the focus; `T` today, `P` and `N` the period, `A`, `M`, `W`, `D` the views, `C` a new entry.
- **A phone.** The month shows dots for a day's entries and a tap on such a day opens it; the week shows three days from the day shown.
- **Dates in forms.** Every date field is the stock shadcn Calendar in a popover (by mouse and by keys, weeks from `weekStart`, the date written by `dateFormat`); it loads with its date library the first time one opens. A time field is typed and takes what the quick entry's clock takes (`14:00`, `9`, `2pm`).

### Settings (Scheduling)

| Key | Default | Meaning |
|---|---|---|
| `reminderPerSessionDay`, `reminderPerDay` | 10, 30 | Reminders and events one session, and all sessions together, may make for the owner a day |
| `timeFormat` | auto | auto (the browser's language), 24h, 12h: every clock time the app writes |
| `dateFormat` | auto | auto, `d MMM yyyy`, `MMM d, yyyy`, `yyyy-MM-dd`: every date the app writes |
| `weekStart` | auto | auto, monday, sunday: where the agenda's "This week" ends, the month's and the week's first day, the date picker's |

Times are written in one place, `src/shared/time-format.ts`; the web app's `lib/format.ts` (`clockTime`, `stamp`, `ago`) reads the settings the root passes it, so every page that uses it follows them; the server writes its own texts (a reminder's notification) by the same settings. Pages that still call `toLocale…` themselves move to it as they are touched.

### Tests

`tests/reminder-times.test.ts` (the quick entry's table and refusals with a fixed now, repeats across a daylight-saving change in a named zone, the month's end, snooze choices, the settings' effect on a written time), `tests/reminders.test.ts` (due into To do and the Inbox, Done, each Snooze, repeats, events with their notice and span, lateness after a gap, the routes), `tests/remind-command.test.ts`, `tests/helper.test.ts` (`create_reminder`), `tests/model.test.ts` (the upgrade), `web/src/lib/agenda.test.ts`, `web/src/lib/calendar.test.ts` (the month grid by `weekStart`, a leap February, a daylight-saving change in a named zone, placing in the time grid and the band, each layer's entries, the arrow keys across a month's edge, the period's title by each date format), `tests/e2e/reminders.e2e.ts` and `tests/e2e/calendar.e2e.ts`.

## Compatibility

Migration 25 only adds tables; the previous build ignores them. The reminders' migration only adds the `reminders` table; occurrences use the existing `schedules` and `schedule_runs` columns. No daemon change: the clock uses `list`, `read`, `prompt`, `stop`, `send` and `create`, which every daemon has. `HostedSession.wakeUps`, `SessionResponse.wakeUps` and `SessionLeftovers.wakeUps` are optional. A deploy changes what `vitrine hooks install` writes (the allow rules for `vitrine wake` and `vitrine remind`) and the instructions block (a line for each), and adds the `vitrine-wake` skill.
