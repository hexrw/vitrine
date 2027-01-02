# Teams

A team is hosted sessions that work on one goal, with one lead at most. A session is in one team at a time. The owner makes teams, the Master proposes one, and a session may make one of itself and of sessions it started. Teams order what the owner looks at and tell sessions of each other; **being in a team lets no session do anything to another** that it could not do before.

Not to be mixed up with the groups of the Sessions list ([sessions.md](sessions.md), "Groups"), which are folders of one project and which no session knows of, nor with a thread (a session and its branches).

## Files

| File | Holds |
|---|---|
| `src/core/teams.ts` | Everything: making and changing by the owner's word, what a session may do (the `session*` functions, and only there), joining at a start, the line a session is told, the shapes the pages read. `TeamError` carries the HTTP status |
| `src/core/team-messages.ts` | What sessions and the owner write to a team: who may, how often, tasks and reports, the words a message is typed as, what the prompt hook says of one |
| `src/server/team-post.ts` | Types what waits, on the scheduler's clock and at once after a press on the page. Nothing else types a team's messages |
| `src/core/team-money.ts` | The runs a team's turns are counted as, its budget for a day, its cost |
| `src/core/db.ts` (entries 67 and 68), `schema.ts` | `teams`, `team_members`; `team_messages` |
| `src/cli/team.ts` | `vitrine team`; `src/cli/session.ts` has `session new --team`, `--no-team`, `--in-team` |
| `src/server/team-routes.ts` | The routes, on the terminals bridge's app |
| `src/cli/hook.ts` (`teamNews`, `teamWaits`, `teamSendNews`) | The line at a session's start and when its place changes; what waited for it, with a prompt it gets anyway; whose a typed message is |
| `src/server/master/tools.ts`, `cards.ts` | The Master's `make_team` and `team_act` with their cards; `list_teams` is in `reads.ts` |
| `web/src/lib/team.ts`, `team-page.ts`, `glossary-team.ts`, `web/src/api/teams.ts`, `web/src/features/team/` | The list’s part of teams, the page, their words, their writes; the headings are shaped in `lib/terminal-list.ts` |

## The store

- `teams`: name, goal, icon, who made it (`made_by`: `owner`, `master`, `session`; `made_by_hosted_id`), its place in the list, when and by whom it was ended (`dissolved_at`, `dissolved_by`). `max_running` and `budget_usd` are its limits (null: none of its own), `paused_at`, `paused_by` (`owner`, `session`, `vitrine`) and `paused_why` its pause.
- `team_members`: a row per stay, so that who was in it stays readable: the hosted session, `role` (`lead`, `member`), who added it, its `task` (the first prompt of a session started into the team), its own `word` (`on`, `blocked`, `done`) with its words, when it joined, when and why it left (`left_why`: `owner`, `self`, `other-team`, `dissolved`, `moved`). Put back into a team, a session has the task and the word of its last stay there; Undo of taking it out lets that stay go on.
- `team_messages`: a row for each session a message goes to; `batch` is what one press or command wrote to several. `kind` is `task`, `message` or `report`, `state` one of `waits`, `typing`, `typed`, `with-next`, `refused`, `dropped`, with `why`. `text_hash` is the hash of what was typed, by which the hook knows it. The newest 500 of a team are kept.
- Two partial unique indexes hold the rules whatever the code does: one row per session with no `left_at`, and one lead per team among them.
- Both are the hosted record's, not the conversation's: a compaction, a `/clear`, a rewind, a sleep and an archive keep the membership. A branch is a session of its own and starts in no team. Removing a session for good takes its rows ([sessions.md](sessions.md), "Removing for good"); moving it to a linked computer ends its stay here (`moved`).
- A team whose sessions are all archived shows no heading. That is worked out, never written.

## Who may do what

| | The owner (page, command outside a session, paired device, a linked computer that may Work) | A session (`vitrine team`) | The Master |
|---|---|---|---|
| Make one | yes | of itself as lead and of sessions it started, unless it is in one already | proposes a card; the press makes it |
| Add a session | any; one of another team moves | one it started, in no team, that the owner took out of no team of its own nor out of the last it was in; any member, as what a member starts joins too | no |
| Take out, bring back an ended team | yes | no | no |
| Leave | yes | a member of a team that a session made, unless the owner put it in or paused the team; not its lead | no |
| Hand over the lead, change the goal, end it | yes | the session that made the team and leads it, while the owner has not paused it; ending it also not once the owner put sessions in | Undo of its own card ends it |
| Say `on`, `blocked`, `done` | no: a member says it | of itself | no |
| Read it | yes | yes, its own; `list` names them all | `list_teams` |
| Write to it | anyone in it, or all; may wake | its lead, or all; the lead also one member. Wakes nobody unless `teamWakes` is on | `send_message`, as to any session |
| Give a task | yes | the lead, to a member | no |
| Pause, go on | yes | the lead of a team that a session made; never against a pause of the owner's or a used budget | proposes a card |
| Stop or archive its sessions | yes | no team command does it | proposes a card |
| Its limits | yes, on the computer itself: a paired device and a linked computer are refused | no | no |

