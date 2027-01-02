---
title: Install, update or remove Vitrine
summary: Install Vitrine on your own computer, bring it up to date, or take it off again and choose what happens to your data.
section: Start here
order: 110
keywords: [import, import history, older sessions, past sessions, previous sessions, install vitrine, one line install, curl, release, from a release, without bun, set up vitrine, update vitrine, upgrade, new version, get the latest, which version, changelog, release notes, what changed, uninstall vitrine, remove vitrine, delete vitrine, take off]
---

Vitrine is installed from its folder, a clone of its repository; from the first release with a finished program on, [one line](#install-from-a-release) does it. It is for a Mac or a Linux machine that you alone use: its page has no password, and another user account on the same computer can read what your sessions did. Read [Read this before you install](https://github.com/hexrw/vitrine#read-this-before-you-install) first.

## Install

You need Bun 1.3 or newer, git, and Claude Code 2.1.326 or newer. Run `claude` once and log in before you start.

1. In a terminal, clone the repository and go into its folder: `git clone https://github.com/hexrw/vitrine && cd vitrine`.
2. Run `./install.sh`. The first build takes a while.
3. Read the list it prints. It names everything it will write outside the folder ([the same list, explained](https://github.com/hexrw/vitrine#what-it-changes-on-your-machine)). It warns there when Claude Code is missing or too old. Answer y to go on; any other answer changes nothing outside the folder.
4. Wait for the line that says Vitrine answers at `http://localhost:4747`. When it does not answer, the install says so instead, with the commonest causes: another program has the port, or the server's log says why it stopped.
5. Run `vitrine doctor` to check the install ([Check Vitrine with vitrine doctor](../troubleshooting/vitrine-doctor.md)).
6. Run `vitrine open`. The page opens in your browser on **Sessions**.

If the terminal does not know `vitrine`, add `~/.local/bin` to your PATH and open a new terminal. The install prints the line to add.

On Linux, Vitrine and its sessions stop when you log out. `sudo loginctl enable-linger "$USER"` keeps them running, and starts Vitrine with the computer. The install and `vitrine doctor` say when this is off.

## Install from a release

This works once there is a release to download. The [releases page](https://github.com/hexrw/vitrine/releases) has none with a finished program yet. Until it has, install from a clone, as above; the line below then says that there is none and changes nothing.

You need Claude Code, logged in, and a Mac with macOS 13 or newer or a Linux machine. Bun, git and a GitHub login are not needed.

1. In a terminal, run `curl -fsSL https://raw.githubusercontent.com/hexrw/vitrine/main/get.sh | sh`.
2. It downloads Vitrine into `~/.vitrine` and asks one question. Press Enter to go on, `d` to read everything it will write first, or `n` to stop; then nothing stays.
3. The page opens when it is done.

To read the script before you run it: `curl -fsSLO https://raw.githubusercontent.com/hexrw/vitrine/main/get.sh`, open the file `get.sh`, then `sh get.sh`. `sh get.sh --plan` only says what it would download.

Before it unpacks the download, the script compares its checksum with the one the release names. That shows a broken or exchanged file. It does not show who made the release, since both come from the same page.

The desktop app and a browser of Vitrine's own for screenshots and recordings still need an install from a clone. Vitrine is already installed from a clone? Then the line stops, and your install stays as it is.

## Bring in older sessions

Vitrine knows the sessions that ran since you installed it. To add those of your last 30 days, run `vitrine import-history` in a terminal; `vitrine import-history --days 90` goes further back. It reads the transcripts Claude Code keeps and changes nothing in them. **Search** then finds these sessions, and in Advanced mode **Everything** lists them. Running it again is safe: what was read before is skipped.

## Update

`vitrine doctor` says on the line that starts with "install" whether yours is a checkout (a clone) or a release. For a release, run the line that installed it again: it downloads a newer version when there is one, and your data and running sessions stay. For a clone:

1. To be able to put your data and files back, make a copy first: `vitrine backup ~/vitrine-backup.tar` ([Back up and restore](../search-and-data/backup-and-restore.md)). An update that changes the database also keeps a copy of the database by itself, in `data/backups/` (the last three).
2. In your own terminal, run `vitrine update`. It shows what would come and asks; answer y. Inside a Claude Code session it is refused. `vitrine update --check` only says whether an update waits.
3. If the install then lists changes and asks, read them and answer y. It asks nothing when nothing outside the folder changes. The last line is the version you have now. When the new server does not answer, it says that instead, and how to find out why.

By hand, in Vitrine's folder: `git pull && ./install.sh`. Run both together: the pull alone already changes what your sessions read. Do it this way when you installed with a flag such as `--no-hooks`, and give the flag again.

An open page may say "Vitrine’s server is not answering" for a moment, then goes on. Sessions in Vitrine's terminals keep running, unless the list names a restart of the session daemon. Then they go to sleep, and each one resumes when you open it. What an update adds to the session daemon works once that is restarted, which can wait for a quiet moment ([Restart the session daemon when nothing works](../sessions/restart-the-session-daemon.md)).

`vitrine --version` prints the version you have and, in brackets, the commit it was built from. What each version changed, and what you may notice after an update: [the changelog](https://github.com/hexrw/vitrine/blob/main/CHANGELOG.md). [To go back to an earlier version](../troubleshooting/get-going-again.md#an-update-went-wrong) takes two commands. It still opens your data, without what the newer one added, and `vitrine doctor` warns about it.

## Remove

1. In your own terminal, run `vitrine uninstall`. Inside a Claude Code session it is refused. The command also stands in **Settings**, under **Uninstall**.
2. Read the list of what goes and what stays, and answer y. The sessions running in Vitrine's terminals end. A file or folder of Claude Code's that Vitrine leaves empty goes too; one with anything of yours in it stays. **Remote access** is turned off when it is on; if that fails, the command that does it is printed ([Turn off remote access](../remote/turn-off-remote-access.md)).

Your data and Vitrine's folder stay. The command prints where they are and the line that deletes each. To delete the data in the same go, run `vitrine uninstall --delete-data` and type the folder's name when it asks.

Related: [Start here](start-here.md), [Open Vitrine in its own window](the-desktop-app.md).
