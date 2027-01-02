# The user guide

`guide/` at the repository's root is the documentation for the people who use Vitrine: one task per Markdown page, in the words the pages show. `docs/` stays the developers'. The docs site, https://vitrine.hexrw.com, is built from it ([releasing.md](releasing.md#the-docs-site)). The helper and the master search and read it through two tools, and their prompts carry a map of it, so they answer how-to questions from it instead of from memory.

## The folder

One topic per file, in a sub-folder per area (`remote/`, `sessions/`, `settings/`...). A page's id is its path under `guide/` without `.md` (`remote/pair-a-device`). `guide/README.md` describes the folder for writers and is no page. Every page starts with front matter, parsed by `splitFrontMatter` in `src/core/guide.ts` (one `key: value` a line, a list as `[a, b]`, quotes optional):

| Field | Holds |
|---|---|
| `title` | The task, unique across the guide |
| `summary` | One sentence |
| `section` | The area's name, the same for every page of a sub-folder |
| `order` | A whole number: sections in the order of their first page, pages by it within a section |
| `keywords` | What a person might type, wrong words included ("connect phone", "QR") |
| `since` | Optional |

The writing rules (task first, numbered steps with the exact labels and where they are, what the person sees after, what can go wrong in the app's own words, invented names only, never a thing the code does not have) are in `guide/README.md`.

## The marking rule

- `**Bold**` is a label the app shows, word for word. Each bold span must equal (ignoring case, `’` against `'`, and a trailing `…`, `.` or `:`) a string literal of `web/src/lib/glossary*.ts`, a setting's label, an option's label or a group's label in `src/shared/settings-registry.ts`, or a string of the iPhone app's `ios/VitrineKit/Sources/VitrineKit/Words.swift`. A template literal counts by its fixed parts.
- A setting's key is a backticked single word: any backticked word of two or more letters and digits that starts with a small letter (`vitrine` and `claude` aside) must be a key of the registry.
- A message the app shows is quoted in "double quotes" and not checked (many come from the server, not the glossary).
- Links between pages are relative and must reach a page, and a heading of it when they name one.

## The tests that keep it true

`tests/guide.test.ts` (`scripts/pinned-bun test tests/guide.test.ts`):

- every page has valid front matter, sits in a sub-folder of its section, and has a unique title and a one-sentence summary;
- every internal link resolves, to the page and the heading;
- every backticked setting key is in the registry;
- every bold label is one the app shows (and a made-up one is caught);
- `search_guide` finds the pairing page first for "how to pair a device", "connect my phone" and "link iphone"; `read_guide` returns its numbered steps with their labels, one heading's part, a cut page with "more under:", and refuses ids outside the index and paths;
- the index is built again when a page's file time changes;
- the map lists every section within 1,800 characters, also when cut; the rules stay under 1,200 characters; the guidance says when the guide is missing;
- `vitrine guide` prints the pairing page first and reads a page by id.

`tests/helper.test.ts` and `tests/master.test.ts` check that both tools are in the agents' turns (the master's in every kind of turn, through `SHARED_READ`) and that each prompt carries the map and the rule; `web/src/lib/helper.test.ts` the steps' lines.

## The index and the search

`src/core/guide.ts`, with no model and no server: `guideIndex(dir)` walks the folder, keeps per page its id, title, summary, section, order, keywords, since, its `##` and `###` headings with the span of each part, and its body; it is held in memory and built again when the list of files or one's modification time changes. A file whose front matter does not parse is left out and listed in `problems`.

`searchGuide(index, query)` gives at most 8 pages. The query's words, without stop words, are reduced to a plain form (`pairing`, `paired` and `pairs` meet `pair`); each is scored against the title (10), the keywords (8), the headings (4), the summary (3) and the body (1 per occurrence, 3 at most), a synonym counting 0.7 of its word (pair, connect, link; phone, device, mobile, iphone, ipad, tablet; remove, delete; wake, resume). A keyword of several words all in the query adds 6 (twice at most), and the sum is scaled by how many of the query's words matched. Each hit names the heading whose part matches best.

