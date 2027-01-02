# A project's tickets

`/p/<project>/tickets` shows the tickets of one project by status: its repository's issues on GitHub and its Jira project, each with the session that works on it, its pull request and whether it waits for the owner. It is read only. Vitrine keeps no status of its own and writes nothing to a tracker: a column is the tracker's own status or, where the tracker knows only open and closed, worked out from sessions and pull requests. Which sources a project has, and with which login, is its Ticket sources ([data-and-sync.md](data-and-sync.md#ticket-sources-and-connections)), the same as the Ticket field's search.

| Part | Code |
|---|---|
| The ticket a session was started for | `src/core/tickets/start-ticket.ts` |
| Asking the trackers, when and how often | `src/core/tickets/read.ts` |
| What is asked of each, and its answer as one shape | `src/core/providers/github-issues.ts`, `jira-issues.ts`, `issues.ts` |
| Keeping an answer or a failure | `src/core/tickets/keep.ts` |
| Which work items a ticket is | `src/core/tickets/match.ts` |
| The board: columns, sessions, pull requests, marks | `src/core/tickets/board.ts` |
| The two routes | `src/server/ticket-board-routes.ts` |
| The page | `web/src/features/tickets/`, its logic in `web/src/lib/ticket-board.ts`, its words in `glossary-ticket-board.ts` |

## A session keeps its ticket

A session started for a ticket has it as its own from its first moment. The start names the ticket (the New session dialog, a ticket's page, `vitrine session new --ticket`, the master's start card, a start that was held for later), but the Claude session it belongs to is known only once Claude runs. So the ticket is kept beside the hosted record, in `start_tickets`:

1. `keepStartTicket` writes the row right after the daemon made the session. Until the Claude session is known, the Sessions list shows the key from there.
2. `giveStartTickets` sets it as the session's ticket once its row in `sessions` is there. It runs where rows are made and mirrored (`syncLive`, `ensureSession`) and inside `keepStartTicket`, for a resumed session.
3. `given_at` is then set and the ticket is never given again, so what the owner sets or clears afterwards stays.

It is known, so it wins over the guess read from a session's name or its worktree's folder (`deriveTicket`): a worktree called `issue-12` reads as a key `ISSUE-12`, and the work item that guess made goes when nothing else knows it. It never wins over a ticket set by hand. With the ticket's address the work item is the one of that address, with its site or repository; `#12` of another repository than the session's project is kept as its address, since the key alone would mean the wrong issue.

## Reading

Nothing reads a tracker by itself in the background. `POST /api/projects/:id/tickets/read` does, asked for by the open page: as it opens, every two minutes while it is on screen, and by **Refresh** (`{"now": true}`). `GET /api/projects/:id/tickets` answers what was last read and asks nobody.

`TicketReader` holds the limits, for each source of a project by itself:

- Read less than 20 seconds ago: not asked again (`FRESH_MS`). After a failure and for Refresh it is 5 seconds (`AGAIN_MS`).
- Who asks while a reading runs gets that one's outcome.
- The pages are told (`hub.notify`) only when the board changed by it.

| | GitHub | Jira |
|---|---|---|
| Asked | GraphQL `repository.issues`, 100 a page | `GET /rest/api/3/search/jql`, followed by `nextPageToken` |
| Open ones | `states: OPEN`, the last changed first, at most 300 | `<scope> AND statusCategory != Done`, the last changed first, at most 300 |
| Finished in the last 14 days | `states: CLOSED`, `since` 14 days ago, then by `closedAt`: `since` goes by the last change, so an old issue somebody comments on is in the answer too | `<scope> AND statusCategory = Done AND statusCategoryChangedDate >= -14d` |
| How many there are | `totalCount` | not said, so a cut answer has no total |
| Labels | the first five | not read |

`<scope>` is the project key or the JQL filter of the Ticket sources. Jira may give fewer issues a page than asked for; only a missing `nextPageToken` (or `isLast`) ends the list. GitHub may answer with data and an error beside it: that is a part of the truth and counts as a failure.

Assignees are not read.

## What is kept

`board_tickets` has a row for each ticket of each source as it was last answered, `board_reads` how each source's last reading went. Each answer is stored in one transaction. No work item is made for a ticket nobody works on; those there are take its title, state and type over, as the provider sync brings them.

| A reading | What happens |
|---|---|
| fails | Only `problem` and `tried_at` change. The tickets of the last answer stay, with why, and the other source is not touched |
| is full and lacks an open ticket it had | The ticket is gone (`gone_at`): it stands in a column of its own for 7 days, then its row goes. It was deleted, moved or left the filter |
| is full and lacks a finished one | Its 14 days are over: its row goes |
| is cut (more than 300 open) or could not be read whole | What it lacks proves nothing: the row goes and nothing is marked as gone |
| asks something else (another repository, key, filter or site: `scope`) | What the old one brought goes first |

An answer is full when neither list was cut and, for GitHub, when at least `totalCount` open issues came: one that changes while the pages are read can slip between two of them. An open ticket nobody read for more than 14 days is not called gone either, since it may have been finished in the meantime.

A ticket removed for good in Vitrine ([data-and-sync.md](data-and-sync.md#removed-for-good)) is not shown, whatever the tracker answers.

## The board

**Columns.** Jira's are its own statuses, by category (one of no category first, then to do, in work, done) and, within a category, in the order they were first seen. That order is kept in `board_reads.statuses`, so a column does not change places when its tickets do. GitHub's are worked out, the first that fits:

| Column | When |
|---|---|
| Done | the issue is closed |
| In review | one of its pull requests is open |
| In work | a session has it as its own ticket, or a pull request of it is a draft |
| To do | everything else |

**What a ticket is given.** Its work items (`match.ts`: the same `ref`; for an issue also the project's own key, `WEB-12` for `#12`), and through them the sessions that have it as their own ticket and are not archived or moved away, and its pull requests. The session shown is the one that waits for the owner, else the one that works, else the last active. It waits when it asks something now or has a question, an action item or a request open, by the same rule as To do (`needsYou`).

**Marks** say where the tracker and Vitrine do not agree. The ticket stays in the tracker's column:

| Mark | When |
|---|---|
| `closed-pull-open` | The ticket is done and a pull request of it is open or a draft |
| `merged-ticket-open` | A pull request of it is merged, none is open, and the ticket is not done |
| `quiet` | In work, and none of its sessions did anything for three days, works now or waits for the owner. A ticket in work with no session here is somebody else's work and has no mark |

## Who may

Both routes are this computer's alone for now (`mac-only.ts`): a paired device and a linked computer are refused, although both may read `/api/projects/:id`. A Claude Code session may read the board; asking the trackers uses the owner's logins and their rate limits, so a session is refused that, with a sentence that says what it may read instead (`owner-table.ts`).

## Tests

`tests/start-ticket.test.ts` and `tests/ticket-board.test.ts` start no process; the second reads recorded answers of both trackers (`tests/fixtures/tickets/`). `tests/ticket-search.test.ts` reads the board page by page from the fakes of GitHub and Jira, and `tests/terminal-bridge.test.ts`, `tests/session-cli.test.ts` and `tests/plan-hold.test.ts` have the starts that keep a ticket. What the page shows of it: `web/src/lib/ticket-board.test.ts`.

## The page

`/p/<project>/tickets?source=&view=&q=` (`web/src/features/tickets/`, route in `web/src/routes/tickets-route.tsx`) shows one source at a time: **GitHub** or **Jira** over the tickets, the first when the address names none.

- **Reading** (`use-reading.ts`). What is kept shows at once. The trackers are asked as the page opens, every two minutes while the tab is visible, and by **Refresh**; one reading at a time. The quiet line under the controls says when it was read, that GitHub's columns are worked out, and what was cut, with the way to Ticket sources. A failure is one red line over the last tickets, and takes the place of when they were read.
- **Board or List.** With no `view` in the address the columns show while they stand beside each other, else the list (`besideIn`, `viewShown` in `web/src/lib/ticket-board.ts`). In any window they do while every open one is a whole card wide (232 px). In a window of 1280 px or more up to six open ones get narrower first, down to 176 px, where a title still has its two lines, and then the board scrolls sideways in itself (`[data-board-scroll]`): the first open column stays at the left edge, the others pass under it, and the page never scrolls sideways. Folded and empty columns take 52 px and are none of the six. How they stand is worked out from all the tickets, so the filter never turns one into the other. **Board** chosen where they do not stand so puts the columns one under another; **List** is always the list. Columns, their headings and the folded rail are shared with Everything (`web/src/components/column-parts.tsx`, `web/src/lib/columns.ts`).
- **What is folded.** Done and "Not on the board any more" start folded. An empty column is its heading. A long column shows its first tickets, then **Show all**; its heading counts those that wait for the owner (`waitingIn`), who may be far down.
- **A card** is a session card without a colour of its own: key and title; the session, its pull request, and a mark in words or else the first label; with none of them, when it last changed. A mark that does not fit beside them has a line of its own. Orange is only for a ticket whose session waits for the owner. A row of the list has the same on one line, two lines of the title on a phone, and under it what waits: what the session asks now, or how many questions and action items it left open (`waitsWords`).
- **Actions** are one list (`web/src/lib/ticket-menu.ts`) for the menu, the button and the keys. A title leads to the ticket's page in Vitrine, or to the tracker in a new tab while no session had it. **Start** opens New session filled in (`features/terminal/new-session-for.tsx`) and starts nothing.
- **Ways in.** The Tickets heading on the project's page (`tickets-line.tsx`, which asks no tracker), **Open its tickets** in the menu of the project's heading in the Sessions list (`headingMenu`, `web/src/lib/session-menu.ts`), and "Tickets of <project>" in the palette; Advanced mode only, and none of them on a paired device ('mac' in `modes.ts`).
- **Where it does not open.** On a paired device nothing is asked; where the server answers 403 nothing is asked again (`opensElsewhere`, `headingShown`, `nextReadIn`). The project's page keeps its heading alone, the board's address says in one sentence that it opens on the Mac that runs Vitrine.
