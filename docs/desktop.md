# The desktop app

A small native app for macOS and Linux: a window that shows the page this computer's Vitrine already serves, exactly as a browser does, an item in the menu bar that says what waits on you, a small panel to answer it from any program, notifications that can be answered, and the way from a session to its folder in the person's own programs. It is built with Tauri 2 and uses the system's own web view (WKWebView, or WebKitGTK 4.1 on Linux). It holds no server, no session daemon, no store and no copy of anything. The two services `install.sh` set up go on under launchd or systemd, whether the app is open or not.

What it adds over a browser tab: what waits in the menu bar with no tab open, notifications with a click and buttons, the panel behind a shortcut, `vitrine://` links, its own window, icon and place in the Dock, a page of its own with **Start Vitrine** when the server is down, and one window however often it is launched.

## Layout

| Path | Holds |
|---|---|
| `desktop/build` | The one script: checks the tools, builds, installs, says where. `--check`, `--due`, `--installed` and `--uninstall` are for `install.sh`; `--help` lists them |
| `desktop/package.json`, `bun.lock` | The pinned Tauri command, nothing else. It comes prebuilt and runs under Bun, without Node |
| `desktop/ui/` | The app's own page, "Vitrine is not running": plain files, no build |
| `desktop/src-tauri/src/rules.rs` | The rules as plain functions with their tests: the address, which page may load in each window, where a link goes, what a `vitrine://` link may ask, which page may ask the app for something, when the panel shows and hides and where, its shortcut, a download's name, the marks of a Claude Code session, what a debug build reads |
| `desktop/src-tauri/src/waiting.rs` | The menu bar item as plain functions with their tests: the number, the menu's rows from the server's answer, what a click does, how soon to look again |
| `desktop/src-tauri/src/service.rs` | Whether the server answers, whether it is installed, starting it, how long to wait between looks; tested with fakes of `launchctl` and `systemctl` |
| `desktop/src-tauri/src/menubar.rs`, `panel.rs`, `front.rs` | The item and its look at the server; the two small windows (the panel and quick capture), the capability and the one command of each; the program that gets the keyboard back (macOS) |
| `desktop/src-tauri/src/notices.rs` | The notifications as plain functions with their tests: what is new between two looks, the limits, what a press does, when the server hears that the app notifies |
| `desktop/src-tauri/src/notices_mac.rs`, `notices_linux.rs`, `notifying.rs` | The system's side of them, each a `Sender`; the look, the press, the capability and the two commands that join them |
| `desktop/src-tauri/src/folder.rs` | New session's **Choose…**: the system's folder dialog, its capability and its one command |
| `desktop/src-tauri/src/main.rs` | Start-up, the main window, the shortcut, links, a Mac's menu bar, the own page's two commands |
| `desktop/src-tauri/src/system/` | What the person has the app open: `mod.rs` (the actions, the commands, which folder and file), `programs.rs` (the editors and terminals it knows; `src/shared/desktop-programs.ts` has the same list, and `tests/desktop-programs.test.ts` compares them), `mac.rs`, `linux.rs`, `work.rs` (what the server hands out), `saved.rs` (how a saved action is run; `tests/saved-app.test.ts` compares its lists with the server's) |
| `desktop/src-tauri/src/proof.rs`, `src/server/desktop-key.ts` | The proof on what the server says and the app acts on |
| `desktop/src-tauri/src/drops.rs`, `login.rs` | Files dropped on the window; the entry that starts the app at login |
| `desktop/src-tauri/src/start.js` | Runs in the page before its own scripts: `window.__VITRINE_DESKTOP__` (the app's version), links to other sites, in the main window the bridge (all the page may ask of the app), and in the panel links to other pages and Escape; `tests/desktop-start.test.ts`. The page's side is `web/src/lib/desktop-app.ts` |
| `desktop/src-tauri/capabilities/local.json` | What the app's own page may call; what each window's page of the server may is allowed at run time (`folder.rs`, `notifying.rs`, `panel.rs`, `system/`, `drops.rs`) |
| `desktop/src-tauri/icons/` | Written by `node scripts/render-icons.mjs` |
| `src/server/desktop-routes.ts`, `src/core/desktop.ts` | `GET /api/desktop/status`: `version`, `daemon`, for the menu bar item `count`, `asking` and `working`, `panelShortcut` and `captureShortcut`, and for the notifications `asking[].request`, `working.sessions[].since`, `resting` and `notify`, and `openAtLogin` (`DesktopStatusResponse` in `src/shared/types.ts`). A paired device is refused; a caller from outside gets the first two only. `POST /api/desktop/lease` and `/api/desktop/answer`, `GET /api/desktop/sessions/:id/folder` and `/api/desktop/login`: below |
| `src/server/desktop-lease.ts` | Who sends the system notifications, the app or the session daemon |
| `src/core/saved-actions.ts`, `src/server/saved-routes.ts`, `saved-runs.ts` | The saved actions: what may be saved and with which values, the owner's routes, and the runs they started, in memory |

Every version is pinned, Tauri's in `Cargo.toml` and `Cargo.lock`. Not tracked: `src-tauri/target/`, `node_modules/`, and `src-tauri/gen/` and `src-tauri/permissions/autogenerated/`, which every build writes.

## Build and run it

```sh
./install.sh --desktop     # with the rest of the install; the next updates keep it up to date
desktop/build              # the app alone, for a Vitrine that is installed
```

It needs Rust (the version is `rust-version` in `Cargo.toml`) and, on a Mac, Apple's Command Line Tools; on Linux, a C compiler and the development packages of WebKitGTK 4.1 and the appindicator library ([Linux](#linux) has the command). `desktop/build --check` names what is missing and how to get it. The first build compiles some 400 crates, two at a time and at a low priority: about four minutes on an M-series Mac. `src-tauri/target/` then holds about 1 GB (2 GB with a debug build), which makes the next one quick and can be deleted. The app itself is about 6 MB on a Mac and 7 MB on Linux.

On a Mac the app goes to `/Applications/Vitrine.app` (`~/Applications` when the first is not yours to write), signed for this machine only. On Linux the program is `~/.local/bin/vitrine-desktop`, with a menu entry, which also names it as the program for `vitrine://` links, and an icon. It is built where it runs, so nothing is downloaded and macOS does not ask about it.

`install.sh` keeps the choice as `desktop: true` in `config.json`. An update builds the app again only when `desktop/` or Vitrine's version (the root `package.json`, which the app takes its own from) changed, and does not put back one you removed. Without Rust it says what is missing and installs the rest. A plain `./install.sh` builds nothing here and needs nothing new. `--uninstall` removes the app, its entry for the login and its settings folder (`~/Library/Application Support/app.vitrine.desktop`, or `~/.config/app.vitrine.desktop`), only when this checkout installed it.

## What it does

**Start.** It reads the server's address from `install.json` in its settings folder, which `desktop/build` writes from the install's `config.json`. Only plain `http` on `localhost`, `127.0.0.1` or `[::1]` counts; anything else, or no file, means `http://localhost:4747`. It asks `GET /api/desktop/status` and waits two seconds at most. Any answer means running, a 404 from an older Vitrine too.

**The server is down.** The app shows its own page. **Start Vitrine** asks the service manager to start what is down of the server and the session daemon: `launchctl kickstart` (`bootstrap` when launchd does not know the service), or `systemctl --user start`. What runs is left alone, never restarted. When no service is installed the page shows the two install commands to copy. The app looks again after 3, 6 and 12 seconds, then every 20, and opens Vitrine as soon as it answers.

**The menu bar item** (a tray icon on Linux). The number beside it is the pages' own "Needs you" (`src/shared/needs-you.ts`): the sessions that ask now, the open questions and action items, and the sessions that wait for a check. A Mac shows it on the Dock's icon too. The menu lists, in this order:

| Row | A click |
|---|---|
| Up to ten sessions that ask now, by project and title, each with what it asks; the newest wait first, as To do has them | Opens the session: on the Sessions page when Vitrine runs it, else its record |
| How many more there are "in To do" | Opens To do |
| "Working: N" and up to five of them | Opens the session |
| "Needs you panel", with its shortcut when the app has it (in words on Linux, where the desktop draws the menu and is told of no keys) | Shows the panel |
| Only without a shortcut: "The shortcut is taken by another program", or on Wayland "Wayland gives programs no shortcut" | Nothing |
| "Open Vitrine", "Quit Vitrine" | Shows the window; ends the app |

The app asks the status route every 5 seconds while a session asks or works and every 15 otherwise, and at once when its window gets the focus. It keeps no event stream open. When nothing answers, the menu says "Vitrine is not running" and there is no number. A Vitrine older than the app is asked for an update there. Everything is in the menu, since Linux reports no click on the icon. Some Linux desktops (GNOME without its AppIndicator extension) show no tray icons; launching the app again then brings the window back.

**The panel.** A second window, 420 by 560 points, without a title bar and over the others, that shows the page `/panel`. Its shortcut shows it from any program, near the top of the screen the pointer is on, with the keyboard; the same keys, Escape or a click elsewhere hide it. "Needs you panel" in the menu and `vitrine://panel` show it too, and nothing else does: no new request, no start. Its page stays loaded while it is hidden and loads again when it was hidden for more than a minute. Hiding it gives the keyboard back to the program you came from. On a Mac the app hides with it, and the system goes back to that program; while the main window is on the screen only the panel hides, and the app brings that program to the front itself (`front.rs`). When it has quit meanwhile, the main window gets the keyboard. Losing the focus to another window hides the panel and hands nothing on. A link in it to another page of Vitrine opens in the main window. With the server down there is no panel: the shortcut does nothing, and a link to it brings up the main window, which says so.

**The shortcut.** Ctrl+Option+Space (Ctrl+Alt+Space on Linux), or the combination set in Settings, Desktop app (`panelShortcut`). Only the owner at this computer sets it: no paired device, no helper, no session.

- **Its spelling.** `Ctrl`, `Option`, `Shift`, `Command`, those that are held and in this order, then one key, joined by `+`: `Ctrl+Option+Space`. The keys are A to Z, 0 to 9, F1 to F12, Space, Enter, Up, Down, Left, Right, Home, End, PageUp and PageDown. At least two modifiers, as other programs use a key with one (Command+C, Ctrl+V) and one alone or with Shift is typing; before F1 to F12 one is enough, but not Shift. Empty means the default. `readShortcut` in `src/shared/shortcut.ts` is the one rule, for the Settings page and for the server, and turns other spellings (`ctrl+alt+space`, `super+alt+k`) into this one; `shortcut` in `rules.rs` reads this one only, takes one modifier before any key, and a test holds it to the same list of keys.
- **Which key.** A Mac finds a key by its place, named as on a US keyboard, so on another layout a letter may read as its neighbour on that place. X11 finds a letter by what the key types. The Settings field records each the same way (`web/src/lib/shortcut-keys.ts`), when the browser runs on the same kind of system as the app.
- **When it changes.** The app compares it at each read of the status route, lets the old one go and registers the new one (`registers` in `rules.rs`, `take_shortcut` in `main.rs`). One that another program has leaves the app with none, and the menu says so; the app tries again at each read, as that program may quit. While the server is down the last one stays, and before the first answer it is the default.
- **Wayland** gives no program a shortcut of its own, so there the app registers none: bind a key to `xdg-open vitrine://panel` in the desktop's own keyboard settings. Wayland also places the panel itself.

**Notifications.** The session daemon has always sent them ([README](../README.md), "Notifications"). While the app runs and the system lets it, the app sends them instead: a click opens the session, and one about a permission can be answered.

- **What is new.** The app compares two reads of the status route (`notices.rs`): a session Vitrine runs that newly asks, or one that worked 45 seconds or more and rests (`resting`; one that is named nowhere has ended). The limits are the daemon's, one per session in 30 seconds and six a minute; a question they hold back comes at a later look. None for a session whose page is in front in the main window. A session has one notification at a time, and it goes when its question is answered elsewhere. The first look of an app that notifies shows nothing, as what asked before was the daemon's to say.
- **Who sends them.** Every 30 seconds the app says `POST /api/desktop/lease` `{notifying}`, and the server holds a `true` for 75. The daemon is not told: it reads the row `sessionNotifications` in the store at each notice, whatever build it runs, and the server writes there whether it may (`src/server/desktop-lease.ts`). That is when the owner's switch (`systemNotifications`) is on and no app with `desktopNotifications` holds the lease. It is written when the lease comes, goes or lapses and when a setting changes, put right as the server starts, and set back to the owner's switch as it stops, so the daemon speaks again after the app or the server has gone. Only a server killed outright while the app notifies leaves the daemon silent, until a server runs again.
- **Allow and Deny,** on a Mac alone. `asking[].request.whole` is all that is asked, when a notification may answer it (`wholeOf` in `src/core/desktop.ts`): a permission for one command, address or file to read, on one line of at most 120 characters, with no hidden character, no secret left out and no option that changes what allowing means. Never what the list for accepting prompts keeps for a person ([chat.md](chat.md)), with that setting on or off. Never a change to a file, which the line would not show, nor a tool this list does not know. Otherwise the notification has no buttons.
- **The answer.** `POST /api/desktop/answer` `{request, answer, whole}` takes the way an answer on the card takes. 409 when what the notification showed is no longer what is asked, or may no longer be answered from one; the app then opens the session's page, as it does for a button on a notification from before it was started again.
- **On a Mac** through Apple's UserNotifications (`notices_mac.rs`). The system asks the person once, on **Turn on** in Settings, Desktop app, never at the start; **Allow** asks to unlock a locked computer. It takes an app in a bundle: a debug build started by its path has none. **On Linux** through `org.freedesktop.Notifications` over D-Bus (`notices_linux.rs`), which asks nobody. A notification there has no Allow and no Deny, and whatever is said to be pressed on one opens the page (`by_hand` in `notices.rs`): the service that shows them says so, some let a command press a button, and any program of the account can take the service's name where none runs. The desktop's activation token, where it gives one, brings the window forward.
- **When it quits** the app takes its notifications back and says `{notifying: false, closing: true}`.
- **What a session asks to have opened** comes as a notification too, on a Mac with Allow (this once) and Deny when the whole address, folder or file fits in it.

**Choosing a folder.** In the main window New session has **Choose…** beside the field for another folder. It calls the app's command `choose_folder`, which opens the system's folder dialog over the window and answers the path of the folder chosen there, or nothing. The page puts the path in the field, as if it had been typed; nothing starts before the form's own button. In a browser, on a phone and in an app from before this there is no button.

- **Who may call it.** The page in the window `main` on this install's exact origin, by a capability added at run time that names this one command (`folder.rs`). The command checks the window and the page's origin once more itself. The panel's page and the app's own page may not.
- **No argument.** A page cannot say where the dialog starts or what it is called, so it cannot make it look like something else. All it can do is open a dialog in which the person chooses, one at a time.
- **The plugin.** Only the Rust side of Tauri's dialog plugin is used. As it comes, the plugin also answers commands of its own and runs a script in every page that puts `alert` and `confirm` through them. `Dialogs` in `folder.rs` hands on neither, so `confirm` in a page stays the web view's.

**Opening a session's folder.** "Open in <editor>", "Open in terminal" and "Show in Finder" ("Files" on Linux) are in a session's menus (its row's and the open one's under Open elsewhere, its page's) and in the palette; a changed file, once its diff is open, has the editor and Finder. The page shows them only where the bridge has the commands, so a browser, a phone and an older app show nothing new (`web/src/lib/open-with.ts`).

- **What the page says** is a session's id, one of `editor`, `terminal` and `files`, and for a file its path from the session's folder. The app asks the server for the folder and the programs chosen (`GET /api/desktop/sessions/:id/folder`), believes the answer only with its proof ([Security](#security)), and answers `{ok: true}` or `{ok: false, say}`, a sentence the page shows.
- **The programs** are those of a fixed list that are on this computer: by bundle id on a Mac, by command on Linux (on the PATH, and where Snap, Flatpak and JetBrains Toolbox put theirs). `editorProgram` and `terminalProgram` choose one; `auto`, or one that is not here, is the first found, and the page names it by the same rule. On Linux the first terminal is the desktop's own, `xdg-terminal-exec` or `x-terminal-emulator`.
- **How.** On a Mac NSWorkspace hands the folder to the program; two terminals that open no folder that way are started with it as an argument. On Linux the program is started without a shell, in the folder. The path is one word in either. Finder and the Linux file manager open a window on the folder, or show the file in its own. No permission is asked for.
- **A file** has to be in the session's folder with every link followed, and is given to the editor or shown, never opened by its type: a `.command` or an `.app` would run. The page offers it when the session's folder is its repository's, as a changed file's path starts there.

**What a session may ask for.** `vitrine system` asks for one of three named actions, or for one the person saved and marked for sessions, in place of `open`, `osascript` and `xdg-open`. The person decides, and the app then does it in its own process. Neither the server, the daemon nor the command opens anything.

| Action | With | Remembered for |
|---|---|---|
| `open-url` | A whole `http` or `https` address | Its host and port, exactly: `localhost:5173`, `github.com` (another port, or `http` on 80, is another) |
| `open-folder` | The session's own folder; `editor`, `terminal` or `files` | The place and the folder |
| `show-file` | A file inside that folder, every link followed; `files` or `editor` | The place and the folder |
| `run` | The name of a saved action and a value for each of its inputs ([below](#saved-actions)) | That action in its present text and with the files it names as they are, with any values |

There is no action for a keystroke or a click in another program, a password store, System Settings, `sudo`, the screen, another program's window or the clipboard, and none that runs a script a session wrote; the route answers an unknown name with 400. It is a better door, not a wall: a session has a shell, where Claude Code's own prompt is what stops `open`.

- **Asking.** `POST /api/system/agent/request` (`src/server/system-routes.ts`). The server finds the session by the process that asks and believes no id it is sent. Refused at once, with a sentence: Vitrine's own port under any host name and the names it answers to (a page there is the person's; an allowed address can still lead on to it, which nobody can tell beforehand, so no page of Vitrine's changes anything as it loads: [sessions.md](sessions.md), "What a session is refused"), an address with a user name, a hidden character, a file that leads out of the folder, a computer without the app, and a server, where nobody is at the screen. At most five of one session wait; the same thing asked again while it waits is the same request, and within an hour of a no it is refused.
- **Its states.** Waiting; allowed, once or remembered; denied; refused by Vitrine; taken back by its session; lapsed, 12 hours after it was asked or when its session ends. The command waits ten minutes (`--wait`) and ends with 0 done, 1 not done, 2 bad use, 3 no server, 4 still waiting; `vitrine system list`, `log <id>` and `cancel <id>` are about the session's own requests.
- **Answering.** The ask counts under "Needs you" and is one of the things that wait: To do, the panel, the home pane, the session's chat (`web/src/lib/system-asks.ts`, `features/system/`), the menu bar and a notification. **Allow once**, **Allow in this session**, **Allow in this project** (none for a session without a project) or **Don't allow**; a notification allows once only. There is no "everywhere". Only at this computer: a paired device sees that something waits and cannot answer it.
- **The allow list** (`system_rules`). A rule holds an action, the whole value in the table's last column and whom it is for, and is matched on all of them, never on a prefix. Whom it is for is where a session started (`session_starts`, `src/core/session-starts.ts`): the folder Vitrine started it in, or the first one Claude Code's live file had, written once, with the checkout around it. The folder of `open-folder` and `show-file` is that one too, with every link followed as it is asked and once more as the app takes the work; another folder there by then is refused. A project's rule holds for the sessions that started in that project's checkout or a worktree of it, and not for one that was given the project by name, moved there later, or started in another copy of the repository. It goes when it is removed (Settings, Desktop app, **What sessions may do here**) or after 30 days unused.
- **What presence changes** (`mayDo` in `src/core/system-requests.ts`; the server reads it itself, as the session asks and again as the app takes the work). `here`, `near` and `unknown`: what a rule covers opens, one a minute for a session, and the rest wait as ready to open; of saved actions six a minute run. `away`: it opens, and a saved action allowed once more than ten minutes ago waits for a new answer. `nobody`: refused. What no rule covers is asked in each case.
- **Doing it** (`system/work.rs`). The status route says only how many allowed requests wait (`work`). The app takes them one at a time with `POST /api/desktop/work/claim`, whose answer needs its proof ([Security](#security)); a claimed request is never handed out again, and the app does none twice. It reads the work into its own four actions, refuses a field, a place or an action it does not know, checks the address or the file once more, and says `done`, `failed` with a sentence or `not-here` (`POST /api/desktop/work/:id/outcome`). Two minutes without a word is a failure. While the app is closed what is allowed waits, and the command says so: the app says every 30 seconds that it runs.
- **The keyboard stays where it is.** On a Mac programs, the browser and Finder's windows are opened without being activated; Finder always comes forward to show a file, so the app hands the keyboard back. A program may still take it by itself. On Linux the desktop decides.
- **The record** (`system_requests`): every request, the refused ones and those a rule let through too, with when, what, why, who decided and what came of it. In Settings under the allow list, in the session's Activity and in `vitrine system list`. The newest 200 of each session stay, 2,000 in all, also when their session is removed.

<a id="saved-actions"></a>
**Saved actions.** A script or a command of the person's own under a name (`src/core/saved-actions.ts`, the table `system_actions`), written in Settings, Desktop app, **Actions**. The person runs it there; a session can ask for it only when they mark it for sessions.

| Kind | On | The text | Its inputs |
|---|---|---|---|
| `applescript` | Mac | The script | Arguments of `osascript`, read in `on run argv` |
| `jxa` | Mac | The script | The same, in `function run(argv)` |
| `shortcut` | Mac | A Shortcut's name | A file given with `-i`: the one input, or a dictionary (JSON) of several |
| `dbus` | Linux | One word to a line: `session` or `system`, the name, the path, the method, the values as `gdbus` writes them | A line that is only `{input}`, or `[{input}]` for a list with it, as a typed value |
| `command` | Both | One word to a line: the program, then its arguments; no shell, no quotes | A line that is only `{input}`, as one argument |

- **A value never becomes part of a text.** Up to three inputs, each a text, a whole number, yes or no, a path, or a path handed on as a `file://` address. The app gets the text and the values apart and hands them on apart: a script comes on standard input and its values after it, a D-Bus text is quoted whole, and an argument of a command cannot begin with `-`. An input that a shell, `awk` or the like would read as its program (after `sh -c`, `env -S`) is refused as the action is saved. A script can still misuse what it gets: hand a value to `do shell script` only through `quoted form of`. The editor and the card of a session's ask say "This script runs shell commands" of one that does.
- **How it runs** (`system/saved.rs`). In a program started by the app, one that is only a name looked for in the system's own folders first, at most 60 seconds, then stopped with what it started, unless that made a process group of its own. What a program that ended in time left running goes on. It has no input of the app's, an environment of what desktop programs need and nothing else (no token, no mark of a session), and its answer is cut at 64 KB. Files are 0600 in a folder of their own, gone after. The person's run goes to the app as a session's work does, with the proof, and shows its answer in Settings; the server keeps that in memory for ten minutes, and the action keeps when it last ran and the first 200 characters of how that ended. Under test the app writes down what it would run.
- **Where none runs.** With the app closed or missing, or on a server, Settings says so in one sentence and Run is off. The kinds of the other system can be kept but not run.
- **Test** runs the text as it stands in the editor, saved or not, with a made-up value for each input left empty.
- **For sessions,** off until the person turns it on. A session is told the names of those marked and what each takes (`vitrine system list`), never the kind or the text; `vitrine sql` inside a session refuses the table. It asks with `vitrine system run "<name>" --arg <input>=<value> --why "<line>"`, the person sees the name and every value, and the command prints what the action answered. A name that is not marked and one that does not exist get the same answer.
- **What is remembered holds for one text.** A rule holds the action and the SHA-256 of its kind, text and inputs. Changing one of these, unmarking or removing the action ends its rules and what still waits, and the claim compares the text once more. It holds the files that text names by their whole path too (`src/core/named-files.ts`: a command's program and arguments, the paths in a script), by what is in them, and one over 32 MB by its size and times: while such a file is another than it was, the session is asked about again. What a program loads or starts by itself, and what lies in a folder it is given, is not looked at. **Also while I am away** is a mark of its own: without it a remembered action waits until the person is back.
- **Never for a session:** a command whose program is only a name, or is looked up by `env`, as another program of that name could be found first (the app refuses it too); an action whose text types or clicks in other programs (`keystroke`, `key code`, System Events' `click`, `xdotool` and the like), names a password store, System Settings or administrator's rights, or runs a text made only as it runs (`run script`, `eval`); one with inputs that runs shell commands (`do shell script`, `doShellScript`) and has no `quoted form of`. It cannot be marked, and the app refuses what types or clicks once more. The person runs it all the same. This reads words, so it stops an oversight and not somebody who writes around it; and nobody can read what a Shortcut does from its name.
- **macOS asks** the first time one controls another program: "Vitrine wants to control Finder". The app has the entitlement for Apple Events and a sentence for that question; a refusal is answered with where to change it (System Settings, Privacy & Security, Automation). The app is signed on this computer with no certificate, so macOS takes a rebuilt one for another program and asks again after an update that rebuilt it. On Linux nothing asks.
- **Examples** (`src/shared/saved-actions.ts`) are shown for this computer's system and open in the editor. None is on the list until it is saved.

A routine has no step that runs one: the session a routine starts asks like any other.

**Quick capture.** A second small window over the others with one box (`/capture`, `web/src/features/capture/`), by the shortcut in `captureShortcut` (Ctrl+Option+N unless changed), "Quick capture" in the menu bar's menu or `vitrine://capture`. It shows, hides and gives the keyboard back by the panel's rules, and the shortcut follows the same rule for its keys; a write that would give both the same is refused, and where both have the same all the same the panel keeps it.

- **Where it sends.** The Master while it is on, or a new session in one of the folders used lately, by the routes their own pages use. `captureTarget` says which is chosen first; a new session's folder is the one a prompt went to last. Enter sends, Shift+Enter is a new line, Escape hides. Once sent the window hides; when it could not be sent the text and the reason stay. A text not sent stays in the web view's own storage.
- **It reads nothing.** Neither the selection, the clipboard nor what is in front; the person pastes. A saved action can fetch such a thing when they run it.
- **The window** is made the first time it is wanted, as a web view takes memory. Its page may call `hide_capture` and nothing else, and loads no other page. A server without the page names no shortcut, and the app then has neither shortcut nor menu row.

**Dropped files.** A web view gives a page a dropped file's content and never its path. So the app takes the drop itself (`drops.rs`), says on the page's window where files are dragged (`vitrine-dragging`) and dropped (`vitrine-dropped`), two numbers each, and the page under it asks: `dropped_files` gives the names and paths of the last drop, once and for a minute, and `read_dropped` the content of one file of it, up to the 10 MB a chat takes. `web/src/hooks/use-app-drop.ts` is the page's side.

- **On a chat's message box** (`web/src/lib/drops.ts`) a file of the session's folder becomes its path, as the @ menu writes one, any other a copy as in a browser; a picture is always a copy, a folder and a file over 10 MB always a path. The note that says so has a button for the other way.
- **On a terminal** the paths are pasted, in quotes when a shell would read anything in them, with no Enter. A name with a control character, a line's end among them, is not typed.
- **What is lost by it:** text and pictures dragged out of another program's page, which are no file here, do not reach the page in the app. Pasting them works.

**Starting at login.** With `openAtLogin` the app writes one file of its own (`login.rs`): `~/Library/LaunchAgents/app.vitrine.desktop.plist`, or `~/.config/autostart/app.vitrine.desktop.desktop`. It compares the setting with what is there at each look at the server, and asks for it once more with a proof before it changes anything. The file counts from the next login; nothing is loaded or stopped now. One the person turned off with the desktop's own tool stays as it is, and one that starts the app from where it was before is replaced. The app has to run once after the setting changes. It starts with `--hidden`: no window, and on a Mac the keyboard stays where it is. Without an item in the menu bar the window shows after all.

**Links.** Another program can open four, by the scheme the app's bundle or menu entry registers:

| Link | Shows |
|---|---|
| `vitrine://open` | The window |
| `vitrine://panel` | The panel |
| `vitrine://capture` | Quick capture's box, with no text from the link |
| `vitrine://sessions/<id>` | That session's record (`/s/<id>`), by its Claude session id. It wakes nothing |

Anything else, or one of these with something hanging on it, is dropped (`link` in `rules.rs`). On Linux a link starts the app a second time, which hands it to the first.

**The window.** It keeps its size and place. Closing it hides it; the app and its menu bar item stay. The menu, a second launch and, on a Mac, a click in the Dock bring it back. Quitting, from the menu or with ⌘Q, ends the app and nothing else. On a Mac the View menu has Reload (⌘R), Back (⌘[) and Forward (⌘]); Reload shows the own page when the server is gone.

**Links and files.**

| What | Goes |
|---|---|
| A page of this Vitrine, also when a link asks for a new window | In the main window, in place |
| What a session wrote and the server hands out (`/files/`, `/api/`) | The default browser: it is no page of Vitrine's, and in the main window it would stand where the app's own page does |
| Another site (`http`, `https`), `mailto:` | The default browser or mail program |
| Any other scheme in a page (`file:`, `ssh:`, `vitrine:`) | Nowhere |
| A download | Your Downloads folder, numbered when the name is taken; `~/Downloads` on a Linux desktop that names none |
| A file dropped on the window | The chat or the terminal under it ("Dropped files") |

The web view asks about every load, a frame's too, and does not say which it is. So a load from another site is always refused, and only a new window's request reaches the browser. On a Mac a link with `target=_blank` first asks to load like any other, so `start.js` turns a click on a link to another site into `window.open`, once the page's own handlers have run. On Linux it leaves out only a link that names a target, for which WebKitGTK asks for the new window itself. A session's own HTML page that shows a frame from another site, or a link in one, stays empty in the app; open that page in a browser.

## Linux

On Debian or Ubuntu, with Rust from rustup (the distribution's own is often too old):

```sh
sudo apt install build-essential libwebkit2gtk-4.1-dev libayatana-appindicator3-dev
```

That is all the build needs; Tauri's own list for Linux (https://v2.tauri.app/start/prerequisites/, which has the other distributions too) names more, for things this app does not use. To open `vitrine://` links the desktop needs `xdg-utils`.

- **The keyboard.** A window that comes up there asks for it past the window library (`take_keyboard` in `main.rs`). The library drops the request for a window it has not shown yet, and dates the others by the app's last key, which a window manager that guards the focus refuses.
- **The shortcut on X11.** X11 takes the keyboard from the window in front to deliver a global shortcut's keys. Pressed over the panel they first hide it as a click elsewhere does, and the shortcut that follows within 0.3 seconds is left out, or it would show the panel again (`hidden_by_these_keys` in `rules.rs`).
- **The menu entry.** The program's path has no quotes around it unless it needs them: outside GNOME and KDE `xdg-open` reads the entry itself and takes them for a part of the name.
- **No tray.** The app cannot tell whether a desktop shows its icon. Closing the window hides it all the same, and launching the app again brings it back.

Tried on Ubuntu 24.04 (arm64) in a container, on X11 without a graphics card (Xvfb), under Openbox and Metacity: the build and the install, the page and the panel as drawn, the shortcut, links, clicks and downloads, a second launch, the server going up while the app waits, and the tray item over D-Bus with a stand-in for the desktop's side. Nothing had to be set for it to draw. On Wayland only that it starts, loads both pages, shows and hides the panel and follows links (Weston without a screen). Not tried: a real desktop's tray (GNOME needs its AppIndicator extension), who gets the keyboard on Wayland, a graphics card's drivers, x86. With some drivers WebKitGTK is known to leave a window empty; starting the app with `WEBKIT_DISABLE_DMABUF_RENDERER=1` is the usual way round it.

## Security

1. **A session cannot start it.** With Claude Code's marks in its environment (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`) the app says one sentence and ends. On a Mac the page's requests come from the system's web process, not from the app, so the server cannot tell who started the app and takes the page for the owner's. This stops an agent led astray, not a program that means harm.
2. **One argument, and it does less.** `--hidden` starts the app without its window. A second launch shows the window, or hands over the `vitrine://` link it was given.
3. **A link shows and never does.** It carries no text, answer or folder, and a session's leads to its record, not to the page that would wake it.
4. **The app tells the server four things and no others** (`Word` in `service.rs`, and the claim in `system/work.rs`): whether it sends the notifications, the button pressed on one, that it takes a piece of allowed work, and what came of it, with what a saved action answered. These routes are the owner's at this computer: refused to a session, a paired device and a caller from outside, with the board access token too. Every other answer, every prompt and setting goes through the page.
5. **One origin.** The windows load this install's address and no other, and only on this computer; each of the two small windows loads its one page of it. No page can lead it to the app's own page either; only the app shows that one.
6. **The server's page can ask the app a few things, by name: in the panel and in quick capture to hide it; in the main window for a folder, about the app's notifications, to open a session's folder or file, and what was dropped.** `capabilities/local.json` names the app's own page and has no `remote`, and the commands `start_service` and `retry` need its permission. `hide_panel`, `hide_capture`, `choose_folder`, `notices_state`, `ask_notices`, `programs`, `open_session_folder`, `show_session_file`, `dropped_files` and `read_dropped` are each allowed at run time to their one window on this install's exact origin, and look at both again themselves. The origin alone is not enough: a page a session stored has it too (`/files/…`). So the main window's commands answer only a page of Vitrine's own, by the path of what the window loaded and of where it says it is (`shows_install` in `rules.rs`), and `start.js` gives a page the server sandboxed no way to ask. None takes a program, a script, an address or a whole path, and none does anything the person did not ask for: the folder is the one they chose in the system's dialog, and the page can do no more with it than with a path typed; the system's question comes only while the window has the keyboard, and the person answers it; a program opens only while the window has the keyboard, one at a time and once a second; a drop is told once, and only what the person dropped can be read.
7. **Neither small window ever appears by itself,** and a shortcut does nothing but show and hide its own. What can be pressed in it, and when, is its page's rule.
8. **A notification answers only what it shows, and only where the press is the person's.** On Linux none answers anything. On a Mac Allow and Deny stand on one only when all that is asked is in it, the server checks that text once more against what is asked at that moment, and markup in it is escaped where a desktop reads any. It holds no more than the pages show; **Hide what a session asks** leaves the session's title alone.
9. **What the app acts on is proven.** A session's folder, the programs chosen, a piece of allowed work, a saved action's text among it, and the setting for the login count only with an HMAC-SHA256 over a number the app made up for that one request, the path asked for and the answer, with the key in `<data>/desktop/key` (0600, made by the server; `install.json` says where the data folder is). Without it nothing opens and nothing is written. These routes are the owner's at this computer, as those of rule 4 are.
10. **A session only asks.** It can ask, read its own requests and take one back. Allowing, remembering, the list of rules, removing one, the claim and the outcome are `owner` rows (`src/server/owner-table.ts`) and, but for reading what waits, on the Mac-only list. `vitrine sql` reads both tables inside a session and writes neither; that of the saved actions it does not read there. Writing, reading, trying and running a saved action are `owner` rows and on the Mac-only list too. Any process of your account can write the store's file, as it can everywhere else.
11. **No remote control.** The app removes `TAURI_WEBVIEW_AUTOMATION` and `WEBKIT_INSPECTOR_SERVER` from its environment before there is a window, and a release build has no developer tools.

What stays open, as in a browser: while the server is down, another program of your account can take its port and draw a false page. Rules 6 and 9 are why such a page gains no power over the machine. A program that means harm and runs as you can read the key, and needs no Vitrine to open a folder.

## Work on it

`cargo build` and `tauri build` are heavy commands (docs/slot.md): one at a time.

```sh
cd desktop && bun install                       # the pinned Tauri command
CARGO_BUILD_JOBS=2 nice bun run build:debug     # src-tauri/target/debug/vitrine-desktop
cd src-tauri && cargo test && cargo clippy && cargo fmt --check
```

A debug build has an identifier of its own (`app.vitrine.desktop.debug`), so it never meets the installed app's window or settings. It alone reads three variables; a release build looks at none (`switches` in `rules.rs`, with its test):

| Variable | Does |
|---|---|
| `VITRINE_DESKTOP_URL` | The address to open, on this computer only: the e2e server's, never your own Vitrine's, since the page would act there as you |
| `VITRINE_DESKTOP_DATA` | That server's data folder, for the key; without it nothing opens and no entry for the login is written |
| `VITRINE_DESKTOP_TEST=1` | Starts inside a session and prints a line for the address, the status, each page load and title, each refused load and a second launch. It opens no browser, saves no download and starts no service. Further lines: the menu as one line of JSON each time it is made again, what a click in it does, the shortcut wanted and whether it was registered or refused each time that changes, each link with its verdict, and the panel shown or hidden and why |

Under test no notification reaches the system: each is a line, `notice` and it as JSON, or `notice gone` and its key, and the app may notify once its page has pressed **Turn on**. No folder dialog opens either: `choose_folder` answers what the last line `folder <path>` or `folder none` on standard input said, and prints it. No program opens: each is a line, `would open` and the path and the program as JSON, and `vscode`, `zed` and `terminal` count as the ones here; one a session asked for says `quietly` too, and `work done told true` follows it. The entry for the login goes to a temporary folder, which the line `login entry` names. Other lines are orders for what needs a person's hands: `panel` (as the shortcut), `menu <row>` (a click on that row of the JSON line), `link <address>`, `choose` (the main window's page asks for a folder and shows the answer as its title), `notices` (it presses **Turn on**, and shows the answer the same way), `programs`, `open editor <session>` (or `terminal`, `files`) and `show editor <session> <file>` (or `files`), the same, `drop <x> <y> <path>` (a file dropped there on the page), `press allow`, `press deny`, `press open` and `press away` (on the last notification), `close` (the window's close button) and `quit` (`order` in `rules.rs`). A release build holds none of it.

By hand on a Mac, after a change to the window: a link to another site opens in the browser; a terminal draws, scrolls and takes keys; copy and paste work with ⌘C and ⌘V; a file dropped on a chat attaches, one of the session's folder becomes its path, and one dropped on a terminal is typed; each editor and terminal opens a session's folder, one with a space and a quote in its name too; the microphone button asks and words arrive; closing, the Dock and a second launch bring back the same window; quitting leaves the sessions running. The menu bar icon reads well on a light and a dark menu bar; the shortcut shows the panel over another program and, pressed again, gives that program the keyboard back; Escape and a click elsewhere hide it; `open vitrine://panel` finds the installed app. A combination pressed in Settings, Desktop app, shows the panel within 15 seconds and the old one no longer does; **Choose…** in New session opens the folder dialog over the window, and a folder chosen fills the field. `vitrine system open-url`, `open-folder` and `show-file` from a session: the ask shows in the panel and as a notification, what is allowed opens behind the program in front, and the keyboard stays there.

## Not there yet

An app built elsewhere for a machine without Rust, the panel over another program's full-screen window on a Mac, an updater, Windows. CI does not build the app.