`readGuide(index, id, heading?)` gives the page (its title, summary and body) or one heading's part, at most 6,000 characters, cut at a line and ending "… more under: <the headings not given whole>". The id is looked up in the index's map only; nothing the model writes is ever joined into a path.

## The tools

`src/server/guide-tools.ts` declares `search_guide { query }` and `read_guide { id, heading? }` once (`guideTools`), read-only, with zod limits (a query of 200 characters, an id and a heading of 120). `helperTools` spreads them at its end, recording each call as a step of the answer (`Searched the guide for “…”: N pages`, `Read the guide: “…”`), and the master takes them by name through `GUIDE_TOOL_NAMES` in `SHARED_READ`, so they are offered in every kind of turn (the owner's, an event's, a check-in's). Either refuses with a `ToolRefusal` an id outside the index, a heading the page lacks, or an install without the guide.

## The page

**Guide** in the column's system pages (in the row or under More pages, by its width; on a phone in More), in the palette and in the helper's header opens `/guide`, in both modes. It lists the pages by section, a card each in two columns at a desk, on a phone one card of sections that open, with the section of the page read last open already (`sectionOf`); a section of one page is that page's row. A row is one link, its description with it. On a phone an open page has Back to the list in the bar (`PageFrame`'s `back`), beside its title once that has scrolled away. The search box shows what `searchGuide` finds, each result with the part that matches best, which its link opens. A page is its Markdown in the chat's renderer: a relative link opens the page it names (`guideLink` in `web/src/lib/guide.ts`), a `#part` scrolls to the heading of that name, a web address opens outside as everywhere. The address holds the page, its part and the words searched for.

`src/server/guide-routes.ts` answers `GET /api/guide`, `/api/guide/search?q=` and `/api/guide/page?id=`; a page is found by an id the index holds. A paired device may read all three. The page, its words (`glossary-guide.ts`) and the Markdown renderer load with the page only.

## The guidance in the prompts

`guideGuidance('helper' | 'master')`, one line in each agent's `systemPrompt`, made once per process so the prompt stays byte-stable while it runs (a page changed later reaches the tools at once and the prompt at the next start):

1. The map: each section with its pages' titles (`guideMap`), at most 1,800 characters; past that, titles are dropped from the section with the most until it fits, never a section.
2. The rule (`GUIDE_RULE`): search the guide first for how to do something, where something is, what a word in the app means or why the app did something; answer from it with the page's steps and name the page; never describe steps from memory or guess that an option exists; if it has nothing, say so, what was looked for, and offer the nearest page.
3. How to tell the owner means Vitrine: the app's own nouns used about the app, or a question with no other subject; otherwise the helper says it is outside what it does and the master treats it as a question for a session.

The rules come to about 850 characters besides the map.

## How it reaches an install

`guideDir()` (`guideDirFor(here, root)`, tested with a compiled-like path): from source (development, tests, `scripts/pinned-bun src/cli/main.ts`) the `guide/` beside the code that runs; in the compiled binary `<rootDir()>/guide`, the checkout holding `dist/vitrine` (`VITRINE_ROOT`, which `install.sh` sets to the checkout). `install.sh` builds in the checkout and the Ansible role clones it with git, so the tracked folder is on every install without a line of either. Without it the tools refuse and the prompts say the guide is not on this install.

With no page in that folder both tools refuse with `GUIDE_MISSING`, "The guide is not installed: …", never an empty result that reads as no match.

`vitrine guide <words>` prints the same search's results; `--read <id>` (with `--heading`) a page; `--list` every page by section. A live check after a deploy: `vitrine guide pair a device` names `remote/pair-a-device` first.

## Adding or changing a page

A change a person can see updates its page in the same pull request. The `settings/` pages hold each setting's label, key, description and default as the registry has them; a new setting adds its line there. A new page gets a line in `guide/start/i-want-to.md`, the list of what people want to do, and the page of `docs/` about the feature links to it in its first lines.
