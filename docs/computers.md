# Linked computers

See what the sessions of your other computer do, and move one there. How to, step by step, and what to do when it does not work: [A server and this computer](../guide/remote/link-two-computers.md), [Move a session to another computer](../guide/remote/move-a-session.md).

## How it works

Vitrine on two computers, a laptop and a server say, each whole by itself: its own store, its own session daemon, its own terminals. Linked, each shows the other's sessions beside its own, live. A session has one home, the computer it runs on, and is changed there. How far one computer may go on the other is a level the other one keeps: look, work or host. A row opens the session on its own computer, in a new tab, where this browser is paired as any device is ([remote.md](remote.md)); the server can also use it from here ("Acting from here"), which the pages do not yet. What waits for the person on the other computer is read over the link, the person's arrangements are the same on both where each may work on the other, and one system notification comes where the person is; the pages show none of it yet.

Nothing here runs while no computer is linked: no timer, no request, no file (`tests/link-client.test.ts`, `tests/computer-routes.test.ts`).

## Where it is

| File | Owns |
|---|---|
| `src/core/computer.ts` | This computer's id (`computer.json`), its name, the check of an address and of what another computer says of itself |
| `src/core/computers.ts` | The links: rows (tables `computers`, `computer_actions`), the keys' hashes, the keys this computer calls with (`links.json`), the record, `vitrine doctor`'s lines |
| `src/core/computer-keys.ts` | The weekly change of a key: its rules over a clock, and the keys beside the one in use (table `computer_keys`) |
| `src/core/shared-rows.ts` | The person's arrangements on every linked computer: what is copied, the clock, the merge, how far each computer has them (tables `shared_rows`, `shared_seen`) |
| `src/server/computer-may.ts` | What a linked computer may ask for, by level: two tables that refuse by default |
| `src/server/link/pair.ts` | Linking and ending a link, both sides |
| `src/server/link/routes.ts` | What a linked computer asks of this one |
| `src/server/link/relay.ts` | A route of this server, run for a linked computer |
| `src/server/link/door.ts` | The way to a linked computer for a page here |
| `src/server/link/far-terminal.ts` | A terminal there, in a page here |
| `src/server/link/paths.ts` | The paths and headers both sides use |
| `src/server/link/board.ts` | The rows it is sent |
| `src/server/link/mine.ts` | What waits for the person here, for a linked computer |
| `src/server/link/heard-mine.ts` | The same as another computer says it, checked |
| `src/server/link/client.ts` | This computer's lines to the others |
| `src/server/link/modes.ts` | When a line is open or quiet, and its waits: rules over a clock |
| `src/server/link/waits.ts` | Whether what waits here changed, for those that listen quietly |
| `src/server/link/shared.ts` | The shared rows passed both ways |
| `src/server/link/notices.ts` | Which computer tells the person, and the notification |
| `src/server/link/held-back.ts`, `told.ts` | This computer's own notifications held back while a linked one tells the person; how long its word counts |
| `src/server/link/heard.ts` | What another computer says, checked, and the last rows heard (`links/<id>.json`) |
| `src/server/link/wire.ts` | One request to another computer |
| `src/server/link/self.ts` | What this computer says of itself |
| `src/server/computer-routes.ts` | The routes for this computer's own page |
| `web/src/api/computers.ts` | The page's calls to them |
| `web/src/lib/computers.ts` | The sentence for each state, the rows, the filter by computer, what a shown code has come to |
| `web/src/lib/glossary-computers.ts` | The words, the palette's entries and what Settings' search finds |
| `web/src/features/settings/computers-section.tsx` | Settings, Computers |
| `web/src/features/computers/` | One computer's sessions as rows (`computer-sessions.tsx`), and the same rows for a list (`use-computer-rows.ts`) |

## Linking

1. On the computer to be reached, remote access is on. Its page makes a code (`POST /api/computers/code`), with the level the other one gets: 8 characters, five minutes, one use.
2. On the other one, its page is given that computer's address and the code (`POST /api/computers`).
3. It sends `POST /api/link/pair { code, computer, keyForYou }`. The code is checked as a device's is (`src/server/remote/pairing.ts`: hashed whole, compared in constant time, five tries without a wait, then waits, twelve wrong ones at most), but it is of its own kind: a device's code links no computer, and this one pairs no device.
4. The called computer tries the address it was given with `keyForYou`. If the caller answers there as itself, the link goes both ways; otherwise the caller sees the called one and not the reverse (its remote access is off, say). The try is answered without a session in it, and the key counts for nothing afterwards unless it was kept.
5. Both sides raise the Inbox warning of the kind `remote-access`, which opens Settings, Computers. A computer says its own id, so one linked already may be replaced: the warning then names the link whose place it takes. What the called computer may do on the calling one is `look`, until that one's page says more.

