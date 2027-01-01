# Remote access

Use your sessions from a phone or another computer. How to, step by step, and what to do when it does not work: [Use Vitrine away from home](../guide/remote/away-from-home.md), [Turn on remote access](../guide/remote/turn-on-remote-access.md), [Pair a phone or another device](../guide/remote/pair-a-device.md), [Vitrine on a phone](../guide/remote/vitrine-on-a-phone.md), [Revoke a device](../guide/remote/revoke-a-device.md).

## How it works

Remote access lets a paired phone, or any paired device, use this Mac's sessions from its browser over the owner's private network. It is off until the owner turns it on in Settings on the Mac, and only the Mac turns it on or pairs a device. The server lets any paired device revoke another; the page on a device has no list to do it from yet, only Forget this device. Every request still meets the gate first ([architecture.md](architecture.md), "How a request is checked"); this page covers what the switch, the way in and pairing add to it.

## The way in

A way in is what carries a device's requests to the server on loopback and says who sent them. The switch knows only its interface (`WayIn` in `src/server/remote/way-in.ts`): `check()` (can it be used, the Mac's remote name, the owner's login), `on(port)`, `off(port)` and `status(port)`. One way is built: Tailscale's own proxy, `tailscale serve` (`src/server/remote/tailscale.ts`), the only file of the code that runs Tailscale's command. Another way, a VPN's address with the owner's own certificate, would be a second implementation; nothing outside `src/server/remote/` would change.

