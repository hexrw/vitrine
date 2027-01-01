# Changelog

What changed in Vitrine, for the person who installs or updates it. How to update: [Update](README.md#update). Which version you have: `vitrine --version`.

## Unreleased

- Vitrine has a licence: source available, free for non-commercial use ([PolyForm Noncommercial 1.0.0](LICENSE)). Faults and ideas go to the repository's issues on GitHub.
- **The guide has a page for each thing you can do**, and "I want to …" lists them, each line leading to the steps. New are: Vitrine away from home, moving a session to another computer, leaving a session to work alone, keeping costs down, getting going again when something is stuck, every keyboard shortcut, and what the commands do that you see sessions run. The README is shorter and leads there.
- **The guide is on the web**, at https://vitrine.hexrw.com, with a search, beside this changelog. It is the same guide the app shows.
- **A new look for the whole app.** State is a mark on every line: an orange diamond waits on you, green works, red failed; "Idle" is no longer written. Pages have one 40 px bar, the pages' icons stand in a rail that never folds, and Cmd+B folds the sessions list only. Type is the system's own on Apple devices and IBM Plex elsewhere, bundled with the app.
- **The Map: all your sessions as one picture.** **Map** in the sidebar, under Sessions (or G then W), shows every session at a place of its own, those of a team, a project or a linked computer together. From far each is a coloured tile, and what waits for you stands out; closer it is a card that says what it asks or does. Lines show who started whom and who changes the same files. Zoom with a pinch or the wheel, find a session with `/`, go round those that wait with `W`, and right-click for the same menu as in the list. From near a session shows its chat or its terminal as it goes on, with a box to write to it and **Answer…** for what it asks. Choose several with X or Shift and send all of them one message. It stays quick with hundreds of sessions. Everything keeps its place, and you can choose it: drag a session among its own or a region by its name, or use ⌥ and the arrows; **Tidy up** under **Show** lays all out anew, with **Undo**. A small map in the corner shows where you are. On a phone the Map is under **More**: a tap shows one session with its chat, the message box and **Answer…**. It stays quick with hundreds of sessions.
- **The Sessions list is made of cards**, one a session, set apart, each with its icon and a very light background in the icon's colour. The state's mark stands at the right with the age, and what asks you something wears an orange edge. On a phone the cards are larger, and the list opens with its name.
- **A session's menu is shorter.** What you need now and then is under **More** in it: **Change icon…**, **New session here** and **Choose**; in Advanced mode **Remind me…** and **Make a routine from this…** too. How it goes on with nobody there is under **On its own**: **Carry on after a limit**, **Make long-living…** or **Make short-living**, and in Advanced mode **Accept prompts by itself** and **Decline prompts while I am away**.
- **Menus open in place.** They fade in without growing, so a quick click meets the row under the pointer, and a submenu you opened no longer closes by itself.
- **Everything, Projects, Usage, Search, Skills and the other list pages** stand on the same grey as the Sessions list: sessions and projects are cards in their icon's colour, the rest is rows in rounded groups. On a phone each opens with its name, large.
- **Commands no session runs.** A short list Vitrine refuses in every permission mode, Bypass included: erasing a disk, removing your home folder or everything, a fork bomb, turning the firewall or System Integrity Protection off, running a download as root. Settings, **Permission prompts**, **Never run** has the list, with a field to try a command. Run `vitrine hooks install` once after the update if you update by hand; the installer does it.
- **You are told again of what you did not answer.** A question or a permission prompt still open after 15 minutes is told once more and a last time after 4 hours, not while you are at the computer with it on the screen. Settings, **Sessions**, **Questions** has the times; 0 turns either off.
- **Prompts can be declined while you are away**, so a session goes on with what needs no permission. Off until you turn it on in Settings, **Permission prompts**. The Inbox says what was declined, and **Allow it now and tell the session** lets that one command run after all.
- **Notifications look like the session they come from:** its icon on its colour, its title, the kind and the project, and what it asks or said last. In the desktop app on a Mac they have buttons: **Allow once** and **Deny**, the choices of a question, or **Reply** with a field. Those of a session stack, a newer one takes the older one's place, and each comes once, by the app, an open page or Vitrine's server. Settings has a group **Notifications**: each kind on or off (limits, routines, reminders and more can be told too), a sound, how much one says, and **Send a test notification**. Update the desktop app as well for the picture and the buttons.
- **Notifications on the iPhone while the app is open.** Turn on **Notifications in this app** in the app's **Settings**, **Notifications**; the phone asks you once. They look like the session they come from, a tap opens it, and one you answered on the Mac goes from the phone. They come while the app is open and for a few moments after you leave it, not once it is closed. The app has to be built and installed anew for it.
- **The session daemon restarts when nothing works.** An update leaves the part that runs your sessions as it was, so what is new in it waits for a restart. Ask for it once, in Settings, **Sessions**, **Restart the session daemon**, or with `vitrine daemon restart --when-idle`: it goes after a minute in which no session works, waits on you or has anything unsent, and the page says what it waits for. The Inbox says when it was done. A session may ask too; you see who did, with Cancel.
- **A session can no longer stop the session daemon at once**, which ended the turns of all the others: `vitrine session daemon --stop` inside a session is refused and names `vitrine daemon restart --when-idle`. In a terminal of your own it works as before.
- The chat reads as a transcript in one column: your prompts are bands, tool calls are single lines, diffs stand open. `[` and `]` jump between your prompts.
- **To do, Inbox, Routines and Improvements** are each a list with the chosen line's detail beside it, with the same keys: `j` and `k` move, Enter opens or answers, `e` closes, `z` undoes, `/` finds, `.` opens the line's menu. Their lines stand in rounded groups, each led by the icon of the session or the project it is about; on a phone these pages open with their name.
- To do: every close offers Undo; **Later** puts an item away until a time; a question the session already proposed an answer to takes it in one press; reminders that came due, routines that wait for a decision and improvements to decide are listed and counted with the rest.
- **Change an answer you gave.** A session's page lists what you answered it, and **Change answer** there, under the answered card in the chat and in To do's Closed view opens the question again with your first answer in it. The session is told that you changed your mind, with both answers and your reason. What it did on the first answer stays done until it redoes it. A sleeping session hears it with your next prompt, or at once when you choose to wake it. `vitrine answers` lists the answers of a session, and the Master can find one and propose another.
- **A late answer still lands well.** A session that asked you hours ago may have been compacted, have slept, or have gone on with its default. Your answer now brings it the whole question, the note it left for itself and what it did since, and it says what changing costs before it follows you. The question shows you all of that before you answer. A session can say that it went on without you: its question then leaves Needs you and stands on To do under **Answer when you can: the session went on**. For sessions: `--remember` on `vitrine question` (and in `ask_owner`), `vitrine question q7 remember "..."` and `vitrine question q7 went-on "..."`.
- Inbox: a notice is acted on in place; housekeeping kinds stay listed and no longer count as unread; notices whose matter is over mark themselves read; dismissed notices can be found again; a session that worked ten minutes or more and that you have not looked at raises a notice; one session can be muted.
- Routines: a run says what it found, on its line and in History; a routine can tell you only when there is something to say; each can have its own permission mode (never Bypass), model and effort; the next five times show, the next one can be skipped, and a new routine whose time passed while the computer slept runs once, late; starters and Duplicate; sessions of runs past the last ten are archived, and Delete and Decline offer Undo.
- **A routine can look before it starts a session.** Give it a command under **Start only if this command says so**: with nothing to do no session starts and nothing is spent, and with something to do the session is given what the command printed. **Try it now** shows its exit and its output. Only you set one; one a session proposes is shown to you whole before you accept it.
- Routines: a run can say that its task failed (`vitrine routine result failed "why"`) and no longer counts as done, nor does one an API error ended. What passes by itself, such as a network error or a plan limit, is tried once more and not counted; what cannot pass, such as a folder that is gone or an expired login, pauses the routine at once and says why.
- Routines: **Last day** and **At most, runs** end a routine by itself. It is then **Finished**, and you are told once.
- A session's Overview and Activity are groups of rows on a grey ground; the index beside the Overview reads as a sidebar, with the chosen entry filled.
- The command palette and the session switcher show a session as its card, with the icon and colour it has in the Sessions list.
- The session switcher (Cmd+O) takes what you type also when it was opened before its list had loaded.
- New session: Enter in the prompt starts the session, Shift+Enter adds a line. Under the prompt stand the project, where, the model, the permissions and the ticket, a row for each with what is set at its right; what a choice needs opens under its row.
- Settings shows one group at a time, with a search over its index and a list of what you changed. Its settings stand in cards on a grey page, as in the system's own settings.
- The message box is one rounded field with its buttons inside it, and the chat is read at a larger size.
- In a window half a screen wide the message box gives its whole width to what you write: its buttons stand in a row under the text, and the model's name shortens there. The Activity panel opens over the chat where the two would not fit side by side. The sessions list starts folded there until you unfold it yourself; its dropdown leads to every session.
- On a phone, Back names the page it leads to, the Sessions list stays where you left it, and a menu's sheet has its actions in cards with **Cancel** under them. **More** leads to the open session's menu too.
- Cmd+Enter no longer allows a long command in the instant its end comes into view.
- **One line to install Vitrine, from the first release with a finished program on:** `curl -fsSL https://raw.githubusercontent.com/hexrw/vitrine/main/get.sh | sh`. It needs no Bun, no git and no build, asks one question, and run again it updates. There is no such release yet; until then install from a clone as before ([From a release](README.md#from-a-release)).
- `vitrine doctor` says which kind of install yours is, a checkout at its commit or a release with its version, and `./install.sh --plan` says the same before it lists what it would change.
- **Keep this Mac awake only while it is worth it.** **While sessions work** now also counts routines that run and wake-ups due within 5 minutes, and lets go 5 minutes after the last of them. Under it you set how far it may go: on battery too, down to 20 % of charge, for some hours or until a time, and whether long-living sessions that are about to go on count (until now they did; they no longer do unless you turn that on). A line says what it does and why, an "i" explains it, and `vitrine doctor` says the same.
- **The Inbox tells you when the Mac slept during work:** from when to when, how many sessions stood still, and why it could.
- **Keep awake in a session's menu** says what it does, and that it is not the Mac's own sleep.
- **A session is short-living or long-living, and you see which.** New session, a session's page and its menu offer the two with what each means; short-living stays the default. A long-living session has a gold edge and a small loop beside its title wherever its card is, and the Sessions list can show those alone. In a terminal: `vitrine session list --long` or `--short`, and `vitrine session mode short` for what was `normal`, which still works.
- **Linked computers.** Two computers that each run Vitrine, a laptop and a server say, can see each other's sessions. Settings, **Computers**, makes a code on one of them; you type it there on the other. Each session of a linked computer is then a line in the Sessions list, under that computer's name, and opens on its own computer in a new tab; the list's Filters can show one computer's alone. When a computer cannot be reached, its sessions stay listed with the time they were last seen.
- Each computer decides what a linked one may do on it. **Look** shows its sessions, **Work** also prompts and answers them, **Host** also starts, removes and receives them. A link starts at Look; Settings, **Computers**, **What it may do here** changes it.
- Linked computers tell each other what waits for you. Where each lets the other Work, your own arrangements are the same on both: your settings that belong to you and not to the computer, your saved prompts, and the groups of the Sessions list; and when a session needs you, only the computer you are at notifies you. **End the link** in Settings stops all of it at once, on both.
- `vitrine session move` takes a session to a linked computer whole: its conversation, the work in its folder and its page. It stops here, starts there under the same id, and this computer keeps a note of where it went. Add `--plan` to see first what would go. Only you can move a session, no session can. The page has no dialog for it yet.
- The desktop app notifies you when a session needs you, with **Allow** and **Deny** on the notification when it asks to run a command, open an address or read a file. Settings, **Desktop app**, turns the buttons off or hides what is asked.
- In the desktop app a session's menu opens its folder in your editor, your terminal or your file manager, and the app can start when you log in. Settings, **Desktop app**, has the programs and the switch.
- **Drag a file to another session.** Rest it on the session in the list for a moment and the session opens, so you can drop the file on its message box. Drop it right on the session in the list and it is attached there without opening it, with **Undo**. In a browser and in the desktop app.
- A session can ask to open a page, its folder or a file of it on your screen (`vitrine system`), and you decide: once, for that session or for its project. The desktop app then opens it behind the program you are in. Settings, **Desktop app**, lists what sessions may do here, each line with **Remove**, and what they asked for. The next install adds one line about it to what sessions are told, and an allow rule for the command, which itself opens nothing.
- Save actions of your own and run them from Settings, **Desktop app**, **Actions**: an AppleScript, a JavaScript for Automation or a Shortcut on a Mac, a D-Bus call on Linux, a command on both, each with up to three inputs. A session can ask for one by its name (`vitrine system run`) only when you allow that on it, and never sees its text. macOS asks once per program whether Vitrine may control it, and again after an update that rebuilt the app.
- Your saved actions run from more places. In the desktop app the palette (Cmd+K) lists them under Actions, and the menu bar item has the first five. One with inputs asks for them first.
- A session can hand you an action it wrote (`vitrine system propose`). To do shows all of its text with **Save** and **Dismiss**. Save runs nothing, and the action is yours alone until you let sessions ask for it.
- In the desktop app a file dropped on a chat is added as its path when it is in the session's folder, with a button that attaches a copy instead. A file dropped on a terminal types its path. Text and pictures dragged from other programs work as before.
- In the desktop app **+** beside the message box has **Attach a picture of a window**. You choose the window in the system's own picker, and a Mac does not ask for the Screen Recording permission. Sessions cannot ask for one.
- Only the desktop app itself can take what you allowed a session to do and say what came of it. A session can no longer download the whole store from the board, and no longer sees what other sessions ask the desktop app for.
- **A session can wait for something to happen, with no model running.** In place of guessing a time, it waits for a pull request's checks, its merge or a comment, a CI run, a file, another of your sessions, or a command that succeeds. Its line in the Sessions list says what it waits for and until when, and its page has the last look and a Cancel. Every wait has a last moment; if nothing has happened by then, the session is woken anyway and your Inbox says so. The commands are `vitrine wake --when-pr`, `--when-run`, `--when-file`, `--when-session` and `vitrine wake-check`.
- **Teams.** Put sessions that work on one goal in a team, with one of them as its lead. The team stands first in the Sessions list, and its page says what each session was asked, what it says of its own work and which one is blocked. Make one from a row's menu, a group's menu, New session or the palette, or ask the Master. A session may make a team of the sessions it started; your Inbox says so, with **Undo**. Being in a team lets no session do anything to another. Settings, **Sessions**, **Teams**.
- **A team's sessions write to each other.** A lead gives its members tasks, and a member's “blocked” or “done” reaches the lead by itself. You write to one, to the lead or to all of them from the team's page. Vitrine types each message, says whom it is from and that it is not you, and lists them on the page. One that sleeps is not woken for it, unless you choose to.
- **Pause a team, and give it a budget.** Paused, nothing starts by itself in its sessions. A budget for the day pauses it when it is used up. The team's page shows what it costs, and stops or archives all its sessions. The Master can propose to pause it, interrupt it or archive its sessions, each as a card.
- **A long-living session's step can wait for a teammate.** It goes on with that step once the teammate says its task is done.
- **A session can write to the Master.** `vitrine master tell` leaves it a message it reads at its next turn; `vitrine master ask` gets one answer about what your other sessions work on: titles, projects, goals, decisions, branches and changed files, never what was said in them or what you told the Master. The Master does nothing because a session asked: work for a new session comes to you as a card. Every message and answer stands in the Master's chat. It is on by default; an answer is a model call, at most 3 an hour for a session, 20 a day in all and a third of the Master's daily limit. Settings, **Master**, **Sessions may write to the master** turns it off. The next install adds one line about it to the instructions your sessions read.
- **Every Claude subscription on one screen.** **Plan limits**, a page under Usage, says in a word whether you can use each subscription now: fine, ahead of pace, nearly spent, spent until a time, reset, or an old reading. When one is spent, the page begins with the one to use now and when the other is back. Under it are its 5-hour window and its week with their resets. If you switch between subscriptions with an account switcher Vitrine knows, they all show without any setup; Settings, **Usage**, **Show every subscription an account switcher knows** turns that off. `vitrine limits` prints the same in a terminal, and the Inbox's warning opens the page. The Usage page keeps one line that leads there.
- **When a plan limit runs out.** The Plan limits page says of each window when it is spent at this rate or that it lasts to the reset, marks where an even use would stand, and says the same for all your accounts together. `vitrine usage` prints it, and a session is told in one line when use runs ahead (Settings, **Usage**, turns that off).
- **The last part of the 5-hour window stays yours.** Once 85% of it is used on every account, routines, wake-ups and sessions that other sessions start wait for the reset and run then. The Inbox says so once. What you start yourself never waits. Settings, **Scheduling**, has the share; 0 turns it off.
- **Carry on after a limit.** A session that a plan limit stopped can be told once to go on, a minute after the reset: turn it on in the session's menu under **On its own**, when you start it, or for all sessions in Settings, **Scheduling** (off by default). Its row says when it goes on, with a way to cancel.
- Quick capture: Ctrl+Option+N (Ctrl+Alt+N on Linux) opens a small box over any program while the desktop app runs. Type a prompt, press Enter, and it goes to the Master or to a new session in a folder you used lately. Settings, **Desktop app**, has its shortcut and where it sends first.
- The Ansible role installs a server without a screen: `vitrine_kind: server`, lingering, and a nightly backup when you ask for one. The steps, from a shell alone, are in `ansible/README.md`.
- `vitrine backup --into <folder> --keep 7` names the archive itself and keeps only the newest ones there.
- On Linux the install and `vitrine doctor` say when Vitrine would stop as you log out (lingering is off), with the one command that keeps it running.
- Once a month Vitrine has Claude Code audit what it is told on this computer, your instructions and skills and those of the three projects you use most, and lists what is outdated, contradictory or points at nothing under Improvements. It changes nothing, and it is on by default: it uses your Claude usage, usually a dollar or two, within the reviewer's spending settings. **Audit now** on the Reviewer view starts one; **Prompt audit** in Settings, Improvements, turns it off.
- What the `vitrine` command prints reaches a program that reads it through a pipe whole. Before, output past 64 KB could be cut, so `vitrine settings --json | jq` sometimes failed.
- An update that changes only the version builds the desktop app again. Before, the app kept the old version until something under `desktop/` changed.
- The first screen speaks to somebody new: it names herdr only where it is installed, offers your last 30 days of sessions (`vitrine import-history`), says when Claude Code is missing before you start anything, and shows on a phone too.
- New session takes a folder's path typed right into the **Project** list, opens on that field while no project is chosen, and says what **Start session** waits for.
- **Show the terminal**, the views' switch and T give the terminal the keys at once, so Claude Code's question about trusting a folder can be answered from the keyboard. Ctrl+\ gives them back to the page.
- To do lists the sessions that ask before Claude has started, which its count already held, and says how it fills before a first item.
- In the simple view, **Search settings** names the groups only Advanced mode has, and **Sessions** shows the few settings a newcomer looks for, the rest behind **More in Advanced mode**.
- For a first visit: the guide's Start here opens with your first ten minutes in six steps, the README's top is the requirements, what changes on your machine and one command, and an install, or a dry run of it, ends with the way on.
- `vitrine doctor` starts with a verdict: whether Vitrine works, and which of its lines to look at. The timings it printed are behind `--timings`. `vitrine --help` starts with the commands a person runs first.
- Usage, the Inbox, Everything and the helper say on a new install what will show there, or offer a newcomer's questions. While Tailscale is missing, Settings, Remote access, numbers every step to your phone.
- When a session writes down that you checked its work, its page now says so as the session's report: "The session says you checked it: looks right". It counts as your check once you press **Confirm** there, and until then the session stays under Waiting for your check. **That is not what I said** takes the report back and tells the session. Checks that sessions wrote down before this update read as reports too; nothing is deleted.
- **Heavy slot: test files that start servers.** A repository can list them in `.vitrine/heavy-tests.txt`, one path a line, and a session's run of one takes the slot as a dev server does.
- `vitrine --help` lists `system propose` with the other `system` commands; it stood above everything else.
- On a Mac the `vitrine` program carries a valid signature. The build left one that no longer fitted the file, and macOS may kill such a program as it starts.
- What `vitrine session move` and the server say when a session may not move one no longer names a menu entry that does not exist.
- **Vitrine knows how loaded this machine is**: fine, strained or critical, from the load per performance core, the system's word on memory and a swap that grows. The foot of the sidebar shows a mark only when it is not fine; **Storage and backup** has the numbers, the last hour and the three busiest programs that sessions started, and `vitrine presence` says it too.
- **Nothing starts by itself while the machine is critical.** Routines, wake-ups, sessions that sessions or the Master start and the heavy slot for a new session wait, and run once it has room; your Inbox says so once. What you start yourself is never held: New session tells you on a line and starts. Settings, **This machine’s load**, turns it off and sets the lines.
- Sessions that other sessions, routines and the Master started: at most 6 run at once, and 3 for each of them. One more is refused with the reason. Settings has both numbers, and a cap for all sessions, yours too, which is off.
- Before a heavy command Claude reads when the machine is strained and what to do about it, and `vitrine slot status` says how loaded it is.
- **What one long-living session learned reaches the others of its project.** **Share with the project** in a lesson's menu gives it to them at their next start, with whose it is and what shows it. When it shows itself there too it is counted again, and when it does not hold there the lesson says so and why. Only you share: a session may ask, and Vitrine asks once when a lesson came up a third time. Both wait in To do.
- **A routine can remember.** With **Keep a memory between runs** each run starts with what the earlier ones learned and where the last one left off. The routine's page shows it, with **Undo** for the last change. Off until you switch it on.
- **A long-living session no longer runs into a compaction unprepared.** When it was reminded to compact and did not, Vitrine asks for its handoff and compacts it at a quiet moment. When Claude Code compacts by itself, the summary keeps what the session is for, your words and the steps left. Run `vitrine hooks install` once after the update if you update by hand; the installer does it.
- **Long-living sessions.** For work of days or weeks, a session can keep a memory of its own that comes back to it after every compaction and after `/clear`: what it is for and your words exactly, what it learned about its own work, and where the work stands. Switch it on in New session's Start options, in a session's menu, or for every new session in Settings, **Sessions**; it is off until you do. The **Memory** block on the session's page shows and edits all of it. Only you change what it is for: a session proposes, and To do has **Keep** and **Drop**. While it has steps left (**Next**, over the Memory block, or `vitrine next`) it goes on by itself when you are not there, at most once in ten minutes and within a budget a day; it waits while you write or type, and when it stops the Inbox says once why. It does not merge, deploy, force-push, delete or write to people with nobody there until you allow each on its page. **Pause** holds one, **Pause all long-living** all of them, from your phone too. When something went wrong it looks back on its work and writes at most three lessons, each about something Vitrine recorded: your corrections, checks that failed, commands that kept failing, helpers it lost. **Getting better?** on its page holds eight numbers against the week before, counted by Vitrine and not by the session, and a lesson says whether it helped. Each morning at 08:00 the Inbox says what each such session did, learned and spent, with **Undo** beside each new lesson; the hour is in Settings, **Sessions**. Run `vitrine hooks install` once after the update.
- `vitrine compact` no longer gives up on a session that keeps a command running in the background, such as a development server: it compacts once the turn is over.
- **Worktrees.** A project's page lists its git worktrees with one word each: **Safe to remove**, **Has work**, **In use** or **Unknown**, and why. **Storage and backup** has those of every project with their sizes. Press one to remove it: what you would lose is listed and ticked piece by piece, its branch is kept, and **Undo** makes it again for an hour. `vitrine worktrees` prints the list.
- When two sessions change the same file in worktrees of their own, their rows and pages say so, and each session is told once a file. `vitrine worktrees --conflicts` lists every such file.
- A project can have a **Setup command** for its new worktrees, such as `npm ci`. New session shows it with a button to copy it; Vitrine does not run it.
- **See what fills a session's context.** Its page has a **Context** block: how full it is, how often it was compacted and when last, and, for a running session without a terminal, a bar of what fills it: tools, MCP tools, skills, memory files, messages, tool results. For a session in a terminal it says where Claude Code shows that.
- **Start fresh from the handoff.** When a conversation has grown too long, a new session can take over from the handoff it wrote, in the same folder and with the same model and start options. It is in the session's menu beside **Compact** and on its page. The old session stays as it is, and the two link to each other.
- **A resting session's row shows what it said last**, the first sentence of it. Settings, **Sessions**, turns it off.
- **"May have stopped before the end"** marks a session whose last message says what it does next and then nothing came. **Keep going** tells it to go on. Vitrine never presses it by itself; Settings, **Sessions**, turns the mark off.
- **Runs in** in New session's **Start options** is there from the start: **The Agent SDK**, a session without a terminal, is greyed out until you turn it on, and the line under it leads to the setting.
- A session without a terminal: the one you are reading counts as opened, so a routine does not put it away under you; when Claude Code's login is gone its chat opens a terminal to log in and then asks for the stopped turn again, and the Inbox says so too; and the guide lists what works as in a terminal. **Restore files…** on one of its prompts lists the files that would change and puts them back when you confirm, after a restart of the session daemon. So does a card for a model that refused to answer, which lets another model answer or brings your prompt back. The **Resume** tab lists one you took off the list. One that sleeps until its wake-up stays up while you read it.
- A session without a terminal tells the Plan limits page at once when a plan limit warns or stops it, and **Carry on after a limit** holds for it too, whatever its conversation's file says of the stop.
- A chat opened while Claude writes shows what was said before too. Now and then only the reply being written was there, until the page was loaded again.
- The heavy slot is given on after the Mac woke from hibernation: a session that waited for it could stop asking and keep a free slot from everybody behind it. Such a waiter now asks on, and one that stays silent for half a minute leaves the queue (`vitrine slot status` says so).
- Commands that wait end in time after the Mac woke from hibernation: `vitrine session wait`, `session new --wait`, `session move`, the compaction a session asked for and `vitrine mail code --wait` could hang for hours, past their own deadline.

## 0.3.1

28 December 2026. The known limits are those of 0.3.0.

- Agents can ask whether you are at the computer before they show a window, take the keyboard or load the machine: `vitrine presence`. **This computer** in Settings, Sessions, says whether it is your own or a server; by default Vitrine decides by itself and shows what it found. It is read when asked and never recorded. The next install adds one line about it to Vitrine's block in your CLAUDE.md, and an allow rule, so no session asks you before it runs the command.
- The keys that open the needs-you panel from any program are yours to choose: Settings, **Desktop app**, **Shortcut for the needs-you panel**. The desktop app's menu says when another program has taken them.
- In the desktop app, New session has **Choose…** beside another folder's path: it opens the system's own folder dialog.
- When a session cannot wake because this computer has no Claude Code, its chat says so and how to get it, with **Wake** to try again. Before, only the terminal did.
- A terminal that takes a moment to open no longer pulls the keyboard away from the box or button you have gone to meanwhile.
- A setting you change stays as you set it. Before, the old value could show again for a moment.
- The first install says that it starts Vitrine's services, and warns that running sessions end only when their service is running. On Linux it names a service file that was there as rewritten.
- `./install.sh` builds on a computer without Node also when another account there has installed Vitrine or run Bun before. An install that stopped while it fetched its packages is finished by the next `./install.sh`.
- On Linux, the pages, the `vitrine` command and the guide say "computer" where they said "Mac".
- For Ansible, `vitrine_xdg_config_home` names the folder the systemd units go to ([ansible/README.md](ansible/README.md)).

## 0.3.0

26 December 2026. The first version meant for other people to install.

### Sessions and the chat

- **Branch** copies a session's conversation, whole or up to a message you pick, into a session of its own. The original stays as it was. Its branches fold under it in the list.
- **Rewind to here**, in the menu of one of your prompts, takes the session back to just before that prompt. The conversation as it was is kept beside it. Files are not put back.
- **Ask** puts a question to a session without waking it. A copy of its conversation answers; it can read and change nothing, and has a spending cap.
- The chat says who sent a prompt when another session did, and the Inbox tells you when a session writes to one it did not start.
- Tell a session to go to sleep or to archive itself, and it happens once its turn has ended. Until then its row says so, with **Cancel**.
- A wake-up can go on in a branch, so a large session does not grow longer with its own checks.
- **Speak** beside the message box turns speech into text there. Nothing is sent by itself.
- Permission prompts, questions and plans are cards you can answer by key: ⌘Enter (Ctrl+Enter off a Mac) presses a card's main button. A command that asks to run outside Claude Code's sandbox says so and takes a click; it is never accepted by itself.
- Four or more finished steps in a row fold into one line that opens in place. A new session's first prompt shows at once. The Overview tells the session's story day by day.
- A session can run without a terminal, through Claude Code's Agent SDK, and move to a terminal and back. Off until you turn on **Sessions through the Agent SDK** in Settings.
- The tabs of one browser share their live connections. Before, a few tabs open on chats could leave every further page waiting.

### To do, Inbox and the pages

- To do lists what Claude Code asks first, then the other items under the title of their session.
- **Answer one by one** on To do opens a panel with one waiting session at a time, the longest wait first.
- The Sessions page opens on what waits on you and what works now, as the same cards as the list's; the needs-you panel shows the session that asks as its card too. "Needs you" means the same and counts the same on every page.
- **Guide**, at the foot of the sidebar, holds the user guide with a search.
- The Inbox puts a day's housekeeping of one kind in one row. **Mark all read** marks only what the filters list.
- Settings shows one group at a time, and Usage starts with what was spent.
- The dark theme has stronger contrast for chart axes, key hints and the edges of fields.

### Phone and other devices

- Remote access is off until you turn it on. It goes through Tailscale, inside your own private network, and each device is paired with a code that works once, for 5 minutes.
- A paired device works on your sessions as you do at the Mac: chat, terminal, permission prompts, new sessions, To do and the Inbox. It cannot open the vault, the Data page or a backup, pair or revoke a device, or change the settings marked **only on the Mac**.
- A pairing ends after 90 days, or after 30 days without use. Settings lists what each device changed and opened, with **Revoke**.
- What you have read, the text you have not sent and your prepared prompts follow you from one device to another.
- On a phone, what Claude asks rises as a sheet over the chat with its buttons in view. To do, Everything, the Inbox and the Guide have a phone layout.
- A paired computer starts in the simple view and can turn on **Advanced mode** for its own browser.
- The iPhone app is a window onto your Mac's Vitrine. It is in no store: you build it with Xcode and put it on the phone by cable ([docs/ios.md](docs/ios.md)).

### Safety

- A Claude Code session cannot act as you through Vitrine's page. A request that changes something is refused when it comes from a session, and so is opening a terminal. The commands refuse the same way what only you decide: the settings that hold sessions back, your logins, an answer in your name.
- That is a door closed for agents led astray by something they read. It is no wall against a hostile program that runs as you. The full list of what it does not stop: [What a session is refused](docs/sessions.md#what-a-session-is-refused).
- A session cannot read your conversations with the helper and the master through the page or `vitrine sql`.
- What one session does to another by command (a prompt, stop, archive, rename, wake) is recorded and shown to you.
- Another user account on the same computer changes nothing and gets no terminal, vault, mailbox, SQL page or backup.
- The data folder is readable by your account alone. If you named another folder with `VITRINE_HOME`, it keeps its rights, and `vitrine doctor` says when other accounts can open it.
- A picture from another site in a session's text shows as its words and a link, so reading it asks that site for nothing.
- Showing a session's changes runs no program that its repository names.

### Install, update, uninstall

- The install lists everything it will write outside Vitrine's folder and asks before it writes any of it. An update lists only what changes.
- `vitrine update` shows what would come, asks, then pulls and installs. `vitrine update --check` only says whether an update waits. Nothing looks for updates by itself.
- An update that changes the database keeps a copy of it first, in `data/backups/` (the last three).
- **Instructions for Claude** in Settings decides what Vitrine writes into your `CLAUDE.md`: Full, Short or Off.
- `./install.sh --desktop` also builds the desktop app for macOS and Linux: a window of its own, what waits on you in the menu bar, and a shortcut that opens the panel from any program ([Open Vitrine in its own window](guide/start/the-desktop-app.md)).
- On Linux Vitrine tells a session's request from yours without `lsof`. Where systemd does not answer, the install adds no services and says how to start Vitrine yourself.
- `vitrine doctor` checks that Claude Code is there and new enough, and names the commit Vitrine was built from.
- `vitrine uninstall` lists what goes and what stays, then asks. Your data stays unless you add `--delete-data`.

### For people who build on it

- Every end-to-end spec file starts from the seeded state: the test server can be reset ([docs/testing.md](docs/testing.md)).
- A new route must say who may call it, or `tests/gate.test.ts` fails.

### Changes you may notice

- **A sleeping session stays asleep when you open its address from outside Vitrine**, such as a bookmark or a link in another app. Press **Wake**, or its row in the list.
- **Changes leaves out edits inside a git submodule** until they are committed there. Run `git status` in the submodule to see them.
- **A board behind a proxy can only be read** until the proxy sends the board access token. Set `VITRINE_BOARD_TOKEN` and add it in the proxy ([On a server](README.md#on-a-server)).
- **Deleting for good works only on the Mac.** On a paired device, archive the session or move the item to the trash, and delete it later at the Mac.
- **Stop is no longer a button in the open session's bar.** Choose it in the session's menu or the palette (⌘K).
- **21 more settings change only on the Mac**, among them the spending caps, the master's freedom to act and the mailboxes. A paired device shows them read-only: change them at the Mac.
- **Clicks are refused in a browser that a session started**, since they count as the session's. Quit that browser and open it yourself.

### Known limits

- The page has no password. Anyone who can use your user account can read it and type into your sessions. Install Vitrine only on a computer that you alone use.
- Another user account on the same computer can still open the page's address and read what your sessions did.
- The guard on sessions has gaps, such as a process that detached from its session, and any program that runs as you can read and write the database file.
- The desktop app is new. It needs Rust, and its first build takes several minutes. Some Linux desktops show no tray icon, and on Wayland you set the shortcut yourself.
- There are no ready-made builds, signed or notarised. Vitrine and the desktop app are built on your own computer.
- Linux is tried less than macOS. Notifications, screenshots and recordings, and the services on a desktop session are the least tested there. Windows is not supported.
- Notifications show on the computer Vitrine runs on. A phone gets none, in the browser or in the iPhone app.
- With a free Apple account the iPhone app stops opening after 7 days, until you build it and install it again.

## Before 0.3.0

The number stood at 0.2.0 from 2 December 2026 while Vitrine grew, so there are no notes for single versions. Vitrine already was:

- a local page that shows what each Claude Code session produced: videos, screenshots, diagrams, files, links and records;
- a place to run Claude Code sessions, each in its own terminal, with a chat view, wake-ups and routines;
- To do, the Inbox, Search and Usage over all sessions;
- the helper and the master, two chats about your sessions, and a vault for logins and 2FA codes.
