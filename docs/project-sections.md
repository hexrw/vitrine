# Project sections

A project asks each of its sessions for something, such as release notes. How to, step by step, and what to do when it does not work: [Projects and their sections](../guide/projects/projects-and-sections.md).

## How it works

A **project section** is a section of every session's page that a project defines: a title, the owner's instructions, when it is expected and what it needs. Every session of the project is told about it and fills it: a summary, steps, items, or why it does not apply. Release notes in a few lines, or a video and the steps that show how a change was tested, are the kind of thing it is for.

A session's page already groups items in sections (`--section "Before"`, a free heading the session picks). A project section is a section the project defines for every session: its items go in it with the same `--section "<title>"`, it carries the owner's instructions and a summary, and it shows as a block of its own beside Verified rather than among the evidence.

| Part | Code |
|---|---|
| The rules every side applies (limits, a summary's range, where a session stands) | `src/shared/project-sections.ts` |
| Definitions, folders, a session's part, doctor, the files the backup takes | `src/core/project-sections.ts` |
| What a session is told, and the end-of-work note | `src/hooks/sections.ts`, called from `src/cli/hook.ts` and `vitrine summary` |
| `vitrine section`, and the rule that a session writes only to itself | `src/cli/sections.ts`, `namedSession` in `src/cli/common.ts` |
| The project page's endpoints | `src/server/section-routes.ts`; a session's page gets its sections with `GET /api/sessions/:id` (`sections`) |
| The project page's Sections part | `web/src/features/projects/project-sections.tsx`, `web/src/api/sections.ts` |
| A section on a session's page | `web/src/features/session/project-section-block.tsx`, placed by `session-rows.tsx` |
| Logic and words | `web/src/lib/project-sections.ts`, `web/src/lib/glossary-sections.ts` |
| The helper's tools and card | `list_project_sections`, `propose_section_change` in `src/server/helper/tools.ts`; `web/src/features/helper/section-card.tsx` |

## Where it is kept

Never in the project's repository or its working tree. Vitrine gives each project a folder of its own in its data folder, made the first time something of the project is kept there:

```
<data>/projects/<folder>/
  sections/<file>.md   a live section's instructions, plain Markdown
  removed/<file>.md    a removed section's, kept for the pages that show it
```

`<folder>` is the project's name (`shop`), with `-2`, `-3` when another project or a leftover folder has it; `project_folders` remembers it, so it is never renamed. `<file>` is the section's title as it was made (`qa-report.md`), kept when the title changes.

The store holds the rest, in one migration: `project_sections` (title, file, order, on or off, when expected, the summary's need and range, the item's need, removed), `session_sections` (when a session was told about a section, its summary, steps, why it does not apply, who filled it and when) and `project_folders`. Items need nothing more: a session's items whose section is a project section's title, in any case, are in it.

Why the instructions are files and the rest is in the store: the instructions are prose the owner writes, so a file anyone can open, edit, diff and back up is their natural home, and a hand edit counts at the next session start with no import step (the hook reads the file as it is). The options, the order and what sessions filled are data other parts join on and check, so they get the store's transactions and migrations. The two are kept in step by one rule: a change from the page sends the version of the instructions it read (a hash), and the server refuses it with 409 when the file changed since (an edit by hand, or another tab), so nothing typed elsewhere is overwritten. Later, the folder is where the rest of what Vitrine keeps per project can go (its handoffs, an icon, exports of what sessions filled).

`vitrine backup` takes the projects' folders with the store (`counts.projectFiles` in the manifest) and `vitrine restore` puts them back; the `.backup` of the database alone does not. `vitrine doctor` says how many sections there are and where, and names an instructions file that is missing (sessions are told none), one over 6,000 characters (`INSTRUCTIONS_MAX`; cut when told), and a Markdown file in a section folder that belongs to no section (never told).

## Defining them

On the project's page (`/p/<id>`), **Sections**, the last part: Add section, then each section's Edit and its "more" menu (Move up, Move down, Turn off or on, Remove…). The palette offers "Add a section to this project" on that page. The editor:

| Field | Takes |
|---|---|
| Title | Up to 60 characters, unique in the project in any case, no quotes |
| Instructions | Markdown up to 6,000 characters (`INSTRUCTIONS_MAX` in `src/shared/project-sections.ts`), counted while typing; the count's line adds what they cost each session ("about 850 tokens, told to each of this project's sessions at its start and after each compaction": characters divided by 4, to the nearest 50) and, past 2,000 characters, that the section is long and that all sections together are told at most 7,000 characters, a later one cut past that; Write and Preview (the app's sanitising renderer) |
| When it is expected | Always (from the session's start), or When the work is done: once the session reports its work done, which Vitrine knows from its summary being set, its goal met, a check-it-yourself line, or a pull request set |
| Ask for a summary | On or off; with it, the summary's length range in characters (either end may be empty) |
| Ask for at least one item | On or off |
| On | Off: sessions are not told about it and it is not expected; what was filled still shows |

Removing one asks first, naming how many sessions filled it: sessions are no longer told, what they filled stays on their pages marked "From a removed section", and its instructions move to `removed/`. A project has at most 12 live sections. The same through the API: `GET`, `POST`, `PATCH`, `PUT order` and `DELETE` under `/api/projects/:id/sections` (`src/shared/types.ts`).

A section like the example, by hand: open the project's page, Sections, Add section; Title "QA report"; paste the instructions; When the work is done; Ask for a summary, from 200 to 500; Ask for at least one item; Save. Or through the helper: "add a QA report section to shop that asks for …", then Add section on its card.

## What a session is told

At session start, and again after a compaction (SessionStart's `compact`), a session whose project has sections turned on gets one block: a line saying the owner asks every session of the project to fill them as part of finishing work there, and that the instructions are the owner's; then each section's head (`[QA report] once your work is done; needs a summary of 200 to 500 characters and at least one item.`) and its instructions; then how to fill one. A section already filled, or said not to apply, takes one line instead. The block takes at most 7,000 characters (`TOLD_MAX`: `INSTRUCTIONS_MAX` and 1,000 for the opening line, a head and how to fill one), so one section's instructions are told whole up to the cap, 3,500 characters with room to spare. Each section keeps room for the shortest form of every later one, so with several long sections a later one's instructions are cut, ending with `(vitrine section "<title>" shows all of it)`, or only named with that command when there is no room for 200 characters of them. Instructions over the cap (a file edited by hand) are cut at 6,000. Claude Code passes at most 10,000 characters of a hook's context whole (longer, it saves the text to a file and passes a 2,000-character preview): at session start the card and its notes come with the block, and after a compaction the handoff too (up to 8,000, [compaction](compaction.md)), so a long block beside a long handoff passes that limit.

For one section like the example (430 characters of instructions) the block is 1,088 characters, about 270 tokens, once at start and once per compaction. Its project is the session's own (`sessions.project_id`), else the project its folder belongs to as the store knows it (a worktree or a subfolder of a known checkout, a checkout of a known remote; never one made for it, never a throwaway folder). Nothing is told to a session of another project or of none, to a subagent, to a `claude` started inside another session (`nestedSession`), to the classifier or to the helper (`VITRINE_CLASSIFIER`, `VITRINE_HELPER`).

Being told is noted in `session_sections.told_at`, and from then on the section applies to the session; `vitrine section` notes it too. A session that started before a section existed, and was never told, owes nothing; its page shows the section only if it put something in it.

While a section applies and is expected but neither filled nor said not to apply, `vitrine card` and `vitrine ls` list it in their `missing:` line ("section QA report"), and `vitrine card` lists every section with where the session stands. The session-start card leaves them to the block. Once, at the end of the work (after `vitrine summary`, or after a pull request is opened), the session hears which sections it still owes, in one line; no other reminder. What a session still owes shows only there: the board's cards and the Sessions rows show nothing of it.

## Filling them

```bash
vitrine section                                   # each section, where this session stands
vitrine section "QA report"                       # its instructions and what it still needs
vitrine section "QA report" --summary "The cart is opened and …" --step "Open /cart/42" --step "Remove SAVE15"
vitrine section "QA report" --summary - < summary.md
vitrine record qa.mjs --url http://localhost:3000 -t "Removing a coupon" --section "QA report"
vitrine add query.txt -t "The total in the database" -c "The query and its result" --section "qa report"
vitrine edit 12 --section "QA report"             # an item already published
vitrine section "QA report" --na "Only the build scripts changed"
vitrine section "QA report" --clear               # empties the summary, steps and --na; items stay
```

A summary outside the range is refused with its count and the range ("the summary has 150 characters; it takes 200 to 500 characters. Nothing saved."). The answer names what is still missing and the command that adds it. `--step` replaces the steps given before, as `vitrine verify --step` does. A summary or steps clear an earlier `--na`.

## On a session's page

Each section that applies shows as a block of its own after Verified and before Evidence, in the project's order, collapsed like the others to its title, the number of its items and one line: Empty (with "expected once the work is done" while it is not yet), Missing a summary or an item, Filled, or Does not apply with why. Open, it shows the summary as Markdown through the app's sanitising renderer (never raw HTML), the steps, its items drawn as evidence is (they leave the evidence rows; the lightbox steps through them first), who filled it and when, what the project asks, and Edit in the project, a link to the section on the project's page. A section turned off or removed shows only when the session put something in it, marked. Opening one is remembered with the page's other rows; `#<title>` in the address opens it. The items' "Move to section" lists the project's sections.

## Who can change them

The instructions are data the owner wrote for agents: every session of the project is given them as the owner's project instructions at its start. Anyone who can change them steers those sessions, so only two ways change them:

- The project's page: the changes take the Skills page's change check (`sectionChangeRefused`): this machine directly (a loopback peer, no proxy headers), this server's own page (`Sec-Fetch-Site` same-origin or none) and the per-install terminal token. Reads take the Skills page's read check.
- The helper, only through a card: `propose_section_change` checks the change by the same rules and shows it, instructions whole, with Apply; nothing changes until the owner presses it, which calls the same endpoints.

A session has no command that changes a definition. `vitrine section` reads and fills only its own project's sections: inside a Claude Code session, `--session` naming another session is refused, as for every command that writes (`add`, `shot`, `record`, `diagram`, `link`, `note`, `batch` and `edit` among them: [architecture.md](architecture.md), "What a session's commands may not do"). A session runs as the owner's user, so these checks keep sessions from doing it by mistake or by a planted instruction through Vitrine's own commands; a process that writes the data folder directly is outside what Vitrine can stop.

## Tests

`tests/project-sections.test.ts` (the rules, the folder and files, order, off, rename, remove, the version check, which project a folder belongs to, the endpoints and their checks, what a session is told and its size, the card's missing line, backup and doctor), `tests/sections-cli.test.ts` (the command, `--section`, the refusals, the hooks as child processes, the end-of-work note), `tests/model.test.ts` (the migration's upgrade case), `tests/helper.test.ts` (the two tools and the card), `web/src/lib/project-sections.test.ts`, and `tests/e2e/project-sections.e2e.ts` (defined by mouse and by keys, a session's page from empty to filled, not applicable, a removed section kept).
