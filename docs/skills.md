# Skills

See which skills and plugins your sessions load, and turn one off. How to, step by step, and what to do when it does not work: [Skills](../guide/skills/skills.md), [Plugins](../guide/skills/plugins.md).

## How it works

The Skills page (`/skills`, `/skills/<id>`) lists every Claude Code skill this machine's sessions can load, with what each says, where it lives, what may be worth a look, and how often the sessions Vitrine has read used it. The owner turns a skill off and on (a Claude Code setting), copies or moves one between Personal and a project, and deletes one into Vitrine's skills trash (`/skills/trash`), from which it is restored. Vitrine never edits a skill's text and never creates one. Its Plugins tab (`/skills/plugins`) browses the plugin marketplaces Claude Code knows and installs, updates and removes plugins through Claude Code's own command ([Plugins and marketplaces](#plugins-and-marketplaces)).

| Part | Code |
|---|---|
| Finding, reading and checking skills; usage; the confined file read | `src/core/skills.ts` |
| Turning a skill off and on: reading and writing Claude Code's settings | `src/core/skill-settings.ts` |
| Copy, move, delete, the skills trash and its sweep | `src/core/skills-manage.ts`; the sweep runs in `serve.ts`'s hourly purge |
| The endpoints and their checks | `src/server/skill-routes.ts`, mounted by `createApp` in `src/server/app.ts` |
| The contract | `src/shared/types.ts`, section "skills" |
| Counting uses in transcripts | `src/core/transcript.ts` (the `command` record), `src/core/extract.ts` (`#skillUse`), `src/core/activity.ts` (`storeSkills`), table `activity_skills` |
| The page | `web/src/features/skills/` (the actions in `skill-actions.tsx`, the Trash in `skill-trash.tsx`), its logic in `web/src/lib/skills-list.ts` and `skills-manage.ts`, its words in `web/src/lib/glossary-skills.ts`, its reads and changes in `web/src/api/skills.ts` |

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

`<claude dir>` is `CLAUDE_CONFIG_DIR`, by default `~/.claude`. Vitrine reads the projects it knows: every checkout and worktree in `project_roots` on this machine. A skill found in several checkouts of one project is listed once, from the first checkout that has it (the main checkout before worktrees), with the others as copies; one found only in a worktree is listed from there. A checkout whose `.claude` is Claude's own folder (a session in the home folder) adds nothing. For a plugin installed in several scopes, the user-scope install is read, else the latest; whether it is turned on comes from `enabledPlugins` in managed settings, then a project's `.claude/settings.local.json` and `settings.json` for a project or local install, then `<claude dir>/settings.json`; a plugin none of them names is off, as Claude Code reads it.

Not read: nested `.claude/skills/` folders below a checkout's root, folders added with `--add-dir`, plugins loaded with `--plugin-dir`, plugins synced from claude.ai (`<claude dir>/plugins/synced/`), and a plugin kept in a skills folder (a folder with `.claude-plugin/plugin.json`; its root `SKILL.md`, if any, is read as a plain skill, as Claude Code does).

## Which one runs when two share a name

The documentation's order: managed over personal, personal over project; a skill over a command of the same name. Plugin skills never collide with the others, being started as `plugin:name`. Two projects' skills never meet, since each loads only in its own project. A skill that loses is marked as such and adds nothing to the listing; the documentation says nothing about claude.ai skills against the others, and the hint says so.

## Limits and what the page checks

- **Description.** `description` and `when_to_use` together are cut at 1,536 characters in the listing Claude reads; with no `description`, Claude reads the first non-empty line of the body.
- **The listing every session carries.** Every skill Claude may start puts its description in every session's context; the listing's budget is 1% of the model's context window, and past it Claude Code drops the descriptions of the skills used least. The summary adds up the descriptions of the skills that load in every session (managed, personal, claude.ai, user-scope plugins turned on), leaving out `disable-model-invocation: true`, skills turned off (or listed by name only), broken links and skills another one wins over; project skills add theirs only in their project. Tokens are estimated at four characters each.
- **Frontmatter** is read only when `---` is the file's first line. Strict YAML refuses a plain value holding `": "` (`description: Use it when: ...`), which Claude Code reads as text; Vitrine quotes such one-line values and tries again, and calls the frontmatter broken only when that fails too.
- **Hints** (`SkillProblem` in the contract): no description; frontmatter that does not parse; a `name` that differs from its folder's; the same name in two places that load together (and which runs); description and `when_to_use` past 1,536 characters; a file the body links to (`[words](path)` outside code, or `${CLAUDE_SKILL_DIR}/path`) that is not in the folder; a link that leads nowhere; not used in the last 30 days. The last is given only once at least 90% of the sessions active in those 30 days have been read for skills, and the overview says how far that is.

## Usage

Counted from transcripts as the indexer reads them (`docs/data-and-sync.md`), stored per session in `activity_skills` (migration 15): a `Skill` tool call, by the session or a subagent, counts for `input.skill`; a user line made of `<command-message>`/`<command-name>` markup, typed or sent by a plugin, counts for the command's name (Claude Code's own commands are stored too and match no skill). The transcript shapes are in the header of `src/core/transcript.ts`. Uses are joined to skills at read time by the name they were started with: among skills of that name, the session's own project's first, then the documented order.

`PARSER_VERSION` 4 makes the indexer read every stored session again, so after an upgrade the counts fill in as the backfill goes (only while a browser is connected); sessions Vitrine never read add nothing. The response says how many sessions have been read.

## Reading files safely

- `GET /api/skills/:id/file?path=` reads one file inside the skill's folder as it really is on disk (links resolved). A path that is absolute or holds `..` is refused (400); a path whose real location leaves the folder, through a link or otherwise, is not found (404). Files over 256 kB, and files that are not UTF-8 text, are described and not shown. `SKILL.md` and command files are read up to 512 kB.
- The folder's tree lists links, marking those that lead out of it, and never follows them. `.git`, `node_modules` and `.DS_Store` are left out, and the tree stops at 500 entries.
- Every `/api/skills` request passes the server's gate (Host names this server, Origin when sent is this server: [architecture.md](architecture.md#how-a-request-is-checked)) and must not be a cross-site request (`Sec-Fetch-Site`).
- The body is rendered through the app's sanitising Markdown renderer; links that are not http(s) show as text.

## Ids

A skill's id is the first 16 hex characters of the SHA-256 of its source's key and its path inside the source (`skills/<name>`, `commands/<path>`, a plugin's own path). It stays the same while the skill stays where it is, across restarts; moving or renaming the folder gives a new id.

## Turning a skill off and on

From Claude Code's documentation (code.claude.com/docs: skills, "Override skill visibility from settings"; settings; settings-reference: `skillOverrides`, `enabledPlugins`; plugins/loading), as read in December 2026:

- `skillOverrides` maps a skill's name to `"on"`, `"name-only"` (listed without its description), `"user-invocable-only"` (hidden from Claude, still started with `/`) or `"off"` (hidden from Claude and from `/`). A skill that is absent is on. Its scope is "any file": user, project, local or managed settings; Claude Code's own `/skills` menu writes `.claude/settings.local.json`. Keys are the names skills are started by; an older command in a subfolder goes by `folder:name`.
- Plugin skills ignore `skillOverrides`. A plugin is on or off as a whole, in `enabledPlugins` (`"<name>@<marketplace>": true | false`); a marketplace plugin with no entry at any scope stays off. There is no switch for one skill of a plugin.
- Precedence, highest first: managed, `--settings`, the project's `settings.local.json`, its `settings.json`, the user's `settings.json`; files merge key by key. A checkout's `settings.local.json` sits at its repository's root, the main checkout's for a worktree.
- Claude Code watches its settings files and applies most edits to running sessions; the docs do not single out `skillOverrides`. A plugin turned on or off reaches a running session with `/reload-plugins`, else the next session.

Checked with the real Claude Code (2.1.339, `claude -p --setting-sources project,local --no-session-persistence` in a throwaway git repository with one invented project skill): the skill was in the session's skill list and `/` commands before `"<name>": "off"` was written to `.claude/settings.local.json`, and in neither after; a session started in a worktree of that repository honoured the main checkout's file; and `"off"` under `folder:name` and `name` hid older command files.

What Vitrine writes:

| Skill | Key | File |
|---|---|---|
| Personal (and its older commands) | `skillOverrides.<name>` | `<claude dir>/settings.json` |
| Project | `skillOverrides.<name>` | `<main checkout>/.claude/settings.local.json`, so the repository's shared files never change |
| Plugin, user-scope install | `enabledPlugins.<id>`, for the whole plugin | `<claude dir>/settings.json` |
| Plugin, project- or local-scope install | `enabledPlugins.<id>` | that project's `.claude/settings.local.json` |
| Managed, claude.ai, or anything managed settings name | not switched here | the organisation or the account decides |

Turning off writes `"off"` (a plugin: `false`). Turning on takes the key out, unless a file below this one would still keep it off (a project's shared `settings.json` or the user's file), in which case it writes `"on"`; a plugin is written `true`. Undo puts back exactly what the file held. The write changes only its one key (jsonc-parser edits keep every other key, the order and the indentation; `insertAt` and `removeAt` in `src/hooks/settings.ts`), refuses a file that is not valid JSON or whose key is not an object, goes through a temp file and a rename (a link is followed), keeps the file's mode, and first copies the file into `<data>/skills-settings-backups/` (the latest 50 kept). The page shows the file and key under "Turned off and on in", and says when a project's `settings.local.json` is named by none of the repository's ignore files (read only: `.gitignore`, `.git/info/exclude`, the global excludes file), since git would then list it as new.

A skill whose override is off (or whose plugin is off) is marked `off` and adds nothing to the listing total; `name-only` and `user-invocable-only` add no description either. The list dims it, marks it Off and filters for it ("Turned off only").

## Copy, move, delete and the trash

- **Where.** Copy to…, Move to… and Delete… are in a skill's own menu and in its row's menu (a right-click, the menu key, Shift+F10, a long press or the row's "more" button). Both open the same dialogs (`SkillMoveDialog`, `SkillDeleteDialog` in `features/skills/skill-actions.tsx`) and end in the same toast with Undo; the row's menu reads what the skill allows from its detail (`SkillResponse.actions`) as it opens and shows a refused one disabled, with the reason (`skillMenu` in `lib/skill-menu.ts`). From a row, a moved skill opens where it went, and a deleted one leaves the focus on the next row.
- **Destinations** are Personal (`<claude dir>/skills`) and each project Vitrine knows, in one of its checkouts (main checkout first; `SkillsResponse.destinations`). A request names one by key and checkout index; no path comes from a request.
- **Plan first.** `GET /api/skills/:id/plan` answers the source and destination paths, the refusal if any, a link's target, the git repositories the change shows in as uncommitted, and the project's other checkouts that keep their own copy. Nothing changes; the dialog shows it before the owner confirms.
- **Refused** (409 with `refusal`): a skill Vitrine installs (copy, move, delete: its deploy puts it back); a plugin's skill (move, delete; a copy out of it is allowed, except a plugin whose root is its one skill); a managed or claude.ai skill (move, delete); an older command file (copy, move); a link that leads nowhere (copy, move); a source outside a known skills root; the skill's own source; a destination holding a folder, or a skill, of that name; an unknown destination.
- **A linked skill** (the folder Claude Code reads is a link): a copy copies what it holds; a move makes a link at the destination to the same absolute place, then removes the old link; a delete removes only the link and remembers its target. What a link points to is never written or removed.
- **Confinement.** Source and destination, as they really are on disk, must be inside a skills root: `<claude dir>/skills` and `commands`, each checkout's `.claude/skills` and `.claude/commands` (a checkout whose `.claude` is Claude's own folder is left out). Links inside a skill's folder are copied as links, never followed.
- **Moves** are a rename. Across volumes (`EXDEV`) they copy to a hidden name beside the destination, check the copy is whole (every entry's kind, size and link target), rename it into place, and only then remove the source, so a failure half way leaves the source as it was. A copy goes through the same hidden name.
- **Delete** moves the folder (a command: its file) into `<data>/skills-trash/<entry>/item`, next to `entry.json` (where it came from, its source, when, the link's target). Restore puts it back where it was, refused when something of that name is there again or the place is no longer a skills root Vitrine knows (`gone`). An entry is removed for good after a confirm on the Trash, or by the hourly sweep once older than `skillsTrashDays` (a setting, default 30). Nothing else is ever removed recursively, and only inside a skills root or the trash.
- **Ids** follow the folder: a moved skill has the id of its new place (the response says it), and a restored one gets its old id back.

## Who may change skills

These endpoints rewrite what steers every Claude session. Besides the Host and Origin checks every `/api/skills` request has, a POST or DELETE must come from this machine directly (a loopback peer, from the Bun server `serve.ts` passes as the app's env, and no proxy header), carry `Sec-Fetch-Site` same-origin or none when sent, and hold the per-install terminal token in `X-Vitrine-Token`, as the hosted sessions' endpoints require (`web/src/api/skills.ts` asks `/api/hosted-sessions/token` for it). A request without them changes nothing (403).

## Plugins and marketplaces

The Plugins view (`/skills/plugins`, `/skills/plugins/<plugin>@<marketplace>`, the Plugins tab over the Skills page) lists every plugin the marketplaces Claude Code knows offer, installs, updates and removes them, and refreshes a marketplace.

| Part | Code |
|---|---|
| Reading marketplaces, catalogues, installs and what a plugin brings | `src/core/plugins.ts` |
| Running Claude Code's plugin commands | `src/core/plugin-commands.ts` |
| The endpoints | `src/server/plugin-routes.ts`, mounted by `skillRoutes` before `/api/skills/:id` |
| The contract | `src/shared/types.ts`, section "plugins" |
| The view | `web/src/features/skills/plugins-page.tsx`, `plugin-list.tsx`, `plugin-detail.tsx`, `plugin-parts.tsx`, `plugin-actions.tsx`, `skills-tabs.tsx`, `components/list-detail.tsx` (the split and tabs both views share); its logic in `web/src/lib/plugins-list.ts`, its words in `glossary-skills.ts` (`PLUGINS`) |

From Claude Code's documentation (code.claude.com/docs/en: plugins/loading, plugins/marketplace-reference, plugins/manifest-reference, plugins/cli-reference, plugins/install, settings-reference, env-vars), as read in December 2026:

- **Known marketplaces** are recorded in `<claude dir>/plugins/known_marketplaces.json` (`source`, `installLocation`, `lastUpdated`, `autoUpdate`), one per user; `claude plugin marketplace add` also declares them in `extraKnownMarketplaces` in a settings file. A git or URL marketplace is cloned into `<claude dir>/plugins/marketplaces/<name>/`; a local `directory` or `file` one is read where it is. Its **catalogue** is `<root>/.claude-plugin/marketplace.json`: `name`, `owner`, `plugins` (entries with `name`, `source`, and any `plugin.json` field). A string `source` is a folder inside the marketplace; an object names a repository (`github`, `url`, `git-subdir`), a package (`npm`), an `archive` or a `command`, fetched only at install. A marketplace hosted on claude.ai is recorded in `known_marketplaces_claudeai.json` instead (not read here).
- **A plugin's contents** are declared by its manifest, `.claude-plugin/plugin.json`, or by its catalogue entry when it has none: `skills/` plus the manifest's `skills`; `commands/` (replaced by `commands`); `agents/` (replaced by `agents`); `hooks/hooks.json` plus `hooks`; `.mcp.json` plus `mcpServers` (also bundles, `.mcpb`/`.dxt`); `.lsp.json` plus `lspServers`; `monitors/monitors.json` or `experimental.monitors`; `bin/`, put on the Bash tool's PATH; output styles, themes and workflows (not shown here). A strict entry (the default) adds its component fields to the manifest, its hooks replacing the manifest's for the same event; a non-strict one that declares any keeps the plugin from loading. Every component path must start with `./` and stay inside the plugin.
- **Installs** are recorded in `<claude dir>/plugins/installed_plugins.json` (`scope`, `projectPath`, `installPath`, `version`, `installedAt`, `lastUpdated`, `gitCommitSha`) and copied into `plugins/cache/<marketplace>/<plugin>/<version>/`; a plugin kept inside a marketplace added from a local folder loads in place from that folder.
- **Scopes**: `user` (every project, `enabledPlugins` in `<claude dir>/settings.json`), `project` (the repository's committed `.claude/settings.json`), `local` (`.claude/settings.local.json`); `managed` is an organisation's. A project or local scope is the project of the folder the command runs in. `claude plugin install|uninstall` default to user; `update` finds the scope when none is given.
- **Updates**: Claude Code computes a version for every install (the manifest's `version`, else the entry's, else the source's commit shortened to 12 characters) and an update is a different computed version. Before install only the catalogue is known, and the manifest only for a plugin kept inside the marketplace, so the page calls an install behind when the catalogue's version is known and differs, or, with none, when the entry pins a `sha` other than the install's `gitCommitSha`. `claude plugin update` may still answer "already at the latest version" when a manifest pins an unchanged version. Auto-update refreshes the marketplaces that have it on, after a session's first message.
- **When sessions notice**: plugins load at session start; after an install, update, enable or disable outside the `/plugin` panel, a running session needs `/reload-plugins` (hooks, MCP and language servers switch then; monitors need a restart), else the next session loads it. Each action's toast says so.
- **A missing `enabledPlugins` entry**: "A marketplace plugin with no entry at any scope stays off"; an install writes the entry from `defaultEnabled`. The Skills listing reads it so (`pluginEnabled` in `skills.ts`: managed settings first, then a project or local install's `settings.local.json` and `settings.json`, then the user's), and a skill's page says the plugin is off because nothing turns it on.

Checked with the real Claude Code (2.1.341) in a temporary `HOME` and `CLAUDE_CONFIG_DIR` (the documented way to keep its settings, history and plugins elsewhere), with an invented local marketplace (one plugin with a skill, a `SessionStart` hook and an MCP server, one with `defaultEnabled: false`): `marketplace add <folder>` wrote `extraKnownMarketplaces` and `known_marketplaces.json`; `install --json` wrote the record, the cache copy and `enabledPlugins` (`true`, or `false` for the one off by default; at project scope `true` in `.claude/settings.json`, at local scope in `.claude/settings.local.json`) and printed one result line (`{"command":"install","outcome":"ok",...}`); `update` after the manifest's version changed copied the new version, marked the old copy `.orphaned_at` and answered `oldVersion`/`newVersion`, and with no change `updateOutcome: "up_to_date"`; `uninstall` took the record and the `enabledPlugins` key out and, run outside the project of a local install, failed with `not_installed_at_scope`; `marketplace update <name> --json` refreshed `lastUpdated`. With the `enabledPlugins` entry taken out, `claude plugin list --json` said `"enabled": false` and `claude plugin details` did not find the plugin as loaded. `claude plugin list --json --available` also lists a plugin directory that is not among the known marketplaces; the page leaves it out.

What the server does:

- **Reads** `known_marketplaces.json`, each catalogue (at most 8 MB), `installed_plugins.json` and the settings files, never writing any. A catalogue missing, unreadable or without a plugin list is marked so; a plugin installed from a marketplace no longer known is listed under that name with its installs. Plugin and marketplace names must match the documented pattern (letters, digits, `.`, `_`, `-`, starting with a letter or digit, no `..`); others are left out.
- **A plugin's page** reads what it brings from the marketplace's copy when it is kept there, else from its installed copy (the user-scope one, else the latest), with the entry applied as above. Paths that leave the plugin, through `..` or a link, are not followed and are listed as not read; JSON files past 256 kB are not read. Hooks show their event, matcher and command; servers their command and arguments or their address, and only the names of the variables and headers they are given. A plugin fetched from elsewhere and not installed has no contents here: the page says what it brings is known once installed.
- **Changes** run `claude plugin install <id> --scope <s> --json`, `update <id> --scope <the install's> --json`, `uninstall <id> --scope <the install's> --json` and `marketplace update <name> --json` with `runCommand`: arguments as an array, one command at a time (409 while one runs), at most 3 minutes (1 for an uninstall), in the project's checkout for a project or local scope (an install's `projectPath`), else the home folder. `claude` is `$VITRINE_SESSION_CLAUDE`, else the one on the server's PATH; the command gets `CLAUDE_CONFIG_DIR` only when the Claude folder is not `~/.claude`. `-y` and `--accept-command` are never passed: a plugin whose marketplace runs a command to fetch it fails here with that command shown, to be installed from a terminal. The answer carries Claude Code's message, its failure code, and what it printed.
- **Requests** name a plugin by an id found in the server's listing, a marketplace by a known name, a scope by one of `user`, `project`, `local`, a project by a destination key and a checkout index, an install by its index; nothing else reaches the command line. The writes have the skills' checks (this machine, this server's page, the per-install token).
- **Catalogue text** is the marketplace's: names, descriptions, commands and the read me are shown as text or through the sanitising Markdown renderer, and a homepage or repository link opens only when it is a plain `http(s)` address, with `rel="noreferrer noopener"`.

Not done here: adding or removing a marketplace, publishing, a plugin's options (`userConfig`), enabling or disabling from this view (the skills' switch does it), marketplaces hosted on claude.ai and plugins synced from claude.ai.