- The setting `teams` (*On*; *On, only you make them*; *Off*) decides the third column's first row. Off: no team is made, shown or told of, and what is in the store stays. Nothing is typed then, no message is given with a prompt, and a pause holds nothing, since no page could lift it.
- A team the owner gave limits is not ended by the session that made it, nor left by one of its sessions: a new team of the same sessions would have none.
- A session that made a team the owner then ended makes no other for 24 hours.
- A session making one raises the Inbox kind `team-made`, whose act `endTeam` ends it.
- `src/server/owner-table.ts` refuses every write under `/api/teams` to a session, with a sentence that names the command. A paired device may use the routes (`DEVICE_MAY`); a linked computer needs the level Work.
- The allow rules cover the read and the session's own word (`vitrine team`, `team list`, `team on`, `team blocked`, `team done`). Of these `blocked` and `done` also reach the session's own lead, as a report ([below](#messages-tasks-and-reports)), and no other session. `new`, `add`, `leave`, `lead`, `goal`, `dissolve`, `tell`, `assign`, `pause` and `go-on` have none.
- What a member wrote reaches other sessions as information: `vitrine team` prints that sentence over it, and secrets are taken out as it is stored. A title or a team's name inside a sentence of Vitrine's own cannot close its quotes and is cut at 60 characters (`inQuotes` in `src/core/teams.ts`).

## Messages, tasks and reports

- **One deliverer.** The command and the page only write rows. `TeamPost` types what waits into a session that runs, is idle, asks nothing and has no unsent text in its box: at most three a tick, one prompt for each session, one woken session a tick. What waited together goes as one prompt, since each prompt has the session read its context again.
- **Whose word it is.** A session's message is typed under a line of Vitrine's own: `[Vitrine team “Checkout”: from its lead “Cart rewrite”, another Claude session, not the owner]`. The prompt hook knows the prompt by its hash and by the session that got it, and adds that it is no approval of the owner's. A prompt that carries such a line with no row behind it is said to be unknown to Vitrine. A text that begins like one of Vitrine's lines is refused as it is written. Several messages in one prompt are quoted line by line, so that none can speak for another. What the owner writes on the page is their own prompt and carries no line. What a session wrote is quoted line by line under it, a single message too, so a line without `> ` is Vitrine’s own; a text with a line in Vitrine’s voice is refused, whatever marks or invisible characters stand before it.
- **Nobody is woken for it.** One that sleeps gets what its teammates wrote with its next prompt, whoever sends that (`giveWithPrompt`); so does one whose turn starts before the clock looks. What the owner wrote stays a prompt of its own, typed once the session runs again. Only the owner's *wake*, or the setting `teamWakes`, wakes one, within the numbers of running sessions.
- **A task** is the member's `task` once it was given. While one is open another is refused, or stands behind it with `--add`, and is given after the `done`. One being typed counts as open.
- **A report** is a member's `blocked` or `done`: it goes to the lead by itself, a newer one in place of one still waiting. Past the limits it is not refused: it waits for the lead's next prompt.
- **A step of a long-living session's list** may wait for a teammate's task ([long-living.md](long-living.md), "Next"); the `done` ends that wait for good.
- **How often** (sessions alone; the owner is never counted): a member 6 an hour, a lead 15, a team 20 an hour and `teamMessagesDay` (60) a day. One message to all counts once. The same text to the same session within ten minutes is refused. A limit reached is one `team-limit` notice per team and hour. They count by who wrote as well as by team, so a new team of the same sessions starts no new count, and no message younger than a day is dropped from the store.
- **The gate.** A session's message passes `mayStartByItself` as kind `team`, the owner's as `team-owner`, which the machine's load holds and the plan's kept share does not ([scheduling.md](scheduling.md#held-while-the-machine-is-under-load)). A row that no server finished typing within ten minutes is `refused` with `unsure`: nothing is typed twice.
- **One that cannot be typed.** Refused before a key was pressed (no session daemon, a question that opened just then), it waits and is tried again up to four times; after that, or when it is not known whether it arrived, it is `refused`, and the same text may be sent again at once.
- **With a prompt** goes what fits into 7,000 characters, the oldest first; the rest waits for the next one. A hook’s words over 10,000 characters would reach Claude as a preview.
- **A long-living session** that is paused itself, or in its quiet hours, is not begun by a teammate’s message, as by none of its own wake-ups (`session-paused`). The owner’s own is typed.
- Each typed message has a `session_sends` row, so the chat and the Activity name its sender. Between a lead and a member no notice is raised; a member's message to the others tells the owner, as `vitrine session prompt` does.

## A pause

`teamHolds` names the sessions held, and every start that nobody pressed asks it: wake-ups, a long-living session's going on, carrying on after a sleep, a routine typing into one, a start by one of its sessions, and messages. What works goes on to its end; no process ends, so no cache is lost. *Interrupt* sends Esc to those that work. Go on lifts it, and what waited is typed as usual. The owner's pause stands over a session's. A carry-on held for more than a day is not made up for afterwards, as after any stop older than that ([scheduling.md](scheduling.md)).

## What a team costs, and its limits

- Money is counted as a long-living session's is: a turn that a teammate's message starts, and the work a session was started for by one of the team, is a run in `schedule_runs` (kind `team`) with the session's cost before it. The owner's next prompt ends it.
- `budget_usd` holds the sum of those runs, wake-ups and nudges of its sessions today. Reached, `vitrine` pauses the team, one `team-paused` notice says so, and it goes on the next day, or once the budget is raised or taken away. A teammate’s message is no wake-up: its run carries the number of the last one on, so it neither uses one of the wake-ups a session has in a row nor starts them over. It does end that wake-up’s run, and with it the cap on what one wake-up spends: from there the team’s budget counts. A prompt another session sent is not the owner’s touch.
- `max_running` is how many sessions that its sessions started run at once, in place of the cap for one starter; the caps over all still hold (`src/core/session-cap.ts`).
- The page's cost is the whole of it at list price, whoever started the turns, from the day each joined to the day it left, and its part of what all sessions here cost in the last seven days. The plan's limits are the account's, not a team's.

## Joining at a start

- **By a session.** `vitrine session new` inside a session of a team puts the new one in the same team while `teamJoinStarted` is on; `--no-team` keeps it out, and `--team` asks for it and is refused when it cannot be (no team, the team full). It is checked before anything starts. A start held for a plan limit keeps what it was asked for in its entry and joins when it runs.
- **By the owner.** New session's Team field sends `team: {id}` or `team: {name}` with `POST /api/hosted-sessions`; the command outside a session takes `--in-team <id>`. A new team named there is made as the session starts, not before.
- A team's size is held by `teamMembersMax` at every one of these.

## What a session is told

One line at its start, and with its next prompt when its team, its part or the lead changed: the team's name, whether it leads, who leads, and `vitrine team`. The mark of what it was told last is the hook's state file `told-team`, one per session.

`vitrine team` prints at most 4,000 characters: the goal, then for each member its part, state, task, own word and the start of what Claude last wrote there. It reads the store and the daemon's list, no transcript, and wakes nobody. A long team keeps every name and shortens what each says.

## The routes

| Route | Does |
|---|---|
| `GET /api/hosted-sessions` | Sends `teams` (those that stand, in their order) and each record its `team` (id, part, word), both absent while teams are off |
| `GET /api/teams/:id` | One team with who is in it and who was, and its newest messages. Refused to a session, which has `vitrine team` |
| `POST /api/teams` | Makes one: `name`, `goal`, `icon`, `members`, `lead` |
| `PATCH /api/teams/:id` | Its name, goal, icon; `dissolved: false` brings an ended one back with those who were in it at its end, but for those in another team or moved to another computer since |
| `PUT /api/teams/:id/members` | `add`, `remove`, `lead` (null: none), all of it or nothing; `undo` with `add`: their last stay goes on |
| `DELETE /api/teams/:id` | Ends it; its sessions stay as they are |
| `POST /api/teams/:id/messages` | `text`, `to` (`all`, `lead`, `{ hostedId }`), `task`, `wake`; the same `sendId` again writes nothing new |
| `POST /api/teams/:id/pause` | Pauses it; `interrupt` stops the turns that run |
| `POST /api/teams/:id/go-on` | Lifts the pause; 409 over a used budget |
| `PATCH /api/teams/:id/limits` | `maxRunning`, `budgetUsd` (null: none). On this computer alone |

A team's answer carries its `messages` (the newest 100), `cost` and `limits`. The routes write the store and tell the pages through the live stream; the daemon is asked for one thing, the Esc of an interrupt. The shapes are in `src/shared/types.ts`.

## Tests

`tests/teams.test.ts` (the rules, each refusal), `tests/team-messages.test.ts` (who may write, how often, the line that cannot be forged, what a prompt brings along), `tests/team-post.test.ts` (typing, waking, the gate, the caps, the budget, the cost), `tests/team-cli.test.ts` (the command inside and outside a session, the start, the hook's lines), `tests/gate.test.ts` (who may call the routes), `tests/master.test.ts` ("make a team", "an act on a whole team"), `tests/model.test.ts` (the migration), `web/src/lib/team.test.ts` and `terminal-list.test.ts` (the list with no team is what it was), `tests/e2e/teams.e2e.ts`.
