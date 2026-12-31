# Teams

A team is hosted sessions that work on one goal, with one lead at most. A session is in one team at a time. The owner makes teams, the Master proposes one, and a session may make one of itself and of sessions it started. Teams order what the owner looks at and tell sessions of each other; **being in a team lets no session do anything to another** that it could not do before.

Not to be mixed up with the groups of the Sessions list ([sessions.md](sessions.md), "Groups"), which are folders of one project and which no session knows of, nor with a thread (a session and its branches).

## Files

| File | Holds |
|---|---|
| `src/core/teams.ts` | Everything: making and changing by the owner's word, what a session may do (the `session*` functions, and only there), joining at a start, the line a session is told, the shapes the pages read. `TeamError` carries the HTTP status |
| `src/core/db.ts` (entry 66), `schema.ts` | `teams`, `team_members` |
| `src/cli/team.ts` | `vitrine team`; `src/cli/session.ts` has `session new --team`, `--no-team`, `--in-team` |
| `src/server/team-routes.ts` | The routes, on the terminals bridge's app |
| `src/cli/hook.ts` (`teamNews`) | The line at a session's start and when its place changes |
| `src/server/master/tools.ts`, `cards.ts` | The Master's `make_team` and its card |
| `web/src/lib/team.ts`, `team-page.ts`, `glossary-team.ts`, `web/src/api/teams.ts`, `web/src/features/team/` | The list’s part of teams, the page, their words, their writes; the headings are shaped in `lib/terminal-list.ts` |

## The store

- `teams`: name, goal, icon, who made it (`made_by`: `owner`, `master`, `session`; `made_by_hosted_id`), its place in the list, when and by whom it was ended (`dissolved_at`, `dissolved_by`). `max_running`, `budget_usd` and `paused_*` are there for limits and a pause and nothing sets them yet.
- `team_members`: a row per stay, so that who was in it stays readable: the hosted session, `role` (`lead`, `member`), who added it, its `task` (the first prompt of a session started into the team), its own `word` (`on`, `blocked`, `done`) with its words, when it joined, when and why it left (`left_why`: `owner`, `self`, `other-team`, `dissolved`, `moved`). Put back into a team, a session has the task and the word of its last stay there; Undo of taking it out lets that stay go on.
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
| Read it | yes | yes, its own; `list` names them all | through its cards |

- The setting `teams` (*On*; *On, only you make them*; *Off*) decides the third column's first row. Off: no team is made, shown or told of, and what is in the store stays.
- A session that made a team the owner then ended makes no other for 24 hours.
- A session making one raises the Inbox kind `team-made`, whose act `endTeam` ends it.
- `src/server/owner-table.ts` refuses every write under `/api/teams` to a session, with a sentence that names the command. A paired device may use the routes (`DEVICE_MAY`); a linked computer needs the level Work.
- The allow rules cover the read and the session's own word (`vitrine team`, `team list`, `team on`, `team blocked`, `team done`). `new`, `add`, `leave`, `lead`, `goal` and `dissolve` have none.
- What a member wrote reaches other sessions as information: `vitrine team` prints that sentence over it, and secrets are taken out as it is stored. A title or a team's name inside a sentence of Vitrine's own cannot close its quotes and is cut at 60 characters (`inQuotes` in `src/core/teams.ts`).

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
| `GET /api/teams/:id` | One team with who is in it and who was |
| `POST /api/teams` | Makes one: `name`, `goal`, `icon`, `members`, `lead` |
| `PATCH /api/teams/:id` | Its name, goal, icon; `dissolved: false` brings an ended one back with those who were in it at its end, but for those in another team or moved to another computer since |
| `PUT /api/teams/:id/members` | `add`, `remove`, `lead` (null: none), all of it or nothing; `undo` with `add`: their last stay goes on |
| `DELETE /api/teams/:id` | Ends it; its sessions stay as they are |

They write the store alone and tell the pages through the live stream. The shapes are in `src/shared/types.ts`.

## Tests

`tests/teams.test.ts` (the rules, each refusal), `tests/team-cli.test.ts` (the command inside and outside a session, the start, the hook's line), `tests/gate.test.ts` (who may call the routes), `tests/master.test.ts` ("make a team"), `tests/model.test.ts` (the migration), `web/src/lib/team.test.ts` and `terminal-list.test.ts` (the list with no team is what it was), `tests/e2e/teams.e2e.ts`.
