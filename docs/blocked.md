# Blocked

What a session was refused, and what it cannot go on without. For the person: [A blocked session](../guide/sessions/blocked-sessions.md).

Two things, kept apart:

- **A blocked event**: one refusal, whoever refused. Each is kept (`blocked_events`), most are worked around, and the list is where they are read.
- **A blocker**: "I cannot go on with X" (`blockers`): what, why, who or what can lift it, the exact step. It is no question and no action item: nothing is asked and nothing is handed over, something stands in the way. The same thing blocked again is the same blocker, its count raised.

A team member's own word `blocked` ([teams.md](teams.md)) is a third thing: it tells the lead about its part and asks the owner nothing.

## Files

| File | Holds |
|---|---|
| `src/core/blocked.ts` | The rows and every rule: when a refusal becomes a blocker, what clears one, who may |
| `src/core/blocked-steps.ts` | What lifts each kind of refusal; the sure signs of a missing login (`LOGIN_SIGNS`) |
| `src/core/blocked-notices.ts` | The Inbox's side; what the guards, the hooks and the routes call (`tellBlocked`, `tellRan`, `refusedRoute`) |
| `src/shared/blocked-action.ts` | What makes two calls the same action; an action in words. Pure |
| `src/shared/blocked-words.ts` | Who refused, in words, for the command, the server and the page |
| `src/hooks/blocked.ts` | What the hooks and the transcript tell |
| `src/cli/blocked.ts` | `vitrine blocked`; what a command refuses a session (`keepOwnersRefusal`) |
| `src/server/blocked-routes.ts` | The two lists; the owner's answer and Dismiss |
| `web/src/features/blocked/`, `web/src/lib/blocked.ts`, `glossary-blocked.ts`, `web/src/api/blocked.ts` | The band, the card, the section, the page |
| `web/src/lib/blocker-words.ts` | What the card says of the refusal, and what its button sends |

Schema 73 made the three tables. Nothing in the session daemon takes part.

A blocker can be the first thing the store keeps of a session, so whoever tells of a refusal says the session's folder too (`cwd`; for one Vitrine runs, the folder of its record). A row with no folder would be named by the start of the session's id on every page and in what it sends to other sessions.

## How Vitrine sees them

| What | From | Kept as |
|---|---|---|
| Auto mode's check refused a call | The hook `PermissionDenied`, with its `reason`. Without the hook, the transcript (`toolDenialKind` `automode-blocked`, `automode-parsing-error`, `automode-unavailable`). The transcript alone names the category (`permissionDecision.classifierCategory`), which is added to the reason | `auto` |
| A permission rule refused it | The transcript, `toolDenialKind` `permission-rule`: no hook is told | `rule` |
| The owner said No | A card or a notification's button as it is pressed (`ChatLive.respond`); in a terminal the transcript, `user-rejected` | `owner` |
| Declined while nobody was there | `tellDeclined` | `vitrine`, `away` |
| The never-run list, a long-living session's guard, the heavy slot | The `PreToolUse` hook that refuses | `vitrine`, with `never-run`, `long` or `slot` |
| What only the owner does | The command, by its own words (`OWNERS`), and the guard before the routes (`owner-only.ts`) for a request no page made | `vitrine`, `owner-only` |
| Another hook refused it | The transcript, `permissionDecision.source` `hook`. Its `toolDenialKind` is `permission-rule` too, so the source is looked at first | `hook` |
| A login is missing | `PostToolUseFailure` on Bash, by words a program writes for this alone, after that very program was called | `login` |

The transcript is read at the end of a turn (`Stop`) and at the next prompt, since a No at a prompt ends a turn with no `Stop`: what was written since the last time (`blocked_reads`), at most 16 MB, and the last 768 kB of one never read before; parsed only when it holds a refusal or something waits to be lifted. A call the person cut off (`interrupted`, `cancelled`) is no refusal. A subagent's transcript is not read; what auto mode refuses a subagent comes by the hook, under its session.

One refusal told by two ways is one row: by the call's id, else by the same tool and target within a minute.

Not seen: a refusal only a screen shows, such as Claude Code's own sandbox dialog in a terminal nobody hosts; `AskUserQuestion` turned away to the `ask_owner` tool, which blocks nothing.

The hooks write the store themselves, so a refusal is kept with the server down, and a failure goes to `<data>/hooks/errors.log`: it never fails a call. Nothing is said to the session.

## The same action

