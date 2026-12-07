# Skills

The Skills page (`/skills`, `/skills/<id>`) lists every Claude Code skill this machine's sessions can load, with what each says, where it lives, what may be worth a look, and how often the sessions Vitrine has read used it. It only reads: nothing in this area writes, renames or deletes a skill.

| Part | Code |
|---|---|
| Finding, reading and checking skills; usage; the confined file read | `src/core/skills.ts` |
| The endpoints and their checks | `src/server/skill-routes.ts`, mounted by `createApp` in `src/server/app.ts` |
| The contract | `src/shared/types.ts`, section "skills" |
| Counting uses in transcripts | `src/core/transcript.ts` (the `command` record), `src/core/extract.ts` (`#skillUse`), `src/core/activity.ts` (`storeSkills`), table `activity_skills` |
| The page | `web/src/features/skills/`, its logic in `web/src/lib/skills-list.ts`, its words in `web/src/lib/glossary-skills.ts`, its reads in `web/src/api/skills.ts` |

## Where Claude Code reads skills

From Claude Code's documentation (code.claude.com/docs: skills, plugins reference, plugin loading), as read in December 2026:

| Source | Folder | Started as |
|---|---|---|
| Managed | `.claude/skills/<name>/SKILL.md` in the managed settings folder (`/Library/Application Support/ClaudeCode` on macOS, `/etc/claude-code` on Linux) | `/<name>` |
| Personal | `<claude dir>/skills/<name>/SKILL.md` | `/<name>` |
| claude.ai account | `<claude dir>/skills/synced/<name>/SKILL.md` | `/<name>` |
| Project | `<checkout>/.claude/skills/<name>/SKILL.md`, in the folder a session starts in and each parent up to the repository's root | `/<name>` |
| Plugin | `<install>/skills/<name>/SKILL.md`, plus the folders the manifest's `skills` adds; a plugin with only a `SKILL.md` at its root is one skill. Installs are recorded in `<claude dir>/plugins/installed_plugins.json` (`scope`, `installPath`, `version`) | `/<plugin>:<name>` |
| Older commands | `<claude dir>/commands/**/*.md`, `<checkout>/.claude/commands/**/*.md`, a plugin's `commands/` (its manifest's `commands` replaces that folder) | `/<name>`; a subfolder's as `/<folder>:<name>` |

`<claude dir>` is `CLAUDE_CONFIG_DIR`, by default `~/.claude`. Vitrine reads the projects it knows: every checkout and worktree in `project_roots` on this machine. A skill found in several checkouts of one project is listed once, from the first checkout that has it (the main checkout before worktrees), with the others as copies; one found only in a worktree is listed from there. A checkout whose `.claude` is Claude's own folder (a session in the home folder) adds nothing. For a plugin installed in several scopes, the user-scope install is read, else the latest; whether it is turned on comes from `enabledPlugins` in `<claude dir>/settings.json` (and a project's `.claude/settings.json` and `settings.local.json` for a project-scope install).

Not read: nested `.claude/skills/` folders below a checkout's root, folders added with `--add-dir`, plugins loaded with `--plugin-dir`, plugins synced from claude.ai (`<claude dir>/plugins/synced/`), and a plugin kept in a skills folder (a folder with `.claude-plugin/plugin.json`; its root `SKILL.md`, if any, is read as a plain skill, as Claude Code does).

## Which one runs when two share a name

The documentation's order: managed over personal, personal over project; a skill over a command of the same name. Plugin skills never collide with the others, being started as `plugin:name`. Two projects' skills never meet, since each loads only in its own project. A skill that loses is marked as such and adds nothing to the listing; the documentation says nothing about claude.ai skills against the others, and the hint says so.

## Limits and what the page checks

