---
title: Check Vitrine with vitrine doctor
summary: Run vitrine doctor to see whether Vitrine's parts work, and what its lines mean.
section: Troubleshooting
order: 1910
keywords: [doctor, vitrine doctor, check install, diagnose, broken, not working, health check, something wrong, debug]
---

`vitrine doctor` checks every part of Vitrine and says what is wrong, with the fix where it knows one. Run it in a terminal on the Mac:

```bash
vitrine doctor
```

The first line is the verdict: "Vitrine works." with the things to look at, or "Vitrine does not work as it should." with what to fix. Each of them is the name of a line below it, and that line says what to do. On a fresh install a missing Node or ffmpeg is such a thing: only screenshots and recordings need them.

## What it checks

- The version, with the commit it was built from: the line to send when you [report a problem](https://github.com/hexrw/vitrine/issues). An issue there is public, so take out of the rest what is private: your folders, accounts and projects' names.
- Which kind of install this is, on the line that starts with "install": a checkout (a clone) at a commit, or a release with its version, and the folder it is in. For a release also whether the Claude Agent SDK, which the install downloads, is there.
- The folders and the store, the server, the built web app.
- Claude Code: whether it is found, its version, and whether that is new enough.
- Bun, Node, ffmpeg and Playwright (for recordings and screenshots). On Linux also which tools the server itself finds: it does not see everything your shell does.
- The session service (the daemon that runs the sessions' terminals): whether it runs, and whether it runs the installed version.
- Vitrine's hooks in Claude Code's settings, naming any that are missing (`vitrine hooks install` puts them back), and where sessions get their instructions from: the hooks, with which text for which sessions (**Instructions for Claude** in **Settings**), or a block that an older version left in your CLAUDE.md, which `vitrine hooks install` takes out.
- The project sections' files, the logins for GitHub, GitLab and Jira, Composio, the heavy slot, the mailboxes.
- What this computer is, your own or a server, and whether you are at it now. On Linux also whether Vitrine keeps running when you log out (the line lingering), with the command that makes it so.
- How many requests the server refused from a foreign address since it started.
- What kept the server busy: slow requests in the last hour. `vitrine doctor --timings` adds the lines marked busiest, with the requests and background tasks that took the most time since it started, and the lines marked parts, which say which steps of the session lists that time went to.

A line with `NOT` in it is something to fix.

## Common findings

| It says | What to do |
|---|---|
| On Linux, a tool is found only by this shell, not by the server | Run `./install.sh` in Vitrine's folder from the same terminal: it adds the tool's folder to where the server looks |
| The server is not running | Start Vitrine again: run `./install.sh` in its folder, which restarts it |
| The server's line says another program answers | Run `vitrine doctor --server`: it says how to see which program has the port, and how to give Vitrine another one |
| A warning that the store is from a newer Vitrine | An older version runs on a newer one's data. It works, and what the newer version added is not shown. Update again (`vitrine update`) to see it |
| Claude Code is too old | `claude update` |
| A hook is missing | `vitrine hooks install` |
| The daemon runs older code than the installed binary | Nothing is broken: it picks up the new code when it next restarts. `vitrine daemon restart --when-idle` restarts it once nothing works ([how](../sessions/restart-the-session-daemon.md)); `./install.sh --restart-sessions` restarts it now, which puts every running session to sleep |
| ffmpeg or Playwright is missing | Recordings and screenshots need them; `vitrine setup-browser` sets up the browser |
| The page has no password and listens beyond this computer | Others on the network can read your sessions. Set `VITRINE_HOST` back to `127.0.0.1`, or remove the line `"host"` from `config.json` in the data folder, and restart Vitrine |
| The data dir is open to other accounts of this computer | Run the `chmod 700` it names |
| callers: NOT told | Install lsof: without it Vitrine cannot tell a session's request, or another account's, from yours. Linux seldom needs it: Vitrine reads `/proc` there |
| callers: told with lsof, which did not say who asked | Once, while the computer was busy: nothing. If it says so again and again, run `lsof -nP -iTCP` in a terminal and see whether it hangs: until it answers, Vitrine cannot tell a session's request from yours |

More: [Get going again when something is stuck](get-going-again.md), [A session will not start](a-session-will-not-start.md), [A phone cannot connect](a-phone-cannot-connect.md).
