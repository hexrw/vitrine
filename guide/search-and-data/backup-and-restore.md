---
title: Back up and restore
summary: Make one archive of everything Vitrine holds, and put it back on this or another machine.
section: Search, days and data
order: 1640
keywords: [backup, back up, restore, archive, move to new mac, export data, copy data, migrate]
---

## Back up

- On the **Storage and backup** page (at the foot of the sidebar; Advanced mode, on the Mac), press "Download backup". It is safe while Vitrine runs.
- Or in a terminal:

```bash
vitrine backup ~/vitrine-backup.tar
```

`vitrine backup --into ~/vitrine-backups --keep 7` names the archive itself and keeps the newest seven of this computer's in that folder. Run it from a [routine](../scheduling/routines.md) for a backup every night. Each archive holds all your files, so mind the space.

The archive holds the database, every stored file, the projects' folders with their section instructions, and the vault's file as it is (still encrypted). Logins added in Connections and secrets files are not in it.

## Restore

A restore replaces what Vitrine holds now, so Vitrine must stand still. Every session it runs goes to sleep; none is lost.

1. Stop Vitrine. On a Mac:

```bash
launchctl bootout gui/$(id -u)/com.vitrine.server
launchctl bootout gui/$(id -u)/com.vitrine.sessions
```

On Linux: `systemctl --user stop vitrine.service vitrine-sessions.service`.

2. Restore: `vitrine restore ~/vitrine-backup.tar --force`. What it replaces is kept in the data folder, in `before-restore-<time>`, and the command prints where. Without `--force` it restores only into an empty store.
3. Start Vitrine again: run `./install.sh` in its folder.
4. Open the page. A vault comes back locked: your master password opens it.

"the server keeps the store open: stop it first" means that step 1 has not worked yet.

## Move to a new machine

1. On the old machine, run `vitrine backup ~/vitrine-backup.tar` and copy the file to the new one.
2. On the new one, [install Vitrine](../start/install-update-remove.md), then restore there with the steps above.
3. Add your logins again under **Connections**: no backup holds them.

The conversations themselves are Claude Code's files, not Vitrine's, and are not in the archive. A session whose conversation is not on the new machine can be read there and not continued. To take a single session along, whole, [move it](../remote/move-a-session.md).