Trust is given at the computer that gives it. Making a code and typing one are this board's own page's on that computer alone: refused to a paired device (`MAC_ONLY`), to a command (no `Sec-Fetch-Site`), and to a request made below a Claude Code session, whatever headers it wrote (`owner-only.ts`). While it cannot be told who asks, they and a raised level are not done at all (409, `NOT_TOLD`), a page's headers or not: a session can keep the trace from answering, and the header is no proof. The person presses again. Ending a link and lowering a level go through.

A tagged machine has no login on the private network, so the gate of the other computer refuses its request to link (check 5): the untagged one types the code. For that the tagged one's remote access must be on, and today it cannot be turned on there, since it records the owner's login ([remote.md](remote.md#the-way-in)); a server to link is signed in to the private network as its owner. Once two are linked, a request carries a key and may have no login.

**Keys.** One per direction, 32 random bytes each. The computer that is called keeps the SHA-256 (`computers.key_hash`); the one that calls keeps the key in `<data>/links.json` (0600), outside the store, so neither a backup nor the Data page holds it. A key unused for 30 days lets nobody in.

Each key is changed once it is a week old, by the computer that calls, while its line is open: it asks for a new one with the one it has (`POST /api/link/key`), keeps it, and uses it at once. The called computer keeps the new hash beside the one in use; the first request with it makes it the one in use, and the one before it lets in for ten minutes more, for what was on its way. An answer lost before that changes nothing, and the next try gives another key beside it. The hashes of the last 60 old keys are kept (`computer_keys`): whoever calls with one after its ten minutes has a copy, since the computer it was given to has a newer one. The link is then shut both ways at once, and the Inbox warns.

Somebody with a copy of the key in use may ask for a new one as well. So no key given is dropped for a later one: the first one used counts, and any other given beside it is old at once, without the ten minutes, since a computer uses only the last it was given. When 30 were given and none was used, the next ask shuts the link and warns. A key is changed only once it has been in use for 5 days (409 before): changed again and again, it would push the computer's own out of the 60. The record has one line a minute at most for keys and for the shared rows, and the last 20 of them.

**The id.** A computer is known by an id made once in `<data>/computer.json`, not by its host name, which two may share. It is in no backup. Each link's row holds the id this computer had when it was made (`self_id`): in a store restored on another computer no row counts, and `vitrine doctor` says so. The name shown is the host's, or `VITRINE_COMPUTER_NAME`.

**Ending a link** (`POST /api/computers/:id/revoke`) ends it here at once: the key lets nobody in, the other's open stream ends, this computer's key to it is deleted. Then the other one is told (`POST /api/link/forget`) and does the same. When it cannot be told, the answer says `told: false`: its side still lets this computer in until it is ended there too, or 30 days pass. A paired device may end a link, since that only takes away; it may not make one.

## What it may do

The gate finds the key before it asks anything else about who calls, whatever way the request came: two Vitrines on one machine call over loopback, where the caller would otherwise be `local`, the owner. A request with a key is `computer` and never more ([architecture.md](architecture.md#how-a-request-is-checked)):

- an unknown, revoked, idle or broken key is 401, not "somebody else";
- with an `Origin`, a `Cookie` or a `Sec-Fetch-*` header it is 403, so no page can use it;
- through the proxy the login is the owner's or absent, never another's;
- while remote access is off it is let in over loopback alone;
- it reaches `/api/link/*` alone: the link's own routes (`COMPUTER_MAY`), in exactly that spelling, and, through the relay, the routes `RELAY_MAY` names for its level.

| | Look | Work | Host |
|---|---|---|---|
| Titles, states, how much waits, that something changed; whether the person is at this computer, in one word | yes | yes | yes |
| What waits, entry by entry | no | yes | yes |
| The person's arrangements, both ways, where that computer lets this one work on it too | no | yes | yes |
| Conversations, cards, files, usage; the settings, to read | no | yes | yes |
| Answer, prompt, ask, a terminal, stop, wake, archive, a card's name and records, To do, reminders, the Inbox, drafts, the teams of its sessions | no | yes | yes |
| Start a session, or a branch, with this computer's default start options or tighter, with what New session asks; routines | no | no | yes |
| The vault, mailboxes, logins and tokens, the plan's limits, Composio, the backup, Data and SQL, the projects' worktrees, remote access, pairing, linking and levels, hooks, skills and plugins, the accept switch, deleting for good, the owner's comments on a session's changes, the slot's configuration, restarting the session daemon, the computer's settings, what sessions ask the desktop app to do with its allow list, the saved actions, the Mac-only list | never | never | never |
| Going on to a third computer | never | never | never |

Work is close to a shell: a prompt makes Claude run things, as `docs/remote.md` says it of a phone. A route no row names is refused at every level. `tests/gate.test.ts` asks for every route the server registers at each level and fails for one without an answer by the path it is registered under (`relayAnswer`): a row for `:id` answers for no fixed path beside it; `tests/computer-may.test.ts` has a test for each row. The routes that hold a caller beyond this machine tighter hold a linked computer so too: a permission mode that asks less is this computer's own to choose.

**The level** is kept by the computer that is asked (`computers.level`) and is its own page's to raise: with the code, or later (`POST /api/computers/:id/level`), which the Inbox says. A paired device may lower it, never raise it; no session, no command and no other computer changes it. As it goes down, what the other computer holds open ends at once. The board's answer says it in `X-Vitrine-Level`, for the other one's page to offer no more.

A computer is told of its peer's own sessions alone: what this one knows of a third is never sent on, but for the person's arrangements, which go on to every computer that may work here ("The same on every computer"). A Claude Code session does not see the linked computers either: `GET /api/computers` is in the owner's table.

**What this does not stop.** A program of the same account can read `links.json` and call the other computer itself, as it can type into any local session through the daemon's socket. The level bounds what it gets, the weekly change bounds for how long, and the record shows it. Where that is too much, the level is Look.

**The record.** `computer_actions` holds what crossed the link, on both computers: when, which way, the method (`WS` for a terminal as it opens), the path, the session and the answer. Each write is a line; the reads of one visit to a session are one, a visit being over after five minutes without a read; the last 20 reads are kept of each computer each way. Drafts and read marks, saved as one types and reads, are not in it. The page shows the last 20 lines of each computer. A session's Activity has what was done to it from a linked computer in the last 30 days, with that computer's name (`fromComputers` of `GET /api/sessions/:id/calls`); in the chat a prompt from there is the person's.

## Acting from here

A page asks a linked computer for a route of that computer's own server under `/api/at/<computer's id>/`: `GET /api/at/<id>/api/sessions/<session>`, `GET /api/at/<id>/files/<key>`, `POST /api/at/<id>/api/hosted-sessions/<id>/chat/prompt`.

```
page ── /api/at/<id>/<route> ──▶ this server (door.ts) ── /api/link/relay/<route>, with the key ──▶ that server (relay.ts) ──▶ <route>
```

**Here.** It is the owner's, reads too: a Claude Code session is refused before anything is sent, and so are a command, an outside caller and another account. A paired device reaches there what it may use here, by the same two lists (`mac-only.ts`); the other computer is told that it is one (`X-Vitrine-For: device`), so it sizes no terminal there either. The terminal token is asked for where the same route here asks for it, so a picture's address and an event stream work as they do here. What no computer has done on another is refused here already.

**What crosses.** By name: the method, the route and its query (never a `token` in it), the body (at most 16 MB), and the few headers a route reads. No cookie, no terminal token, nothing else of the page. Back come the status, the body, and the headers a page reads. The other computer may be the one that was broken into, so nothing it sends runs as this site: a stored page is sandboxed as here, any other document runs nothing, and `Set-Cookie`, redirects and the like are dropped.

**There.** The gate lets the request in by its key and its level. Then the route is made a request of its own, meets the gate and every check again, and goes to the same handlers as any other, with the caller `computer`. An event stream passes as it comes; either end that closes closes the other, and so does ending the link or lowering the level. JSON is read whole here before the page gets it (at most 64 MB), so that none of it is open: one that breaks off is an answer that did not come.

**A write is done once.** It has a one-time id, `X-Vitrine-Once`, the page's or one made here. It runs only once its whole body arrived. The same request under the same id within ten minutes runs nothing and gets the first answer, also while the first is still at work; one that failed forgets its id. While the line to a computer does not stand, it is asked whether it is there before a write is sent.

**When no route there answered**, the answer is an `AtFailure`: `{ error, at: { computer, why, once } }`, never with status 403, after which a page would ask for a new terminal token and send again.

| `why` | Status | Means |
|---|---|---|
| `unlinked` | 404 | no such linked computer |
| `inward` | 409 | this computer has no way to it |
| `refused` | 409 | its key lets this computer in no more |
| `level` | 409 | what this computer may do there does not reach that |
| `never` | 409 | no computer has that done on another |
| `away` | 502 | it cannot be reached; nothing arrived |
| `unknown` | 502 | a write was sent and no answer came: it may have arrived. The same request under `once` finds out |

**A terminal over the link.** The page opens the WebSocket it would open here, under `/api/at/<id>`. It ends at this server, which opens one of its own to the relay. The terminal token stays here: there the key opens the socket, at the level that gives a terminal, and the gate's hold on it closes it when the link ends or the level goes down (1008). Frames pass as they are. A page that falls behind gets a snapshot in place of what it missed. When it cannot be opened there, the page gets an `error` frame that says why. A viewer on this computer sizes the terminal as one there does.

## On the wire

`Authorization: Vitrine-Computer <the caller's id>.<the key>`, over HTTPS under a certificate that proves the name; a redirect is not followed. The types are in `src/shared/types.ts` ("linked computers"). A version ignores the fields it does not know, and none is renamed or removed.

| Route | Answers |
|---|---|
| `POST /api/link/pair` | `LinkPairResponse`; refused with `{ error, reason }`, of which only `reason` is read: the page's words are its own side's |
| `GET /api/link/board` | `LinkBoard`: every session Vitrine runs that is not archived; of the others those that run, need the person, or did something in the last 14 days; at most 500. A name, a place, a state and what waits: no path, no conversation. A session with no title yet goes by its folder's name, never by its first prompt. With an ETag, compressed, held while nothing changed (`KeptAnswer`) |
| `GET /api/link/mine` | `LinkMine`: what waits for the person ("What waits for you, everywhere"); at Look the numbers alone. With an ETag, held as the board is |
| `GET /api/link/events` | Server-sent: `change` when the board should be asked again, `ping` every 15 seconds. With `?quiet=1`: `waits` alone when what waits changed, `ping` every 30. On both `shared`: further shared rows are there, for one that may work here; and `tells`, with each `ping` while it is so: the person is at this computer and is told here what waits there ("One notification"). 425 to a key that is still being tried: the computer that was reached opens its line before the other one has heard that they are linked, and asks again after a second |
| `GET /api/link/presence` | `LinkPresence`: `here`, `near`, `away`, `nobody` or `unknown` ([machine.md](machine.md#the-word)), and nothing of when or how it is known; `quiet: true` when this computer held its own notifications back for the one that asks |
| `POST /api/link/shared` | `LinkSharedResponse`: the shared rows both ways ("The same on every computer"); from Work on |
| `POST /api/link/key` | `LinkKeyResponse`: a new key, for the one in use alone, once that is 5 days old; 409 otherwise |
| `POST /api/link/forget` | `{ ok: true }` |
| any method, `/api/link/relay/<route>` | that route's answer, marked `X-Vitrine-Relayed`; an answer without the mark is the gate's, or that of what stands before it |

**A write on a connection that is closing.** The other side drops a connection that was quiet for some seconds; a request on its way on it then gets no answer, and it is not known whether it arrived. The runtime asks a read again by itself, a write never. So each write is one of two kinds, in the one function that asks (`askOther` in `wire.ts`, `repeatable`). None is done twice, and one that may have arrived without an answer is said to be so (`NoAnswer.sent`).

| Write | Asked again | Since |
|---|---|---|
| A page's write through the relay | Once, on a connection of its own | It has a one-time id; a draft or a read mark is the same however often |
| The shared rows | Once, on a connection of its own | A row that is there already changes nothing |
| The steps of a move | Once, on a connection of its own | Each finds what was done of it; `out.ts` asks again later too |
| Linking, a new key, the end of a link | Never: it goes on a connection of its own from the start | A code counts once, each key asked for is another. Unanswered, the page is told, or the key is asked for in an hour |

What comes back is another computer's word, and that one may be the one that was broken into. `heard.ts` reads it field by field: words on one line, clipped, without control characters; a path only to a session's page; an address never taken from it, since the key would follow.

## Live

One stream per linked computer, in one of two modes (`modes.ts`):

| | Open | Quiet |
|---|---|---|
| When | While a page is open here, and a minute after | The rest of the time |
| Heard | `change`: the board and what waits there are asked again, at most once a second | `waits`: what waits there is asked, and nothing else |
| To the other computer | A client, no page: it looks at its store each second | Neither: it looks at its store every 10 seconds, and says `waits` only for another list (`waits.ts`) |
| Opened again after it ended | After 1, 2, 5 and 15 seconds, then every 30 | After 1, 5, 15 and 60 seconds, then every 120 |
| Ended by silence of | 35 seconds | 75 seconds |
| Away, once its server is off | After 9 seconds | After 7 seconds |

**When it shows as away.** A computer that stops without a word is away once the silence is over, found by the next look (5 or 10 seconds). One whose server stops ends its lines, and the first try that fails 5 seconds after that says so (`GAP_MS`): a restart that takes less shows nothing. A write is not sent on trust in those seconds (`stands`): it is asked first whether anybody is there.

In both a line is tried at once when this computer slept, a page is opened, or the other computer opens a line here: then it is back. What was open to it before is then given up if its last ping is overdue, and so is a try of more than 2 seconds that it has not answered (`leadsNowhere`): it may have fallen over without a word, and nothing comes on that connection any more. Nothing runs while the computer sleeps; the first look after it, within ten seconds, finds the gap in the clock. A computer that refuses the key is asked again after 5 minutes. When something was heard the pages get `only: ['computers']` on `/api/events` and ask `GET /api/computers` and `GET /api/computers/mine` alone. A quiet line hears nothing of the other one's sessions: until it is open again they count as `connecting`, with when they were right.

A linked computer's open stream makes the server it listens to look for changes each second, as an open page does, but it is no page (`ChangeHub.pages`): the providers' refresh, the plan's limits, the notices for a person who looks and that server's own lines do not run for it. Without that, two computers would keep each other's lines open for ever. For the same reason `only` events are not passed on over a link.

The states of a linked computer (`LinkedComputerState`): `live`, `connecting`, `away` with the last rows and when they were right, `refused` with why, `inward` when this computer cannot reach it.

## What waits for you, everywhere

`GET /api/link/mine` answers with this computer's To do (the open view, with the dialogs sessions stand still at, answers on their way and reminders that came due) and the Inbox's unread notifications, in the shapes `GET /api/todo` and `GET /api/inbox` have here, from the same functions. At Look it is the numbers alone (`MineCounts`). Improvements stay out: no computer acts on them from afar.

The computer that asked reads each entry field by field into those shapes (`heard-mine.ts`): words clipped and without control or format characters, a path inside the app or none, a link to the web or none, a file by its key alone; an entry that cannot be shown or acted on is dropped. The last answer is kept with the rows (`links/<id>.json`, 0600), so the list stays with its time while the computer is away, and goes with the link.

The pages get every linked computer's answer from `GET /api/computers/mine` (`ComputersMineResponse`), each entry with its computer's id. What is done to an entry goes to its own computer, by the route it has there: `/api/at/<computer>/api/todo/close`. There is no second way.

## The same on every computer

Copied both ways: the settings that are the person's (`of: 'person'` in `src/shared/settings-registry.ts`), the saved prompts, the Sessions list's groups without their sessions, and when the home pane was last read. All else has one home. `isShared` is asked for every row that goes out and for every row that comes in, so a computer's setting, a key or a login is refused by both sides. No Claude Code session changes any of it: its requests are refused (`owner-table.ts`), and `vitrine settings` inside one refuses every setting that is the person's (`sessionMayChange`), also while no computer is linked, since what stands is copied once two are. What the Inbox shows of a warning (`inboxMuted`, `inboxQuiet`, `inboxToasts`) is each computer's own.

- **Found.** Each stays in its own table, written as ever by a page, a command or an older build. `shared_rows` holds a copy with a clock; what differs from its copy was changed here since, and what is missing was removed (`reconcile`). It is looked for a second after anything here said that something changed, and every 10 seconds for what a command wrote.
- **Which wins.** The later write, row by row, by the time, then a counter, then the computer's id. A write is never behind a clock this computer has seen, so a computer whose clock is an hour ahead wins until its row arrives, and not after. A change has the time its table gives it, also when it is found later; one that was removed has the time it was found. What is gone stays as a tombstone.
- **With whom.** Only between two computers of which each lets the other work on it, or more. Each decides both directions for itself, by the level it keeps for the other one, never by what that one says: with a computer that may only look here nothing is sent, nothing is taken, and it is not told that anything changed. Raised to Work, it is heard from the start.
- **Passed on** in one exchange, `POST /api/link/shared`, by whichever computer reaches the other: as a line opens, as something changes, and when the other one says `shared`. Each computer says how far it has the other's rows (`seq`, a place in one store that only grows), so what was lost with an older backup is sent again. A row already there changes nothing.
- **A project** has another id on each computer: a prompt or a group of one is named by its repository's address. Without a repository it stays where it is; of a repository the other computer does not have, the row waits there until it does.
- **What another computer may leave here** has an end, since it may be the one that was broken into. Of a value the fields known here are kept, checked and clipped, also of a row that waits for its project; what does not fit is left as it was. At most 200 rows wait, 1000 tombstones stay (the oldest go, so a computer that was away since may bring such a row back), and nothing goes past 500 saved prompts or 500 groups. A message has at most 200 rows and 4 MB. A clock more than a day ahead counts as now, so no later change loses to it. An exchange begins at most once a second with each. When a link ends, all that waits goes, and the computers still linked are asked for theirs again.

## One notification

A session that stops to ask is told by its own computer, as ever (`src/daemon/notify.ts`, the setting System notifications). When something begins to wait on a linked computer, this one asks how near the person is there and tells it itself if they are nearer to this one (`notifiesOn`): `here` before `near`, not known, `away` and `nobody`; equally near, the person's own computer before a server; else the one it waits on. When the two do not reach each other, each tells its own.

What was waiting before is no news: a list is compared with the last one heard, which is on disk, so a question is told once, also after a night's sleep. One that nobody answered is told again as on its own computer ([inbox.md](inbox.md), "Told again"): what is sent says how often each was told (`told`), and more often than before is news. Action items and Inbox notifications send none, as on one computer. At Look only that something waits is told, without a name. On a server without a desktop there is none.

**The computer it waits on stays silent meanwhile.** Its session daemon sends its notifications and knows nothing of links, so its server holds them back as for the desktop app, by the row the daemon reads at each notice (`DesktopLease.elsewhere`, [desktop.md](desktop.md)). It does so on the other computer's word, by a rule under which the person may be told twice, and never not at all:

- **Said** (`LinkNotices.tells`) on the stream with each sign of life: the person is `here`, and is told here what waits there. Only while this computer hears of it over a line that stands, by name (from Work on), with System notifications on and something to show them with.
- **Heard** (`HeldBack`) only from a computer that may work here, and only while the person is nearer to that one (`notifiesOn`). It holds 65 seconds (`WORD_MS`), ends with the line, and is let go as the server stops; the row is put right as it starts.
- **Kept to.** What waits is heard of some seconds later, when the person may have gone from one computer to the other. So the one that was silent says so with how near they are (`quiet`), up to 30 seconds after its silence ended, and the other one tells them whatever the two words are by then; also when no answer comes.

All the daemon's notifications are held back, the one for a finished turn too, which no other computer sends. The desktop app of the computer it waits on is not: it sends its own. A computer that this one cannot reach (`inward`) has no stream to say anything on, and each tells its own.

## The routes for the page

On the terminal bridge (the terminal token).

| Route | Who | Answers |
|---|---|---|
| `GET /api/computers` | this computer, a paired device | `ComputersResponse`, with an ETag |
| `GET /api/computers/mine` | the same | `ComputersMineResponse`, with an ETag |
| `POST /api/computers/code` `{level?}` | this board's page on this computer | `ComputerCodeResponse`; 409 while remote access is off |
| `POST /api/computers` `{url, code}` | the same | `ComputerLinkResponse`; 400, 429 or 502 with `{error}` in words |
| `POST /api/computers/:id/level` `{level}` | the same; a paired device to give less | `ComputersResponse`; 404 for no such link |
| any method, `/api/at/:computer/<route>` | the same, and a paired device for what it may use here | the route's answer there, or `AtFailure` |
| `POST /api/computers/:id/revoke` | the same, and a paired device | `ComputerRevokeResponse`; 404 for no such link |

## On the pages

**Settings, Computers** (group `computers`, after Remote access, in both modes): what the others see of this computer, Let another computer in, Link a computer, and the linked ones with their state, What it may do here (Look, Work or Host, each with a sentence; `levelLine`), its sessions, what crossed the link and End the link. A higher level is asked about once, with what it adds (`raiseLine`); a lower one is set at once. It loads with Settings, which asks `GET /api/computers` once as it opens; the list is asked again on `only: ['computers']`, on a change that names no session, and every 3 seconds while a code is shown, since a wrong try sends no event. A refusal (400, 409, 429, 502) is shown in the server's own sentence, any other failure in the page's (`refusalWords`). A paired device sees the linked ones and End the link alone, without the record; what each may do here is a line of text there. The palette has Computers, and on this computer Link a computer and Let another computer in.

**The rows.** `rowsOf` and `computerRows` turn the answer into rows: an id unique over every computer, the state as the Sessions page words it (a session that runs outside Vitrine there counts as running), the address it opens at, and `lastSeenAt` while its computer is away or refuses. The address is the one typed at linking plus a path of the shape `/sessions/<id>` or `/s/<id>`; anything else gives no link. Two computers of one name are told apart by their address.

**A list of this computer's sessions** takes them from `useComputerRows(ready)`, with the choices of a filter by computer; both are empty while none is linked. `ready` is true once the list's own sessions stand, so the first load asks nothing of it.

**The Sessions list** has them after this computer's own groups, a heading per computer that folds ("On office-server"), also while this computer has no session to list (`listRows`, then `computerGroups` in `lib/computer-rows.ts`; drawn by `features/terminal/computer-group.tsx`). Each is a card with its state's mark that opens the session there in a new tab. While that computer is away its lines stand in grey, none of them asks or works, and the heading says when they were last right. **Computer**, the first group of the list's Filters, is there while a computer is linked (`computerGroup` in `lib/filter-menu.ts`): all of them, this one, or a linked one, each with how many sessions it keeps. The choice is a chip under the bar, is kept with the list's view, and shows all again once that computer is no longer linked (`filterNow`). The list's other filters do not reach a linked computer's sessions.

## Moving a session

A session goes to a linked computer whole: it stops here, its conversation, its folder's work and its page go over the link, and it starts there under the same id. Here a signpost stays. `src/server/move/` does it; the packing, the rules and the words are `src/core/move/`.

| File | What it does |
|---|---|
| `src/core/moves.ts` | The rows (table `moves`, one on each computer) and what everything else asks of them: `leftOut`, `notShown`, `wakeRefusal`, `signpostOf`, and the start hook's word (`noteStarted`) |
| `src/server/move/facts.ts` | Step 0: what this computer knows of a session it would send, and what it says to one that wants to send it one |
| `src/server/move/out.ts` | The computer a session leaves: the steps, their undo, the switch |
| `src/server/move/in.ts` | The computer it goes to: the parts as they come, the unpack, the start, the undo |
| `src/server/move/far.ts` | What the first asks of the second |
| `src/server/move/words.ts` | What the two say to each other, and the checks of it |
| `src/server/move/routes.ts` | The page's routes and the link's |
| `src/cli/session-move.ts` | `vitrine session move` |

**The steps.** Each is in the move's row before it is done, so a restart goes on or takes it back: 1 stop, 2 to 4 pack the conversation, the work and the records, 5 send, 6 unpack there, 7 start there, 8 switch, 9 tidy. A step that fails takes back what was done, and the session wakes here if it ran. While it is sent, a computer that cannot be reached is waited for up to a day.

- **Awake in one place.** The session daemon asks `wakeRefusal` before every start: "Moving to office-server", or "Moved to office-server on 3 January: open it there". A daemon from before that check has no `moves` in its features, and then nothing is moved until it is restarted.
- **It has arrived** when Claude Code's start hook reports its id in its new folder. The hook writes that itself, and a cancel and that word exclude each other in one update. Where the hooks are not installed, a session that runs and says how it is for 10 seconds counts as well. A trust question for the folder is the person's to answer there, and is waited for.
- **Cancel** works until it has arrived. When the other computer does not say whether it has, the session may be kept here (`keep`): the copy there is put aside as soon as that computer is reached.
- **The switch** writes the signpost and drops what was read of the transcript in one transaction. The transcript stays, and no importer reads it: usage is counted where the session is.
- **What arrives** lies in `<data>/moves/<id>/` (0700) until it is over: at most 10 GB, with twice that free on the disk. A part comes in pieces of 4 MB, each put after what is there, and is checked against its SHA-256 when it is whole.
- **Two kinds of disk.** The plan refuses a folder that cannot be made there, such as a Mac's `/Users/...` on Linux (`canBeMade`), and, on its way to a disk that takes names for one that differ only in case or in how an accent is written, work that holds two such files (`twinNames`, `foldsNames`). The unpack never writes one of them over the other either.
- **The repository** there is found by its origin, among the known projects and sessions and beside them. One that is missing is not cloned: the plan says so.
- **Moved back**, it takes its old folder again when that is as it was left. Resumed by hand where it left, it is told so by the start hook, and the Inbox says it.

The page's routes, with the terminal token like the other session routes:

| Route | Body | Answer |
|---|---|---|
| `GET /api/sessions/:id/move` | | `SessionMoveResponse`: the move under way or the last one, and the signpost |
| `GET /api/sessions/:id/move?to=<computer>&folder=&take=` | | The same with `plan`: what a move would do. Changes nothing |
| `POST /api/sessions/:id/move` | `SessionMoveRequest` | The same; 409 `SessionMoveRefusal` with the plan when something is in the way |
| `POST /api/sessions/:id/move/cancel`, `.../keep` | | The same; 409 when it is too late |

They are the owner's: from the page, a paired device or their own shell. A Claude Code session is refused for itself and for any other, reads too, and a linked computer at every level. A device takes no `.env` along. Every other route of a session that has moved answers 410 with `SessionMovedAnswer`.

The link's routes, each at level Host alone: `POST /api/link/moves/facts` (step 0), `POST /api/link/moves` (open), `GET .../:id` (how far it is), `PUT .../:id/parts/:name?at=<byte>` (one piece), `POST .../:id/unpack`, `/start`, `/arrived` (the signpost stands), `/cancel`. The slow ones answer at once and are asked again.

### The core

`src/core/move/` packs a session on the computer it leaves and unpacks it on the one it goes to, as functions over folders and a store.

| File | What it does |
|---|---|
| `plan.ts` | What stands in the way, goes, stays and is lost, from facts of both computers (`planMove`); the nine steps as functions over one record (`nextAct`, `stepDone`, `stepFailed`, `cancelMove`, `otherSaid`, `keepHere`); the signpost's shape. Pure |
| `conversation.ts` | Claude Code's file of the conversation and the `<id>/` folder beside it, byte for byte, into the project folder of the new folder; that folder's name (`projectFolderName`), for a path over 200 characters too |
| `git.ts` | Commits no remote has, the index and the files in one bundle; put back as uncommitted work. Nothing is pushed |
| `folder.ts` | A folder in no repository, as an archive up to 1 GB, never a home folder |
| `records.ts` | The word for each column that names a session (`MOVE_COLUMNS`), the rows that go as one JSON document, their import in one transaction |
| `parts.ts` | A part and its SHA-256, trees of files in a tar, `MoveError` and its codes |
| `pack.ts` | All of it together: `packSession`, `placeSession`, `unpackSession`, `undoSession`, `settleSession`, `tidySession` |

- **Placed first, then done.** `placeSession` works out every path, branch and replaced file and refuses what cannot go there. Its answer is plain data, to be written down before `unpackSession` begins; `undoSession` needs that alone, however far the unpack got, and does no harm twice.
- **Nothing written since is deleted.** An undo leaves a worktree somebody has worked in, and keeps a conversation that went on, and says where (`kept`).
- **Awake in one place.** Once the start on the other computer was asked for, only its word lets the session wake here again (`mayWakeHere`).
- **A new column that names a session** needs its word in `MOVE_COLUMNS` beside its rule in `SESSION_COLUMNS`; `tests/move-records.test.ts` fails without it. A table of the word `goes` is exported by that word alone, so look at what its rows hold: nothing secret may go.
- **Usage is counted once.** What is read from the transcript is read again on the other computer and dropped here by `leaveRecords`, in the transaction that writes the signpost.

## Two on one machine

For a test, or a look: two data folders, two Claude Code folders, two ports, and `VITRINE_LINK_LOOPBACK=1` on both, which lets a link go over plain http to `127.0.0.1` and lets a code be made with remote access off. No install sets it.

```sh
VITRINE_LINK_LOOPBACK=1 VITRINE_COMPUTER_NAME=Second VITRINE_HOME=/tmp/second \
  CLAUDE_CONFIG_DIR=/tmp/second/claude scripts/pinned-bun src/cli/main.ts serve --port 4848
```

## Tests

`tests/computer.test.ts`, `tests/computers.test.ts` (the id, the keys, the level, the record), `tests/computer-keys.test.ts` (the weekly change), `tests/computer-may.test.ts` (each row of the table), `tests/link-relay.test.ts`, `tests/link-door.test.ts`, `tests/link-terminal.test.ts` (acting from here, each side by itself), `tests/gate.test.ts` (the check, every route), `tests/link-pairing.test.ts` (linking and ending, both sides in one process), `tests/link-board.test.ts` (the rows), `tests/link-wire.test.ts` (a write on a closing connection), `tests/link-client.test.ts` (the lines), `tests/link-away.test.ts` (when a computer shows as away and as live again, over a made-up clock), `tests/link-modes.test.ts` (their modes, who is told that something waits), `tests/link-mine.test.ts` (what waits, as it is answered and as it is believed), `tests/shared-rows.test.ts` (two stores changed apart and joined in both orders, a clock an hour wrong, what is never copied), `tests/link-shared.test.ts` (the exchange), `tests/link-notices.test.ts` (who tells the person, by a table), `tests/link-held-back.test.ts` (the other one silent meanwhile, wherever the person goes), `tests/computer-routes.test.ts` (the page's routes), `tests/link.test.ts` (two processes), `tests/moves-store.test.ts` (where a session is), `tests/move-words.test.ts` (what is said over the link, and the levels), `tests/link-move.test.ts` (a move there, cut, cancelled and back, two processes), `tests/e2e/computers.e2e.ts` (two servers, two browsers; the second case through Settings), `web/src/lib/computers.test.ts` (the states, the rows, the filter, a shown code). A session's move: `tests/move-conversation.test.ts`, `tests/move-git.test.ts` (real git in temporary repositories), `tests/move-records.test.ts`, `tests/move-plan.test.ts` (each step broken once) and `tests/move.test.ts` (a whole move there and back on one machine).

## Not built yet

The pages for acting on a session of the other computer and for what waits there; the dialog that moves a session; a notification of the desktop app held back on the computer the person is not at, and cloning a repository the other computer lacks.
