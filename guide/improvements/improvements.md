---
title: Improvements
summary: Changes sessions suggest to their instructions, skills or settings after hitting something the next sessions would hit too, and how you decide them.
section: Improvements
order: 1410
keywords: [improvements, suggestions, suggest, lessons learned, instructions, CLAUDE.md, reviewer, approve, reject, apply, rules, prompt audit, doctor, outdated instructions, contradicting rules]
---

A session that hit something the sessions after it would hit too (a correction from you, a repeated failure) suggests a change to their instructions, a skill, a project section or a setting.

## The Improvements page

**Improvements** (an icon in the sidebar, or under **More pages**, the three dots, G V, or the palette; Advanced mode) has one row of tabs: **New** and **Proposed** suggestions, **Batches** to decide, **Rules**, what was applied and whether it helped, and the **Reviewer** and its runs. The other states (**Approved**, **Applied**, **Rejected** and the rest) are in **Filters**, with the target, project, session and source; **Search suggestions** is beside it. A line shows the change, its target, its session and where it came from; the whole change and its evidence stand beside the list, and j and k move through it. A waiting one can be withdrawn: **Withdraw**, in its menu too, or w.

A session's page shows its own in a **Suggestions** block.

## The reviewer

With **Review suggestions** on (Settings, **Improvements**; off by default), a reviewer agent judges waiting suggestions in batches and drafts each change. It changes no file. Batches start by themselves when enough wait, within weekly caps on runs and spending.

## The prompt audit

Once a month Claude Code checks what it is told on this Mac: your own instructions and skills, then those of the three projects you use most. It looks for rules that are outdated, contradict each other or point at something that is not there. Each finding becomes a suggestion with **Prompt audit** as its source, the file and its lines, what is wrong and the smallest change. The Inbox tells you when there are new ones. One that comes back next month is counted, not listed again.

It changes nothing, and it uses your Claude usage: usually a dollar or two an audit, never more than **Spend per week** (Settings, **Improvements**). The **Reviewer** view shows when the last one ran, what it found and what it cost. **Audit now** there, or in the palette, starts one by hand. **Prompt audit** in Settings turns it off.

## Deciding

To do shows "Improvements to decide" when a batch waits. For each drafted change:

- **Approve**, or **Edit** it first (the card says "Approved with your edit").
- **Reject**, with a short reason or a quick choice.
- Later leaves it waiting.

**Approve the rest** approves every change still waiting in the batch.

## Applying

Approving writes nothing: an approved change's text is there to copy. With **Apply approved changes** on (Settings, **Improvements**; off by default), **Apply** writes it to your global instructions, a project's local instructions, a personal skill or a project section, with checks, a backup and **Undo**.

**Let sessions suggest improvements** off: the page says so, its sidebar entry goes and sessions file none.