The program is `VITRINE_TAILSCALE_BIN` when set (tests and the e2e server name a fake), else `tailscale` on `PATH`, `/usr/local/bin` or `/opt/homebrew/bin` (the Mac app's two-line script that runs its own binary), else the app's binary, `/Applications/Tailscale.app/Contents/MacOS/Tailscale`. Each command runs through `runCommand` with a deadline (10 s for reads, 30 s for serving):

| Call | Runs | When |
|---|---|---|
| `check()` | `tailscale status --json` | Settings' state while off, every On, the server's start |
| `status()` | `tailscale serve status --json` | before and after On, before Off, the server's start, every 3 minutes while on |
| `on()` | `tailscale serve --bg --https=443 http://127.0.0.1:<port>` | only when port 443 serves nothing |
| `off()` | `tailscale serve --https=443 off` | only when what 443 serves is this server's, or cannot be read |

It never runs `tailscale funnel` or `tailscale serve reset`, and never takes over a port another service uses.

`check()` reads `BackendState` (`Running`; `NeedsLogin` is "not signed in"), `Self.DNSName` (the remote name, without its trailing dot), `CertDomains` (the name must be there: HTTPS certificates are on) and the login of `User[Self.UserID]` (none for a tagged machine). `status()` reads the serve config: this server's is exactly TCP 443 with HTTPS and one web host `<name>:443` whose only handler, `/`, proxies to `http://127.0.0.1:<port>`; with Funnel on it, it is "open to the internet". An empty config (`{}`, or the words "No serve config") is "nothing served"; anything else on 443 is someone else's; an answer that does not have this shape is "unknown", which never counts as on, and On refuses rather than guess.

The refusals, each with what to do: not installed; not running or not connected; not signed in; no name on the tailnet (MagicDNS off); HTTPS certificates not enabled for the tailnet; no login (a tagged machine); port 443 already serving something else; port 443 open to the internet; what is served cannot be read; the serve command failed (its first line); served, but read back as something else (undone with the off form); something else forwards to this server's port (refusal `forwarded`).

A request `tailscale serve` forwards to this server's port by any other entry (a TCP forward, another port proxying here, a serve left running in a terminal) arrives from loopback with no proxy headers and would count as this Mac's own, so On refuses (`forwarded`, naming the port; for another HTTPS port its off command, `tailscale serve --https=<port> off`; for a TCP or HTTP port "see it with `tailscale serve status`", since their off forms are not ones this code runs) and a stored On goes off at the server's start with that reason (`forwardTo` in `src/server/remote/tailscale.ts`). While on, the same is read again every 3 minutes (`RemoteAccess.look`, one `tailscale serve status --json`): a forward made since then, or Funnel opened on the port, turns remote access off with the reason in Settings and an Inbox warning; an answer that cannot be read changes nothing. The forward itself is the owner's to remove, and until then its callers still count as this Mac. What cannot be seen from here is a forward made by anything else, such as an SSH tunnel you open to the port yourself, or `socat`: whoever reaches the far end of one is this Mac to Vitrine, with everything that allows. The words name a command in backticks (`tailscale serve status`); Settings draws it as code (`web/src/lib/inline-code.ts`), in the way in's line and in why it went off.

## The switch

`src/server/remote/switch.ts`, with its routes in `src/server/remote/routes.ts`.

- **On:** the first time, the owner confirms that the Mac's name enters public certificate logs (a certificate is asked for the name; only the name becomes public, nothing outside the private network can reach the Mac). Then the way in checks, serves this server and reads it back; only then does the gate learn the remote name and the owner's login (`RemoteSwitch.turnOn`), so its checks 3 to 8 go live. The address is `https://<name>`. While on, Settings shows it as its own block to take to a phone: the host name large and selectable (the phone's app adds `https://` itself), the full address under it, Copy, and a QR code of the full address (error level M, dark on light in any theme; `web/src/features/settings/remote-address.tsx`, its own chunk with the generator `uqr`, `web/src/lib/qr-address.ts`).
- **Off:** the gate forgets the name first (check 10: the next remote request is refused, every answer, stream and WebSocket a device holds open ends at once, and a request whose route is still at work is answered 401 then; JSON is read whole before it is sent, so that none of it is open: `sentWhileOn`, src/server/gate.ts), the pairing code is forgotten, then the way in stops serving.
- **State:** `remote.json` in the data folder (0600): on or off, the remote name and the owner's login recorded as it was turned on, since when, whether the warning was confirmed, and why it went off by itself. It is no setting: `vitrine settings`, the helper and `PATCH /api/settings` cannot write it.
- **The server's start:** a stored On is believed only when the way in still serves this server under the same name and the owner's login is the same; until that is read, remote access is off. A way in that does not answer yet (the Mac just booted, and Tailscale is still connecting) is asked again every 15 s for up to 10 minutes, while Settings says it waits; then it goes on by itself. Otherwise it is off, with the reason shown in Settings and said in the Inbox, and what is served to this server is stopped.

### What tells the owner

Turning remote access on, by whatever request, and every pairing raise an Inbox warning of the kind `remote-access` (`warnOwner`, `src/server/remote/routes.ts`): open pages toast it, its text says where the request came from (the Settings page, or a command by its User-Agent; a paired device's address) and what to do if it was not you, and only the owner clears it, on the Inbox page on this Mac ([inbox.md](inbox.md)).

A Claude Code session cannot turn it on or off, get a code or revoke a device: the bridge traces the request to its process (`src/server/owner-only.ts`, by the walk the vault uses; On and a code each time) and refuses one made below a `claude` process, whatever headers it wrote; a session asks you to do it. A caller that hung up before it was looked at is refused too. The walk runs `lsof` on the connection's port and `ps` up its parents (on Linux it reads both from `/proc`), waits 1.5 seconds at most in all, and what it cannot tell is no session's, so a slow or failing command never keeps you out at the Mac; neither does a live session file left behind whose process number is another program's by now (`isAnother`, `src/core/vault/caller.ts`). There is no `vitrine` command for either. What stays possible: a process of yours that is outside any session, or detached itself from one, can forge the page's request; the Inbox warning is then what tells you.

## Pairing

1. On the Mac: Settings, Remote access, Pair a device. A code of 8 characters from `ACDEFGHJKMNPQRTVWXY34679` (no `0 O 1 I L 2 Z 5 S 8 B U`) shows for 5 minutes.
2. On the device: open the address. Without a device cookie the page asks `GET /api/remote/whoami` and shows the pairing screen alone, in its own chunk; nothing of the app's data loads before pairing.
3. The device sends `POST /api/remote/pair {code, name}`. A name left empty is taken from the browser ("iPhone, Safari").

The rules (`src/server/remote/pairing.ts`): one live code, kept in memory only as its SHA-256; a new code replaces the old one; it works once; it is forgotten when remote access goes off. Every answer does the same work: the typed code is hashed whole and compared in constant time with the live hash (or a stand-in when none is live), and the route answers no sooner than 400 ms after the request, right or wrong.

Tries are counted per caller (the address the way in names, and the login), so one machine's wrong tries cost another nothing. A caller has 5 tries without a wait; then it waits between tries, 5 s at first and twice as long after each, up to a minute (429, with `Retry-After`), whether a code is live or not. After 12 wrong tries at one code, over 4 minutes of them with the waits, that code no longer works for that caller; it goes on for every other one, and a new code counts anew. Settings says beside the code how many wrong tries it has seen (`code` in `GET /api/remote`, `RemoteCodeState`; never the code itself). A process on the Mac can forge the way in's headers and so appear as many callers; no caller's tries, and no number of callers, end the code.

The route reads at most 4 KiB of a body, and answers at most 8 requests of one caller and 200 in all at once; one more gets 429 before its body is read.

A right code creates the device (`createDevice`, `src/core/devices.ts`: the store keeps only the token's SHA-256) and sets its cookie: `__Host-vitrine-device=<32 random bytes>; Path=/; Max-Age=7776000; Secure; HttpOnly; SameSite=Strict`. The Inbox says "A device was paired: <name>", with the address it came from (kind `remote-access`).

Settings lists each device with when it was paired and last seen, until when it is let in, what it changed (its writes, `deviceActions`; a terminal it opened is one) and the session it opened last, with the last 20 (`recordDeviceOpening`, in the same table: a terminal as its socket opens, a chat as its stream does; a chat's stream opened again within a minute is the same visit). **Revoke** (after a confirmation) ends that device's open answers, streams and WebSockets at once, answers its waiting requests 401, and leaves every other device's; the Inbox says "A device was revoked", and by which device when it was one. Any paired device may revoke another (never pair one): with the laptop gone and nobody at a server, the phone must be able to. A device unused for 30 days, or paired 90 days ago (its cookie's life, held here too), is let in no more. Off revokes nothing: a device paired before is let in again at the next On, so a lost one is revoked, also while remote access is off. A device may **Forget this device** for itself (`POST /api/remote/forget`), nothing else of this list.

## What a device can and cannot do

A paired device does all session work, as a shell on the Mac with the owner's rights: the Sessions page, chat and terminal, approvals, New session, the Inbox and To do. It sees the app in the layout of its own screen: a phone's on a phone, the desk's on a laptop. A phone and a tablet are always in the simple mode; a computer starts in the simple mode too, whatever the Mac's own, and switches to Advanced mode by a choice kept in its browser alone, which never changes the Mac's ([web.md](web.md#simple-mode-and-advanced-mode)). Its terminal never sends its size, neither on attaching nor as a resize, and the bridge drops both for a device, so the phone never shrinks the Mac's view, with one exception the phone asks for in so many words: Fit to this phone (below). It never reaches the Mac-only list (`src/server/mac-only.ts`): remote access's switch and pairing, the store and backups, the vault, hooks, Skills, the slot's configuration, logins and the Mac-only settings, which Settings shows read-only on a device, saying "only on the Mac": what loosens a check on agents, spends, reaches secrets or mail, changes what agents do with nobody there, or changes Claude Code's own files (`MAC_ONLY_SETTINGS`). Every other setting is a device's to change, named with why in `DEVICE_MAY_SETTINGS`; `tests/gate.test.ts` fails for one in neither. The list keeps a page on the device from doing these by mistake or by another's link; it is no wall against the device's owner, who has a shell on the Mac through its terminal and can do there whatever this Mac can. Pair only devices you would leave unlocked at your desk, and revoke a lost one at once.

### The one time a device sizes the terminal

Fit to this phone (docs/web.md, "On a phone") is a paired device's resize with `fit: true` on its terminal WebSocket (`HostedTerminalClientMessage`); a device's plain resize stays dropped. No new route, so nothing new for the gate: it is the WebSocket a device may already open, and it acts only on the session that socket is attached to. The bridge (`src/server/phone-fit.ts`, `PhoneFits`) remembers the terminal's size as the daemon last told that socket, then opens a daemon connection of its own that attaches with the phone's columns and rows and draws nothing. The daemon's rule ("one size, that of the viewer that most recently attached, resized or typed", `src/daemon/terminal.ts`) makes that size the terminal's, and makes it just another viewer's size that the Mac's own viewer overrides: no daemon change. The device is told `{ t: 'fit', fitted }` as it starts and ends. Only a size a phone or a tablet has is taken (20 to 250 columns, 5 to 120 rows: `FIT_MIN` and `FIT_MAX`, inside the terminal's own limits); any other is refused with `fitted: false` and the terminal keeps its size. A fit and its end are in the device's record of writes, as its others are: `WS <session>/terminal/fit` as asked (202, or 400 for a size refused) and `WS <session>/terminal/fit/end` as it gives the size back by Back or by its connection ending (200, or 409 for a Back that held no fit).

It ends in one of these ways:

- **Back to the Mac's size**: a resize with `fit: false` from the device that holds the fit. The fit's connection resizes to the size from before, then detaches. Another device on the same session, which holds nothing, gives nothing back.
- **The device's connection to the terminal ends**: the page hidden or closed (the page lets the socket go when hidden), the device revoked or remote access turned off (both close its socket), a drop, or the server stopping. The same give-back.
- **A viewer on the Mac attaches, resizes or types**: the daemon draws the terminal at that viewer's own size, the fit's connection hears a size it did not ask for and detaches, with nothing to give back. The Mac always wins.

One fit per session: a second device's fit takes it over and keeps the first size from before. The fit's connection attaches without waking: a sleeping session is not started by it (the page offers Fit only while it runs).

### Two devices, one box

A session has one terminal, and Claude Code in it has one input box. A prompt sent from any page, the Mac's or a paired device's, is typed into that box after whatever is already there, and Enter sends both together as one prompt. So text typed in the terminal on the Mac and not sent goes along with the next prompt sent from the phone. The chat box says so before sending: while it has the focus it reads the terminal's box (`GET /api/hosted-sessions/:id/chat/draft`, which a device may use) and shows "The terminal's input box already holds unsent text (…). What you send is added to it, and both are sent together." Clear or send that text in the terminal first to keep the two apart. A device never takes that text out of the box (`POST .../chat/draft/take` is Mac-only), so on a device the take-back after an interrupt leaves the message in the terminal's box, where the note shows it.

**Times on a device** are in its own zone. Every time goes as a timestamp and the page writes it; a wake-up's or a carry-on's marker in a prompt holds the Mac's clock, so `whoami` tells a device the Mac's `zone` and the chat turns the marker's times back into instants by it (`web/src/lib/mac-clock.ts`). A reminder made on a page carries the page's zone (`tz`), which its repeats follow.

**What a device is sent** is gzipped where that helps (`src/server/compress.ts`, asked by `serve.ts` for every caller but one on the Mac, where loopback gains nothing): the built UI's hashed files, each compressed once and kept in memory, and the API's JSON from 1 kB up, off the event loop's thread. Event streams, the agents' line-by-line answers, WebSocket upgrades, stored files, downloads, ranges and answers with an encoding pass with their bodies unread. A compressed answer carries `Vary: Accept-Encoding` and its version as a weak ETag (`W/"…"`); the page sends that back and `versioned` (`src/server/app.ts`) compares without the mark, so an unchanged answer is still a 304.

What the Mac-only list (`src/server/mac-only.ts`) refuses, the pages do not offer on a paired device: each asks `web/src/features/remote/caller.ts` (`isPairedDevice()`, `onlyOnMac()` for the reason, `macOnlyHere()` for a setting). A control's place says "Only on the Mac." (`OnMac`, `features/remote/on-mac.tsx`), a menu's entry is left out or disabled with the same words (its context's `away`), and what is the Mac's as a whole is in no list there: the mode table's `mac` (Data, some palette entries) and the vault, which counts as off (`shows` and `modeContext` in `web/src/lib/modes.ts`). A new act on the Mac-only list needs one of these where a page offers it. A refusal is 403 with `{ "error": "Only on the Mac." }`, which the page shows.

An unpaired remote caller reaches the app's shell (the built UI's files), `GET /api/remote/whoami` and `POST /api/remote/pair`, in exactly those spellings; everything else answers 401.

### What follows you

Read on the Mac, a session has no news on the phone, and a prompt begun on one is there on the other:

- **Read marks**: up to when the owner looked at each session (table `read_marks`, one row per hosted session) and when the home pane was last left or marked seen (`owner_marks`, `home`; `since` there is when marks began, and nothing older is news). They come with the Sessions list (`readMarks` in `GET /api/hosted-sessions`); a page sends its own together, at most every 5 seconds and as it is hidden or left (`POST /api/hosted-sessions/read-marks`, `web/src/lib/read-marks.ts`). What is on screen counts as looked at only while the page is visible and the person did something on it in the last 30 seconds: moved or pressed the pointer, a key, the wheel, a touch (`web/src/lib/looking.ts`, `features/terminal/looking.ts`). A page that only loaded marks nothing; the session on it is marked at the first such sign. A mark only moves forward: the later look wins. A page sends its clock's time with them, and the server keeps them by its own, so a phone whose clock is off marks rightly. The other open pages hear by a `read` event on `GET /api/events`, which makes no page ask its lists again.
- **Drafts and prepared prompts**, what is written to the master among them: [chat.md](chat.md#the-draft).
- What a browser kept by itself before (`vitrine.terminals.seen`, `vitrine.home.seen`, `vitrine.chat.drafts`) goes up once, the later one winning.
- Neither is in the device's record in Settings: they are made by reading and typing, not by a choice.
- Not among them: the grouping, filters and folds of the Sessions list, the view a session opens in, the mode, which stay each browser's own.

## Routes

| Route | Who | Answers |
|---|---|---|
| `GET /api/remote` | this board's page on this Mac | on or off, the address, the way in's state or refusal, the last code's wrong tries |
| `POST /api/remote/on` `{acknowledged?}` | the same | the state after: on, or off with the refusal |
| `POST /api/remote/off` | the same | the state after |
| `POST /api/remote/pair-code` | the same | `{code, expiresAt, now}`; 409 while off |
| `GET /api/remote/devices` | the same, and a paired device | each device, with its latest writes; to a device without them |
| `POST /api/remote/devices/:id/revoke` | the same, and a paired device | the devices after; 404 for no such live device |
| `GET /api/remote/whoami` | anyone | who the gate says is asking; to a device also itself, the Mac-only settings and the server's port, by which the page knows its own `localhost` links |
| `POST /api/remote/pair` `{code, name?}` | an unpaired remote caller | the device and its cookie; 403 wrong code, 409 paired already, 429 a wait before this caller's next try |
| `POST /api/remote/forget` | a paired device | `{ok: true}`, the cookie removed |
| `GET /api/settings/keep-awake` | anyone the gate lets in, a paired device too | what Keep this Mac awake does now ("While the Mac sleeps") |

The first six are on the terminal bridge (the terminal token). But for the devices' two, which any paired device may use to cut another one off, they are on the Mac-only list and answer only this board's own page: `Sec-Fetch-Site: same-origin`, which every browser sends and a command does not, and a local caller; On and the code also refuse a request made below a Claude Code session ("What tells the owner").

Another computer that runs Vitrine itself is linked, not paired: it calls with a key of its own and sees the sessions here beside its own ([computers.md](computers.md)). It needs remote access on here, as a device does.

## While the Mac sleeps

A paired device reaches the Mac only while it is awake: an idle Mac sleeps, and then the phone finds nothing (the iPhone app says Cannot reach your Mac) and working sessions stand still. **Keep this Mac awake** (Settings, Sessions; `keepMacAwake`) has the web server hold the system's idle sleep off while its condition holds: **Off** (the default: nothing is held, no child starts), **While a session is working**, **While remote access is on**, **While a session works or remote access is on**, or **Always**. `keepAwakeOnBattery` (off by default) lets it hold on battery too; without it, it holds only on mains power. Both are Mac-only and never the helper's or the master's. It is not a session's own Keep awake ([sessions.md](sessions.md#life-cycle)), which only keeps Vitrine from putting one session to sleep.

- **What it stops, and what it does not.** Only idle sleep: the display may still turn off. A closed lid, Sleep in the Apple menu, a low battery and heat still put the Mac to sleep. On battery it costs charge.
- **How.** One child of the web server, never more (`src/server/awake/hold.ts`): on macOS `/usr/bin/caffeinate -i -w <the server's pid>` (idle sleep only, never `-s`, `-d` or `-u`), which exits by itself when the server's process ends, so a crash never leaves the Mac held awake; on Linux `systemd-inhibit --what=idle --who=Vitrine --why=...` where that program is installed, over a small `sh` loop that lives only while the server's pid and systemd-inhibit itself do (`LINUX_WATCH`), so a crashed server lets go within five seconds there too; elsewhere it says it cannot. The child starts when the condition becomes true and is stopped when it becomes false or the server stops. One that stops by itself is started again at the next evaluation, at most once a minute; after three failures in ten minutes it gives up with the reason shown, until either setting changes or the server restarts. The session daemon knows nothing of it.
- **The condition** (`decideAwake`, `src/core/keep-awake.ts`): what the setting waits for (a hosted session busy by Claude's live file, remote access on) first, then the power: on battery, or power not known, it holds only with `keepAwakeOnBattery`. Evaluated on the scheduler's tick (every 15 s) and at once when a setting changes, remote access goes on or off, or the sessions' mirror changes (`src/server/awake/keeper.ts`).
- **The power source** is read only when it decides (a setting not off, the battery switch off): on macOS one read-only `pmset -g batt` through `runCommand`, at most once a minute; on Linux `/sys/class/power_supply`, without a child (`src/server/awake/power.ts`).
- **A restart of the server** (a deploy) drops the hold for the few seconds until the new server's first tick takes it again.
- **Where it shows.** Settings, under the two rows: "Keeping the Mac awake: 2 sessions working", "Not holding: on battery", "Not holding: nothing is working", "Could not hold: …". Settings' Remote access shows one quiet line while remote access is on and nothing keeps the Mac awake, linking to the setting. `vitrine doctor`'s `awake` line. `GET /api/settings/keep-awake` answers the state (`KeepAwakeResponse`); a paired device may read it, as it explains a Mac that cannot be reached, and only the Mac changes the settings.
- **Tests.** `tests/keep-awake.test.ts` (the rule's table, the power source, the doctor's line, each platform's program, the hold over a fake runner, the keeper, the route, the server's stop), `tests/gate.test.ts` (a device reads the state and is refused both settings), `web/src/lib/keep-awake.test.ts`, one case in `tests/e2e/settings.e2e.ts`, where the e2e server's hold is a fake program (`VITRINE_AWAKE_BIN`) and its pmset a fake (`VITRINE_PMSET_BIN`). The real `caffeinate` never starts in a test: under `bun test` without `VITRINE_AWAKE_BIN` the hold starts nothing.

## Turning it off by hand

An uninstall (`vitrine uninstall`, `install.sh --uninstall`) turns it off through the same Off (`remoteOff` in `src/cli/uninstall.ts`), and prints the command below when it cannot. If Vitrine cannot (the server is down, or a stored On was not verified), run on the Mac:

```sh
tailscale serve --https=443 off
```

`tailscale serve status` should then answer that nothing is served. Away from the Mac, remove the device from the tailnet in Tailscale's admin console; its cookie stays valid until it is revoked at the Mac.

## Not built yet

Renewing a device's cookie and its 90 days as it is used, a page of each device's records (they are listed under the device in Settings), and the installed app's own pairing.