- **Description.** `description` and `when_to_use` together are cut at 1,536 characters in the listing Claude reads; with no `description`, Claude reads the first non-empty line of the body.
- **The listing every session carries.** Every skill Claude may start puts its description in every session's context; the listing's budget is 1% of the model's context window, and past it Claude Code drops the descriptions of the skills used least. The summary adds up the descriptions of the skills that load in every session (managed, personal, claude.ai, user-scope plugins turned on), leaving out `disable-model-invocation: true`, broken links and skills another one wins over; project skills add theirs only in their project. Tokens are estimated at four characters each.
- **Frontmatter** is read only when `---` is the file's first line. Strict YAML refuses a plain value holding `": "` (`description: Use it when: ...`), which Claude Code reads as text; Vitrine quotes such one-line values and tries again, and calls the frontmatter broken only when that fails too.
- **Hints** (`SkillProblem` in the contract): no description; frontmatter that does not parse; a `name` that differs from its folder's; the same name in two places that load together (and which runs); description and `when_to_use` past 1,536 characters; a file the body links to (`[words](path)` outside code, or `${CLAUDE_SKILL_DIR}/path`) that is not in the folder; a link that leads nowhere; not used in the last 30 days. The last is given only once at least 90% of the sessions active in those 30 days have been read for skills, and the overview says how far that is.

## Usage

Counted from transcripts as the indexer reads them (`docs/data-and-sync.md`), stored per session in `activity_skills` (migration 15): a `Skill` tool call, by the session or a subagent, counts for `input.skill`; a user line made of `<command-message>`/`<command-name>` markup, typed or sent by a plugin, counts for the command's name (Claude Code's own commands are stored too and match no skill). The transcript shapes are in the header of `src/core/transcript.ts`. Uses are joined to skills at read time by the name they were started with: among skills of that name, the session's own project's first, then the documented order.

`PARSER_VERSION` 4 makes the indexer read every stored session again, so after an upgrade the counts fill in as the backfill goes (only while a browser is connected); sessions Vitrine never read add nothing. The response says how many sessions have been read.

## Reading files safely

- `GET /api/skills/:id/file?path=` reads one file inside the skill's folder as it really is on disk (links resolved). A path that is absolute or holds `..` is refused (400); a path whose real location leaves the folder, through a link or otherwise, is not found (404). Files over 256 kB, and files that are not UTF-8 text, are described and not shown. `SKILL.md` and command files are read up to 512 kB.
- The folder's tree lists links, marking those that lead out of it, and never follows them. `.git`, `node_modules` and `.DS_Store` are left out, and the tree stops at 500 entries.
- Every `/api/skills` request must name this server in its Host header (loopback names, the address it listens on, `VITRINE_URL`'s host), carry no Origin from another site, and not be a cross-site request; the rest of the API refuses cross-origin writes only.
- The body is rendered through the app's sanitising Markdown renderer; links that are not http(s) show as text.

## Ids

A skill's id is the first 16 hex characters of the SHA-256 of its source's key and its path inside the source (`skills/<name>`, `commands/<path>`, a plugin's own path). It stays the same while the skill stays where it is, across restarts; moving or renaming the folder gives a new id.

## Managing skills later

The page is built for a change that edits, creates, turns off, moves and deletes skills:

- The server knows each skill's real folder (`Found.root` in `src/core/skills.ts`) and whether the folder Claude Code reads is a link (`target`). A write must go through the same confinement as the read: resolve the real path, refuse anything outside the skill's real folder, and say when a change lands somewhere else than where Claude Code reads it (a link).
- Skills Vitrine installs (`vitrine: true`, links into a Vitrine checkout's `skills/`) are replaced on deploy: an edit there is lost.
- A skill in a git repository (`repository`) is better changed by a commit there; a project skill has copies in other checkouts (`copies`).
- Turning a skill off is a Claude Code setting (`skillOverrides`, and `enabledPlugins` for a plugin), not a file change.
- The detail's bar (`[data-skill-bar]` in `skill-detail.tsx`) has room for actions, and its route already gives each skill a page.
