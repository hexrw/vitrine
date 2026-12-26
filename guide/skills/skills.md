---
title: Skills
summary: See every Claude Code skill your sessions load, turn one off, copy or move it between projects, and delete it to the trash.
section: Skills and plugins
order: 1210
keywords: [skills, skill, claude skills, turn off skill, disable skill, copy skill, move skill, delete skill, skill trash, hints, SKILL.md, commands]
---

The **Skills** page (under **More pages**, the three dots at the top of the sidebar, G K, or the palette; Advanced mode) lists every Claude Code skill your sessions load: your personal ones, each project's, each installed plugin's, the managed ones and older commands, grouped by where they come from.

## Find one

Search covers names, descriptions and the skills' text. Filter by source or to the skills with hints; order by name, last used, most used or last changed. The summary over the list says what every session's skill listing costs.

A skill's page shows its description first (what makes Claude pick it), where it lives, its fields, its instructions, its files, and which sessions used it and how often. Hints point at what may be worth a look: no description, one too long for Claude Code to read whole, two skills of one name, a missing file, a skill not used in 30 days.

## Turn one off and on

Use the switch on its page, or the button at the end of its row. An off skill stays listed, dimmed, and adds nothing to what every session carries. New sessions follow at once; running ones as Claude Code reloads its settings.

A plugin's skill turns its whole plugin off and on: Claude Code has no switch for one skill of a plugin, and running sessions need `/reload-plugins`. Managed and claude.ai skills are switched by your organisation or account, not here.

## Copy, move, delete

- **Copy to…** and **Move to…** between **Personal** and any project Vitrine knows. The dialog names both paths first and says when the change shows in a git repository as uncommitted.
- **Delete…** moves it to the **Skills trash** (the **Trash** button over the list): **Restore** puts it back where it was. Entries go for good after **Keep deleted skills for** (30 days).
- Refused: a skill Vitrine installs, moving a plugin's skill (copying one out is fine), a destination that already has one of that name.

Every change has **Undo** in its toast. They work only from the Mac.

Plugins: [Plugins](plugins.md).
