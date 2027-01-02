---
title: Projects and their sections
summary: How Vitrine groups sessions into projects, and the sections a project asks every session to fill on its page.
section: Projects and tickets
order: 1010
keywords: [project, projects page, sections, release notes, how it was tested, project sections, instructions, template, repository]
---

A project is a repository or folder your sessions work in; Vitrine groups sessions by it. The **Projects** page (an icon in the sidebar, or under **More pages**, the three dots, G P, or the palette; Advanced mode) lists them; a project's page shows its sessions, tickets and settings. **Tickets** there leads to [its tickets by status](tickets-board.md).

A project appears once a session ran in its folder. One whose sessions were all removed for good, with nothing you set on it, is left out of the lists; it comes back with the next session in its folder.

## Sections

A project can ask every session of it to fill sections on its page, such as release notes or how the change was tested.

1. Open the project's page and find **Sections**.
2. Press **Add section**.
3. Give it a **Title** and **Instructions** (Markdown, up to 6,000 characters; **Preview** shows them).
4. Choose **When it is expected**: **Always**, or **When the work is done**.
5. Choose what it needs: **Ask for a summary** (with **Its length, in characters**) and **Ask for at least one item**.
6. Press **Save**.

Every session of the project is told the sections and your instructions when it starts and after a compaction, and fills them. Each shows on the session's page as a block of its own, chosen in the list beside the story; its line says **Empty**, **Filled** or **Does not apply**.

Each section has **Edit**, **Move up**, **Move down**, **Turn off** (sessions are not told about it) and **Remove…**.

The instructions steer the project's sessions, so they change only on the project's page, or through a card the helper proposes and you apply. They are kept in Vitrine's data folder, never in the repository.

Related: [See a project's tickets by status](tickets-board.md), [See which worktrees can go](worktrees.md), [Tickets and connections](tickets-and-connections.md).