A command is known by its parts (`actionParts`): each simple command of the line without its options, without `cd`, `echo` and their like. `cd shop && gh pr merge 99 --squash` is `gh pr merge 99`. Any other call is its tool and its target. Two refusals are of the same action when one holds all parts of the other; the narrower is kept. A call lifts a refusal when it holds all of its parts.

## When an event becomes a blocker

By itself, in two cases, and only for a refusal of the last hour:

1. The same action is refused a second time within 24 hours, and did not run in between.
2. The turn ends within ten minutes of a refusal that stands, and its last message says that the session cannot go on (`saysCannot`: plain words, no model).

Never: the owner's own No, and the heavy slot, which another session frees.

A session's `vitrine blocked` about a refusal Vitrine saw takes on its action, so that it clears by itself. It is about one (`aboutSame`) when they share two telling words (by their first four letters) or numbers, or every one that the session's words have; where both name numbers, one must be the same. A single shared number or word is chance: "run 99" is not about a folder named `shop-99`. Joined to none, it has no ready words; about a blocker Vitrine made it is that blocker, in the session's words.

## The yes

What the card's button sends goes to the session as the owner's own prompt, and the safety check reads it as permission. So it is a yes only to what stands on the card:

- The blocker holds the refused call as the refuser saw it (`refused`), under the title, which may be the session's own words.
- The words (`say`) name all of that call, and stand whole above the button, on a phone too.
- There are none when one line does not show the whole call (`wholeCall`): it was cut, a line end was folded, a secret is hidden, it holds characters that nobody sees, it runs outside the sandbox or in the background, or its tool's target is not all there is to allow (an edit, a connector's tool). The card says so, and the owner answers in words. Nor is such a command offered to copy.
- Title, reason, command, step, words and refuser are those of one refusal (`toldBy`); a session's own blocker keeps the session's title, reason and step. While the blocker stands, another form of the action changes them only when it tries less; once answered and refused again, they are those of the new refusal.
- The button is called by who refused, never by what the session says it needs. "I signed in" lets the session do nothing it was refused, so it is there for a command that is cut too.

One card draws it everywhere: the session's page, the home pane, To do and the list across sessions, on a paired device and a linked computer alike. The Inbox's notice and the system's notification offer no answer; the notice names the refused call.

## What clears one

| Who | How | Afterwards |
|---|---|---|
| The action | A call that holds all of it ran. What only the owner does is not lifted so: a command turned away "ran" too | Its refusals say that it went through |
| The owner | Their answer, typed into the session | Refused again within a day, the same blocker stands again |
| The owner | Dismiss | The same refusal makes none for a day |
| The session | `vitrine blocked --clear`, its own only | |

Its notification in the Inbox is read at the same moment.

## Who may

| | The owner's page | A session | A paired device | A linked computer |
|---|---|---|---|---|
| Record one | | of itself, `vitrine blocked` | | |
| Clear one | answer or dismiss | its own; never one Vitrine recorded, never another session's | as the owner | from Work on |
| `GET /api/sessions/:id/blocked` | yes | yes, as a session's activity | yes | yes |
| `GET /api/blocked` | yes | no: `vitrine blocked --list` reads its own | yes | from Work on |
| `POST /api/hosted-sessions/blockers/:id/answer`, `/dismiss` | yes | no | yes | from Work on |

## Where it is shown

`HostedSession.blocker` is the one hit last, `blockedToday` the refusals of the day. `blockerNow` (`web/src/lib/hosted.ts`) is the rule of every row: a question the session asks right now comes first, then the blocker, before working, resting and sleeping. The page across sessions, `/blocked`, is a system page of the sidebar (`SIDEBAR_SYSTEM`): always in More, on a phone too, with the count of what stands (`blocked-badge.tsx`). The View menu of the Sessions list, the palette, a band and a session's own list lead there as well. `TodoCounts.blockers` counts them into "Needs you"; `TodoResponse.blockers` lists them. The Inbox kind is `blocked`, a warning, and the group of system notifications `blocked` is on by default.

Nothing stored holds a secret: targets, parts and reasons go through `redact`.

## Tests

`tests/blocked.test.ts` (rules, hooks, routes), `tests/blocked-transcript.test.ts` (the real shapes of a refusal, how much is read), `tests/blocked-cli.test.ts` (the command and the hooks as processes: heavy), `web/src/lib/blocked.test.ts`, `web/src/lib/blocker-words.test.ts`, `tests/e2e/blocked.e2e.ts`.
