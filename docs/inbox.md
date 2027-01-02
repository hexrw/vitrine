# The Inbox

Read what happened, and choose what you are told of. How to, step by step, and what to do when it does not work: [The Inbox and notifications](../guide/todo/the-inbox.md), [Settings: Inbox](../guide/settings/inbox.md).

## How it works

What happened and is worth knowing, as notifications the owner reads, dismisses and forgets. Nothing in it waits on anybody.

| Path | Owns |
|---|---|
| `src/core/inbox.ts` | The notification: raising (`raiseNotification`, `raiseQuietly`), what sessions and the API send (`sendNotification`), the list, the counts, the marks, the hourly expiry |
| `src/shared/inbox-kinds.ts` | Every kind: its label, default severity, on or off by default, who raises it; the pages a notification may point at |
| `src/server/inbox-routes.ts` | `/api/inbox`: the list, its views and search, sending from outside, read and dismiss; which acts a paired device gets |
| `src/server/inbox-events.ts` | What the web server notices itself (a new schema, the daemon started anew, a session resumed, the life cycle sweep, plugins behind, caches running out, work that finished with nobody looking, sessions in herdr to import), and the pass that marks what is settled read |
| `src/cli/notify.ts` | `vitrine notify` |
| `web/src/features/inbox/`, `web/src/lib/inbox.ts`, `web/src/lib/glossary-inbox.ts`, `web/src/api/inbox.ts` | The page, the mark on sessions, the notice strip, the toasts, the kinds in Settings; the list as plain data; their words; the owner's marks |

## Inbox, To do and Unread

