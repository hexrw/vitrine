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

Stop Vitrine's server first, then:

```bash
vitrine restore ~/vitrine-backup.tar
```

It restores into an empty store. `--force` replaces the current one, keeping it aside in the data folder (`before-restore-<time>`). A vault comes back locked.

Moving to a new machine: install Vitrine there, back up here, restore there.
