# This computer and its person

Sessions ask whether you are at the computer before they show something on it. How to, step by step, and what to do when it does not work: [Commands you use](../guide/commands/commands-for-you.md), [Keep this Mac awake](../guide/remote/keep-this-mac-awake.md).

## How it works

What the computer Vitrine runs on is, and whether its person is at it now, so that an agent can ask before it puts a window in front of somebody's work. Agents ask with `vitrine presence`; nothing is enforced, and no hook reads it. Where the owner writes from, which the same command says, is another matter with a page of its own: [sent-from.md](sent-from.md).

| Path | Owns |
|---|---|
| `src/core/machine.ts` | The rules, as plain functions: what this computer is, the one word and its thresholds, the advice, the printed lines, what each system's tools print |
| `src/core/machine-reads.ts` | The reads, per system, and the server's reader, which keeps one answer for five seconds |
| `src/cli/presence.ts` | `vitrine presence`; the doctor's `computer` line is in `src/cli/admin.ts` |
| `src/server/machine-routes.ts` | `GET /api/machine` |
| `web/src/lib/machine.ts` | The line under the setting; `src/shared/machine-words.ts` says how long ago for both |

## Nothing is recorded or sent

The system is read when somebody asks: the command, the doctor, or the route (the Settings page asks every half minute while it is open). No answer goes into the store, a log or a session's page. The route answers whoever may read the other settings' reads, a paired device among them; nothing is sent anywhere by itself. A linked computer may ask for the word alone (`GET /api/link/presence`, [computers.md](computers.md#one-notification)), and does when something begins to wait. The last input is a number of seconds, never which key, app or window.

## What this computer is

The setting **This computer** (`thisComputer`, Settings, Sessions): Decide by itself (`auto`, the default), My own computer (`own`), A server (`server`). Only the owner changes it, on this machine: `vitrine settings set thisComputer server`. The Ansible role runs that command where `vitrine_kind` is `server` ([ansible/README.md](../ansible/README.md)).

Decided by itself (`detectComputer`), the first that holds:

1. Vitrine runs in a container (`/.dockerenv`, `/run/.containerenv` or `$container`): a server.
2. It has a built-in battery, or a lid: the person's own.
3. A person is logged in at its own screen, in a graphical session: the person's own. This is what a Mac mini or a desktop PC without a battery comes out by; with nobody logged in at the screen it is a server.
4. Whether anyone is could not be read (no logind, another system): counted as the person's own, since the opposite mistake puts windows before a person at work.
5. None of them, such as a Linux machine reached only over SSH: a server.

A laptop used as a server, or a Mac mini that logs in by itself and that nobody sits at, comes out as the person's own: set it by hand.

## The word

`presenceWord`, with `HERE_SECONDS` and `NEAR_SECONDS` beside it:

| Word | When | What an agent is told |
|---|---|---|
| `here` | Input in the last 2 minutes, the screen not locked | Show no window, take no keyboard, make no sound, keep heavy work small |
| `near` | Input in the last 15 minutes, the lid not closed, the screen not locked | Show no window and take no keyboard without saying so first; heavy work short |
| `away` | Longer ago; the lid closed with no input in the last 2 minutes; or the screen locked | Windows and heavy work disturb nobody, but nothing will be seen or answered |
| `nobody` | A server | No screen, and nobody to ask at the machine |
| `unknown` | Neither the last input nor the desktop's word could be read | Act as if they were here |

Input in the last 2 minutes wins over a closed lid, since a person may work at an outside screen and keyboard with the lid shut; a closed lid says `away` only once the last input is older than that or not known, and a locked screen says it at once.

Input a program makes (an agent that types or clicks for a person, screen sharing) counts as input: macOS does not tell them apart here. The person using Vitrine from a paired phone does not.

## What is read

Each command runs through `runCommand` with a limit of 3 seconds. One that fails leaves its part unknown. None needs a permission, so none can raise a prompt.

| | macOS | Linux |
|---|---|---|
| Last input | `HIDIdleTime` (nanoseconds) of `ioreg -c IOHIDSystem` | On X11 `xprintidle`, where it is installed and `$DISPLAY` is set. Else logind's `IdleHint` and `IdleSinceHint`: while the desktop says idle, at least that long ago; while it does not, no time is known and the word is `here` |
| Lid | `AppleClamshellState` of `ioreg -c IOPMrootDomain`; a Mac without a lid has none | `/proc/acpi/button/lid/*/state` |
| Screen locked | `IOConsoleLocked`, or `CGSSessionScreenIsLocked` of the session on the screen, of `ioreg -n Root` | logind's `LockedHint`, which GNOME and KDE set; a desktop that never sets it reads as not locked |
| Person at the screen | `IOConsoleUsers` of the same read: a session on the screen and past the login window | `loginctl show-session`: class user, not remote, type x11, wayland or mir |
| Power, battery | `pmset -g batt`; a UPS is no battery of its own | `/sys/class/power_supply`; a mouse's or a headset's battery (scope Device) is left out |

`ioreg` prints the I/O registry and `pmset -g` the power source, which every process may read: no Accessibility, Screen Recording or Full Disk Access. The `/sys` and `/proc` files are readable by every account, and logind answers `list-sessions` and `show-session` without a password.

Whether the display itself is asleep is not read: `pmset -g powerstate IODisplayWrangler` answers with an error on Apple silicon, and nothing else says it reliably without a permission.

Whether Vitrine keeps the computer awake is Keep this Mac awake's own state ([remote.md](remote.md#while-the-mac-sleeps)). The command asks the server for it and leaves it out when the server does not answer.

## Asking

- `vitrine presence` goes on with the load and the busiest programs, from the server or else the file it wrote ([Its load](#its-load)), and ends with where the owner wrote last ([sent-from.md](sent-from.md)).
- `vitrine presence`: what this computer is and how that is known, the word with the last input, the lid, screen and power, the advice. `--word` prints the word alone, `--json` one object (`MachineState` in `src/shared/types.ts`). It exits 0 whatever the answer, works with the server down, and inside a session. An install adds the allow rule `Bash(vitrine presence *)`, so a session runs it without a permission prompt in any mode.
- `vitrine doctor`: the same facts on the line `computer`. On Linux the line `lingering` below it says whether the account's services outlive its logout (`loginctl show-user <name> -p Linger`, `readLinger`), with the command that turns it on; it is left out where logind does not say.
- `GET /api/machine`: `{machine: MachineState}`. A plain read: a session and a paired device may make it, and a caller from outside as it may the settings.

Sessions are told to ask in one line of what each reads at its start (`instructions.md`, `instructions-short.md`; [architecture.md](architecture.md#what-a-session-is-told)), and in the skills `vitrine`, `vitrine-screenshot` and `vitrine-record`.

## Its load

How loaded this computer is, in one word: fine, strained or critical. The server reads it every 15 seconds and shows it; while it is critical nothing starts by itself ([scheduling.md](scheduling.md#held-while-the-machine-is-under-load)).

| Path | Owns |
|---|---|
| `src/core/machine-load.ts` | The rules over the readings: the lines, how long a load must last, the way back, how long starts stay held after |
| `src/core/machine-load-reads.ts` | The readings per system, and the processes of sessions |
| `src/server/load-watch.ts` | The watch: a reading every 15 s, the last hour in memory, `GET /api/machine/load`, the pages told of a change |
| `src/core/load-file.ts` | The verdict in `<data>/machine-load.json`, for the hook and the commands |
| `src/shared/load-words.ts`, `web/src/lib/machine-load.ts`, `glossary-load.ts` | The words |
| `web/src/features/storage/load-mark.tsx`, `machine-load.tsx` | The rail's mark and what it opens; the same on Storage and backup |

What is read, each time: the load averages (`os.loadavg()`, a system call); on macOS one `sysctl`, no shell, for `kern.memorystatus_vm_pressure_level` (1 ok, 2 short, 4 critical) and `vm.swapusage`; on Linux `/proc/pressure/cpu`, `/proc/pressure/memory` and `/proc/meminfo`. A part that cannot be read counts for nothing, and with none the level is not known.

| Level | Reached when | Left when |
|---|---|---|
| strained | The 1-minute load is at 2 per performance core or more in 8 readings in a row (2 minutes); or memory is short; or the swap grew by 1 GB in 5 minutes | 4 readings in a row (a minute) are under 80 % of the line, with memory ok |
| critical | The same load at 4 per core in 4 readings in a row (a minute); or memory is critical | 4 readings in a row are under 80 % of that line, with memory not critical |

- When the 5-minute load is over the line too, it has lasted already and two readings are enough: a server that starts on a loaded machine need not wait.
- The two lines are the settings `loadStrainedPerCore` and `loadCriticalPerCore`. On 4 performance cores they are loads of 8 and 16. Efficiency cores do not count, as for the heavy slot's count ([slot.md](slot.md#how-many-at-once)).
- macOS says "ok" of memory well past the point that matters, with the swap nearly full. So its word only ever adds to the load, and a swap that grows counts while one that is merely full does not.
- Linux counts a process that waits for the disk as load. Where `/proc/pressure/cpu` exists, a load counts only while something waited for a processor in 40 % of the last minute. Memory is short from 10 % of the minute lost waiting for it and critical from 20 % with every task waiting; without the file, under 10 % and 4 % of the memory left.
- Readings more than a minute apart do not follow each other: the machine slept, and the count begins again.
- A server that starts goes on from the file when it is under a minute old. A file older than that says nothing, so a server that went away holds nothing up.

The three busiest programs come from one `ps` (`pid, ppid, pcpu, comm`), read only while somebody looks and at most every 5 seconds: those under a session's own `claude`, by the program's name, never its arguments. On Linux `ps` gives a process's share over its whole life.

`GET /api/machine/load` answers `{load}`, with `?detail=1` the last hour's readings and the busiest programs too. A session and a paired device may read it, a linked computer may not. `VITRINE_TEST_LOAD` names a file with a reading as JSON (`{"load1": 31, "load5": 20, "memory": "critical"}`) that stands for the machine in tests, quiet while the file is missing; `VITRINE_LOAD_SAMPLE_MS` shortens the time between readings and every window with it.

## Tests

`tests/machine-load.test.ts` (the load: the rules, the readings, the watch, the file, the gate, what the owner is told), `tests/load-cli.test.ts` (the hook and the commands under load), `tests/e2e/load.e2e.ts` (the pages). `tests/machine.test.ts` (the rules, each tool's words, the reads on a fake runner, lingering, the route, the command), `tests/gate.test.ts` (who may read and change what), `web/src/lib/machine.test.ts` (the line), `tests/e2e/settings.e2e.ts` (the setting and its line). `VITRINE_IOREG_BIN` and `VITRINE_PMSET_BIN` name the fakes; the commands the tests run find no `ioreg` (`tests/run-cli.ts`).