| Place | Holds | Ends when |
|---|---|---|
| To do | What needs the owner to act: action items, questions, checks waiting for a look, reminders that came due | The owner (or the session) closes it, or it expires |
| Inbox | What happened and is worth knowing: an answer not sent, a session resumed after a restart, a plugin update, a note a session sent | The owner dismisses it, or it expires; reading it is enough |
| Unread (the board's filter) | Sessions with something new since the owner last looked at them | The owner opens the session |

A notification may point at a To do item or a session; it never copies one. The Inbox took Unread's place in the sidebar (migration 19 turns a stored `unread` in `sidebarOrder` and `sidebarHidden` into `inbox`), because two entries at the top meant nearly the same "what is new". Unread stays what it was, a filter of the board: its chip, `G U`, the palette's "Unread sessions" and `/everything?unread=true` (`/?unread=true` redirects there); the Inbox's head says how many sessions have something new and links to it. Unread is not raised as notifications: it is a state of each session, derived from what the owner viewed, and a notification per session per change would flood the Inbox.

## A notification

Stored in `notifications` (migration 19):

| Field | |
|---|---|
| `kind` | One of `INBOX_KINDS`; a kind this build does not know shows as a note |
| `title`, `body` | One line of at most 120 characters; short plain text of at most 1,000 |
| `severity` | `info`, `notice` or `warning`: a warning toasts once on an open page and shows in the strip on its session's page; info and notices never toast |
| `about_type`, `about_id` | What it is about: `session`, `project`, `setting`, `plugin`, `todo` (an action item or question), `routine` or `page` (a page by name, `INBOX_PAGES`); checked against the store when raised |
| `session_id` | The session it is about, directly or through its To do item: the mark on that session's card and row |
| `raised_by`, `from_session_id` | `vitrine`, `session` or `outside`; the session that sent it |
| `key` | Folds repeats (below) |
| `count`, `created_at`, `latest_at` | How many raises folded into it, the first and the latest |
| `read_at`, `dismissed_at` | The owner's marks; dismissing also reads |

**What can be done about it.** The answer's `acts` (`InboxAct`, `actsOf` in `src/core/inbox.ts`) are read from the state of the matter when the list is read, never stored: an empty list means that it is settled, and a kind with nothing to do has none at all.

| Kind | Acts | While |
|---|---|---|
| `routine-missed` | `run` | That routine's newest run is still the missed one |
| `routine-failed` | `run` | The routine is active |
| `routine-paused` | `resume` | It is still the pause this one tells of |
| `routine-proposed` | `accept`, `decline` | It is still proposed |
| `team-made` | `endTeam` | The team stands; its id is the act's |
| `daemon-restart` | `cancelRestart` | The restart it is about still waits (its id in `daemonRestartAsked`) and has not begun; afterwards the notice has no acts and says how it ended |
| `wake-held` | `wake` | The wake-up is held, and Vitrine runs its session |
| `plan-held` | `wake` | Its wake-up is still open (a routine's has none here: Run now is on its page) |
| `after-sleep` | `carryOn` | A stop of that session is held; the newest one's id |
| `auto-declined` | `allow` | The owner has not allowed that call yet; the newest decline's id. No `acts` when the notice does not show all of the call |

Each is a route of its own with its own checks (`ACT_ROUTES` in `src/server/inbox-routes.ts`), which refuses what is settled meanwhile. A paired device gets only the acts whose route it may use; with none left there is no `acts`, since an empty list would say settled. One that stands for several has none: each of those has its own. No permission, plan or question that waits is answered from the Inbox; `allow` is for one that was declined ([chat.md](chat.md), "Declining while you are away").

**Folding.** A raise with a key that is stored already updates that row: the count grows, `latest_at` moves on, the title, body, severity and what it is about become the new raise's, and it is unread and not dismissed again. So a repeated event is one row however often it happens. `once: true` instead leaves a row with the key as it is (an event that stays true, such as a plugin behind its marketplace, is raised once per version, not every hour). A session's keys are stored as `s:<session>:<key>` and those sent from outside as `o:<key>`, so a sender folds only into its own notifications and never into Vitrine's.

**Many at once.** What a restart finds to tell is at most one notification per kind: for the first minute after the server starts (`foldTogether`), the second one Vitrine raises of a kind turns the first into one with a count, a title for all of them (`togetherTitle`), the loudest one's severity and their titles as its body (eight, the rest counted); it points at their page when they share one, and each title it names links to its own (`members` of the answer, found when it is read by kind, time and title among the notices folded away: `membersOf`). Sessions resumed by one daemon and plugin updates found by one check fold the same way whenever they are found (`raiseTogether`). Each one folded away is kept under its own key, dismissed, so what is raised once stays told. Remote access's notices, a paired device's and the vault's always stand alone, as does what sessions and the API send.

**Finding one again.** `GET /api/inbox` without a view or words lists what is not dismissed, newest first, cut at 500 (`LIST_MAX`). Asked for more it answers 100 at a time (`PAGE_MAX`):

| Parameter | |
|---|---|
| `view` | `unread`; `all`: not dismissed, read or not; `dismissed` |
| `q` | 2 to 100 characters: each word somewhere in the title, the body or the title of a session it is about or from, in any case. `%` and `_` are plain letters. Without a view it reads the dismissed ones too |
| `before` | Only those last raised before that moment: the `latestAt` of the last one listed |
| `session` | One session's, with any of these |

`more` says that older ones follow. A cut never falls between two of one moment, so the pages have no gap and none twice, and a page may hold a few more than its limit. A dismissed one carries `dismissedAt`. It is brought back by `POST /api/inbox/restore` with `dismissedAt: null`; when `readAt` is the same moment it was unread until it was dismissed. The notices folded away into one that stands for several are not listed as dismissed, but words find them. What expired is gone.

**Expiry.** The hourly sweep (`sweepInbox`, at start and every hour) removes notifications last raised longer ago than `inboxKeepDays` (default 30), dismissed or not, and the rate limit's old raises.

**Muted kinds** (`inboxMuted`) are not stored at all: a raise returns `muted`. The setting lists the muted kinds, so a kind a later build adds comes in until the owner mutes it; its default is the kinds marked off.

**Quiet kinds** (`inboxQuiet`) are stored read: listed and found, and counted nowhere. A quiet raise that folds leaves the marks as they are, so a read or dismissed one stays so and an unread one stays unread. A `warning` is never quiet, whatever its kind, and the kinds only the owner clears cannot be put there. What was stored before the choice keeps its marks. A kind in both lists is muted (`slept` is, by default).

**Muted sessions** (`inboxMutedSessions`): what is raised about one of them, or sent by it, arrives read, as a quiet kind's does; its warnings still count. The hourly sweep takes a session the store no longer has off the list.

**Kinds only the owner clears** (`ownerOnly`: `remote-access`, a warning raised when remote access is turned on, goes off by itself, or a device is paired or a computer linked) cannot be muted. Marking one read, dismissing it or restoring its marks takes a request from the Inbox page on this Mac (`src/server/remote/own-page.ts`), and a Claude Code session marks nothing in the Inbox at all (`src/server/owner-table.ts`); any other gets 403, `{ read: true }` leaves them, and the helper refuses them. A paired device may mark one read, never dismiss it. They expire with `inboxKeepDays` like the rest.

**What sessions did by themselves** (`ownerMarks`: `session-sent`, `auto-accepted`, `auto-declined`, `never-run`) is the owner's to mark, dismiss and mute, on this Mac or a paired device: a request made below a Claude Code session gets 403, as does any change of `inboxMuted` by `PATCH /api/settings`, its `{ read: true }` leaves them, and the helper and the master refuse them. As with remote access's, this closes Vitrine's own doors to an agent led astray; a program of the same user can still write the store's file.

**Settled is read.** What was settled elsewhere needs no tidying up (`settleInbox`, every five seconds in `src/server/inbox-events.ts`, only when the store changed since, so what a command did counts too). An unread notice is marked read once its matter is over, never dismissed:

| Kind | Over when |
|---|---|
| `reminder-due`, `wake-held`, `after-sleep` | Its entry is no longer held |
| `plan-held` | Its entry ran or was cancelled |
| `routine-proposed`, `routine-paused` | The routine is no longer proposed; no longer paused by those failures |
| `routine-missed` | The routine has a newer run |
| `routine-waiting` | The run waits no more |
| `unanswered` | The question is closed; the session waits on something else, or on nothing |
| `plugin-update` | The plugin has no update any more (its files are read at most once a minute, and only for an unread one) |
| `done`, `note`, `resumed`, `work-finished` about a session | The session was looked at since, on its page or where Vitrine runs it (`lookedAt`) |

One that stands for several is over once each of them is. Warnings, and the kinds only the owner marks, are left alone.

**Untrusted text.** What a session or a script sends is kept as plain text: control characters and the marks that turn or hide text (bidirectional overrides, zero-width characters) removed, the title on one line, both capped. The page renders it as text, never as HTML or Markdown. Links are built by the server from the type and id it stored (`/s/<id>`, `/p/<id>`, `/settings?q=<label>`, `/skills/plugins/<id>`, `/todo`, `/routines?runs=<id>`), never taken from a request, and the page follows only paths inside the app.

## Raising one

### From Vitrine's own code

```ts
import { raiseNotification, raiseQuietly } from '../core/inbox.ts';

raiseNotification(db, {
  kind: 'heavy-use',                       // one of INBOX_KINDS
  title: 'Fix the cart used 4 times the usual tokens today',
  body: '1.2 M tokens against 300 k on a usual day.',   // optional
  severity: 'warning',                     // optional: the kind's
  about: { type: 'session', id: sessionId }, // optional; checked against the store
  key: `heavy-use:${sessionId}:${dayKey(now)}`, // optional: folds repeats
}, { now, once: false });
// -> { outcome: 'added' | 'folded' | 'muted' | 'kept', id, sessionId }
```

`raiseNotification` throws `InboxError` when what it is about is not in the store or the title is empty. `raiseQuietly(db, input, options, notify)` logs instead of throwing and tells the pages of the session (`hub.notify`), for code where a notification must never break the work around it. `dayKey(ms)` gives the local day for keys that fold by day. A command or hook that writes the store is seen by open pages through the server's `data_version` poll; the server's own code passes `notify`.

### From a session: `vitrine notify`

```sh
vitrine notify "Deployed the shop to staging" --kind done --key deploy-staging
vitrine notify "CI is red on main" --kind problem --body "The cart test fails since 9:40."
vitrine notify "Waiting for the review on the pull request" --about todo:a1
vitrine notify "Backup finished" --kind done        # outside a session: from outside
```

| Flag | |
|---|---|
| `--kind` | `note` (default), `done` or `problem`: the kinds sessions send |
| `--severity` | `info`, `notice` or `warning`; default the kind's |
| `--body TEXT` | A few lines; `-` reads standard input |
| `--key KEY` | Letters, digits and `. _ : -`, at most 80: a later send with it from this session folds into the same one |
| `--about WHAT` | `session` (default in a session), `project` (the session's), `none`, `todo:a1` (an action item or question of this session), `setting:KEY`, `plugin:NAME@MARKETPLACE`, `page:NAME` |
| `--session ID` | As every command: default `$VITRINE_SESSION`, then `$CLAUDE_CODE_SESSION_ID`; without one it is sent from outside. Inside a session, another session's id is refused |

A session sends at most 10 in 10 minutes (folds count); everything from outside shares one such allowance. Past it the command exits 1 and says so; bad input exits 2; a muted kind prints `muted` and exits 0. The command writes the store directly, as `vitrine action` does.

Sessions are not told about the command yet (nothing in `instructions.md` or the installed skills): when a session should notify rather than ask a question or record an action item is still to be decided.

### From outside: `POST /api/inbox`

```sh
curl -s localhost:4747/api/inbox -H 'Content-Type: application/json' \
  -d '{"title":"Nightly backup failed","kind":"problem","session":"<session id>"}'
```

The body is an `InboxSend` (`title`, `body`, `kind`, `severity`, `key`, `about`, `session`), checked and capped as the command's; the same rate limit. The route takes the settings' check: `Host` names this server, `Origin` and `Sec-Fetch-Site` are this server's own pages or absent, and the request comes from this machine without proxy headers, or carries the board access token. A request made below a Claude Code session is refused: `vitrine notify` sends one as that session's. It answers 201 for a new notification, 200 for a fold or a muted kind, 400, 403, 404 (no such session or record) or 429.

## Kinds

| Kind | Label | Severity | On | Raised by |
|---|---|---|---|---|
| `note`, `done`, `problem` | Note, Done, Problem | info, info, warning | yes | `vitrine notify`, `POST /api/inbox` |
| `answer` | Answer not sent | warning | yes | `sendFailed` in `src/core/answers.ts`: an answer sent now could not be typed into its session; folded per question |
| `resumed` | Resumed after a restart | notice; warning when a turn was cut off | yes | `noteResumed`: hosted sessions the daemon resumed by itself in the last day (`restart_resumed_at`), once each; at server start and after every life cycle sweep |
| `slept` | Slept when idle | info | no | `noteLifecycle`: one per sweep that put sessions to sleep |
| `archived` | Archived | info | yes | `noteLifecycle`: one per sweep that archived sessions, untouched or with their folder gone; `noteSelfArchived`: one per session that archived itself, about that session, with its why |
| `work-finished` | Work finished | info | yes | `FinishedWatch`: a hosted session worked long and ended its turn with nobody looking (below, "Finished work"); one per session (`work-finished:<session>`) |
| `helper-limit` | Helper limit | notice | yes | The helper (`#noteCap`): the day's `helperDailyBudgetUsd` used up, once a day |
| `master-checkin` | Check-in | info | yes | The master (`#checkInEnd` in `src/server/master/service.ts`): a check-in was posted in its chat; one key (`master-checkin`), so a newer one replaces it ([master.md](master.md), "Check-ins") |
| `plugin-update` | Plugin update | info | yes | `notePluginUpdates`: an installed plugin behind its marketplace, once per plugin and version, several new ones as one; at start and hourly |
| `cache` | Cache expiring | notice | no | `CacheWatch`: a session waiting on the owner with under ten minutes of prompt cache, each expiry once, folded by day per session; only while a page is open, every minute |
| `store` | Store updated | info | yes | `noteSchema`: the store's schema moved on since this server last ran (`inboxSchemaSeen` in `settings`) |
| `daemon` | Daemon restarted | notice | yes | `noteDaemon`: the daemon's start time differs from the one this server last saw (`inboxDaemonSeen`) |
| `import` | Sessions to import | info | yes | `noteHerdr`: herdr runs Claude sessions the import would bring over; once, the first time (`inboxHerdrOffered` in `settings`), never where a session came from herdr already; points at the import's row in Settings (`page:herdr-import`); at start and hourly, only where herdr is on the machine |
| `wake-held` | Wake-up held | notice | yes | The scheduler (`src/server/scheduler.ts`): a due wake-up not delivered (a cap, scheduling off, missed over a week, running elsewhere, the daemon refused), with its note, once per wake-up (`wake-held:<id>`) ([scheduling.md](scheduling.md)) |
| `mac-slept` | Mac slept during work | notice | yes | `MacSlept` in `src/server/awake/slept.ts`, on the scheduler's tick: this Mac went to sleep while sessions were working; once per sleep (`mac-slept:<when>`), with why it could; points at Keep this Mac awake ([remote.md](remote.md#while-the-mac-sleeps)) |
| `daemon-restart` | Session daemon restart | info | yes | One per request (`daemon-restart:<id>`). `tellAsked` in `src/core/daemon-restart-told.ts` when a session asked for a restart at a quiet moment, its body kept up to date by `DaemonRestart` in `src/server/daemon-restart.ts` (`rewordNotification`: no new sound, no count); then, for the owner's requests too, that it was done, was given up at the latest moment (notice) or failed (warning), unread again and not counted once more (`goesOn`). It leads to the row in Settings with the button (the page `daemon-restart`), not to the setting under it ([sessions.md](sessions.md#restarting-the-daemon-when-nothing-works)) |
| `after-sleep` | Carry on held | notice | yes | The scheduler's carry-on (`src/server/after-sleep.ts`): a hosted session stopped when the Mac slept mid-response and was not carried on by itself (its cache expired, over the wake-up's spend, the third carry-on in a day, scheduling off); folded per session (`after-sleep:<hosted id>`), the newest replacing the older ([scheduling.md](scheduling.md), "After the Mac slept") |
| `start-held` | Starts held | notice | yes | `tellHeld` in `src/core/start-held.ts`: something that starts by itself waits because this machine is under load, once while it lasts whatever is held (`start-held:load:<since>`) and once more after 30 minutes; points at Storage and backup ([scheduling.md](scheduling.md#held-while-the-machine-is-under-load)) |
| `long-stopped` | Long-living session stopped | warning | yes | The clock of long-living sessions (`src/server/long/keeper.ts`): one does not go on by itself any more, with why and what to do. One per session (`long-stopped:<memory>`), the newest replacing the older |
| `long-digest` | Daily digest | info | yes | The clock of long-living sessions (`src/server/long/keeper.ts`): what one did, learned and spent since the last one, at `longDigestAt`; one per session and day (`long-digest:<memory>:<time>`), none for a day without a turn. Also for a routine whose runs share a memory, about the routine, only when they learned something. Its detail has Undo beside each lesson ([long-living.md](long-living.md#the-digest)) |
| `wake-limit` | Wake-up limit | notice | yes | The scheduler: a woken session reached `wakeSpendUsd`, once per run (`wake-limit:<run>`) |
| `wake-nothing` | Waited for nothing | notice | yes | The scheduler: what a session's wake-up waited for did not happen by its last moment; it is woken all the same (`wake-nothing:<id>`) |
| `wake-owner` | Wake-up for you | notice | yes | The scheduler: a session Vitrine does not run asked with `vitrine wake --remind-owner`; its note at the time (`wake-owner:<id>`) |
| `reminder-due` | Reminder | notice | yes | The scheduler (`fireReminders` in `src/core/reminders.ts`): a reminder came due; it waits in To do; once per occurrence (`reminder-due:<entry>`), pointing at To do ([scheduling.md](scheduling.md), "Reminders and events") |
| `event-start` | Event | notice | yes | The scheduler: an event starts, or its notice ahead came; once per occurrence (`event-start:<entry>`), pointing at its session or the agenda |
| `session-sent` | Session to session | notice | yes | The commands that type into a session (`src/cli/sent-by.ts`): another session, not the one that started it, sent it a prompt or keys, or stopped, archived, renamed, woke or brought it back; folded per sender and target (`session-sent:<sender>:<target>`, with `:stop`, `:archive`, `:rename`, `:wake` or `:unarchive` after it for those), about the target, with the sender as `from_session_id` ([sessions.md](sessions.md), "Sent by command"); or it took the hooks out of Claude Code (`tellOwnerOfAct`, `session-act:<sender>:<act>`) |
| `prompt-audit` | Prompt audit | notice | yes | The monthly prompt audit (`#tell` in `src/server/improve/audit.ts`): it filed new findings, or did not finish; once per audit (`prompt-audit-<audit>`), pointing at the Improvements page ([improvements.md](improvements.md), "The prompt audit") |
| `routine-finished`, `routine-failed`, `routine-waiting`, `routine-paused` | Routine finished, Routine failed, Routine waits for you, Routine paused itself | info, the rest notice | yes | The routines' runner (`#raise` in `src/server/routine-runner.ts`): how a run ended (`routine-finished:<run>`, `routine-failed:<run>`, `routine-limit:<run>`; refused by a cap: `routine-refused:<run>`), one that has waited an hour (`routine-waiting:<run>`), a routine that paused itself after three failures (`routine-paused:<routine>:<when>`); about the run's session, else the setting that refused it, else the routine ([scheduling.md](scheduling.md), "Routines") |
| `routine-missed` | Routine missed its time | notice | yes | The same: a time missed while the clock had stopped, of a routine set to ask (`routine-missed:<entry>`), about the routine |
| `routine-proposed` | Routine proposed | notice | yes | `vitrine routine propose` (`src/cli/routine.ts`), once per proposal (`routine-proposed:<routine>`), about the routine and on its session |
| `team-made` | Team made | notice | yes | `sessionMakes` in `src/core/teams.ts`: a session made a team of itself and of sessions it started, once per team; Undo ends the team ([teams.md](teams.md)) |
| `team-limit` | Team writes a lot | notice | yes | `src/core/team-messages.ts`: a team's sessions wrote as often as they may, once per team and hour |
| `team-paused` | Team paused | notice | yes | `src/core/team-money.ts`: its budget for the day is used, once per team and day |
| `master-limit` | Master limit | notice | yes | The master: the day's `masterDailyBudgetUsd` used up, once a day |
| `auto-accepted` | Accepted by itself | info | yes | `tellAccepted` in `src/core/auto-accept.ts`: a permission prompt was accepted by itself; one a day per session, counting them |
| `auto-declined` | Declined while away | notice | yes | `tellDeclined` in `src/core/refusal-notices.ts`: a permission prompt nobody answered was declined while the person was away; one per session and call (`auto-declined:<session>:<call>`) |
| `never-run` | Never run | warning | yes | `tellNeverRun`, the same file, from the hook: a command on the never-run list was refused; once per session and line (`never-run:<session>:<line's digest>`) |
| `unanswered` | Still waiting for you | notice | yes | `src/server/unanswered.ts`: a question or a prompt still open ("Told again" below); one row each (`unanswered:q:<record>`, `unanswered:d:<session>:<since>`) |
| `improve-applied` | Improvements applied | notice | yes | `src/server/improve/apply.ts`: approved improvements were written to their files; once per batch |
| `improve-prune` | Prune batch waiting | notice | yes | The reviewer (`src/server/improve/service.ts`): a prune batch waits to be decided; once per run |
| `vault` | Vault | notice | yes | `src/server/vault-agent-routes.ts`: a session asked while the vault was locked (one, folded), or added a login |
| `remote-access` | Remote access | warning | always | `warnOwner` in `src/server/remote/routes.ts`: remote access was turned on, a device was paired, a computer linked, given more, or its link shut because an old key was used ([computers.md](computers.md)), or it went off by itself; only the owner clears it |
| `remote-device` | Paired devices | notice | yes | `tell` in `src/server/remote/routes.ts`: a device was revoked, from Settings, by another device or by itself; a link with a computer ended (`src/server/link/pair.ts`) |
| `heavy-use` | Heavy use | notice at the first step, warning above | yes | `checkHeavy` in `src/core/heavy.ts`: a session working now, or one of its subagents, reached a step of its usual cost ([usage.md](usage.md)); one per session and day (`heavy-use:<session>:<day>`), raised again on each sweep that passes a step and rewritten from every flag of the session, its own first; only while a page is open, every minute. Its test is in `tests/heavy.test.ts` |
| `plan-limit` | Plan limit | warning | yes | `src/server/limits.ts`: a window of the plan's limits reached `planLimitsWarnAt`, or Claude Code warned or refused on a run Vitrine made ([usage.md](usage.md), "Plan limits"); once per account, window and reset (`plan-limit:<account>:<window>:<reset>`); a refusal after the warning folds into it; it opens the Plan limits page (`page:limits`). Its test is in `tests/limits.test.ts` |
| `plan-held` | Waits for the plan’s limits | info | yes | The scheduler (`src/server/scheduler.ts`, `routine-runner.ts`): a wake-up, a routine's run or a session another one starts waits so that some of the 5-hour window stays the owner's, once per piece of work, with the time it runs; and `limit-carry-on.ts`: a plan limit stopped a session again within an hour of carrying on, or did not say when it resets ([scheduling.md](scheduling.md#the-plans-share-kept-for-you)) |

### Told again

What nobody answered is told once more after `remindAfterMinutes` (15) and a last time after `remindLastHours` (4), then never (`src/core/unanswered.ts` has the rules, `src/server/unanswered.ts` looks every half minute).

- **What.** An open question on record, and the dialog a session Vitrine runs waits on (a permission prompt, a question, a plan). Not a question the owner put off, not one of a session that moved to another computer. One whose session went on without the answer (`wentOn` on its record, where a build keeps it) is told again once at most.
- **By which way.** The Inbox (`unanswered`, one row per question, "Asked 4 h ago, told three times."), and one notification for all that is due at one look, by the way any goes ([notifications.md](notifications.md#by-which-way)), with the buttons of the dialog's own; a linked computer tells it while the person is told there (`told` in what it is sent). An older desktop app tells a dialog itself: `asking[].request.id` gets a `~2`, which is a new one to it, and an answer names the request without it. `systemNotifications` off: the Inbox alone.
- **Not** while the presence says `here` and the session is on the screen (its chat open on a page, or looked at in the last 2 minutes): the step then passes in silence.
- **Kept.** One row of `settings` that is no setting (`unansweredTold`): when each began to wait, its steps, how often it was told. A restart goes on from it. After a sleep of the computer, or a start, two minutes pass first, and steps missed are one. The first look ever tells nothing of what was open before.

### Finished work

Every 15 seconds the server compares the hosted sessions, as the daemon lists them, with the look before (`FinishedWatch` in `src/server/inbox-events.ts`; `turnEndedAt` is the rule the master's check-ins use for a finished turn too). A session that went from working to idle is told of when all of these hold two minutes later:

- it worked at least `inboxFinishedAfterMinutes` since its last prompt, not counting the time it waited on the owner, and it is still idle: a prompt in between starts anew;
- nobody looked at it since its turn ended: its page, its mark on the Sessions page, its terminal attached or typed into;
- it has no open question, no held request and no draft kept in its chat;
- it is no routine's run (the routine tells of those), no branch (a rewind carries the session itself on), not archived, and not in a folder of Vitrine's own agents.

The title is "<session> finished, 34 min", the time worked. The body is the line that sums up the last reply (`resultLine` in `src/core/replies.ts`, redacted), then what the session made since the prompt: "3 pictures, 1 video, PR #12". No model is asked. The turns and the wait are kept in memory: a turn that ended before the server started is never told, one under way then is, from the time its status began.

### On the system too

The setting `notifyKinds` (Settings, Notifications, **Notify me about**) tells groups of these kinds as system notifications too, all off by default: `src/shared/notice-kinds.ts` has which, [notifications.md](notifications.md) how. One that arrives read, as a quiet kind's does, is not.

### Adding a kind

1. An entry in `INBOX_KINDS` (`src/shared/inbox-kinds.ts`): kind, label, a one-line description for Settings, severity, on or off, `from: 'vitrine'`. Settings lists it and `inboxMuted` takes it.
2. A kind that says something failed or finished: its mark, in `FAILED` or `FINISHED` in `web/src/lib/inbox.ts`; every other has a ring.
3. One call where the event happens: `raiseNotification` (or `raiseQuietly`) with a key that folds what should be one notification, and `once` for a state that stays true.
4. A test in `tests/inbox.test.ts` that the event raises it once.

## The page

`/inbox` (`G N`, the rail's Inbox with its unread count, the palette) is a list and its detail (`components/list-detail.tsx`, 440 px beside the rest; `docs/web.md`, "A list and its detail"): newest first, by day, each heading with its count. The files are `inbox-page.tsx` (the state and every action's one function), `inbox-list.tsx`, `inbox-detail.tsx` and `inbox-bar.tsx`.

**A line** is 56 px, 66 on a phone ("Grouped lists" in [web.md](web.md#design-system)): at its left the icon of the session it is about or came through, else its project's (`noticeOwner` in `web/src/lib/inbox.ts`; a bell for Vitrine's own, the routines' sign for a routine's), the title, bold while unread, at its right the state's mark (`noticeMark`: a cross for a failure, a diamond for any other warning, a tick for finished work, a ring for the rest) and its time; then the session it is about, or its kind where the title names that session already (`noticeSecond`; finished work says what the session said last). On hover and focus the time gives its place to Dismiss and the "more" button; while its detail stands right under the line, Dismiss is the detail's alone. A phone's line has neither button. The menu (that button, the detail's or a phone page's, `.`, a right-click, the menu key, Shift+F10 or a long press; `lib/inbox-menu.ts`) holds what the detail's buttons do and, alone, copying the text and the three mutes, each with its key.

**One line is current**, the first on arrival, and its detail shows: the whole text, its points drawn as a list (`textParts`, as a session's summary), what it is about as a link, when it came (first and last once it came more than once), who sent it, and its actions in one row that never scrolls away, the "more" button last (on a phone that one is in the bar, with Mark unread in its menu). What opens its session is called Open the session (`openWords`); anything else is named. `j`, `k` and the arrows change it at once. A notice chosen with a click or Enter is read; one moved to is read once it has shown for a second (`READ_AFTER_MS`); the first one on arrival stays unread until the person comes to it. A notice read while it is current keeps its place, in the unread view and beside a folded line, until the person moves on (`stay`). In a pane under 860 px the detail opens under its line, which then has the whole title, so the detail repeats neither that nor whose it is. On a phone it is a page of its own, `open` in the address, with Back to the line it came from.

**Finished work** (`finished.tsx`) reads without opening the session: the whole of its last reply (`GET /api/hosted-sessions/:id/replies`, the newest written before the notice came in, `replyBy`), what it made, and the newest picture, or video with a still, it had published by then (`pictureBy`), a link to its place on the session's page. The notice's own line stands until the reply has come, and where the session's record or its transcript is gone.

**Finding one again.** All and Unread come from the list the server sends by itself; what goes beyond it is asked for as the page needs it (`inboxFind`, `inboxFindQuery` in `web/src/api/inbox.ts`, 100 at a time). The search asks from two characters on: with All it reads dismissed ones too, each marked "Dismissed", with Unread or Dismissed that view's. A dismissed notice offers Bring back first, in the detail, in its menu and on `e`: back as it was, unread if it was unread until then (`broughtBack`), with Undo; nothing else is done about its matter before that. Every list that was cut ends in Show more, the one of 500 included. The empty Inbox says how many were dismissed in the last seven days, with the way to them. What has expired is gone.

**Acting in place.** A notice whose matter can be settled carries `acts` (above, from the state of the matter now); `web/src/lib/inbox-acts.ts` is the one table from an act to its page's word and what the toast says, `use-inbox-acts.ts` calls the route that page calls. The acts are the detail's first buttons and the menu's first entries; `y` runs the main one while its text shows. A proposed routine is the exception: its whole prompt or command, folder, times and permissions stand in the detail (`proposal.tsx`), Accept waits until they do, the menu's Accept opens them, and no key accepts or declines; Decline has Undo. Once done the notice is read; refused, the list is asked again. With no acts left the line says "Settled". A permission, a plan or a question is never answered here.

**The bar** holds the unread count, the views All, Unread and Dismissed, the search (`/`), Filters (Kind and Severity), Mark all read, Dismiss read and the page's menu (`inboxPageMenu`: the same two, the unread sessions on Everything, which kinds come in, the Guide's page). In a narrow pane the views stand over the list and Dismiss read is in the menu alone. In the address: `show=unread|dismissed`, `q`, `kind`, `severity=notice|warning`, `session=<Claude session id>`, `group=session`.

**By session.** Filters has Group: By day, or By session (`groupBySession`), a heading per session with its number and Dismiss these (with Undo), the session with the newest notice first and those about no session last, under "Vitrine". `?session=` lists one session's, says whose and offers the way out; the strip's "more" and "Its notifications" in the menu of a session's row lead there. Mute this session (the menu, `s`) puts the session a notice is about, else the one that sent it, in `inboxMutedSessions`, with Undo: from then on its notices arrive read, warnings excepted. Settings lists the muted ones by title, each with a button that counts it again (`muted-sessions.tsx`).

**Undo.** The toast of a dismiss (one, a folded line's, every read one), of Mark all read and of a mute has Undo, for ten seconds at a desk, also on `z` while it shows: `POST /api/inbox/restore` puts each one's read and dismissed marks back as the page had them (`restoreMarks` in `src/core/inbox.ts`, as the helper's Undo does), and the first of them is current again.

**A kind is counted, quiet or off.** The menu keeps a kind quiet, counts it again, or mutes it, each with Undo; Settings has one choice of three per kind (`inbox-kinds-editor.tsx`). Both write `inboxMuted` and `inboxQuiet` in one PATCH, the kind in one of them at most (`chooseKind`); a kind in both, as `slept` is by default, is off (`kindChoice`). Remote access's own kinds offer neither.

**Quiet kinds fold.** In each group two or more read notices of the kinds kept quiet (`inboxQuiet`) stand as one line, the group's last, with their number and kinds (`foldQuiet`). A warning never folds, nor one still unread. Opened, each is a line of its own; its Dismiss dismisses them all, with Undo. That is the page's drawing only: the store, the read marks and every count stay per notice, and with one kind chosen in Filters nothing is folded.

| Key | |
|---|---|
| `j`, `k`, `↓`, `↑` | Next, previous line; its detail shows at once (the arrows scroll the detail while it has the focus) |
| `Enter` | Show its text and mark it read; open or close a folded line |
| `o` | Open what it is about, marking it read |
| `y` | The main thing to do about it (Run now, Resume, Wake now, Carry on); never a proposal's Accept |
| `r` | Read or unread |
| `e` | Dismiss, or every one of a folded line; the next line is current. On a dismissed one, bring it back |
| `z` | Undo the last change, while its toast shows |
| `q` | Keep its kind quiet, or count it again |
| `m` | Mute its kind |
| `s` | Mute its session, or count it again |
| `.` | Its menu |
| `v`, `u` | The next view; only unread, or everything |
| `/` | Search; `Esc` clears it, then leaves it |
| `f` | Filters |
| `a` | Mark every one listed read |
| `c` | Dismiss every read one |

The keys act on the current line wherever the focus is; Enter on a button or a link stays that control's.

The page and its code load on demand. The first load carries only the sidebar's count and new warnings, which come with the board's answer (`BoardResponse.inbox`: the unread count and the unread warnings of the last five minutes), the bell on a session's card and the count in its row's details (`SessionCard.inbox`), and a small host that loads the toasts' code only when a warning is there.

## Elsewhere

- **A session's card**: a bell with the count of unread notifications about it, in the warning colour with a ringing bell when one is a warning. Its Sessions row says the same in its details (its tooltip).
- **The notice strip** at the top of a session's page and under its terminal's bar: its unread warnings, two at most with a link to that session's notices, each with Dismiss. It asks for them only when the card says a warning is there.
- **Toasts**: a warning raised while a page is open shows once, with Open; each raise once across the browser's tabs (`vitrine.inbox.toasted` in `localStorage`), and only those raised since the tab opened. `inboxToasts` turns them off.

A system notification through the browser's Notification permission is worth offering later for warnings only, on the opt-in the Sessions page already has (`vitrine.browserNotifications`, `features/terminal/notifier.tsx`) when the tab is in the background; it is not built.

## Settings

| Key | Default | The helper may change it |
|---|---|---|
| `inboxMuted` | `slept`, `cache` | no: it decides what the owner hears about |
| `inboxQuiet` | the kinds marked `quiet`: `resumed`, `slept`, `archived`, `plugin-update`, `store`, `daemon`, `import` | no, as `inboxMuted` |
| `inboxMutedSessions` | none | no, as `inboxMuted` |
| `inboxFinishedAfterMinutes` | 10 (0 to 1440; 0 is off) | no, as `inboxMuted` |
| `inboxToasts` | on | yes; a session may not |
| `inboxKeepDays` | 30 (1 to 365) | no: a retention period |

## The helper

`list_inbox` lists and sums up the Inbox (unread, kind, severity, a limit), its text passed back as data; `mark_inbox` marks the ids the owner means read or dismisses them (or every read one), and records the marks so `undo_last_change` puts them back; it refuses the kinds only the owner clears. `open_page` knows the Inbox.

## Tests

- `tests/inbox.test.ts`: raising, folding (count, latest time, unread and back from dismissed), `once`, muted kinds, what it is about looked up and its link, expiry on a set clock; quiet kinds and muted sessions; what sessions and the outside send (kinds, scoped keys, untrusted text capped, `about`, the rate limit); the marks and the counts on the board; what can be done about each kind, as its matter stands; what is settled marked read, kind by kind; finished work on a moved clock; the views, the search and paging; each first kind raised once by its event; the API's checks; `vitrine notify` inside a session and outside.
- `tests/helper.test.ts`: `list_inbox`, `mark_inbox` and its Undo; the helper's daily limit raised once.
- `tests/model.test.ts`: migration 19 on an older store.
- `web/src/lib/inbox-acts.test.ts`: which act the key runs, settled, a later server's act left out, the words.
- `web/src/lib/inbox.test.ts`: filters, counts, days, a line's mark and second line, quiet ones folded, keys, the strip's rule, which warnings toast, app paths only.
- `tests/e2e/inbox.e2e.ts`: the count after each action, open, dismiss, dismiss read, mute, the keys to an empty Inbox, a new warning as a toast, on its card and its page, info never toasting, 390 px.
