# Linked computers

Vitrine on two computers, a laptop and a server say, each whole by itself: its own store, its own session daemon, its own terminals. Linked, each shows the other's sessions beside its own, live. A session has one home, the computer it runs on. This phase only reads: a row opens the session on its own computer, in a new tab, where this browser is paired as any device is ([remote.md](remote.md)).

Nothing here runs while no computer is linked: no timer, no request, no file (`tests/link-client.test.ts`, `tests/computer-routes.test.ts`).

## Where it is

| File | Owns |
|---|---|
| `src/core/computer.ts` | This computer's id (`computer.json`), its name, the check of an address and of what another computer says of itself |
| `src/core/computers.ts` | The links: rows (tables `computers`, `computer_actions`), the keys' hashes, the keys this computer calls with (`links.json`), the record, `vitrine doctor`'s lines |
| `src/server/computer-may.ts` | What a linked computer may ask for, by level: a table that refuses by default |
| `src/server/link/pair.ts` | Linking and ending a link, both sides |
| `src/server/link/routes.ts` | What a linked computer asks of this one |
| `src/server/link/board.ts` | The rows it is sent |
| `src/server/link/client.ts` | This computer's lines to the others |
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

1. On the computer to be reached, remote access is on. Its page makes a code (`POST /api/computers/code`): 8 characters, five minutes, one use.
2. On the other one, its page is given that computer's address and the code (`POST /api/computers`).
3. It sends `POST /api/link/pair { code, computer, keyForYou }`. The code is checked as a device's is (`src/server/remote/pairing.ts`: hashed whole, compared in constant time, five tries without a wait, then waits, twelve wrong ones at most), but it is of its own kind: a device's code links no computer, and this one pairs no device.
4. The called computer tries the address it was given with `keyForYou`. If the caller answers there as itself, the link goes both ways; otherwise the caller sees the called one and not the reverse (its remote access is off, say). The try is answered without a session in it, and the key counts for nothing afterwards unless it was kept.
5. Both sides raise the Inbox warning of the kind `remote-access`, which opens Settings, Computers.

Trust is given at the computer that gives it. Making a code and typing one are this board's own page's on that computer alone: refused to a paired device (`MAC_ONLY`), to a command (no `Sec-Fetch-Site`), and to a request made below a Claude Code session, whatever headers it wrote (`owner-only.ts`).

