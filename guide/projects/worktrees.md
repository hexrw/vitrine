---
title: See which worktrees can go, and remove them
summary: One word for each git worktree of a project, removing one safely, and which sessions change the same files.
section: Projects and tickets
order: 1015
keywords: [worktree, worktrees, git, branch, branches, clean up, remove worktree, merged, disk space, conflict, same file, setup command, npm install]
---

A worktree is a second copy of a repository's files, on a branch of its own, so that several sessions can work at once. New session makes them, and they stay until you remove them.

## See them

1. Open the project's page and find **Worktrees**. **Storage and backup** has those of every project, with their sizes (Advanced mode).
2. Each line has one word:
   - **Safe to remove**: everything in it is merged, nothing is changed, nobody works there.
   - **Has work**: it holds commits or files that are nowhere else. The line says which.
   - **In use**: a session works or sleeps there, or a dev server runs.
   - **Unknown**: it could not be read, or nobody could say whether its commits were merged. For a branch merged by a squash, Vitrine asks GitHub through its command line tool, `gh`; without it such a branch stays **Unknown**.

`vitrine worktrees` prints the same in a terminal.

## Remove one

1. Press its line.
2. When it has work, read what you would lose under **Tick what you give up** and tick each part. For one that is safe there is nothing to tick.
3. Press **Remove worktree**.

Its branch is kept, with its commits. **Delete the branch too** is there only when the branch is merged. The project's own checkout is never removed, nor a worktree a session lives in: archive or stop that session first. Only you can remove one, on the computer it is on.

**Undo** makes the worktree again for an hour, as of its last commit. Changed files you gave up, ignored files and installed packages do not come back.

## Prepare a new worktree

A new worktree has no installed packages. Under the project's worktrees, write what it needs into **Setup command** (such as `npm ci`) and press **Save**. New session then shows the command for a new worktree, with a button to copy it. Vitrine does not run it.

## When two sessions change the same file

A session's row and page say when another session is changing the same files in its own worktree, and which. The sessions are told as well, once for each file, when they edit it. `vitrine worktrees --conflicts` lists every such file.

Related: [Projects and their sections](projects-and-sections.md), [Start a session](../sessions/start-a-session.md), [Storage and the trash](../search-and-data/storage-and-trash.md).