A tagged machine has no login on the private network, so the gate of the other computer refuses its request to link (check 5): the untagged one types the code. For that the tagged one's remote access must be on, and today it cannot be turned on there, since it records the owner's login ([remote.md](remote.md#the-way-in)); a server to link is signed in to the private network as its owner. Once two are linked, a request carries a key and may have no login.

**Keys.** One per direction, 32 random bytes each. The computer that is called keeps the SHA-256 (`computers.key_hash`); the one that calls keeps the key in `<data>/links.json` (0600), outside the store, so neither a backup nor the Data page holds it. A key unused for 30 days lets nobody in.

**The id.** A computer is known by an id made once in `<data>/computer.json`, not by its host name, which two may share. It is in no backup. Each link's row holds the id this computer had when it was made (`self_id`): in a store restored on another computer no row counts, and `vitrine doctor` says so. The name shown is the host's, or `VITRINE_COMPUTER_NAME`.

**Ending a link** (`POST /api/computers/:id/revoke`) ends it here at once: the key lets nobody in, the other's open stream ends, this computer's key to it is deleted. Then the other one is told (`POST /api/link/forget`) and does the same. When it cannot be told, the answer says `told: false`: its side still lets this computer in until it is ended there too, or 30 days pass. A paired device may end a link, since that only takes away; it may not make one.

## What it may do

The gate finds the key before it asks anything else about who calls, whatever way the request came: two Vitrines on one machine call over loopback, where the caller would otherwise be `local`, the owner. A request with a key is `computer` and never more ([architecture.md](architecture.md#how-a-request-is-checked)):

- an unknown, revoked, idle or broken key is 401, not "somebody else";
- with an `Origin`, a `Cookie` or a `Sec-Fetch-*` header it is 403, so no page can use it;
- through the proxy the login is the owner's or absent, never another's;
- while remote access is off it is let in over loopback alone;
- it reaches what `COMPUTER_MAY` names for its level, in exactly that spelling: `GET /api/link/board`, `GET /api/link/events`, `POST /api/link/forget`.

`look` is the only level given yet. `work` and `host` are known to the table and reach nothing more. `tests/gate.test.ts` asks of every route the server registers whether a linked computer may use it.

A computer is told of its peer's own sessions alone: what this one knows of a third is never sent on. A Claude Code session does not see the linked computers either: `GET /api/computers` is in the owner's table.

**What this does not stop.** A program of the same account can read `links.json` and call the other computer itself, as it can type into any local session through the daemon's socket. The level bounds what it gets, and the record shows it.

**The record.** `computer_actions` holds what crossed the link, both ways: each write, and a read as one line per visit; the last 20 reads of each computer each way. The page shows the last 20 lines of each.

## On the wire

`Authorization: Vitrine-Computer <the caller's id>.<the key>`, over HTTPS under a certificate that proves the name; a redirect is not followed. The types are in `src/shared/types.ts` ("linked computers"). A version ignores the fields it does not know, and none is renamed or removed.

| Route | Answers |
|---|---|
| `POST /api/link/pair` | `LinkPairResponse`; refused with `{ error, reason }`, of which only `reason` is read: the page's words are its own side's |
| `GET /api/link/board` | `LinkBoard`: every session Vitrine runs that is not archived; of the others those that run, need the person, or did something in the last 14 days; at most 500. A name, a place, a state and what waits: no folder, no conversation. With an ETag, compressed, held while nothing changed (`KeptAnswer`) |
| `GET /api/link/events` | Server-sent: `change` when the board should be asked again, `ping` every 15 seconds |
| `POST /api/link/forget` | `{ ok: true }` |

What comes back is another computer's word, and that one may be the one that was broken into. `heard.ts` reads it field by field: words on one line, clipped, without control characters; a path only to a session's page; an address never taken from it, since the key would follow.

## Live

One stream per linked computer, open while a page is open here and a minute after. On `change` the board is asked again, at most once a second; the pages then hear `only: ['computers']` on `/api/events` and ask `GET /api/computers` alone. A line that ends is opened again after 1, 2, 5 and 15 seconds, then every 30; at once after this computer slept or when a page is opened. 35 seconds of silence end it. A computer that refuses the key is asked again after 5 minutes.

A linked computer's stream makes the server it listens to look for changes each second, as an open page does, but it is no page (`ChangeHub.pages`): the providers' refresh, the plan's limits, the notices for a person who looks and that server's own lines do not run for it. Without that, two computers would keep each other's lines open for ever. For the same reason `only` events are not passed on over a link.

The states of a linked computer (`LinkedComputerState`): `live`, `connecting`, `away` with the last rows and when they were right, `refused` with why, `inward` when this computer cannot reach it.

## The routes for the page

On the terminal bridge (the terminal token).

| Route | Who | Answers |
|---|---|---|
| `GET /api/computers` | this computer, a paired device | `ComputersResponse`, with an ETag |
| `POST /api/computers/code` | this board's page on this computer | `ComputerCodeResponse`; 409 while remote access is off |
| `POST /api/computers` `{url, code}` | the same | `ComputerLinkResponse`; 400, 429 or 502 with `{error}` in words |
| `POST /api/computers/:id/revoke` | the same, and a paired device | `ComputerRevokeResponse`; 404 for no such link |

## On the pages

**Settings, Computers** (group `computers`, after Remote access, in both modes): what the others see of this computer, Let another computer in, Link a computer, and the linked ones with their state, what each may do here, its sessions, what crossed the link and End the link. It loads with Settings, which asks `GET /api/computers` once as it opens; the list is asked again on `only: ['computers']`, on a change that names no session, and every 3 seconds while a code is shown, since a wrong try sends no event. A refusal (400, 409, 429, 502) is shown in the server's own sentence, any other failure in the page's (`refusalWords`). A paired device sees the linked ones and End the link alone, without the record. The palette has Computers, and on this computer Link a computer and Let another computer in.

**The rows.** `rowsOf` and `computerRows` turn the answer into rows: an id unique over every computer, the state as the Sessions page words it (a session that runs outside Vitrine there counts as running), the address it opens at, and `lastSeenAt` while its computer is away or refuses. The address is the one typed at linking plus a path of the shape `/sessions/<id>` or `/s/<id>`; anything else gives no link. Two computers of one name are told apart by their address.

**A list of this computer's sessions** takes them from `useComputerRows(ready)`, with the choices of a filter by computer; both are empty while none is linked. `ready` is true once the list's own sessions stand, so the first load asks nothing of it.

## Moving a session: the core

`src/core/move/` packs a session on the computer it leaves and unpacks it on the one it goes to, as functions over folders and a store. Nothing calls it yet: no route, no command and no page moves a session.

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
- **Usage is counted once.** What is read from the transcript is read again on the other computer and dropped here by `leaveRecords`. The transcript stays, so the importers must be kept from the session in the same transaction, or they read it all again.

## Two on one machine

For a test, or a look: two data folders, two Claude Code folders, two ports, and `VITRINE_LINK_LOOPBACK=1` on both, which lets a link go over plain http to `127.0.0.1` and lets a code be made with remote access off. No install sets it.

```sh
VITRINE_LINK_LOOPBACK=1 VITRINE_COMPUTER_NAME=Second VITRINE_HOME=/tmp/second \
  CLAUDE_CONFIG_DIR=/tmp/second/claude scripts/pinned-bun src/cli/main.ts serve --port 4848
```

## Tests

`tests/computer.test.ts`, `tests/computers.test.ts` (the id, the keys, the record), `tests/gate.test.ts` (the check, every route), `tests/link-pairing.test.ts` (linking and ending, both sides in one process), `tests/link-board.test.ts` (the rows), `tests/link-client.test.ts` (the lines), `tests/computer-routes.test.ts` (the page's routes), `tests/link.test.ts` (two processes), `tests/e2e/computers.e2e.ts` (two servers, two browsers; the second case through Settings), `web/src/lib/computers.test.ts` (the states, the rows, the filter, a shown code). A session's move: `tests/move-conversation.test.ts`, `tests/move-git.test.ts` (real git in temporary repositories), `tests/move-records.test.ts`, `tests/move-plan.test.ts` (each step broken once) and `tests/move.test.ts` (a whole move there and back on one machine).

## Not built yet

Acting on a session from the other computer (the levels `work` and `host`), changing the keys each week, choosing a level, the person's arrangements in step, moving a session (its core is there, see above; nothing carries the parts, starts the session there or offers it).
